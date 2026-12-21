// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST } from "@/app/api/rpc/[chainId]/route";
import { APP_CONFIG } from "@/config";

// Deployments set only <CHAIN>_RPC_URL_1; the chain config reads the URLs at import
vi.hoisted(() => {
  vi.stubEnv("BASE_RPC_URL_1", "https://base-1.example.test");
  vi.stubEnv("BASE_RPC_URL_2", undefined);
});

vi.mock("@/common/utils/trackEvent", () => ({ trackEvent: vi.fn() }));

function postBase() {
  return POST(
    new Request("https://example.test/api/rpc/8453", {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
      headers: { "Content-Type": "application/json", Origin: "https://example.test" },
    }),
    { params: Promise.resolve({ chainId: "8453" }) },
  );
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterAll(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/rpc/[chainId] with the fallback RPC URL unset", () => {
  test("lists only the URLs that are set", () => {
    expect(APP_CONFIG.chainConfig[8453].rpcUrls).toEqual(["https://base-1.example.test"]);
  });

  test("passes a rate-limited upstream through as 429", async () => {
    const fetchMock = vi.fn(async () => new Response("limited", { status: 429, statusText: "Too Many Requests" }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await postBase();

    expect(response.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("https://base-1.example.test", expect.anything());
  });

  test("answers 504 when the upstream times out", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });

    expect((await postBase()).status).toBe(504);
  });
});
