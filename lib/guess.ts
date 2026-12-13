import { STRATEGIES } from "@/lib/strategies";

/**
 * The strategy guess of a Personal game against a Random (hidden) strategy, as the debrief
 * response carries it. Client-safe: types, reasons, readers and copy only.
 *
 * The server scores one guess per sealed session: the first debrief of the session that parses
 * claims it. A later debrief of the same session (a re-request, or a branch of it) names the
 * strategy as before but answers an unscored guess, and so does a debrief whose claim could not
 * be recorded (the store was unavailable: scoring fails closed).
 */

export const GUESS_UNSCORED_REASONS = ["already_scored", "unavailable"] as const;
export type GuessUnscoredReason = (typeof GUESS_UNSCORED_REASONS)[number];

/** A guess the server scored against the sealed strategy. */
export interface ScoredGuess {
  guessedId: string;
  correct: boolean;
}

/** A guess the server did not score; it has no `correct`. */
export interface UnscoredGuess {
  guessedId: string;
  scored: false;
  reason: GuessUnscoredReason;
}

export type GuessResult = ScoredGuess | UnscoredGuess;

export function isGuessUnscoredReason(value: unknown): value is GuessUnscoredReason {
  return typeof value === "string" && (GUESS_UNSCORED_REASONS as readonly string[]).includes(value);
}

export function isUnscoredGuess(guess: GuessResult): guess is UnscoredGuess {
  return "scored" in guess && guess.scored === false;
}

/** The short line shown in place of the verdict when a guess was not scored. */
export function unscoredGuessLine(reason: GuessUnscoredReason): string {
  return reason === "already_scored"
    ? "This session's guess was already scored."
    : "The guess could not be scored right now.";
}

/**
 * Read the debrief response's `guess` defensively: a known strategy id with either a boolean
 * `correct`, or `scored: false` and a known reason. Anything else is null.
 */
export function readGuessResult(raw: unknown): GuessResult | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const { guessedId } = obj;
  if (typeof guessedId !== "string" || !STRATEGIES.some((s) => s.id === guessedId)) return null;
  if (obj.scored === false) {
    if (!isGuessUnscoredReason(obj.reason) || "correct" in obj) return null;
    return { guessedId, scored: false, reason: obj.reason };
  }
  if (typeof obj.correct !== "boolean" || "scored" in obj) return null;
  return { guessedId, correct: obj.correct };
}

/**
 * The session fields a guess is saved as: a scored guess as `strategyGuess`, an unscored one as
 * `unscoredGuess` (kept apart so it never counts in the guess accuracy), none as nothing.
 */
export function guessSessionFields(
  guess: GuessResult | null
): { strategyGuess?: ScoredGuess; unscoredGuess?: { guessedId: string; reason: GuessUnscoredReason } } {
  if (!guess) return {};
  if (isUnscoredGuess(guess)) return { unscoredGuess: { guessedId: guess.guessedId, reason: guess.reason } };
  return { strategyGuess: { guessedId: guess.guessedId, correct: guess.correct } };
}
