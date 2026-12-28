import { isAddress } from "viem";

import { tryCatch } from "@/common/utils/tryCatch";
import { SUPPORTED_CHAIN_IDS } from "@/config";
import type { SupportedChainId } from "@/config/types";
import { getVaultWithdrawableAssets } from "@/modules/vault/data/getVaultWithdrawableAssets";
import { getVaultConfig } from "@/modules/vault/utils/getVaultConfig";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ chainId: string; vaultAddress: string }> },
) {
  const { chainId: rawChainId, vaultAddress } = await params;
  const chainId = Number(rawChainId) as SupportedChainId;
  const vault =
    SUPPORTED_CHAIN_IDS.includes(chainId) && isAddress(vaultAddress, { strict: false })
      ? getVaultConfig(chainId, vaultAddress)
      : undefined;
  if (!vault) {
    return Response.json({ error: "Unknown vault" }, { status: 404 });
  }

  const { data: withdrawableAssets } = await tryCatch(getVaultWithdrawableAssets(chainId, vault));
  if (withdrawableAssets == null) {
    return Response.json({ error: "Failed to read the vault's withdrawable assets" }, { status: 502 });
  }
  return Response.json({ withdrawableAssets });
}
