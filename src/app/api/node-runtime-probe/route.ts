export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ node: process.version, v8: process.versions.v8 });
}
