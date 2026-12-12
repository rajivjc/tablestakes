/**
 * The evidence scorecard: its shape, and the checks that make every rating rest on the
 * player's own words. Pure and client-safe: the API route runs it on the grader's reply, and
 * lib/storage runs it again on every stored or imported session.
 *
 * Checks (verifyScorecard):
 * - Every quote must be a verbatim substring of the user message of the turn it cites (or, when
 *   the cited turn is wrong, of exactly one other user message, whose turn is then cited), after
 *   whitespace normalisation (runs of whitespace become one space) and folding curly quotes and
 *   dashes to ASCII (foldPunctuation); case and other punctuation must match. It must not start or end mid-word, and it must be at least two
 *   words or eight characters unless it is the whole message (isVerbatim). Others are dropped.
 * - A level of 1 or more with no surviving quote becomes 0, with why = UNVERIFIED_WHY.
 * - A rewrite whose `original` is not verbatim in its turn is dropped.
 * - A language flag whose quote is not verbatim in its turn is dropped.
 * - Levels are rounded and clamped to 0–3; turn numbers outside 1..turns are dropped; text is
 *   capped in words; lists are capped in length; unknown competency ids are dropped and
 *   missing ones are filled in as not observed.
 */

import {
  COMPETENCIES,
  NOT_ASSESSED_WHY,
  RUBRIC_VERSION,
  UNVERIFIED_WHY,
  isCompetencyId,
  type CompetencyId,
  type CompetencyLevel,
} from "./rubric";

export interface Evidence {
  /** 1-based turn number. */
  turn: number;
  /** Verbatim excerpt of that turn's user message (whitespace collapsed). */
  quote: string;
}

export interface CompetencyRating {
  id: CompetencyId;
  level: CompetencyLevel;
  evidence: Evidence[];
  /** One line, at most WHY_MAX_WORDS words. */
  why: string;
}

export interface Rewrite {
  turn: number;
  /** Verbatim excerpt of that turn's user message. */
  original: string;
  /** The stronger line, at most BETTER_MAX_WORDS words. */
  better: string;
  competency: CompetencyId;
}

/** A client-conversation risk in the player's wording. A practice aid: never scored. */
export interface ClientLanguageFlag {
  turn: number;
  quote: string;
  issue: string;
}

export interface Scorecard {
  rubricVersion: number;
  /** One entry per rubric competency, in COMPETENCIES order. */
  competencies: CompetencyRating[];
  rewrites: Rewrite[];
  /** One sentence, at most NEXT_TIME_MAX_WORDS words. Empty when the grader gave none. */
  nextTime: string;
  languageFlags: ClientLanguageFlag[];
}

/** What verification kept and dropped, for logs and the eval. */
export interface VerificationStats {
  quotes: number;
  verifiedQuotes: number;
  /** Ratings of 1+ set to 0 because no quote survived. */
  downgraded: number;
  rewrites: number;
  verifiedRewrites: number;
  flags: number;
  verifiedFlags: number;
}

export const WHY_MAX_WORDS = 20;
export const BETTER_MAX_WORDS = 40;
export const NEXT_TIME_MAX_WORDS = 25;
export const ISSUE_MAX_WORDS = 20;
export const MAX_EVIDENCE = 2;
export const MAX_REWRITES = 3;
export const MAX_FLAGS = 4;
/** Longest quote kept, in characters (a quote is meant to be a phrase, not a whole message). */
export const MAX_QUOTE_CHARS = 400;

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Collapse every run of whitespace to one space and trim. */
export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * For matching only: fold typographic quotes and dashes to their ASCII forms, one character for
 * one, so positions are unchanged. iOS keyboards type curly apostrophes ("I’d") while the grader
 * often quotes them straight ("I'd"); without this a real quote would be dropped.
 */
export function foldPunctuation(text: string): string {
  return text
    .replace(/[\u2018\u2019\u201A\u201B\u02BC\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, "-");
}

/** A quote shorter than this (and under MIN_QUOTE_WORDS words) must be the whole message. */
export const MIN_QUOTE_CHARS = 8;
/** A quote of this many words or more is long enough, whatever its length in characters. */
export const MIN_QUOTE_WORDS = 2;

const WORD_CHAR = /[\p{L}\p{N}]/u;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

/**
 * True when `quote` appears in `message` exactly, after whitespace normalisation and
 * foldPunctuation of both, and
 * stands on its own as evidence:
 * - it neither starts nor ends in the middle of a word ("65 f" in "165 for" is refused);
 * - it is at least MIN_QUOTE_WORDS words or MIN_QUOTE_CHARS characters long, unless it is the
 *   whole message ("ok" quoted from a message that is just "ok" is kept; "e" is not).
 */
export function isVerbatim(quote: unknown, message: unknown): boolean {
  if (typeof quote !== "string" || typeof message !== "string") return false;
  const q = foldPunctuation(normalizeWhitespace(quote));
  const m = foldPunctuation(normalizeWhitespace(message));
  if (!q) return false;
  if (q !== m && q.split(" ").length < MIN_QUOTE_WORDS && q.length < MIN_QUOTE_CHARS) return false;
  for (let at = m.indexOf(q); at !== -1; at = m.indexOf(q, at + 1)) {
    const end = at + q.length;
    const midWordStart = isWordChar(m[at - 1]) && isWordChar(q[0]);
    const midWordEnd = isWordChar(m[end]) && isWordChar(q[q.length - 1]);
    if (!midWordStart && !midWordEnd) return true;
  }
  return false;
}

/** At most `max` words; longer text is cut and ends with an ellipsis. */
export function capWords(text: string, max: number): string {
  const words = normalizeWhitespace(text).split(" ").filter(Boolean);
  if (words.length <= max) return words.join(" ");
  return `${words.slice(0, max).join(" ").replace(/[.,;:!?]+$/, "")}…`;
}

function text(value: unknown, maxWords: number): string {
  return typeof value === "string" ? capWords(value, maxWords) : "";
}

function turnOf(value: unknown, turns: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= turns ? value : null;
}

function levelOf(value: unknown): CompetencyLevel | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(3, Math.round(value))) as CompetencyLevel;
}

/**
 * A quote that cites a valid turn and appears verbatim in it, normalised; otherwise null.
 * When the cited turn is wrong but the words are verbatim in exactly one other user message,
 * the turn is corrected: the words are still the user's own, only the number was off. A quote
 * found in no user message (for example the other side's line) or in several stays dropped.
 */
function verifiedQuote(turnRaw: unknown, quoteRaw: unknown, userMessages: string[]): Evidence | null {
  const turn = turnOf(turnRaw, userMessages.length);
  if (turn === null || typeof quoteRaw !== "string") return null;
  const quote = normalizeWhitespace(quoteRaw);
  if (!quote || quote.length > MAX_QUOTE_CHARS) return null;
  if (isVerbatim(quote, userMessages[turn - 1])) return { turn, quote };
  const elsewhere: number[] = [];
  userMessages.forEach((m, i) => {
    if (i !== turn - 1 && isVerbatim(quote, m)) elsewhere.push(i + 1);
  });
  return elsewhere.length === 1 ? { turn: elsewhere[0], quote } : null;
}

/**
 * Build a verified scorecard from untrusted input (the grader's JSON, or a stored scorecard)
 * and the user's messages in turn order. Returns null only when there is no competency list.
 * `rubricVersion` is the version the result is labelled with: the current one for a fresh
 * grade, or the version a stored scorecard names (any of KNOWN_RUBRIC_VERSIONS; the checks
 * and the levels are the same in every version).
 */
export function verifyScorecard(
  raw: unknown,
  userMessages: readonly unknown[],
  rubricVersion: number = RUBRIC_VERSION
): { scorecard: Scorecard; stats: VerificationStats } | null {
  if (!isObj(raw) || !Array.isArray(raw.competencies)) return null;
  const messages = userMessages.map((m) => (typeof m === "string" ? m : ""));
  const stats: VerificationStats = {
    quotes: 0,
    verifiedQuotes: 0,
    downgraded: 0,
    rewrites: 0,
    verifiedRewrites: 0,
    flags: 0,
    verifiedFlags: 0,
  };

  // First entry per known id wins
  const byId = new Map<CompetencyId, Obj>();
  for (const entry of raw.competencies) {
    if (isObj(entry) && isCompetencyId(entry.id) && !byId.has(entry.id)) byId.set(entry.id, entry);
  }

  const competencies: CompetencyRating[] = COMPETENCIES.map(({ id }) => {
    const entry = byId.get(id);
    const level = entry ? levelOf(entry.level) : null;
    if (!entry || level === null) return { id, level: 0, evidence: [], why: NOT_ASSESSED_WHY };
    const why = text(entry.why, WHY_MAX_WORDS);
    if (level === 0) return { id, level: 0, evidence: [], why: why || NOT_ASSESSED_WHY };

    const evidence: Evidence[] = [];
    for (const e of Array.isArray(entry.evidence) ? entry.evidence : []) {
      stats.quotes++;
      const ok = isObj(e) ? verifiedQuote(e.turn, e.quote, messages) : null;
      if (!ok) continue;
      stats.verifiedQuotes++;
      if (evidence.length < MAX_EVIDENCE && !evidence.some((x) => x.turn === ok.turn && x.quote === ok.quote)) {
        evidence.push(ok);
      }
    }
    if (evidence.length === 0) {
      stats.downgraded++;
      return { id, level: 0, evidence: [], why: UNVERIFIED_WHY };
    }
    return { id, level, evidence, why };
  });

  const rewrites: Rewrite[] = [];
  for (const r of Array.isArray(raw.rewrites) ? raw.rewrites : []) {
    stats.rewrites++;
    if (!isObj(r) || !isCompetencyId(r.competency)) continue;
    const original = verifiedQuote(r.turn, r.original, messages);
    const better = text(r.better, BETTER_MAX_WORDS);
    if (!original || !better || better === original.quote) continue;
    if (rewrites.some((x) => x.turn === original.turn && x.original === original.quote)) continue;
    stats.verifiedRewrites++;
    if (rewrites.length < MAX_REWRITES) {
      rewrites.push({ turn: original.turn, original: original.quote, better, competency: r.competency });
    }
  }

  const languageFlags: ClientLanguageFlag[] = [];
  for (const f of Array.isArray(raw.languageFlags) ? raw.languageFlags : []) {
    stats.flags++;
    if (!isObj(f)) continue;
    const quote = verifiedQuote(f.turn, f.quote, messages);
    const issue = text(f.issue, ISSUE_MAX_WORDS);
    if (!quote || !issue) continue;
    stats.verifiedFlags++;
    if (languageFlags.length < MAX_FLAGS) languageFlags.push({ turn: quote.turn, quote: quote.quote, issue });
  }

  return {
    scorecard: {
      rubricVersion,
      competencies,
      rewrites,
      nextTime: text(raw.nextTime, NEXT_TIME_MAX_WORDS),
      languageFlags,
    },
    stats,
  };
}

/** The lowest observed competency (ties go to rubric order), or null if none was observed. */
export function lowestObserved(scorecard: Pick<Scorecard, "competencies">): CompetencyRating | null {
  let lowest: CompetencyRating | null = null;
  for (const c of scorecard.competencies) {
    if (c.level < 1) continue;
    if (!lowest || c.level < lowest.level) lowest = c;
  }
  return lowest;
}
