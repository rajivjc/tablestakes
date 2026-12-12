import { timingSafeEqual } from "node:crypto";
import { NextRequest } from "next/server";
import { pingStore } from "@/lib/server/keepAlive";

/**
 * GET /api/keepalive — called once a day by the Vercel cron in vercel.json.
 *
 * With CRON_SECRET set (Vercel then sends it as "Authorization: Bearer <secret>"), any other
 * caller gets 401. Without it the route stays usable but pings the store at most once every
 * 10 minutes per instance, so it cannot be used to hammer the database.
 * 200 "ok" when the store answered, 502 when it did not, 204 when there is nothing to do.
 */

export const dynamic = "force-dynamic";

const MIN_INTERVAL_MS = 10 * 60_000;
let lastPing = 0;

function authorised(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return true;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const reply = (status: number, body: string | null = null) =>
  new Response(body, { status, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" } });

export async function GET(request: NextRequest): Promise<Response> {
  if (!authorised(request)) return reply(401, "unauthorised");

  const now = Date.now();
  if (!process.env.CRON_SECRET?.trim() && now - lastPing < MIN_INTERVAL_MS) return reply(204);
  lastPing = now;

  const result = await pingStore();
  if (result === "skipped") return reply(204);
  return result === "ok" ? reply(200, "ok") : reply(502, "store unreachable");
}
