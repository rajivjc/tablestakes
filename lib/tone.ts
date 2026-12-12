/**
 * Lexical tone and confidence scoring for the user's own negotiation messages.
 *
 * Deterministic, client-side, English only. No model call and no prompt change: this counts
 * phrases, so it measures how assertive the wording is, not whether the strategy was good.
 *
 * Matching rules
 * - Case-insensitive, on word boundaries ("justice" and "just-in-time" do not count as "just").
 * - Curly apostrophes are normalised to straight ones before matching.
 * - Text inside double quotes ("…" or “…”) or curly single quotes (‘…’) is ignored, so
 *   quoting the other side ("you said 'maybe'") does not count against the user. Straight
 *   single quotes are left alone because they double as apostrophes.
 *
 * Confidence per message (documented weights; every term is bounded)
 *   start at BASELINE 60
 *   + 8 per concrete anchor        (max +24)   numbers with currency, %, k/m, units; dates
 *   + 7 per direct ask             (max +21)   "I need", "my number is", imperatives
 *   − 5 per hedge                  (max −30)   "I think", "maybe", "just", … (not counted inside
 *                                               a question or a reflection, see below)
 *   − 8 per apology                (max −16)   "sorry", "apologies", "I'm afraid"
 *   − 8 per permission request     (max −16)   "would it be possible", …
 *   − 10 per self-undercut         (max −20)   "I know this is a lot", …
 *   − 5 if under 4 words (too terse to carry an ask) or over 120 words (rambling)
 *   clamped to 0–100 and rounded. A blank message scores null.
 * Overall confidence is the mean of the non-null per-message scores, rounded.
 *
 * Questions and reflections are not hedges. Asking ("Could you walk me through the budget?")
 * and reflecting back what the other side said ("It sounds like timing matters more than
 * price") are good client behaviour, so hedge words inside a sentence that ends in "?" or
 * opens with a reflection (REFLECTION_OPENERS) are not counted, and a message made mostly of
 * questions is not penalised. A question that names a number or date ("Maybe around $150k?")
 * is a tentative offer, not a question about the other side, so its hedges still count.
 */

export interface SignalCount {
  count: number;
  /** Matched phrases in order of appearance, lowercased as matched */
  phrases: string[];
}

export interface ToneSignals {
  hedges: SignalCount;
  apologies: SignalCount;
  permission: SignalCount;
  undercut: SignalCount;
  anchors: SignalCount;
  directAsks: SignalCount;
  questions: number;
  sentences: number;
  /** questions / sentences, 0 when there are no sentences */
  questionRatio: number;
  words: number;
}

export interface MessageTone {
  /** 0–100, or null for a blank message */
  confidence: number | null;
  signals: ToneSignals;
}

export interface ToneProfile {
  messages: MessageTone[];
  overall: {
    /** Mean of the per-message scores; null when no message could be scored */
    confidence: number | null;
    /** Signal counts summed over all messages; questionRatio over all sentences */
    signals: ToneSignals;
    /** Mean words per scored message */
    averageWords: number;
  };
}

export const TONE_BASELINE = 60;

export const TONE_WEIGHTS = {
  anchor: { each: 8, max: 24 },
  directAsk: { each: 7, max: 21 },
  hedge: { each: -5, max: -30 },
  apology: { each: -8, max: -16 },
  permission: { each: -8, max: -16 },
  undercut: { each: -10, max: -20 },
  length: -5,
} as const;

const TERSE_WORDS = 4;
const RAMBLING_WORDS = 120;

// ── Phrase lists (lowercase; spaces match any whitespace) ──

const HEDGES = [
  "i think", "maybe", "just", "kind of", "sort of", "i guess", "hopefully", "possibly", "a bit",
  "perhaps", "i suppose", "somewhat",
];
const APOLOGIES = ["sorry", "apologies", "apologise", "apologize", "i'm afraid", "i am afraid"];
const PERMISSION = [
  "would it be possible", "is it okay if", "is it ok if", "do you think you could", "would you mind",
  "could i possibly", "if that's okay", "if that's ok", "if that's alright",
];
const UNDERCUT = [
  "i know this is a lot", "i understand if not", "i know it's a big ask", "this might be too much",
  "feel free to say no", "no pressure",
];
const DIRECT_PHRASES = [
  "i need", "i want", "my number is", "i'm asking for", "i am asking for", "i expect", "i require",
  "i won't go below", "i will not go below", "my floor is", "my walk-away is",
];
/** A sentence that opens with one of these reflects the other side's words back: not a hedge. */
const REFLECTION_OPENERS = [
  "it sounds like", "sounds like", "it sounds as if", "it seems like", "it seems that", "so what i'm hearing",
  "what i'm hearing", "what i hear", "if i understand", "if i'm understanding", "if i heard you", "i hear you",
  "i hear that", "you're saying", "you are saying", "you said", "i think you're saying", "i think what you're saying",
  "i think you are saying", "so you're saying", "let me check i understand", "to make sure i understand",
];
/** A sentence that starts with one of these verbs counts as an imperative ask. */
const IMPERATIVE_VERBS = [
  "give", "send", "agree", "confirm", "commit", "sign", "match", "pay", "put", "make", "offer", "move",
  "drop", "meet", "approve", "accept", "take", "tell", "show", "let's", "raise", "cut", "lower",
  "extend", "waive", "deliver",
];

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
}

function phraseRegex(list: string[]): RegExp {
  // Longest first so "would it be possible" wins over shorter overlaps
  const sorted = [...list].sort((a, b) => b.length - a.length).map(escape);
  // Apostrophes and hyphens count as word characters: "it's" and "just-in-time" are single words
  return new RegExp(`(?<![\\w'-])(?:${sorted.join("|")})(?![\\w'-])`, "gi");
}

const HEDGE_RE = phraseRegex(HEDGES);
const APOLOGY_RE = phraseRegex(APOLOGIES);
const PERMISSION_RE = phraseRegex(PERMISSION);
const UNDERCUT_RE = phraseRegex(UNDERCUT);
const DIRECT_RE = phraseRegex(DIRECT_PHRASES);
const REFLECTION_RE = new RegExp(`^(?:so,?\\s+|and\\s+|ok(?:ay)?,?\\s+)?(?:${REFLECTION_OPENERS.map(escape).join("|")})(?![\\w'])`, "i");
const IMPERATIVE_RE = new RegExp(`^(?:${IMPERATIVE_VERBS.map(escape).join("|")})(?![\\w'])`, "i");

const MONTHS =
  "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec";
const WEEKDAYS = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";
const UNITS =
  "hours?|hrs?|days?|weeks?|months?|years?|yrs?|seats?|licen[cs]es?|users?|dollars|euros|pounds|usd|eur|gbp|people|engineers?|percent";
const ANCHOR_RE = new RegExp(
  [
    // Currency amounts: $150, £1,200.50, €90k, $1.2m
    String.raw`[$£€]\s?\d[\d,]*(?:\.\d+)?\s?(?:k|m|bn)?(?![\w])`,
    // Amounts with a currency or scale suffix, percentages and units: 150k, 12%, 3 weeks, 40 seats
    String.raw`(?<![\w$£€.,])\d[\d,]*(?:\.\d+)?\s?(?:(?:k|m|bn)(?![\w])|%|(?:${UNITS})(?![\w]))`,
    // Dates: March 3, 3 March, 3rd of March, 12/31, 12/31/2026, Q3, "by Friday"
    String.raw`(?<![\w])(?:${MONTHS})\.?\s+\d{1,2}(?:st|nd|rd|th)?(?![\w])`,
    String.raw`(?<![\w])\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:${MONTHS})(?![\w])`,
    String.raw`(?<![\w/])\d{1,2}/\d{1,2}(?:/\d{2,4})?(?![\w/])`,
    String.raw`(?<![\w])q[1-4](?![\w])`,
    String.raw`(?<![\w])by\s+(?:${WEEKDAYS})(?![\w])`,
  ].join("|"),
  "gi"
);

// ── Helpers ──

function normalise(text: string): string {
  return text.replace(/[\u2018\u2019]/g, (c) => (c === "\u2019" ? "'" : c));
}

/** Remove quoted passages so the other side's words, quoted back, are not scored. */
export function stripQuoted(text: string): string {
  return text
    .replace(/"[^"]*"/g, " ")
    .replace(/\u201c[^\u201d]*\u201d/g, " ")
    .replace(/\u2018[^\u2018\u2019]*\u2019/g, " ");
}

function collect(re: RegExp, text: string): SignalCount {
  const phrases = (text.match(re) ?? []).map((p) => p.toLowerCase().replace(/\s+/g, " ").trim());
  return { count: phrases.length, phrases };
}

function emptySignals(): ToneSignals {
  const none = (): SignalCount => ({ count: 0, phrases: [] });
  return {
    hedges: none(),
    apologies: none(),
    permission: none(),
    undercut: none(),
    anchors: none(),
    directAsks: none(),
    questions: 0,
    sentences: 0,
    questionRatio: 0,
    words: 0,
  };
}

function sentencesOf(text: string): string[] {
  return (text.match(/[^.!?\n]+[.!?]*/g) ?? []).map((s) => s.trim()).filter((s) => /[a-z0-9]/i.test(s));
}

function bounded(count: number, w: { each: number; max: number }): number {
  const raw = count * w.each;
  return w.max < 0 ? Math.max(w.max, raw) : Math.min(w.max, raw);
}

export function scoreSignals(s: ToneSignals): number {
  let score = TONE_BASELINE;
  score += bounded(s.anchors.count, TONE_WEIGHTS.anchor);
  score += bounded(s.directAsks.count, TONE_WEIGHTS.directAsk);
  score += bounded(s.hedges.count, TONE_WEIGHTS.hedge);
  score += bounded(s.apologies.count, TONE_WEIGHTS.apology);
  score += bounded(s.permission.count, TONE_WEIGHTS.permission);
  score += bounded(s.undercut.count, TONE_WEIGHTS.undercut);
  if (s.words < TERSE_WORDS || s.words > RAMBLING_WORDS) score += TONE_WEIGHTS.length;
  return Math.round(Math.max(0, Math.min(100, score)));
}

/** Signals for one message. Non-strings are treated as blank. */
export function messageSignals(message: unknown): ToneSignals {
  if (typeof message !== "string" || !message.trim()) return emptySignals();
  const text = stripQuoted(normalise(message));
  const sentences = sentencesOf(text);
  const imperatives = sentences
    .map((s) => s.replace(/^[^a-z]+/i, ""))
    .filter((s) => IMPERATIVE_RE.test(s))
    .map((s) => (s.match(IMPERATIVE_RE)?.[0] ?? "").toLowerCase());
  const direct = collect(DIRECT_RE, text);
  const questions = sentences.filter((s) => s.endsWith("?")).length;
  // Hedge words count only in statements and offers: not in questions, not in reflections. A
  // question that names a number ("maybe around $150k?") is an offer, so its hedges still count.
  const statements = sentences
    .filter((s) => !(s.endsWith("?") && !s.match(ANCHOR_RE)) && !REFLECTION_RE.test(s.replace(/^[^a-z]+/i, "")))
    .join("\n");
  return {
    hedges: collect(HEDGE_RE, statements),
    apologies: collect(APOLOGY_RE, text),
    permission: collect(PERMISSION_RE, text),
    undercut: collect(UNDERCUT_RE, text),
    anchors: collect(ANCHOR_RE, text),
    directAsks: { count: direct.count + imperatives.length, phrases: [...direct.phrases, ...imperatives] },
    questions,
    sentences: sentences.length,
    questionRatio: sentences.length ? questions / sentences.length : 0,
    words: (text.match(/[a-z0-9$£€%'’-]+/gi) ?? []).length,
  };
}

function addCounts(a: SignalCount, b: SignalCount): SignalCount {
  return { count: a.count + b.count, phrases: [...a.phrases, ...b.phrases] };
}

/** Score each user message and the set as a whole. */
export function toneProfile(userMessages: string[]): ToneProfile {
  const list = Array.isArray(userMessages) ? userMessages : [];
  const messages: MessageTone[] = list.map((m) => {
    const signals = messageSignals(m);
    const blank = typeof m !== "string" || !m.trim();
    return { confidence: blank ? null : scoreSignals(signals), signals };
  });

  const total = emptySignals();
  for (const { signals: s } of messages) {
    total.hedges = addCounts(total.hedges, s.hedges);
    total.apologies = addCounts(total.apologies, s.apologies);
    total.permission = addCounts(total.permission, s.permission);
    total.undercut = addCounts(total.undercut, s.undercut);
    total.anchors = addCounts(total.anchors, s.anchors);
    total.directAsks = addCounts(total.directAsks, s.directAsks);
    total.questions += s.questions;
    total.sentences += s.sentences;
    total.words += s.words;
  }
  total.questionRatio = total.sentences ? total.questions / total.sentences : 0;

  const scored = messages.filter((m) => m.confidence !== null);
  return {
    messages,
    overall: {
      confidence: scored.length
        ? Math.round(scored.reduce((a, m) => a + (m.confidence as number), 0) / scored.length)
        : null,
      signals: total,
      averageWords: scored.length ? Math.round(total.words / scored.length) : 0,
    },
  };
}

// ── Summary ──

const NUMBER_WORDS = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen", "Twenty",
];

function countWord(n: number, capital: boolean): string {
  const w = n <= 20 ? NUMBER_WORDS[n] : String(n);
  return capital ? w : w.toLowerCase();
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

export interface ToneSummary {
  /** One deadpan line, at most 12 words */
  line: string;
  /**
   * Up to two weakening phrases to cut, most frequent first. Ties go by category (hedges,
   * apologies, permission, undercut), then by first appearance within the category.
   */
  cut: string[];
}

/** One line on the dominant habit, plus the top phrases to cut. */
export function toneSummary(profile: ToneProfile): ToneSummary {
  const scoredMoves = profile?.messages?.filter((m) => m.confidence !== null).length ?? 0;
  if (!profile || scoredMoves === 0) return { line: "Nothing to score yet.", cut: [] };
  const s = profile.overall.signals;
  const moves = `${countWord(scoredMoves, false)} ${plural(scoredMoves, "move", "moves")}`;

  // Phrases to cut: every weakening phrase, ranked by frequency then first appearance
  const order: string[] = [];
  const freq = new Map<string, number>();
  for (const p of [...s.hedges.phrases, ...s.apologies.phrases, ...s.permission.phrases, ...s.undercut.phrases]) {
    if (!freq.has(p)) order.push(p);
    freq.set(p, (freq.get(p) ?? 0) + 1);
  }
  const cut = [...order].sort((a, b) => (freq.get(b) as number) - (freq.get(a) as number) || order.indexOf(a) - order.indexOf(b)).slice(0, 2);

  // The habit costing the most points (before caps) gets the line, if it costs 10 or more
  const costs = [
    { key: "undercut", points: s.undercut.count * 10 },
    { key: "apologies", points: s.apologies.count * 8 },
    { key: "permission", points: s.permission.count * 8 },
    { key: "hedges", points: s.hedges.count * 5 },
  ].sort((a, b) => b.points - a.points);
  const worst = costs[0];

  if (worst.points >= 10) {
    switch (worst.key) {
      case "hedges":
        return { line: `${countWord(s.hedges.count, true)} ${plural(s.hedges.count, "hedge", "hedges")} in ${moves}. Say the number and stop.`, cut };
      case "apologies":
        return { line: `${countWord(s.apologies.count, true)} ${plural(s.apologies.count, "apology", "apologies")} in ${moves}. Nothing to apologize for.`, cut };
      case "permission":
        return { line: `Asked permission ${countWord(s.permission.count, false)} ${plural(s.permission.count, "time", "times")}. You do not need it.`, cut };
      default:
        return { line: `Undercut your own ask ${countWord(s.undercut.count, false)} ${plural(s.undercut.count, "time", "times")}. Stop conceding in advance.`, cut };
    }
  }
  if (s.anchors.count === 0) return { line: "No numbers on the table. Name one.", cut };
  if (s.directAsks.count === 0) return { line: "Numbers, but no ask. Say what you want.", cut };
  return { line: "Specific numbers, direct asks, little hedging. Keep it.", cut };
}

// ── Stored sessions ──

type StoredMessage = { role?: unknown; content?: unknown; userMessage?: unknown };

/**
 * The user's turns from a stored conversation: accepts the live game's `{ role, content }`
 * messages or a stored session's `turns` (`{ userMessage, aiResponse }`). Anything else is skipped.
 */
export function userTurns(messages: unknown): string[] {
  if (!Array.isArray(messages)) return [];
  const out: string[] = [];
  for (const m of messages as StoredMessage[]) {
    if (!m || typeof m !== "object") continue;
    if (typeof m.userMessage === "string") out.push(m.userMessage);
    else if (m.role === "user" && typeof m.content === "string") out.push(m.content);
  }
  return out;
}

/** toneProfile of the user's turns in a stored message array (see userTurns). */
export function toneForSession(messages: unknown): ToneProfile {
  return toneProfile(userTurns(messages));
}
