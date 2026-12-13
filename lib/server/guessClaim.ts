import "server-only";
import { createHmac } from "node:crypto";
import { sharedStoreConfig, storeHeaders, type Env } from "@/lib/server/sharedRateLimit";

/**
 * One scored strategy guess per sealed session.
 *
 * The session token and reply MACs are stateless, so a session can be branched or its debrief
 * requested again (§5 #33 in docs/STATUS.md). That can still reveal a Random strategy early, but
 * only the first successful debrief of a session may score a guess: it claims the session here.
 *
 * With SUPABASE_URL and SUPABASE_SECRET_KEY set, a claim is one call to the Supabase function
 * `public.claim_guess`, which inserts the key and answers true if it was new, false if it was
 * already there; rows older than yesterday (UTC) are deleted on each call. The session id is
 * never sent: only an HMAC of it keyed with the same secret as the IP hashes. A store error, an
 * unexpected answer or the 2 s timeout is "unavailable", and the caller does not score the guess
 * (fail closed). Without the variables (local dev, tests) an in-memory map per instance is used.
 */

export type GuessClaim = "first" | "already" | "unavailable";

export const GUESS_CLAIM_TIMEOUT_MS = 2_000;

/** Keyed one-way hash of a session id: 64 lowercase hex characters. */
export function hashSessionId(sessionId: string, key: string): string {
  return createHmac("sha256", key).update(`tablestakes-guess:${sessionId}`).digest("hex");
}

// In-memory fallback: session id → when it was claimed. Kept as long as the store keeps rows
// (today and yesterday, so at least the 24-hour token lifetime).
const MEMORY_TTL_MS = 48 * 60 * 60 * 1000;
const memoryClaims = new Map<string, number>();

function claimInMemory(sessionId: string, now: number): GuessClaim {
  for (const [id, at] of memoryClaims) {
    if (now - at > MEMORY_TTL_MS) memoryClaims.delete(id);
  }
  if (memoryClaims.has(sessionId)) return "already";
  memoryClaims.set(sessionId, now);
  return "first";
}

/** Tests only: forget every in-memory claim. */
export function resetGuessClaims(): void {
  memoryClaims.clear();
}

/** Claim this session's one scored guess. Call only after the debrief has parsed. */
export async function claimGuess(
  sessionId: string,
  options: { env?: Env; fetchImpl?: typeof fetch; now?: number } = {}
): Promise<GuessClaim> {
  const config = sharedStoreConfig(options.env);
  if (!config) return claimInMemory(sessionId, options.now ?? Date.now());

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${config.url}/rest/v1/rpc/claim_guess`, {
      method: "POST",
      headers: storeHeaders(config),
      body: JSON.stringify({ p_key: hashSessionId(sessionId, config.key) }),
      signal: AbortSignal.timeout(GUESS_CLAIM_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error(`guess claim: store answered ${res.status}`);
      return "unavailable";
    }
    const answer: unknown = await res.json();
    if (answer === true) return "first";
    if (answer === false) return "already";
    console.error("guess claim: unexpected answer from store");
    return "unavailable";
  } catch {
    console.error("guess claim: store unreachable");
    return "unavailable";
  }
}
