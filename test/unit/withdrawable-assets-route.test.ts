// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { GET } from "@/app/api/vault/[chainId]/[vaultAddress]/withdrawable-assets/route";

vi.mock("server-only", () => ({}));
vi.mock("@/common/utils/trackEvent", () => ({ trackEvent: vi.fn() }));

const VAULT_V1 = "0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB";
const VAULT_V2 = "0xbeeff2C5bF38f90e3482a8b19F12E5a6D2FCa757";

const upstream = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>();

function get(chainId: string, vaultAddress: string) {
  return GET(new Request("http://localhost/"), { params: Promise.resolve({ chainId, vaultAddress }) });
}

beforeEach(() => {
  vi.stubGlobal("fetch", upstream);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GET /api/vault/[chainId]/[vaultAddress]/withdrawable-assets", () => {
  test.each([
    ["V1", VAULT_V1, `/v0/vaults-v1/1:${VAULT_V1}/state`],
    ["V2", VAULT_V2, `/v1/vaults-v2/1:${VAULT_V2}/state`],
  ])("serves a vault %s's live figure", async (_protocol, vault, path) => {
    upstream.mockResolvedValue(Response.json({ data: { total_assets: "9", withdrawable_assets: "7" } }));

    const response = await get("1", vault.toLowerCase());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ withdrawableAssets: "7" });
    expect(upstream).toHaveBeenCalledOnce();
    const [url, init] = upstream.mock.calls[0]!;
    expect(url.pathname).toBe(path);
    // No `next.revalidate`: the read is never served from the data cache.
    expect(init).not.toHaveProperty("next");
  });

  test.each([
    ["an invalid address", "1", "zzz"],
    ["an unconfigured vault", "1", "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"],
    ["another chain's vault", "8453", VAULT_V2],
    ["an unconfigured chain", "5", VAULT_V2],
    ["a chain that only starts with a configured id", "1abc", VAULT_V2],
    ["an inherited property name", "constructor", VAULT_V2],
  ])("answers 404 for %s without calling upstream", async (_name, chainId, vault) => {
    expect((await get(chainId, vault)).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  test("answers 502 when Core REST can't tell", async () => {
    upstream.mockImplementation(async () =>
      Response.json({ statusCode: 404, message: "Vault not found" }, { status: 404 }),
    );
    expect((await get("1", VAULT_V2)).status).toBe(502);

    upstream.mockImplementation(async () => new Response("no", { status: 500 }));
    expect((await get("1", VAULT_V2)).status).toBe(502);
  });
});
