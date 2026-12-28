import { parseUnits } from "viem";
import { describe, expect, it } from "vitest";
import { APP_CONFIG } from "@/config";
import { createMarketRepayAndWithdrawCollateralFormSchema } from "@/modules/market/components/MarketRepayAndWithdrawCollateralForm/schema";
import { createMarketSupplyCollateralAndBorrowFormSchema } from "@/modules/market/components/MarketSupplyCollateralAndBorrowForm/schema";
import type { MarketNonIdle } from "@/modules/market/data/getMarket";
import type { MarketPosition } from "@/modules/market/data/getMarketPositions";

/**
 * Security tests for market form validation schemas
 * Focus: Business logic validation, position health checks
 */

// 2,000 USDC per WETH, at the oracle scale of 36 + loan decimals - collateral decimals.
const COLLATERAL_PRICE = parseUnits("2000", 36 + 6 - 18);

// The forms keep a safety margin below the LLTV: this LLTV makes their limit exactly 80%, so 1 WETH backs 1,600 USDC.
const LLTV_FOR_80_PERCENT_LIMIT = parseUnits("0.8", 18) + APP_CONFIG.actionParameters.maxBorrowLtvMarginWad;

describe("Market Form Schema Tests", () => {
  describe("MarketSupplyCollateralAndBorrowFormSchema - Critical Health Checks", () => {
    it("should prevent borrowing more than collateral allows", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: parseUnits("0.8", 18),
      });

      const schema = createMarketSupplyCollateralAndBorrowFormSchema(market);

      const result = schema.safeParse({
        supplyCollateralAmount: "1",
        isMaxSupplyCollateral: false,
        borrowAmount: "2000",
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((i) => i.message === "Causes unhealthy position.")).toBe(true);
      }
    });

    it("blocks a borrow above the available liquidity and allows one at it", () => {
      // 10 WETH at 2,000 allows ~16,000 USDC healthy: liquidity is the binding limit.
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: parseUnits("0.8", 18),
        availableToBorrow: parseUnits("1000", 6),
      });
      const schema = createMarketSupplyCollateralAndBorrowFormSchema(market);

      const above = schema.safeParse({
        supplyCollateralAmount: "10",
        isMaxSupplyCollateral: false,
        borrowAmount: "1000.000001",
      });
      expect(above.success).toBe(false);
      if (!above.success) {
        expect(above.error.issues.map((i) => i.message)).toEqual(["Amount exceeds available liquidity."]);
      }

      const at = schema.safeParse({ supplyCollateralAmount: "10", isMaxSupplyCollateral: false, borrowAmount: "1000" });
      expect(at.success).toBe(true);
    });

    it("should require at least one amount (can't both be zero)", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: parseUnits("0.8", 18),
      });

      const schema = createMarketSupplyCollateralAndBorrowFormSchema(market);

      const result = schema.safeParse({
        supplyCollateralAmount: "0",
        isMaxSupplyCollateral: false,
        borrowAmount: "0",
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((i) => i.message === "One amount is required.")).toBe(true);
      }
    });

    it("should allow supplying collateral without borrowing", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: parseUnits("0.8", 18),
      });

      const schema = createMarketSupplyCollateralAndBorrowFormSchema(market);

      const result = schema.parse({
        supplyCollateralAmount: "1",
        isMaxSupplyCollateral: false,
        borrowAmount: "0",
      });

      expect(result.supplyCollateralAmount).toBe(parseUnits("1", 18));
      expect(result.borrowAmount).toBe(0n);
    });

    it("should enforce wallet balance limits", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: parseUnits("0.8", 18),
      });

      const position = createMockPosition({
        walletBalance: parseUnits("5", 18),
        borrowed: 0n,
      });

      const schema = createMarketSupplyCollateralAndBorrowFormSchema(market, position);

      expect(() =>
        schema.parse({
          supplyCollateralAmount: "10",
          isMaxSupplyCollateral: false,
          borrowAmount: "0",
        }),
      ).toThrow("Amount exceeds wallet balance");
    });

    it("should account for existing borrow when checking health", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: parseUnits("0.8", 18),
      });

      const position = createMockPosition({
        walletBalance: parseUnits("10", 18),
        borrowed: parseUnits("1000", 6),
      });

      const schema = createMarketSupplyCollateralAndBorrowFormSchema(market, position);

      const result = schema.safeParse({
        supplyCollateralAmount: "1",
        isMaxSupplyCollateral: false,
        borrowAmount: "1000",
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((i) => i.message === "Causes unhealthy position.")).toBe(true);
      }
    });

    it("allows a borrow at the health limit and blocks one just above it", () => {
      const market = createMockMarket({ collateralPrice: COLLATERAL_PRICE, lltv: LLTV_FOR_80_PERCENT_LIMIT });
      const schema = createMarketSupplyCollateralAndBorrowFormSchema(market);
      const input = { supplyCollateralAmount: "1", isMaxSupplyCollateral: false };

      expect(issueMessages(schema.safeParse({ ...input, borrowAmount: "1600" }))).toEqual([]);
      expect(issueMessages(schema.safeParse({ ...input, borrowAmount: "1600.000001" }))).toEqual([
        "Causes unhealthy position.",
      ]);
    });

    it("counts existing debt and collateral at the health limit", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: LLTV_FOR_80_PERCENT_LIMIT,
        availableToBorrow: parseUnits("1400.000001", 6), // Existing debt must not count against liquidity.
      });
      const position = createMockPositionWithCollateral({
        walletLoanBalance: 0n,
        walletCollateralBalance: parseUnits("10", 18),
        positionCollateral: parseUnits("1", 18),
        positionBorrowed: parseUnits("1000", 6),
      });
      const schema = createMarketSupplyCollateralAndBorrowFormSchema(market, position);
      const withSupply = { supplyCollateralAmount: "0.5", isMaxSupplyCollateral: false };
      const withoutSupply = { supplyCollateralAmount: "0", isMaxSupplyCollateral: false };

      expect(issueMessages(schema.safeParse({ ...withSupply, borrowAmount: "1400" }))).toEqual([]);
      expect(issueMessages(schema.safeParse({ ...withSupply, borrowAmount: "1400.000001" }))).toEqual([
        "Causes unhealthy position.",
      ]);
      expect(issueMessages(schema.safeParse({ ...withoutSupply, borrowAmount: "600" }))).toEqual([]);
      expect(issueMessages(schema.safeParse({ ...withoutSupply, borrowAmount: "600.000001" }))).toEqual([
        "Causes unhealthy position.",
      ]);
    });

    it("should handle zero LLTV safely", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: 0n,
      });

      const schema = createMarketSupplyCollateralAndBorrowFormSchema(market);

      const result = schema.safeParse({
        supplyCollateralAmount: "1",
        isMaxSupplyCollateral: false,
        borrowAmount: "100",
      });

      expect(result.success).toBe(false);
    });

    it("should handle zero price (oracle failure) safely", () => {
      const market = createMockMarket({
        collateralPrice: 0n,
        lltv: parseUnits("0.8", 18),
      });

      const schema = createMarketSupplyCollateralAndBorrowFormSchema(market);

      const result = schema.safeParse({
        supplyCollateralAmount: "1",
        isMaxSupplyCollateral: false,
        borrowAmount: "100",
      });

      expect(result.success).toBe(false);
    });
  });

  describe("MarketRepayAndWithdrawCollateralFormSchema - Health Validation", () => {
    it("should prevent withdrawing collateral that causes unhealthy position", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: parseUnits("0.8", 18),
      });

      const position = createMockPositionWithCollateral({
        walletLoanBalance: parseUnits("10000", 6),
        walletCollateralBalance: parseUnits("10", 18),
        positionCollateral: parseUnits("2", 18),
        positionBorrowed: parseUnits("2000", 6),
      });

      const schema = createMarketRepayAndWithdrawCollateralFormSchema(market, position);

      const result = schema.safeParse({
        repayAmount: "0",
        isMaxRepay: false,
        withdrawCollateralAmount: "1.5",
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((i) => i.message === "Causes unhealthy position.")).toBe(true);
      }
    });

    it("allows a withdrawal down to the health limit and blocks one just below it", () => {
      const market = createMockMarket({ collateralPrice: COLLATERAL_PRICE, lltv: LLTV_FOR_80_PERCENT_LIMIT });
      const position = createMockPositionWithCollateral({
        walletLoanBalance: 0n,
        walletCollateralBalance: 0n,
        positionCollateral: parseUnits("2", 18),
        positionBorrowed: parseUnits("800", 6),
      });
      const schema = createMarketRepayAndWithdrawCollateralFormSchema(market, position);
      const input = { repayAmount: "0", isMaxRepay: false };

      expect(issueMessages(schema.safeParse({ ...input, withdrawCollateralAmount: "1.5" }))).toEqual([]);
      expect(issueMessages(schema.safeParse({ ...input, withdrawCollateralAmount: "1.500000000000000001" }))).toEqual([
        "Causes unhealthy position.",
      ]);
    });

    it("allows a repayment that restores health and blocks one just short of it", () => {
      const market = createMockMarket({ collateralPrice: COLLATERAL_PRICE, lltv: LLTV_FOR_80_PERCENT_LIMIT });
      const position = createMockPositionWithCollateral({
        walletLoanBalance: parseUnits("10000", 6),
        walletCollateralBalance: 0n,
        positionCollateral: parseUnits("1", 18),
        positionBorrowed: parseUnits("2000", 6),
      });
      const schema = createMarketRepayAndWithdrawCollateralFormSchema(market, position);
      const input = { isMaxRepay: false, withdrawCollateralAmount: "0" };

      expect(issueMessages(schema.safeParse({ ...input, repayAmount: "400" }))).toEqual([]);
      expect(issueMessages(schema.safeParse({ ...input, repayAmount: "399.999999" }))).toEqual([
        "Causes unhealthy position.",
      ]);
    });

    it("counts a repayment and a withdrawal together, and caps both at the position", () => {
      const market = createMockMarket({ collateralPrice: COLLATERAL_PRICE, lltv: LLTV_FOR_80_PERCENT_LIMIT });
      const position = createMockPositionWithCollateral({
        walletLoanBalance: parseUnits("10000", 6),
        walletCollateralBalance: 0n,
        positionCollateral: parseUnits("2", 18),
        positionBorrowed: parseUnits("1200", 6),
      });
      const schema = createMarketRepayAndWithdrawCollateralFormSchema(market, position);
      const messages = (repayAmount: string, withdrawCollateralAmount: string) =>
        issueMessages(schema.safeParse({ repayAmount, isMaxRepay: false, withdrawCollateralAmount }));

      expect(messages("400", "1.5")).toEqual([]);
      expect(messages("400", "1.500000000000000001")).toEqual(["Causes unhealthy position."]);

      expect(messages("1200", "2")).toEqual([]);
      expect(messages("1200.000001", "0")).toEqual(["Exceeds position."]);
      expect(messages("1200", "2.000000000000000001")).toEqual(["Exceeds collateral balance."]);
    });

    it("should require at least one amount", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: parseUnits("0.8", 18),
      });

      const schema = createMarketRepayAndWithdrawCollateralFormSchema(market);

      const result = schema.safeParse({
        repayAmount: "0",
        isMaxRepay: false,
        withdrawCollateralAmount: "0",
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((i) => i.message === "One amount is required.")).toBe(true);
      }
    });

    it("should enforce repay limits based on position vs wallet", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: parseUnits("0.8", 18),
      });

      const positionWithLowWallet = createMockPositionWithCollateral({
        walletLoanBalance: parseUnits("500", 6),
        walletCollateralBalance: parseUnits("10", 18),
        positionCollateral: parseUnits("2", 18),
        positionBorrowed: parseUnits("1000", 6),
      });

      const schema = createMarketRepayAndWithdrawCollateralFormSchema(market, positionWithLowWallet);

      expect(() =>
        schema.parse({
          repayAmount: "600",
          isMaxRepay: false,
          withdrawCollateralAmount: "0",
        }),
      ).toThrow("Exceeds wallet balance");
    });

    it("should handle zero LLTV safely", () => {
      const market = createMockMarket({
        collateralPrice: COLLATERAL_PRICE,
        lltv: 0n,
      });

      const position = createMockPositionWithCollateral({
        walletLoanBalance: parseUnits("10000", 6),
        walletCollateralBalance: parseUnits("10", 18),
        positionCollateral: parseUnits("2", 18),
        positionBorrowed: parseUnits("1000", 6),
      });

      const schema = createMarketRepayAndWithdrawCollateralFormSchema(market, position);

      expect(() =>
        schema.parse({
          repayAmount: "0",
          isMaxRepay: false,
          withdrawCollateralAmount: "0.5",
        }),
      ).not.toThrow();
    });

    it("should handle zero price (oracle failure) safely", () => {
      const market = createMockMarket({
        collateralPrice: 0n,
        lltv: parseUnits("0.8", 18),
      });

      const position = createMockPositionWithCollateral({
        walletLoanBalance: parseUnits("10000", 6),
        walletCollateralBalance: parseUnits("10", 18),
        positionCollateral: parseUnits("2", 18),
        positionBorrowed: parseUnits("1000", 6),
      });

      const schema = createMarketRepayAndWithdrawCollateralFormSchema(market, position);

      expect(() =>
        schema.parse({
          repayAmount: "0",
          isMaxRepay: false,
          withdrawCollateralAmount: "0.5",
        }),
      ).not.toThrow();
    });
  });
});

function issueMessages(result: { error?: { issues: { message: string }[] } }) {
  return result.error?.issues.map((issue) => issue.message) ?? [];
}

function createMockMarket({
  collateralPrice,
  lltv,
  availableToBorrow = parseUnits("1000000000", 6),
}: {
  collateralPrice: bigint;
  lltv: bigint;
  availableToBorrow?: bigint;
}): MarketNonIdle {
  return {
    availableToBorrow: { raw: availableToBorrow.toString() },
    collateralAsset: { decimals: 18 },
    loanAsset: { decimals: 6 },
    collateralPriceInLoanAsset: {
      raw: collateralPrice.toString(),
    },
    lltv: {
      raw: lltv.toString(),
    },
  } as MarketNonIdle;
}

function createMockPosition({ walletBalance, borrowed }: { walletBalance: bigint; borrowed: bigint }): MarketPosition {
  return {
    walletCollateralAssetHolding: {
      balance: {
        raw: walletBalance.toString(),
      },
    },
    borrowAmount: {
      raw: borrowed.toString(),
    },
  } as MarketPosition;
}

function createMockPositionWithCollateral({
  walletLoanBalance,
  walletCollateralBalance,
  positionCollateral,
  positionBorrowed,
}: {
  walletLoanBalance: bigint;
  walletCollateralBalance: bigint;
  positionCollateral: bigint;
  positionBorrowed: bigint;
}): MarketPosition {
  return {
    walletLoanAssetHolding: {
      balance: {
        raw: walletLoanBalance.toString(),
      },
    },
    walletCollateralAssetHolding: {
      balance: {
        raw: walletCollateralBalance.toString(),
      },
    },
    collateralAmount: {
      raw: positionCollateral.toString(),
    },
    borrowAmount: {
      raw: positionBorrowed.toString(),
    },
  } as MarketPosition;
}
