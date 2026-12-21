// @vitest-environment node
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST } from "@/app/api/rpc/[chainId]/route";

// The chain config reads the RPC URLs at import
vi.hoisted(() => {
  vi.stubEnv("MAINNET_RPC_URL_1", "https://mainnet.example.test");
  vi.stubEnv("BASE_RPC_URL_1", "https://base-1.example.test");
  vi.stubEnv("BASE_RPC_URL_2", "https://base-2.example.test");
});

vi.mock("@/common/utils/trackEvent", () => ({ trackEvent: vi.fn() }));

function post(chainId: string) {
  return POST(
    new Request(`https://example.test/api/rpc/${chainId}`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
      headers: { "Content-Type": "application/json", Origin: "https://example.test" },
    }),
    { params: Promise.resolve({ chainId }) },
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

describe("POST /api/rpc/[chainId] when the upstream fails", () => {
  test("passes a rate-limited upstream through as 429", async () => {
    vi.stubGlobal("fetch", async () => new Response("limited", { status: 429, statusText: "Too Many Requests" }));

    const response = await post("1");

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "Failed to fetch RPC response" });
  });

  test("answers 504 when the upstream times out", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });

    expect((await post("1")).status).toBe(504);
  });

  test.each([400, 403, 500, 503])("answers 502 when the upstream answers %i", async (status) => {
    vi.stubGlobal("fetch", async () => new Response("no", { status }));

    expect((await post("1")).status).toBe(502);
  });

  test("answers 502 when the upstream body is not JSON", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>", { status: 200 }));

    expect((await post("1")).status).toBe(502);
  });

  test("takes the status of the last fallback tried", async () => {
    const statuses = [503, 429];
    vi.stubGlobal("fetch", async () => new Response("no", { status: statuses.shift() }));

    expect((await post("8453")).status).toBe(429);
  });

  test("returns the upstream result when a fallback answers", async () => {
    const responses = [
      new Response("limited", { status: 429 }),
      Response.json({ jsonrpc: "2.0", id: 1, result: "0x1" }),
    ];
    vi.stubGlobal("fetch", async () => responses.shift());

    const response = await post("8453");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 1, result: "0x1" });
  });
});
