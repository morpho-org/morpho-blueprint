// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST } from "@/app/api/csp-report/route";
import { trackEvent } from "@/common/utils/trackEvent";

vi.mock("@/common/utils/trackEvent", () => ({ trackEvent: vi.fn() }));

const mockTrackEvent = vi.mocked(trackEvent);

function post(body: string, contentType: string) {
  return POST(
    new Request("https://example.test/api/csp-report", {
      method: "POST",
      body,
      headers: { "Content-Type": contentType },
    }),
  );
}

const violation = {
  documentURL: "https://example.test/earn",
  blockedURL: "https://evil.example/x.js",
  effectiveDirective: "script-src-elem",
  disposition: "enforce",
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("POST /api/csp-report", () => {
  test("tracks each report of a Reporting API batch", async () => {
    const batch = [
      { age: 10, type: "csp-violation", url: "https://example.test/earn", user_agent: "UA", body: violation },
      { age: 12, type: "csp-violation", url: "https://example.test/earn/1/0xabc", user_agent: "UA", body: violation },
    ];

    const response = await post(JSON.stringify(batch), "application/reports+json");

    expect(response.status).toBe(200);
    expect(mockTrackEvent.mock.calls).toEqual([
      ["csp-violation", { type: "csp-violation", url: "https://example.test/earn", body: JSON.stringify(violation) }],
      [
        "csp-violation",
        { type: "csp-violation", url: "https://example.test/earn/1/0xabc", body: JSON.stringify(violation) },
      ],
    ]);
  });

  test("tracks a legacy report-uri report", async () => {
    const report = {
      "document-uri": "https://example.test/earn",
      "blocked-uri": "https://evil.example/x.js",
      "violated-directive": "script-src-elem",
    };

    const response = await post(JSON.stringify({ "csp-report": report }), "application/csp-report");

    expect(response.status).toBe(200);
    expect(mockTrackEvent.mock.calls).toEqual([
      ["csp-violation", { type: "csp-violation", url: "https://example.test/earn", body: JSON.stringify(report) }],
    ]);
  });

  test("never tracks undefined fields", async () => {
    await post(
      JSON.stringify([{ type: "csp-violation", url: "https://example.test/", body: violation }]),
      "application/reports+json",
    );

    for (const [, payload] of mockTrackEvent.mock.calls) {
      expect(Object.values(payload)).not.toContain(undefined);
    }
  });

  test("caps the reports tracked from one request", async () => {
    const batch = Array.from({ length: 50 }, () => ({
      type: "csp-violation",
      url: "https://example.test/",
      body: violation,
    }));

    const response = await post(JSON.stringify(batch), "application/reports+json");

    expect(response.status).toBe(200);
    expect(mockTrackEvent).toHaveBeenCalledTimes(20);
  });

  test("skips an unknown shape and non-object entries", async () => {
    expect((await post(JSON.stringify({ foo: 1 }), "application/json")).status).toBe(200);
    expect((await post(JSON.stringify([null, 3, "x"]), "application/reports+json")).status).toBe(200);
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  test("answers 500 on a body that is not JSON", async () => {
    const response = await post("{not json", "application/reports+json");

    expect(response.status).toBe(500);
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });
});
