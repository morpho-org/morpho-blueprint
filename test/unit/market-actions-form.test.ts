import { createElement } from "react";
import { formatUnits, maxUint256, parseUnits } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { marketRepayAndWithdrawCollateralAction } from "@/actions";
import MarketActions from "@/modules/market/components/MarketActions/MarketActions";
import type { MarketNonIdle } from "@/modules/market/data/getMarket";
import { setupRender } from "../helpers/renderApp";

const ACCOUNT = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const MARKET_ID = `0x${"aa".repeat(32)}`;

const screenSize = vi.hoisted(() => ({ isDesktop: true }));
vi.mock("@/common/providers/ResponsiveProvider", () => ({ useResponsiveContext: () => screenSize }));
vi.mock("wagmi", () => ({
  useAccount: () => ({ address: ACCOUNT }),
  usePublicClient: () => ({ chain: { nativeCurrency: { symbol: "ETH" } } }),
}));
vi.mock("connectkit", () => ({ useModal: () => ({ setOpen: () => {} }) }));
vi.mock("@/actions", () => ({
  marketRepayAndWithdrawCollateralAction: vi.fn(),
  marketSupplyCollateralAndBorrowAction: vi.fn(),
  UserFacingError: class extends Error {},
}));
vi.mock("@/modules/action-flow/components/ActionFlow", () => ({ ActionFlow: () => null }));
// The real one animates through a custom element jsdom doesn't upgrade.
vi.mock("@/common/components/ui/number-flow", async () => {
  const { createElement } = await import("react");
  const NumberFlow = ({ value }: { value?: number }) => createElement("data", { value }, value);
  return { default: NumberFlow, NumberFlowWithLoading: NumberFlow };
});

const usdc = (amount: string) => parseUnits(amount, 6);
const weth = (amount: string) => parseUnits(amount, 18);

// 1 WETH is worth 2,000 USDC, and a borrow can go up to 81% of it: 5 points under the LLTV.
const market = {
  marketId: MARKET_ID,
  isIdle: false,
  chain: { id: 1, name: "Ethereum", icon: null },
  collateralAsset: { symbol: "WETH", decimals: 18, priceUsd: 2000 },
  loanAsset: { symbol: "USDC", decimals: 6, priceUsd: 1 },
  collateralPriceInLoanAsset: { raw: parseUnits("2000", 36 + 6 - 18).toString() },
  lltv: { raw: parseUnits("0.86", 18).toString(), formatted: "0.86" },
  availableToBorrow: { raw: usdc("1000000").toString() },
  publicAllocatorVaultAddresses: [],
} as unknown as MarketNonIdle;

const app = setupRender();

beforeEach(() => {
  screenSize.isDesktop = true;
  // The tests stop at what the form asks for.
  vi.mocked(marketRepayAndWithdrawCollateralAction).mockRejectedValue(new Error("not simulated"));
});

/** Opens the market's action card for a wallet with this position, as the app's own route answers it. */
async function open({ collateral = 0n, debt = 0n, walletUsdc = 0n, walletWeth = 0n }) {
  const amount = (raw: bigint) => ({ raw: raw.toString() });
  const ltv = collateral > 0n ? (debt * 10n ** 30n) / (collateral * 2000n) : 0n;
  const position = {
    collateralAmount: amount(collateral),
    borrowAmount: amount(debt),
    ltv: { raw: ltv.toString(), formatted: formatUnits(ltv, 18) },
    walletLoanAssetHolding: { balance: amount(walletUsdc) },
    walletCollateralAssetHolding: { balance: amount(walletWeth) },
  };
  vi.stubGlobal("fetch", async (url: string) =>
    url === `/api/account/${ACCOUNT}/market-positions`
      ? Response.json({ 1: { [MARKET_ID]: position } })
      : new Response("no", { status: 500 }),
  );
  await app.render(createElement(MarketActions, { market }));
}

const submitted = () => vi.mocked(marketRepayAndWithdrawCollateralAction).mock.calls.at(-1)?.[0];

describe.each(["desktop", "mobile"])("Repay on %s", (screen) => {
  beforeEach(() => {
    screenSize.isDesktop = screen === "desktop";
  });

  it.each([
    ["a debt and collateral", { collateral: weth("1"), debt: usdc("1000") }, true],
    ["collateral left but no debt", { collateral: weth("1") }, true],
    ["a debt but no collateral", { debt: usdc("1000") }, true],
    ["no position", { walletWeth: weth("1"), walletUsdc: usdc("1000") }, false],
  ])("for a wallet with %s", async (_, position, enabled) => {
    await open(position);

    expect(app.button("Repay").disabled).toBe(!enabled);
  });
});

describe("Repay form", () => {
  it("lets a wallet without debt withdraw all its collateral", async () => {
    await open({ collateral: weth("1") });
    await app.click("Repay");
    await app.max("Withdraw WETH");
    expect(app.figures("Collateral (WETH)")).toEqual([1, 0]);

    await app.click("Review");
    expect(submitted()).toMatchObject({ repayAmount: 0n, withdrawCollateralAmount: maxUint256 });
  });

  it("makes Max repay the wallet's balance, not the whole debt, when the balance is smaller", async () => {
    await open({ collateral: weth("1"), debt: usdc("1000"), walletUsdc: usdc("400") });
    await app.click("Repay");
    await app.max("Repay USDC");
    expect(app.figures("Loan (USDC)")).toEqual([1000, 600]);

    await app.click("Review");
    expect(submitted()).toMatchObject({ repayAmount: usdc("400") });
  });

  // The whole debt goes out as maxUint256, so interest accrued meanwhile is repaid too.
  it.each(["1000", "1500"])("makes Max repay the whole debt of 1000 with %s in the wallet", async (walletUsdc) => {
    await open({ collateral: weth("1"), debt: usdc("1000"), walletUsdc: usdc(walletUsdc) });
    await app.click("Repay");
    await app.max("Repay USDC");
    expect(app.figures("Loan (USDC)")).toEqual([1000, 0]);

    await app.click("Review");
    expect(submitted()).toMatchObject({ repayAmount: maxUint256 });
  });

  it("repays the typed amount after Max", async () => {
    await open({ collateral: weth("1"), debt: usdc("1000"), walletUsdc: usdc("1500") });
    await app.click("Repay");
    await app.max("Repay USDC");
    await app.type("Repay USDC", "250");
    expect(app.figures("Loan (USDC)")).toEqual([1000, 750]);

    await app.click("Review");
    expect(submitted()).toMatchObject({ repayAmount: usdc("250") });
  });
});

describe("LTV and available to borrow preview", () => {
  const position = { collateral: weth("1"), debt: usdc("1000"), walletUsdc: usdc("1000"), walletWeth: weth("1") };

  it.each([
    ["Borrow", "Add WETH", "0.25", 0.4, 1025],
    ["Borrow", "Borrow USDC", "500", 0.75, 120],
    ["Repay", "Repay USDC", "500", 0.25, 1120],
    ["Repay", "Withdraw WETH", "0.2", 0.625, 296],
  ])("on %s, %s %s moves them from 0.5 and 620 to %d and %d", async (tab, input, amount, ltv, available) => {
    await open(position);
    await app.click(tab);
    await app.type(input, amount);

    expect(app.figures("LTV / LLTV")).toEqual([0.5, ltv]);
    expect(app.figures("Available to borrow")).toEqual([620, available]);
  });
});
