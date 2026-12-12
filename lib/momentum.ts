/**
 * Momentum display helpers. One threshold table drives both the meter's label and its
 * tone, so the two can never disagree. Values are the evaluator's 0-100 score, 50 = even.
 */

export type MomentumTone = "them" | "even" | "you";

interface Band {
  /** Upper bound, exclusive. */
  below: number;
  label: string;
  tone: MomentumTone;
}

export const MOMENTUM_BANDS: readonly Band[] = [
  { below: 30, label: "They're in control", tone: "them" },
  { below: 45, label: "Slight disadvantage", tone: "them" },
  { below: 55, label: "Even ground", tone: "even" },
  { below: 70, label: "You're ahead", tone: "you" },
  { below: Infinity, label: "You're dominating", tone: "you" },
];

export function momentumBand(score: number): Band {
  return MOMENTUM_BANDS.find((b) => score < b.below) ?? MOMENTUM_BANDS[MOMENTUM_BANDS.length - 1];
}

/** "+6", "−4" (U+2212), "±0": the sign is always written out, never colour alone. */
export function formatDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `−${Math.abs(delta)}`;
  return "±0";
}

/**
 * Meter fill growing from the centre marker: right toward "You" above 50,
 * left toward "Them" below 50. Percentages of the track width.
 */
export function momentumFill(score: number): { left: number; width: number; side: "you" | "them" | "none" } {
  const s = Math.max(0, Math.min(100, score));
  if (s > 50) return { left: 50, width: s - 50, side: "you" };
  if (s < 50) return { left: s, width: 50 - s, side: "them" };
  return { left: 50, width: 0, side: "none" };
}

/** Upper-case initials of a role, e.g. "Engineering manager" → "EM". */
export function monogram(role: string): string {
  return role
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
}
