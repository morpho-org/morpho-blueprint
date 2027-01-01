import { createElement } from "react";
import { parseEther, parseGwei } from "viem";
import { describe, expect, it, vi } from "vitest";
import { VaultSupplyForm } from "@/modules/vault/components/VaultSupplyForm/VaultSupplyForm";
import type { Vault } from "@/modules/vault/data/getVault";
import { setupRender } from "../helpers/renderApp";

const ACCOUNT = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const VAULT = "0xbeeff2C5bF38f90e3482a8b19F12E5a6D2FCa757";
const WARNING = "insufficient balance to cover future transaction fees";

const wallet = vi.hoisted(() => ({ eth: 0n, maxFeePerGas: 0n }));
vi.mock("wagmi", () => ({
  useAccount: () => ({ address: ACCOUNT }),
  usePublicClient: () => ({ chain: { nativeCurrency: { symbol: "ETH" } } }),
  useBalance: () => ({ data: { value: wallet.eth } }),
  useEstimateFeesPerGas: () => ({ data: { maxFeePerGas: wallet.maxFeePerGas } }),
}));
vi.mock("connectkit", () => ({ useModal: () => ({ setOpen: () => {} }) }));
vi.mock("@/actions", () => ({ UserFacingError: class extends Error {} }));
vi.mock("@/actions/erc4626/supply/erc4626SupplyAction", () => ({ erc4626SupplyAction: vi.fn() }));
vi.mock("@/modules/action-flow/components/VaultActionFlow", () => ({ VaultActionSimulationMetrics: () => null }));
// The real one animates through a custom element jsdom doesn't upgrade.
vi.mock("@/common/components/ui/number-flow", () => ({ default: ({ value }: { value: number }) => value }));

const vault = {
  __typename: "MorphoVaultV2",
  vaultAddress: VAULT,
  chain: { id: 1, name: "Ethereum", icon: null },
  asset: { address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", symbol: "WETH", decimals: 18, priceUsd: 2000 },
} as unknown as Vault;

const app = setupRender();

/** A wallet with 1 WETH and 2 ETH. The form keeps 0.001 ETH for gas, so it offers 2.999. */
async function open({ wrapping }: { wrapping: boolean }) {
  wallet.eth = parseEther("2");
  wallet.maxFeePerGas = parseGwei("1");
  vi.stubGlobal("fetch", async () =>
    Response.json({
      1: { [VAULT]: { assets: { raw: "0" }, walletAssetHolding: { balance: { raw: parseEther("1").toString() } } } },
    }),
  );
  await app.render(createElement(VaultSupplyForm, { vault, onSuccessfulActionSimulation: () => {} }));
  if (wrapping) await app.toggle();
}

describe("VaultSupplyForm low gas warning", () => {
  it.each([
    ["warns at Max", "2.999", true],
    ["warns 0.0009 below Max", "2.9981", true],
    ["doesn't warn 0.0011 below Max", "2.9979", false],
    ["doesn't warn when the wrapped ETH isn't needed", "1", false],
  ])("%s", async (_, amount, warns) => {
    await open({ wrapping: true });
    await app.type("Supply WETH", amount);

    expect(app.button("Review").disabled).toBe(false);
    expect(app.text()?.includes(WARNING)).toBe(warns);
  });

  it("doesn't warn without wrapping: the deposit leaves the ETH alone", async () => {
    await open({ wrapping: false });
    await app.type("Supply WETH", "1");

    expect(app.button("Review").disabled).toBe(false);
    expect(app.text()).not.toContain(WARNING);
  });
});
