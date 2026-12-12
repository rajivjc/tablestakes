import "server-only";
import { sharedStoreConfig } from "@/lib/server/sharedRateLimit";

/**
 * Daily event totals in Supabase. One call to `public.record_event(event, props)` adds one to
 * the row for (UTC day, event, props). The row holds no IP, hash, id, time of day or text: only
 * the fixed event name, its enum props and a count. Callable with the secret key only.
 *
 * Without SUPABASE_URL and SUPABASE_SECRET_KEY (local dev, tests) nothing is stored.
 * Failures are logged and swallowed: analytics never affects the app.
 */

export const EVENT_STORE_TIMEOUT_MS = 2_000;

type Env = Record<string, string | undefined>;

export async function recordEvent(
  event: string,
  props: string,
  options: { env?: Env; fetchImpl?: typeof fetch } = {}
): Promise<"stored" | "skipped" | "failed"> {
  const config = sharedStoreConfig(options.env);
  if (!config) return "skipped";

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    apikey: config.key,
  };
  if (config.key.startsWith("eyJ")) headers.Authorization = `Bearer ${config.key}`;

  try {
    const res = await (options.fetchImpl ?? fetch)(`${config.url}/rest/v1/rpc/record_event`, {
      method: "POST",
      headers,
      body: JSON.stringify({ p_event: event, p_props: props }),
      signal: AbortSignal.timeout(EVENT_STORE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error(`analytics: store answered ${res.status}`);
      return "failed";
    }
    if ((await res.json()) !== "ok") {
      console.error("analytics: store refused the event");
      return "failed";
    }
    return "stored";
  } catch {
    console.error("analytics: store unreachable");
    return "failed";
  }
}
