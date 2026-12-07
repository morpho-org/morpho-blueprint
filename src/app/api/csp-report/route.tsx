import { trackEvent } from "@/common/utils/trackEvent";

// A browser batches reports, but a request is public: the cap keeps one POST from fanning out into
// an unbounded number of events.
const MAX_REPORTS_PER_REQUEST = 20;

type CspViolationEvent = { type: string; url: string; body: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toText(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
}

/**
 * The browser sends one of two shapes. `report-to` (the Reporting API, `application/reports+json`)
 * sends an array of `{ type, url, body }`. The legacy `report-uri` sends one `{ "csp-report": {...} }`
 * object whose fields are the violation itself, so it maps onto the same three fields.
 */
function toCspViolationEvents(payload: unknown): CspViolationEvent[] {
  if (Array.isArray(payload)) {
    return payload
      .filter(isRecord)
      .slice(0, MAX_REPORTS_PER_REQUEST)
      .map((report) => ({ type: toText(report.type), url: toText(report.url), body: toText(report.body) }));
  }
  if (isRecord(payload) && isRecord(payload["csp-report"])) {
    const report = payload["csp-report"];
    return [{ type: "csp-violation", url: toText(report["document-uri"]), body: toText(report) }];
  }
  return [];
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    for (const event of toCspViolationEvents(body)) {
      trackEvent("csp-violation", event);
    }

    return Response.json({ message: "CSP Report received" });
  } catch (error) {
    console.error("CSP Report Error:", error);
    return Response.json({ message: "Error processing CSP report" }, { status: 500 });
  }
}
