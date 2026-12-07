import type { VaultSummary } from "@/modules/vault/data/getVaultSummaries";

type CollateralAsset = { icon: string | null; name: string; symbol: string };

type VaultCollateral = {
  icon: string | null;
  name: string;
  symbol: string;
  supplyUsd: number;
  vaultSupplyShare: number;
};

export function extractVaultCollateral(vault: VaultSummary): Array<VaultCollateral> {
  switch (vault.__typename) {
    case "MorphoVault": {
      return vault.marketAllocations
        .filter(({ enabled, market }) => enabled && market.collateralAsset !== null)
        .map(({ market, position, vaultSupplyShare }) => ({
          icon: market.collateralAsset!.icon,
          name: market.collateralAsset!.name,
          symbol: market.collateralAsset!.symbol,
          supplyUsd: position.supplyAmount.usd ?? 0,
          vaultSupplyShare,
        }))
        .sort((a, b) => b.vaultSupplyShare - a.vaultSupplyShare);
    }
    case "MorphoVaultV2": {
      const allocationsBySymbol = new Map<string, VaultCollateral>();
      const vaultV2TotalAssetsUsd = vault.totalAssets?.usd ?? 0;
      const addCollateral = (collateralAsset: CollateralAsset, supplyUsd: number) => {
        const existing = allocationsBySymbol.get(collateralAsset.symbol);
        const totalSupplyUsd = (existing?.supplyUsd ?? 0) + supplyUsd;
        allocationsBySymbol.set(collateralAsset.symbol, {
          icon: collateralAsset.icon,
          name: collateralAsset.name,
          symbol: collateralAsset.symbol,
          supplyUsd: totalSupplyUsd,
          vaultSupplyShare: vaultV2TotalAssetsUsd > 0 ? totalSupplyUsd / vaultV2TotalAssetsUsd : 0,
        });
      };

      for (const adapter of vault.allocations) {
        if (adapter.__typename === "MarketV1Adapter") {
          for (const { allocation, market } of adapter.marketCaps) {
            if (market.collateralAsset) addCollateral(market.collateralAsset, allocation.usd ?? 0);
          }
          continue;
        }
        const morphoVault = adapter.vault;
        if (!morphoVault || morphoVault.__typename !== "MorphoVault") continue;

        const totalAllocation = Number(adapter.adapterCap?.allocation.formatted ?? 0);
        const vaultV1TotalAssets = Number(morphoVault.totalAssets?.formatted ?? 0);
        const allocationPercent = vaultV1TotalAssets > 0 ? totalAllocation / vaultV1TotalAssets : 0;

        for (const { market, position, enabled } of morphoVault.marketAllocations) {
          if (!enabled || !market.collateralAsset) continue;
          addCollateral(market.collateralAsset, (position.supplyAmount.usd ?? 0) * allocationPercent);
        }
      }

      return Array.from(allocationsBySymbol.values()).sort((a, b) => b.vaultSupplyShare - a.vaultSupplyShare);
    }
    default:
      return [];
  }
}
