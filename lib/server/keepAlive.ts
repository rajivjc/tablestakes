import "server-only";
import { sharedStoreConfig } from "@/lib/server/sharedRateLimit";

/**
 * Keep the Supabase free-plan project awake. Supabase pauses a free project after about a week
 * with no activity; once paused, the shared rate limiter fails closed and every game request is
 * refused until the owner restores it. A daily Vercel cron calls GET /api/keepalive, which calls
 * the no-op `public.keepalive()` function (service_role only). Nothing is read or written.
 */

export const KEEPALIVE_TIMEOUT_MS = 5_000;

type Env = Record<string, string | undefined>;

export async function pingStore(
  options: { env?: Env; fetchImpl?: typeof fetch } = {}
): Promise<"ok" | "skipped" | "failed"> {
  const config = sharedStoreConfig(options.env);
  if (!config) return "skipped";

  const headers: Record<string, string> = { "Content-Type": "application/json", apikey: config.key };
  if (config.key.startsWith("eyJ")) headers.Authorization = `Bearer ${config.key}`;

  try {
    const res = await (options.fetchImpl ?? fetch)(`${config.url}/rest/v1/rpc/keepalive`, {
      method: "POST",
      headers,
      body: "{}",
      signal: AbortSignal.timeout(KEEPALIVE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (res.ok && (await res.json()) === "ok") return "ok";
    console.error(`keepalive: store answered ${res.status}`);
    return "failed";
  } catch {
    console.error("keepalive: store unreachable");
    return "failed";
  }
}
