import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { maxUint256 } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { erc4626WithdrawAction } from "@/actions/erc4626/withdraw/erc4626WithdrawAction";
import { VaultWithdrawForm } from "@/modules/vault/components/VaultWithdrawForm/VaultWithdrawForm";
import type { Vault } from "@/modules/vault/data/getVault";

const VAULT = "0xbeeff2C5bF38f90e3482a8b19F12E5a6D2FCa757";
const ACCOUNT = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const ROUTE = `/api/vault/1/${VAULT}/withdrawable-assets`;
const EXCEEDS_LIQUIDITY = "Amount exceeds available liquidity.";
const USDC = 1_000_000n;

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: ACCOUNT }),
  usePublicClient: () => ({ chain: { nativeCurrency: { symbol: "ETH" } } }),
}));
vi.mock("connectkit", () => ({ useModal: () => ({ setOpen: () => {} }) }));
vi.mock("@/actions/erc4626/withdraw/erc4626WithdrawAction", () => ({ erc4626WithdrawAction: vi.fn() }));
vi.mock("@/modules/action-flow/components/VaultActionFlow", () => ({ VaultActionSimulationMetrics: () => null }));
vi.mock("@/modules/vault/components/VaultSupplyForm/utils", () => ({
  isVaultUnderlyingAssetWrappedNativeAsset: () => false,
}));
// The real one animates through a custom element jsdom doesn't upgrade.
vi.mock("@/common/components/ui/number-flow", () => ({ default: ({ value }: { value: number }) => value }));
vi.mock("@/common/utils/trackEvent", () => ({ trackEvent: vi.fn() }));

const vault = {
  __typename: "MorphoVaultV2",
  vaultAddress: VAULT,
  chain: { id: 1, name: "Ethereum", icon: null },
  asset: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC", decimals: 6, priceUsd: 1 },
} as unknown as Vault;

/** What the app's own routes answer; `null` liquidity is a failing route, a pending one a slow route. */
let api: { position: bigint; liquidity: bigint | null | Promise<bigint> };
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
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === `/api/account/${ACCOUNT}/vault-positions`) {
      return Response.json({ 1: { [VAULT]: { assets: { raw: api.position.toString() } } } });
    }
    if (url === ROUTE && api.liquidity !== null) {
      return Response.json({ withdrawableAssets: (await api.liquidity).toString() });
    }
    return new Response("no", { status: 500 });
  });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function renderForm(position: bigint, liquidity: bigint | null) {
  api = { position, liquidity };
  const client = new QueryClient({
    defaultOptions: { queries: { refetchInterval: 300_000, staleTime: 300_000, retry: false } },
  });
  const form = createElement(VaultWithdrawForm, { vault, onSuccessfulActionSimulation: () => {} });
  const show = (open: boolean) =>
    act(async () => root.render(createElement(QueryClientProvider, { client }, open ? form : null)));
  await show(true);
  // Both reads, the liquidity's retry included, have settled.
  await wait(2_000);
  return { close: () => show(false), reopen: () => show(true) };
}

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

const button = (name: string) =>
  [...container.querySelectorAll("button")].find((element) => element.textContent === name) as HTMLButtonElement;

async function type(amount: string) {
  const input = container.querySelector("input") as HTMLInputElement;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, amount);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await wait(1_000);
}

async function click(name: string) {
  await act(async () => button(name).click());
  await wait(1_000);
}

const submittedAmount = () => vi.mocked(erc4626WithdrawAction).mock.calls.at(-1)?.[0].withdrawAmount;

describe("VaultWithdrawForm available liquidity", () => {
  it("refuses an amount above it", async () => {
    await renderForm(100n * USDC, 40n * USDC);
    await type("40.000001");

    expect(container.textContent).toContain(EXCEEDS_LIQUIDITY);
    expect(button("Review").disabled).toBe(true);
  });

  it("accepts exactly all of it", async () => {
    await renderForm(100n * USDC, 40n * USDC);
    await type("40");
    await click("Review");

    expect(container.textContent).not.toContain(EXCEEDS_LIQUIDITY);
    expect(submittedAmount()).toBe(40n * USDC);
  });

  it("makes Max withdraw what is available, not every share, when the position is larger", async () => {
    await renderForm(100n * USDC, 40n * USDC);
    await click("Max");
    await click("Review");

    expect(submittedAmount()).toBe(40n * USDC);
  });

  it.each([100n, 101n])("keeps Max a full withdrawal of 100 when %d are available", async (liquidity) => {
    await renderForm(100n * USDC, liquidity * USDC);
    await click("Max");
    await click("Review");

    expect(submittedAmount()).toBe(maxUint256);
  });

  it("stops redeeming every share when the position outgrows it after Max", async () => {
    await renderForm(100n * USDC, 100n * USDC);
    await click("Max");
    api.position = 100n * USDC + 1n;
    await wait(300_000);
    await click("Review");

    expect(submittedAmount()).toBe(100n * USDC);
  });

  it("keeps a partial Max at its amount when the liquidity then covers the position", async () => {
    await renderForm(100n * USDC, 40n * USDC);
    await click("Max");
    api.liquidity = 200n * USDC;
    await wait(20_000);
    await click("Review");

    expect(submittedAmount()).toBe(40n * USDC);
  });

  it("refuses everything when nothing is available", async () => {
    await renderForm(100n * USDC, 0n);
    expect(button("Max").disabled).toBe(true);
    await type("0.000001");

    expect(container.textContent).toContain(EXCEEDS_LIQUIDITY);
  });

  it("compares raw units, beyond what a number can hold", async () => {
    await renderForm(2n ** 60n, 2n ** 53n + 1n);
    await type("9007199254.740994");
    expect(container.textContent).toContain(EXCEEDS_LIQUIDITY);

    await type("9007199254.740993");
    await click("Review");
    expect(submittedAmount()).toBe(2n ** 53n + 1n);
  });

  it("doesn't apply the limit of an earlier visit while it reads the new one", async () => {
    const { close, reopen } = await renderForm(100n * USDC, 40n * USDC);
    await close();
    await wait(60_000);
    api.liquidity = new Promise<bigint>(() => {});
    await reopen();
    await type("50");

    expect(container.textContent).not.toContain(EXCEEDS_LIQUIDITY);
    expect(button("Review").disabled).toBe(false);
  });

  it("follows the liquidity while the form is open", async () => {
    await renderForm(100n * USDC, 40n * USDC);
    await type("50");
    expect(container.textContent).toContain(EXCEEDS_LIQUIDITY);

    api.liquidity = 60n * USDC;
    await wait(20_000);
    expect(container.textContent).not.toContain(EXCEEDS_LIQUIDITY);
    expect(button("Review").disabled).toBe(false);

    api.liquidity = 45n * USDC;
    await wait(20_000);
    expect(container.textContent).toContain(EXCEEDS_LIQUIDITY);
  });

  it("refuses a Max that no longer fits, then takes a smaller amount", async () => {
    await renderForm(100n * USDC, 100n * USDC);
    await click("Max");
    api.liquidity = 40n * USDC;
    await wait(20_000);
    expect(container.textContent).toContain(EXCEEDS_LIQUIDITY);

    await type("30");
    expect(container.textContent).not.toContain(EXCEEDS_LIQUIDITY);
    await click("Review");
    expect(submittedAmount()).toBe(30n * USDC);
  });

  it("sets no limit when the liquidity can't be read", async () => {
    await renderForm(100n * USDC, null);
    await type("50");
    await click("Review");

    expect(submittedAmount()).toBe(50n * USDC);
  });

  it("drops the last known limit once a refresh fails", async () => {
    await renderForm(100n * USDC, 40n * USDC);
    await type("50");
    expect(container.textContent).toContain(EXCEEDS_LIQUIDITY);

    api.liquidity = null;
    await wait(20_000);
    expect(container.textContent).not.toContain(EXCEEDS_LIQUIDITY);
    expect(button("Review").disabled).toBe(false);
  });

  it("names the position first when an amount exceeds both", async () => {
    await renderForm(100n * USDC, 40n * USDC);
    await type("101");

    expect(container.textContent).toContain("Amount exceeds position.");
  });
});
