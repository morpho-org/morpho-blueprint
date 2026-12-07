import { trackEvent } from "@/common/utils/trackEvent";

// A browser batches reports, but a request is public: the cap keeps one POST from fanning out into
// an unbounded number of events.
const MAX_REPORTS_PER_REQUEST = 20;

type CspViolationEvent = { type: string; url: string; body: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A field the report leaves out is tracked as an empty string, never as `undefined`.
function toText(value: unknown): string {
  if (value == null) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

const toReportEvent = (report: Record<string, unknown>): CspViolationEvent => ({
  type: toText(report.type),
  url: toText(report.url),
  body: toText(report.body),
});

/**
 * The browser sends one of two shapes. `report-to` (the Reporting API, `application/reports+json`)
 * sends an array of `{ type, url, body }`. The legacy `report-uri` sends one `{ "csp-report": {...} }`
 * object whose fields are the violation itself, so it maps onto the same three fields. A single
 * `{ type, url, body }` object, which the handler accepted before, is still read as one report.
 */
function toCspViolationEvents(payload: unknown): CspViolationEvent[] {
  if (Array.isArray(payload)) {
    return payload.filter(isRecord).slice(0, MAX_REPORTS_PER_REQUEST).map(toReportEvent);
  }
  if (!isRecord(payload)) return [];
  const legacy = payload["csp-report"];
  if (isRecord(legacy)) {
    return [{ type: "csp-violation", url: toText(legacy["document-uri"]), body: toText(legacy) }];
  }
  return "type" in payload || "body" in payload ? [toReportEvent(payload)] : [];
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
