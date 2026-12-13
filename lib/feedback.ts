/**
 * Feedback: the "Send feedback" mail link and the review's "Was this feedback fair?" question.
 * Client-safe and pure apart from the in-memory record of which games were answered.
 *
 * - The mail link carries the address and a fixed subject only: never a body, never anything
 *   from the game, typed by the user or written by the AI.
 * - The fairness answer is one enum-only analytics event (`feedback_fair`, lib/analytics.ts).
 *   One answer per review; a replay's review does not ask again for a game already answered
 *   on this page load (a replay keeps its game's session token, which is the key). The record
 *   is in memory only: nothing is stored, and a reload forgets it.
 */

import { CONTACT_EMAIL } from "./legal";

export const FEEDBACK_SUBJECT = "TableStakes feedback";

/** `mailto:` the contact address with the fixed subject, encoded; no body. */
export function feedbackMailto(): string {
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(FEEDBACK_SUBJECT)}`;
}

export type FairAnswer = "yes" | "partly" | "no";

/** The three answers, in the order the buttons show them, with their labels. */
export const FAIR_ANSWERS: readonly { id: FairAnswer; label: string }[] = [
  { id: "yes", label: "Yes" },
  { id: "partly", label: "Partly" },
  { id: "no", label: "No" },
];

/** The status line under the question, before and after an answer. */
export const FAIRNESS_NOTE = "Optional. Only the answer is counted, as an anonymous total; nothing you wrote is sent.";
export const FAIRNESS_THANKS = "Thanks.";

/**
 * One answer button's state. Once answered every button is `aria-disabled` (never `disabled`,
 * so the button the user just pressed keeps keyboard focus) and the chosen one is pressed.
 */
export function fairButtonState(answer: FairAnswer | null, id: FairAnswer): { ariaDisabled: boolean; pressed: boolean } {
  return { ariaDisabled: answer !== null, pressed: answer === id };
}

const answeredGames = new Set<string>();

/** True when the game with this key (its session token) was answered on this page load. */
export function fairnessAnswered(gameKey: string | null | undefined): boolean {
  return typeof gameKey === "string" && gameKey.length > 0 && answeredGames.has(gameKey);
}

/** Remember that this game was answered; a game without a key is not remembered. */
export function markFairnessAnswered(gameKey: string | null | undefined): void {
  if (typeof gameKey === "string" && gameKey.length > 0) answeredGames.add(gameKey);
}

/** Test hook: forget every answered game. */
export function resetFairnessForTests(): void {
  answeredGames.clear();
}
