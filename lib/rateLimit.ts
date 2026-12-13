/**
 * In-memory rate limiter: the fallback when no shared store is configured (see
 * lib/server/sharedRateLimit.ts). Per serverless instance; resets on cold start.
 * Four tiers:
 *   - Per-IP sessions (15/day) — checked on turn 1 only
 *   - Per-IP requests (120/day) — checked on every API call
 *   - Global sessions (500/day) — checked on turn 1 only
 *   - Global requests (4,000/day = 500 games x 8 requests: a client pack's opening, 6 turns,
 *     the debrief) — checked on every API call
 * Counters are incremented only after a request has passed validation.
 * Separately, share-card renders (/card) have their own per-IP bucket: 60 per hour.
 */

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const ipSessionLimits = new Map<string, RateLimitEntry>();
const ipRequestLimits = new Map<string, RateLimitEntry>();
let globalLimit: RateLimitEntry = {
  count: 0,
  resetAt: Date.now() + 86_400_000,
};
let globalRequestLimit: RateLimitEntry = {
  count: 0,
  resetAt: Date.now() + 86_400_000,
};

export const IP_SESSION_LIMIT = 15; // sessions per IP per day
export const IP_REQUEST_LIMIT = 120; // API calls per IP per day (15 pack games x 8)
export const GLOBAL_LIMIT = 500; // total sessions per day
export const GLOBAL_REQUEST_LIMIT = 4_000; // total API calls per day (500 games x 8 requests)

function cleanup() {
  const now = Date.now();
  if (globalLimit.resetAt <= now) {
    globalLimit = { count: 0, resetAt: now + 86_400_000 };
  }
  if (globalRequestLimit.resetAt <= now) {
    globalRequestLimit = { count: 0, resetAt: now + 86_400_000 };
  }
  for (const [ip, entry] of ipSessionLimits) {
    if (entry.resetAt <= now) {
      ipSessionLimits.delete(ip);
    }
  }
  for (const [ip, entry] of ipRequestLimits) {
    if (entry.resetAt <= now) {
      ipRequestLimits.delete(ip);
    }
  }
}

/** Check session-level rate limit (per-IP + global). Called on turn 1. */
export function checkRateLimit(ip: string): {
  allowed: boolean;
  reason?: string;
} {
  cleanup();

  // Global check
  if (globalLimit.count >= GLOBAL_LIMIT) {
    return { allowed: false, reason: "Service is at capacity. Try again later." };
  }

  // IP session check
  const entry = ipSessionLimits.get(ip);
  if (entry && entry.count >= IP_SESSION_LIMIT) {
    return {
      allowed: false,
      reason: "Daily session limit reached. Come back tomorrow.",
    };
  }

  return { allowed: true };
}

/** Increment session-level counters. Called on turn 1. */
export function incrementRateLimit(ip: string) {
  const now = Date.now();
  const resetAt = now + 86_400_000;

  const entry = ipSessionLimits.get(ip);
  if (entry) {
    entry.count++;
  } else {
    ipSessionLimits.set(ip, { count: 1, resetAt });
  }

  globalLimit.count++;
}

/** Check per-IP and global request rate limits. Called on every API request. */
export function checkRequestRateLimit(ip: string): {
  allowed: boolean;
  reason?: string;
} {
  cleanup();

  if (globalRequestLimit.count >= GLOBAL_REQUEST_LIMIT) {
    return { allowed: false, reason: "Service is at capacity. Try again later." };
  }

  const entry = ipRequestLimits.get(ip);
  if (entry && entry.count >= IP_REQUEST_LIMIT) {
    return {
      allowed: false,
      reason: "Too many requests. Come back tomorrow.",
    };
  }

  return { allowed: true };
}

/** Increment per-IP and global request counters. Called once a request has passed validation. */
export function incrementRequestRateLimit(ip: string) {
  const now = Date.now();
  const resetAt = now + 86_400_000;

  const entry = ipRequestLimits.get(ip);
  if (entry) {
    entry.count++;
  } else {
    ipRequestLimits.set(ip, { count: 1, resetAt });
  }

  globalRequestLimit.count++;
}

// ── Share-card images (/card) ──
// A separate bucket: rendering a card costs CPU but no model call, so it gets its own cheap
// per-IP cap and never touches the negotiate session or request counters above.

const cardImageLimits = new Map<string, RateLimitEntry>();
export const CARD_IMAGE_IP_LIMIT = 60; // card renders per IP per hour
export const CARD_IMAGE_WINDOW_MS = 3_600_000;

/**
 * Check and count one card render for this IP. Returns false once the IP has used its
 * CARD_IMAGE_IP_LIMIT renders in the current hour-long window (fixed window from the first render).
 */
export function takeCardImageToken(ip: string): boolean {
  const now = Date.now();
  for (const [key, entry] of cardImageLimits) {
    if (entry.resetAt <= now) cardImageLimits.delete(key);
  }
  const entry = cardImageLimits.get(ip);
  if (!entry) {
    cardImageLimits.set(ip, { count: 1, resetAt: now + CARD_IMAGE_WINDOW_MS });
    return true;
  }
  if (entry.count >= CARD_IMAGE_IP_LIMIT) return false;
  entry.count++;
  return true;
}

// ── Analytics events (/api/events) ──
// Another separate bucket: an event costs one small database write and no model call. The cap
// stops one client from filling the daily totals; it never touches the negotiate counters.

const eventLimits = new Map<string, RateLimitEntry>();
export const EVENT_IP_LIMIT = 200; // events per IP per hour
export const EVENT_WINDOW_MS = 3_600_000;

/** Check and count one analytics event for this IP; false once the hour's EVENT_IP_LIMIT is used. */
export function takeEventToken(ip: string): boolean {
  const now = Date.now();
  for (const [key, entry] of eventLimits) {
    if (entry.resetAt <= now) eventLimits.delete(key);
  }
  const entry = eventLimits.get(ip);
  if (!entry) {
    eventLimits.set(ip, { count: 1, resetAt: now + EVENT_WINDOW_MS });
    return true;
  }
  if (entry.count >= EVENT_IP_LIMIT) return false;
  entry.count++;
  return true;
}
