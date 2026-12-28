import { z } from "zod";
import { createOnchainAmountSchema } from "@/common/utils/schemas";

export function createVaultWithdrawFormSchema(
  decimals: number,
  accountPositionBalance?: bigint,
  withdrawableAssets?: bigint,
) {
  return z.object({
    withdrawAmount: createOnchainAmountSchema({
      decimals,
      max: accountPositionBalance,
      maxErrorMessage: "Amount exceeds position.",
    }).refine((amount) => withdrawableAssets === undefined || amount <= withdrawableAssets, {
      message: "Amount exceeds available liquidity.",
    }),
    isMaxWithdraw: z.boolean(),
    unwrapNativeAssets: z.boolean(),
  });
}

export type VaultWithdrawFormSchemaInput = z.input<ReturnType<typeof createVaultWithdrawFormSchema>>;
export type VaultWithdrawFormSchemaOutput = z.output<ReturnType<typeof createVaultWithdrawFormSchema>>;
