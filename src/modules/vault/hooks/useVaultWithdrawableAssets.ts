"use client";
import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { fetchJsonResponse } from "@/common/utils/fetch";
import type { SupportedChainId } from "@/config/types";

const REFETCH_INTERVAL_MS = 15_000;

/**
 * The most the vault can pay out right now, in raw asset units, kept live while mounted. `undefined` when
 * unknown, including after a failed refresh: an outdated figure could refuse a withdrawal that would work.
 */
export function useVaultWithdrawableAssets(chainId: SupportedChainId, vaultAddress: Address): bigint | undefined {
  const { data, isError } = useQuery({
    queryKey: ["vault-withdrawable-assets", chainId, vaultAddress],
    queryFn: async () =>
      fetchJsonResponse<{ withdrawableAssets: string }>(`/api/vault/${chainId}/${vaultAddress}/withdrawable-assets`, {
        suppressFailureEvent: true,
      }),
    staleTime: 0,
    gcTime: 0, // A reopened form starts without a figure, not with its last one
    refetchInterval: REFETCH_INTERVAL_MS,
  });
  return data && !isError ? BigInt(data.withdrawableAssets) : undefined;
}
