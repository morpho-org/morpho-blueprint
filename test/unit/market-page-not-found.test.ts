// @vitest-environment node

import { isHTTPAccessFallbackError } from "next/dist/client/components/http-access-fallback/http-access-fallback";
import { renderToPipeableStream } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MarketPage from "@/app/(app)/borrow/[chainId]/[marketId]/page";
import { emptyMerklRewardIndex } from "@/modules/reward/data/merklRewardApys";

vi.mock("server-only", () => ({}));
vi.mock("@/modules/market/components/MarketActions/MarketActions", () => ({ default: () => null }));
vi.mock("@/modules/market/components/MarketPositionHighlight", () => ({ MarketPositionHighlight: () => null }));
vi.mock("@/modules/market/data/getSupportedMarketIds", () => ({ getSupportedMarketIds: async () => ({}) }));
vi.mock("@/modules/reward/data/getMerklRewardIndex", () => ({
  getMerklRewardIndex: async () => emptyMerklRewardIndex(),
}));

const MARKET = `0x${"ab".repeat(32)}`;
const ADDRESS = "0x00000000000000000000000000000000000000c1";
const MARKET_ROOT = {
  data: {
    loan_token: ADDRESS,
    collateral_token: ADDRESS,
    oracle_address: ADDRESS,
    irm_address: ADDRESS,
    lltv_wad: "860000000000000000",
  },
};

// One Suspense boundary per section of the page, each reading the market.
const BOUNDARIES = 10;

const fetchMock = vi.fn<(url: URL) => Promise<Response>>();

function answer(status: number, message: string) {
  return async () => Response.json({ statusCode: status, message }, { status });
}

function loadPage(chainId: string, marketId: string) {
  return MarketPage({ params: Promise.resolve({ chainId, marketId }) });
}

/** Renders the page and returns the error each Suspense boundary threw. */
async function renderErrors(chainId: string, marketId: string): Promise<unknown[]> {
  const page = await loadPage(chainId, marketId);
  const errors: unknown[] = [];
  await new Promise<void>((resolve, reject) => {
    renderToPipeableStream(page, {
      onError: (error) => void errors.push(error),
      onAllReady: resolve,
      onShellError: reject,
    });
  });
  return errors;
}

describe("market page errors", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ["a chain that is not a number", "abc", MARKET],
    ["a chain with trailing characters", "1abc", MARKET],
    ["a chain the app does not support", "999999", MARKET],
    ["a market id that is not hex", "1", "nothex"],
    ["a full-length market id that is not hex", "1", `0x${"zb".repeat(32)}`],
    ["a market id that is too short", "1", "0x12"],
    ["a market id one character short", "1", MARKET.slice(0, -1)],
    ["a market id that is too long", "1", `${MARKET}ab`],
  ])("answers not found for %s, without calling the API", async (_case, chainId, marketId) => {
    await expect(loadPage(chainId, marketId)).rejects.toSatisfy(isHTTPAccessFallbackError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers not found for a well-formed market Core does not know", async () => {
    fetchMock.mockImplementation(answer(404, `cannot find market config for chainId=1 marketId=${MARKET}`));
    const errors = await renderErrors("1", MARKET);
    expect(errors).toHaveLength(BOUNDARIES);
    expect(errors.every(isHTTPAccessFallbackError)).toBe(true);
  });

  it.each([
    ["a 500", answer(500, "Internal server error"), "Morpho REST 500"],
    ["a 429", answer(429, "Too many requests"), "Morpho REST 429"],
    ["a 401", answer(401, "Unauthorized"), "Morpho REST 401"],
    ["a 404 for an unknown route", answer(404, "Cannot GET /v0/blue/markets"), "Morpho REST 404"],
    [
      "a 404 page from a gateway",
      async () => new Response("<h1>404 Not Found</h1>", { status: 404 }),
      "Morpho REST 404",
    ],
    [
      "a network failure",
      async () => {
        throw new TypeError("fetch failed");
      },
      "fetch failed",
    ],
    [
      "a known market with no state",
      async (url: URL) =>
        url.pathname.endsWith(`:${MARKET}`)
          ? Response.json(MARKET_ROOT)
          : Response.json({ statusCode: 404, message: "cannot find" }, { status: 404 }),
      "Market state not returned by the API",
    ],
  ])("stays an error on %s", async (_case, respond, message) => {
    fetchMock.mockImplementation(respond);
    const errors = await renderErrors("1", MARKET);
    expect(errors).toHaveLength(BOUNDARIES);
    for (const error of errors) expect(String(error)).toContain(message);
  });
});
