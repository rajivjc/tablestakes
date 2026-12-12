/**
 * Server-only: the model id, output token ceilings and request time limits for every model
 * call. One place for each, shared by the API route and the offline eval. Kept out of
 * lib/config.ts (which client code imports) so the build refuses any client import.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";

/** The production model for every call (opponent, momentum, debrief, drill). */
export const MODEL_ID = "claude-haiku-4-5-20251001";

/**
 * Output token ceilings per call. The prompts cap the length of each reply; these ceilings
 * leave headroom above that cap, because a reply cut off at the ceiling is never shown
 * (the user gets the retryable error). Only tokens generated are billed.
 */
export const MAX_TOKENS = {
  /** The other side's reply (opponent or client): 2-3 sentences, under 60 words, as {"message": ...}. */
  negotiator: 160,
  /** Opponent reply on a curveball turn, which may run to 80 words. */
  negotiatorCurveball: 200,
  /**
   * Momentum or stance score and a reason of at most 10 words: {"score": n, "reason": "..."}.
   * About 30 tokens when the reason keeps to its limit; the headroom covers a code fence, a
   * reason that runs long, or a sentence of prose before or after the object. A reply cut off
   * here is never parsed: it scores 50 with no reason (logged). Raised from 120 to 180 in row 55, as a
   * cut-off reply was one way a valid reading could lose its reason.
   */
  momentum: 180,
  /**
   * Full debrief JSON: six competency ratings with quotes, up to 3 rewrites, the next-time line,
   * language flags, 6 annotations and plan adherence. A realistic full reply is about 900
   * tokens; one with every list full and every text at its cap is about 2,600. Both are checked
   * in tests/debriefPrompt.test.ts.
   */
  debrief: 3000,
  /** Drill grade JSON (score, verdict, what worked, what to improve). */
  drill: 300,
} as const;

/**
 * Per-attempt request timeouts for the model calls, in milliseconds. A timed-out attempt is
 * retried at most MODEL_MAX_RETRIES times by the SDK.
 */
export const MODEL_TIMEOUT_MS = {
  /** Turn: the opponent and momentum calls run in parallel, so the slower one counts. */
  turn: 12_000,
  debrief: 25_000,
  drill: 12_000,
} as const;

/** Debrief sampling temperature: 0, so the same transcript gets the same rating. */
export const DEBRIEF_TEMPERATURE = 0;

/** Retries per model call (the SDK default is 2; one keeps the worst case inside the route budget). */
export const MODEL_MAX_RETRIES = 1;

/**
 * Overall limit for a handler's model calls, retries and any server-requested wait between
 * them included (the SDK honours a retry-after of up to a minute). Passed as an abort signal,
 * so a slow call ends in the route's own JSON error before the platform's maxDuration.
 */
export const MODEL_DEADLINE_MS = 55_000;
