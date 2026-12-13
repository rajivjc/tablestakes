import "server-only";
import { createHmac } from "node:crypto";
import {
  GLOBAL_LIMIT,
  GLOBAL_REQUEST_LIMIT,
  IP_REQUEST_LIMIT,
  IP_SESSION_LIMIT,
  incrementRateLimit,
  incrementRequestRateLimit,
} from "@/lib/rateLimit";

/**
 * Daily limits shared by every serverless instance, kept in Supabase.
 *
 * With SUPABASE_URL and SUPABASE_SECRET_KEY set, each valid /api/negotiate request makes one
 * call to the `public.take_tokens` database function, which counts the request (and the session
 * on turn 1) against the per-IP and global daily limits in one transaction and refuses without
 * counting if any limit would be passed. Days are UTC. The IP address is never sent: only an
 * HMAC of it keyed with the secret, and rows older than yesterday are deleted on each call.
 *
 * If the store cannot be reached or answers unexpectedly, the request is refused (fail closed):
 * the alternative is no limit at all. Without the two variables (local dev, tests) it falls back
 * to the in-memory counters in lib/rateLimit.ts, exactly as before.
 */

export type UsageResult = { allowed: true } | { allowed: false; reason: string };

const CAPACITY = "Service is at capacity. Try again later.";
const REASONS: Record<string, string> = {
  global_requests: CAPACITY,
  global_sessions: CAPACITY,
  ip_requests: "Too many requests. Come back tomorrow.",
  ip_sessions: "Daily session limit reached. Come back tomorrow.",
};

export const SHARED_LIMIT_TIMEOUT_MS = 2_000;

export type Env = Record<string, string | undefined>;

export interface StoreConfig {
  url: string;
  key: string;
}

export function sharedStoreConfig(env: Env = process.env): StoreConfig | null {
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ""), key };
}

/** Headers for a call to a Supabase database function with the service key. */
export function storeHeaders(config: StoreConfig): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    apikey: config.key,
  };
  // Legacy service_role keys are JWTs and also go in Authorization; sb_secret_ keys do not.
  if (config.key.startsWith("eyJ")) headers.Authorization = `Bearer ${config.key}`;
  return headers;
}

/** Keyed one-way hash of the client IP: 64 lowercase hex characters. */
export function hashIp(ip: string, key: string): string {
  return createHmac("sha256", key).update(`tablestakes-rl:${ip}`).digest("hex");
}

/**
 * Count one validated request (and a new session on turn 1) and say whether it may proceed.
 * Call once per request, after validation and before any model call.
 */
export async function takeUsage(
  ip: string,
  newSession: boolean,
  options: { env?: Env; fetchImpl?: typeof fetch } = {}
): Promise<UsageResult> {
  const config = sharedStoreConfig(options.env);
  if (!config) {
    // In-memory fallback: the route has already run checkRateLimit / checkRequestRateLimit.
    if (newSession) incrementRateLimit(ip);
    incrementRequestRateLimit(ip);
    return { allowed: true };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = storeHeaders(config);

  try {
    const res = await fetchImpl(`${config.url}/rest/v1/rpc/take_tokens`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        p_ip_hash: hashIp(ip, config.key),
        p_new_session: newSession,
        p_ip_session_limit: IP_SESSION_LIMIT,
        p_ip_request_limit: IP_REQUEST_LIMIT,
        p_global_session_limit: GLOBAL_LIMIT,
        p_global_request_limit: GLOBAL_REQUEST_LIMIT,
      }),
      signal: AbortSignal.timeout(SHARED_LIMIT_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error(`shared rate limit: store answered ${res.status}`);
      return { allowed: false, reason: CAPACITY };
    }
    const verdict: unknown = await res.json();
    if (verdict === "ok") return { allowed: true };
    if (typeof verdict === "string" && Object.hasOwn(REASONS, verdict)) {
      return { allowed: false, reason: REASONS[verdict] };
    }
    console.error("shared rate limit: unexpected answer from store");
    return { allowed: false, reason: CAPACITY };
  } catch {
    console.error("shared rate limit: store unreachable");
    return { allowed: false, reason: CAPACITY };
  }
}
