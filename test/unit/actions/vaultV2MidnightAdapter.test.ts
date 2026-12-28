import { type MarketId, MathLib } from "@morpho-org/blue-sdk";
import { fetchAccrualVaultV2, fetchMarket } from "@morpho-org/blue-sdk-viem";
import type { AnvilTestClient } from "@morpho-org/test";
import { createViemTest } from "@morpho-org/test/vitest";
import { type Address, type Chain, createPublicClient, erc20Abi, erc4626Abi, http, maxUint256, parseUnits } from "viem";
import { readContract } from "viem/actions";
import { base, mainnet } from "viem/chains";
import { describe, expect } from "vitest";

import { erc4626SupplyAction, erc4626WithdrawAction, marketSupplyCollateralAndBorrowAction } from "@/actions";

import { executeAction } from "../../helpers/executeAction";
import { createMarketPosition, createVaultPosition, getVaultPositionAccountingSnapshot } from "../../helpers/morpho";

/**
 * Both configured vaults V2 hold a Midnight adapter at these blocks. An SDK that doesn't know the adapter
 * can't read the vault, so no deposit, withdrawal or borrow that reallocates from the vault can be built.
 */
const mainnetTest = createViemTest(mainnet, {
  forkUrl: process.env.MAINNET_RPC_URL_1!,
  forkBlockNumber: 26728300n,
});
const baseTest = createViemTest(base as Chain, {
  // CI has no Base RPC secret. The public endpoint serves this block's state.
  forkUrl: process.env.BASE_RPC_URL_1 || base.rpcUrls.default.http[0],
  forkBlockNumber: 76321800n,
});

const STEAKHOUSE_HIGH_YIELD_USDC = "0xbeeff2C5bF38f90e3482a8b19F12E5a6D2FCa757";
const GAUNTLET_USDC_FRONTIER = "0x1deEfABEe758AAbdC29a542B24ca3b75aFD56765";

const TEN_USDC = parseUnits("10", 6);
const HUNDRED_USDC = parseUnits("100", 6);

/** Fills Anvil's fork cache first: on a cold one, the SDK's one-call vault read outlasts the fixture client's 30 s timeout. */
async function warmVault(client: AnvilTestClient, vaultAddress: Address) {
  const coldClient = createPublicClient({
    chain: client.chain,
    transport: http(client.transport.url, { timeout: 90_000, retryCount: 0 }),
  });
  // Only warms: if the vault can't be read, the action under test reports it.
  await fetchAccrualVaultV2(vaultAddress, coldClient).catch(() => undefined);
}

async function runSupplyTest(client: AnvilTestClient, vaultAddress: Address) {
  await warmVault(client, vaultAddress);
  const asset = await readContract(client, { address: vaultAddress, abi: erc4626Abi, functionName: "asset" });
  await client.deal({ erc20: asset, amount: HUNDRED_USDC });

  const action = await erc4626SupplyAction({
    client,
    vaultAddress,
    accountAddress: client.account.address,
    supplyAmount: TEN_USDC,
    allowNativeAssetWrapping: false,
  });
  await executeAction(client, action);

  const after = await getVaultPositionAccountingSnapshot(client, vaultAddress);
  expect(after.walletUnderlyingAssetBalance).toBe(HUNDRED_USDC - TEN_USDC);
  expect(after.positionAssets).toBeGreaterThanOrEqual(TEN_USDC - 1n);
  expect(after.positionAssets).toBeLessThanOrEqual(TEN_USDC + 1n);
}

async function runWithdrawTest(client: AnvilTestClient, vaultAddress: Address, withdrawAmount: bigint) {
  await warmVault(client, vaultAddress);
  await createVaultPosition(client, vaultAddress, HUNDRED_USDC);
  const before = await getVaultPositionAccountingSnapshot(client, vaultAddress);

  const action = await erc4626WithdrawAction({
    client,
    vaultAddress,
    accountAddress: client.account.address,
    withdrawAmount,
    unwrapNativeAssets: false,
  });
  await executeAction(client, action);

  const after = await getVaultPositionAccountingSnapshot(client, vaultAddress);
  return { before, after, received: after.walletUnderlyingAssetBalance - before.walletUnderlyingAssetBalance };
}

async function runPartialWithdrawTest(client: AnvilTestClient, vaultAddress: Address) {
  const { after, received } = await runWithdrawTest(client, vaultAddress, TEN_USDC);
  expect(received).toBe(TEN_USDC);
  expect(after.positionAssets).toBeGreaterThanOrEqual(HUNDRED_USDC - TEN_USDC - 2n);
}

async function runMaxWithdrawTest(client: AnvilTestClient, vaultAddress: Address) {
  const { before, after, received } = await runWithdrawTest(client, vaultAddress, maxUint256);
  expect(after.positionShares).toBe(0n);
  expect(received).toBeGreaterThanOrEqual(before.positionAssets);
}

describe("Steakhouse High Yield USDC (Ethereum)", () => {
  mainnetTest("supplies", async ({ client }) => runSupplyTest(client, STEAKHOUSE_HIGH_YIELD_USDC));
  mainnetTest("withdraws part", async ({ client }) => runPartialWithdrawTest(client, STEAKHOUSE_HIGH_YIELD_USDC));
  mainnetTest("withdraws all", async ({ client }) => runMaxWithdrawTest(client, STEAKHOUSE_HIGH_YIELD_USDC));

  mainnetTest("funds a borrow above the market's own liquidity", async ({ client }) => {
    await warmVault(client, STEAKHOUSE_HIGH_YIELD_USDC);
    const marketId = "0x755f954513d31d5f24aaf3d0cdc5e913a28383f8ea8ff85be9ffffa7371fb64d" as MarketId;
    const market = await fetchMarket(marketId, client);
    const borrowAmount = market.liquidity + parseUnits("1000", 6);
    await createMarketPosition(client, marketId, MathLib.mulDivUp(borrowAmount * 4n, 10n ** 36n, market.price!), 0n);

    const action = await marketSupplyCollateralAndBorrowAction({
      publicClient: client,
      marketId,
      allocatingVaultAddresses: [STEAKHOUSE_HIGH_YIELD_USDC],
      accountAddress: client.account.address,
      collateralAmount: 0n,
      borrowAmount,
    });
    await executeAction(client, action);

    const borrowed = await readContract(client, {
      address: market.params.loanToken,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [client.account.address],
    });
    expect(borrowed).toBe(borrowAmount);
  });
});

describe("Gauntlet USDC Frontier (Base)", () => {
  baseTest("supplies", async ({ client }) => runSupplyTest(client, GAUNTLET_USDC_FRONTIER));
  baseTest("withdraws part", async ({ client }) => runPartialWithdrawTest(client, GAUNTLET_USDC_FRONTIER));
  baseTest("withdraws all", async ({ client }) => runMaxWithdrawTest(client, GAUNTLET_USDC_FRONTIER));
});
