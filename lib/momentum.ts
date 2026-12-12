/**
 * Momentum display helpers. One threshold table drives both the meter's label and its
 * tone, so the two can never disagree. Values are the evaluator's 0-100 score, 50 = even.
 * Personal mode reads it as momentum (Them / You); Client conversations as the client's stance.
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

/**
 * Client conversations mode: the same 0-100 reading shown as the client's stance, with
 * neutral labels (no winning or losing). The thresholds match MOMENTUM_BANDS.
 */
export const STANCE_BANDS: readonly Band[] = [
  { below: 30, label: "Resistant", tone: "them" },
  { below: 45, label: "Guarded", tone: "them" },
  { below: 55, label: "Neutral", tone: "even" },
  { below: 70, label: "Open", tone: "you" },
  { below: Infinity, label: "Receptive", tone: "you" },
];

function bandOf(bands: readonly Band[], score: number): Band {
  return bands.find((b) => score < b.below) ?? bands[bands.length - 1];
}

export function momentumBand(score: number): Band {
  return bandOf(MOMENTUM_BANDS, score);
}

export function stanceBand(score: number): Band {
  return bandOf(STANCE_BANDS, score);
}

/** Longest stance reason shown under the meter, in words. */
export const STANCE_REASON_MAX_WORDS = 12;

/**
 * The evaluator's short reason, cleaned for display: a single line, at most
 * STANCE_REASON_MAX_WORDS words (longer ones are cut with an ellipsis), no braces and nothing
 * that could start a tag ("<b", "</", "<!", also "< b" with spaces), so never raw JSON or markup.
 * An arrow or a ">" comparison ("->", "<->", "> 50") is plain text and is kept; a "<" before a
 * letter ("a < b") is refused with the tags, which only drops that reason. Leading dashes and bullets, and wrapping double quotes, are
 * dropped, and a reason with no letter or digit left (a lone "-", "—" or "...") is no reason:
 * null, so the meter renders nothing rather than a stray mark.
 */
export function cleanStanceReason(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const line = raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-\u2010-\u2015\u2022*\s]+/, "")
    .replace(/^["\u201C]([^"\u201C\u201D]*)["\u201D]$/, "$1")
    .trim();
  if (!line || !/[\p{L}\p{N}]/u.test(line) || /[{}]|<\s*[/!?a-z]/i.test(line)) return null;
  const words = line.split(" ");
  if (words.length <= STANCE_REASON_MAX_WORDS) return line.slice(0, 120);
  return words.slice(0, STANCE_REASON_MAX_WORDS).join(" ").replace(/[,;:.!?-]+$/, "").slice(0, 118) + "\u2026";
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
