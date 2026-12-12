/**
 * Shared constants: the length of a negotiation, the model id, token ceilings and request
 * timeouts. One place for each, so the client, the route, the eval and the tests agree.
 *
 * Client-safe: this file holds no prompt material. Client code should only import
 * TOTAL_TURNS; the model settings are read by server code (bundlers drop unused exports).
 */

/** A negotiation is always this many turns. The server enforces it; the client displays it. */
export const TOTAL_TURNS = 6;

/** The production model for every call (opponent, momentum, debrief, drill). */
export const MODEL_ID = "claude-haiku-4-5-20251001";

/** Output token ceilings per call. Changing these changes production behaviour. */
export const MAX_TOKENS = {
  /** Opponent reply: 2-3 sentences, under 60 words, as {"message": ...}. */
  negotiator: 100,
  /** Opponent reply on a curveball turn, which may run to 80 words. */
  negotiatorCurveball: 150,
  /** Momentum score: {"score": n}. */
  momentum: 50,
  /** Full debrief JSON (score, 6 annotations, tactics, flags, plan adherence). */
  debrief: 1000,
  /** Drill grade JSON (score, verdict, what worked, what to improve). */
  drill: 300,
} as const;

/**
 * Per-attempt request timeouts for the model calls, in milliseconds. A timed-out attempt is
 * retried at most MODEL_MAX_RETRIES times by the SDK, so the worst case for one call is
 * (1 + MODEL_MAX_RETRIES) x timeout plus the SDK's short backoff.
 */
export const MODEL_TIMEOUT_MS = {
  /** Turn: the opponent and momentum calls run in parallel, so the slower one counts. */
  turn: 12_000,
  debrief: 25_000,
  drill: 12_000,
} as const;

/** Retries per model call (the SDK default is 2; one keeps the worst case inside the route budget). */
export const MODEL_MAX_RETRIES = 1;
