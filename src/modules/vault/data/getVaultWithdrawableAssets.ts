import "server-only";

import { fetchMorphoRestResource, restSelector } from "@/common/utils/fetchMorphoRest";
import type { SupportedChainId, VaultConfig } from "@/config/types";
import { Erc4626VaultProtocol } from "@/config/vault-protocol";

const ROUTE_PREFIX = {
  [Erc4626VaultProtocol.MorphoV2]: "/v1/vaults-v2",
  [Erc4626VaultProtocol.MorphoV1]: "/v0/vaults-v1",
} as const;

/**
 * The most the vault can pay out right now, in raw asset units: a larger withdrawal reverts. Read from
 * Core REST on every call. `null` when REST does not know the vault.
 */
export async function getVaultWithdrawableAssets(
  chainId: SupportedChainId,
  { address, protocol }: VaultConfig,
): Promise<string | null> {
  const state = await fetchMorphoRestResource<{ data: { withdrawable_assets: string } }>(
    `${ROUTE_PREFIX[protocol]}/${restSelector(chainId, address)}/state`,
    undefined,
    // Without the figure the withdraw form sets no limit.
    { quiet: true },
  );
  return state?.data.withdrawable_assets ?? null;
}
