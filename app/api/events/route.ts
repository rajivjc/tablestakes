import { NextRequest } from "next/server";
import { isValidEvent, propsKey } from "@/lib/analytics";
import { takeEventToken } from "@/lib/rateLimit";
import { recordEvent } from "@/lib/server/analyticsStore";

/**
 * POST /api/events — anonymous daily totals.
 *
 * Body: {"e": <event name>, "p": <props>}, re-checked against the same closed SCHEMA the client
 * uses, so only fixed names and enum values can be stored. The IP is used for an in-memory
 * per-hour cap and is never stored. Always answers 204 with no body, except 400 for a body
 * that is not a valid event and 403 for a foreign origin; a full cap or a store failure is
 * silent, so the client never learns more than "received".
 */

const MAX_EVENT_BODY_BYTES = 1_024;

function isValidOrigin(request: NextRequest): boolean {
  if (process.env.NODE_ENV === "development") return true;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  return [`https://${request.headers.get("host")}`, "https://tablestakes-sage.vercel.app"].includes(origin);
}

function getClientIP(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

const empty = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest): Promise<Response> {
  if (!isValidOrigin(request)) return empty(403);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_EVENT_BODY_BYTES) return empty(400);

  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_EVENT_BODY_BYTES) return empty(400);
    body = JSON.parse(text);
  } catch {
    return empty(400);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return empty(400);
  const { e, p } = body as Record<string, unknown>;
  if (Object.keys(body).length !== 2 || typeof e !== "string" || !isValidEvent(e, p)) return empty(400);

  if (!takeEventToken(getClientIP(request))) return empty(204);

  await recordEvent(e, propsKey(p as Record<string, unknown>));
  return empty(204);
}
