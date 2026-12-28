import { parseUnits, zeroAddress } from "viem";
import { describe, expect } from "vitest";

import { erc4626WithdrawActionDirect } from "@/actions/erc4626/withdraw/erc4626WithdrawActionDirect";

import { test } from "../../../../config";
import { failureTestCases, runErc4626WithdrawTest, successTestCases } from "./shared";

describe("erc4626WithdrawActionDirect", () => {
  describe("happy path", () => {
    successTestCases.map((testCase) => {
      test(testCase.name, async ({ client }) => {
        await runErc4626WithdrawTest({
          client,
          ...testCase,
          withdrawActionFn: erc4626WithdrawActionDirect,
          expectedApprovalTargets: [], // Direct withdraw doesn't need any approvals (burning shares)
          // No need to check bundler/adapter balances for direct withdraw
        });
      });
    });
  });

  describe("sad path", () => {
    test("throws when vault address is zero", async ({ client }) => {
      await expect(
        erc4626WithdrawActionDirect({
          client,
          vaultAddress: zeroAddress,
          accountAddress: client.account.address,
          withdrawAmount: parseUnits("10", 6),
          unwrapNativeAssets: false,
        }),
      ).rejects.toThrow("Invalid input: Account and vault addresses must be distinct and non-zero.");
    });

    failureTestCases.map((testCase) => {
      test(testCase.name, async ({ client }) => {
        await expect(
          runErc4626WithdrawTest({
            client,
            ...testCase,
            withdrawActionFn: erc4626WithdrawActionDirect,
            expectedApprovalTargets: [],
          }),
        ).rejects.toThrow(testCase.expectedError);
      });
    });
  });
});
