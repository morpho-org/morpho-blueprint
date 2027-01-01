import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { BorrowSummaryMetrics } from "@/modules/market/components/BorrowSummaryMetrics";
import type { MarketSummary } from "@/modules/market/data/getMarketSummaries";
import { setupRender } from "../helpers/renderApp";

const ACCOUNT = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

vi.mock("wagmi", () => ({ useAccount: () => ({ address: ACCOUNT, isConnected: true }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
// The real one animates through a custom element jsdom doesn't upgrade.
vi.mock("@/common/components/ui/number-flow", async () => {
  const { createElement } = await import("react");
  return { NumberFlowWithLoading: ({ value }: { value?: number }) => createElement("data", { value }, value) };
});

const marketId = (index: number) => `0x${String(index).repeat(64)}`;
const app = setupRender();

/** The Borrow page's summary for a wallet with one loan per entry. */
async function open(loans: { borrowed: number; collateral: number; rate: number }[]) {
  const summaries = loans.map(({ rate }, index) => ({
    marketId: marketId(index),
    chain: { id: 1, name: "Ethereum" },
    collateralAsset: { symbol: "WETH" },
    loanAsset: { symbol: "USDC" },
    totalBorrowed: { usd: 1_000_000 },
    // The app shows the 1-day rate, rewards included.
    borrowApy6h: { total: 0.5 },
    borrowApy1d: { base: 0.6, total: rate },
    borrowApy7d: { total: 0.7 },
    borrowApy30d: { total: 0.8 },
  }));
  const positions = loans.map(({ borrowed, collateral }, index) => [
    marketId(index),
    { borrowAmount: { raw: "1", usd: borrowed }, collateralAmount: { raw: "1", usd: collateral } },
  ]);
  vi.stubGlobal("fetch", async () => Response.json({ 1: Object.fromEntries(positions) }));
  await app.render(createElement(BorrowSummaryMetrics, { marketSummaries: summaries as unknown as MarketSummary[] }));
}

describe("Your borrow rate", () => {
  it("weighs each loan's rate by what is borrowed, not by its collateral", async () => {
    await open([
      { borrowed: 3000, collateral: 4000, rate: 0.04 },
      { borrowed: 1000, collateral: 20_000, rate: 0.08 },
    ]);

    expect(app.figures("Your borrows")).toEqual([4000]);
    expect(app.figures("Your borrow rate (1d)")).toEqual([expect.closeTo(0.05, 10)]);
  });

  it("is the loan's own rate with a single loan, whatever other markets hold", async () => {
    await open([
      { borrowed: 1000, collateral: 5000, rate: 0.06 },
      { borrowed: 0, collateral: 9000, rate: 0.2 },
      { borrowed: 0, collateral: 0, rate: 0.3 },
    ]);

    expect(app.figures("Your borrow rate (1d)")).toEqual([expect.closeTo(0.06, 10)]);
  });

  it("is 0 without a loan", async () => {
    await open([{ borrowed: 0, collateral: 9000, rate: 0.2 }]);

    expect(app.figures("Your borrow rate (1d)")).toEqual([0]);
  });
});
