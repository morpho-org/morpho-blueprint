import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToPipeableStream } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MarketPage from "@/app/(app)/borrow/[chainId]/[marketId]/page";
import type { DataChart } from "@/common/components/DataChart/DataChart";
import { DAY } from "@/common/utils/chart-ranges";
import type { MarketHistoricalEntry } from "@/modules/market/market.types";

type ChartProps = Parameters<typeof DataChart<MarketHistoricalEntry>>[0];

const page = vi.hoisted(() => ({ charts: [] as unknown[], market: {} as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("@/common/components/DataChart/DataChart", () => ({
  DataChart: (props: unknown) => {
    page.charts.push(props);
    return null;
  },
}));
vi.mock("@/modules/market/data/getMarket", () => ({
  getMarket: async () => page.market,
  isNonIdleMarket: () => false,
}));
vi.mock("@/modules/market/data/getSupportedMarketIds", () => ({ getSupportedMarketIds: async () => ({}) }));
vi.mock("@/modules/market/utils/extractMarketBorrowApy", () => ({ extractMarketBorrowApy: () => ({ total: 0.05 }) }));
vi.mock("@/modules/market/components/MarketActions/MarketActions", () => ({ default: () => null }));
vi.mock("@/modules/market/components/MarketPositionHighlight", () => ({ MarketPositionHighlight: () => null }));
vi.mock("@/modules/market/components/MarketName", () => ({ MarketName: () => null }));
vi.mock("@/modules/market/components/MarketKeyMetrics", () => ({
  MarketKeyMetrics: () => null,
  MarketKeyMetricsSkeleton: () => null,
}));
vi.mock("@/modules/market/components/MarketInfo", () => ({
  MarketInfo: () => null,
  MarketInfoSkeleton: () => null,
}));
vi.mock("@/modules/market/components/IrmMetrics", () => ({
  IrmMetrics: () => null,
  IrmMetricsSkeleton: () => null,
}));
vi.mock("@/modules/market/components/IrmChart", () => ({ IrmChart: () => null }));
vi.mock("@/modules/market/components/VaultAllocationTable", () => ({ VaultAllocationTable: () => null }));

const MARKET_ID = `0x${"ab".repeat(32)}`;
// Long enough for the chart to offer its All range, the only one plotted from the weekly points.
const POINTS = 100;

/** Daily points up to now, whose last one holds the given collateral. */
function history(lastCollateral: string, collateralUsd: number | null = 400, points = POINTS): MarketHistoricalEntry[] {
  const now = Math.floor(Date.now() / 1000);
  const apy = { base: 0.05, total: 0.05 };
  return Array.from({ length: points }, (_, i) => ({
    bucketTimestamp: now - (points - 1 - i) * DAY,
    totalSupplied: { formatted: "165", usd: 165 },
    totalBorrowed: { formatted: "150", usd: 150 },
    totalCollateral: { formatted: i === points - 1 ? lastCollateral : "1", usd: collateralUsd },
    borrowApy1d: apy,
    borrowApy7d: apy,
    borrowApy30d: apy,
  }));
}

function marketWith(
  historical: Record<"hourly" | "daily" | "weekly", MarketHistoricalEntry[]>,
  priceUsd: number | null = 400,
) {
  return {
    chain: { name: "Ethereum" },
    lltv: { formatted: "0.77" },
    irm: { curve: [] },
    loanAsset: { symbol: "USDC" },
    collateralAsset: { symbol: "TSLAon", priceUsd },
    totalBorrowed: { formatted: "150.89", usd: 150.89 },
    totalSupplied: { formatted: "165.97", usd: 165.97 },
    historical,
  };
}

async function assetsChartProps(): Promise<ChartProps> {
  const element = await MarketPage({ params: Promise.resolve({ chainId: "1", marketId: MARKET_ID }) });
  await new Promise<void>((resolve, reject) => {
    renderToPipeableStream(element, { onAllReady: resolve, onError: reject });
  });
  return (page.charts as ChartProps[]).find((props) => props.title === "Assets")!;
}

describe("market page Collateral tab", () => {
  let root: Root;
  let container: HTMLElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    page.charts.length = 0;
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function openCollateralTab() {
    const { DataChart } = await vi.importActual<typeof import("@/common/components/DataChart/DataChart")>(
      "@/common/components/DataChart/DataChart",
    );
    const props = await assetsChartProps();
    await act(async () => root.render(createElement(DataChart<MarketHistoricalEntry>, props)));
    await press("Collateral");
  }

  async function press(name: string) {
    const button = [...container.querySelectorAll("button")].find((element) => element.textContent === name);
    if (!button) throw new Error(`No ${name} button`);
    await act(async () => {
      button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      button.click();
    });
  }

  function headline() {
    return [container.querySelector("dt")?.textContent?.trim(), container.querySelector("dd")?.textContent];
  }

  it("shows the latest collateral, in the collateral token and in USD", async () => {
    const points = history("1.82");
    page.market = marketWith({ hourly: points, daily: points, weekly: points });
    await openCollateralTab();
    expect(headline()).toEqual(["Collateral (TSLAon)", "1.82"]);
    await press("USD");
    expect(headline()).toEqual(["Collateral (USD)", "$728.00"]);
  });

  it("falls back to the last plotted point when the daily history is empty", async () => {
    page.market = marketWith({ hourly: [], daily: [], weekly: history("1.82") });
    await openCollateralTab();
    expect(headline()).toEqual(["Collateral (TSLAon)", "1.82"]);
  });

  it.each([
    { name: "a history that fills the range", days: POINTS },
    { name: "a history padded to the range", days: 40 },
  ])("labels a collateral without a USD price with its own token, for $name", async ({ days }) => {
    const points = history("1.82", null, days);
    page.market = marketWith({ hourly: points, daily: points, weekly: points }, null);
    await openCollateralTab();
    expect(headline()).toEqual(["Collateral (TSLAon)", "1.82"]);

    await press("Borrow");
    await press("USD");
    expect(headline()).toEqual(["Borrow (USD)", "$150.89"]);
    await press("Collateral");
    expect(headline()).toEqual(["Collateral (TSLAon)", "1.82"]);

    await press("Borrow");
    expect(headline()).toEqual(["Borrow (USD)", "$150.89"]);
  });
});
