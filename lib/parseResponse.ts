import { overallFromLevels, type OverallScore } from "./rubric";
import { verifyScorecard, type Scorecard, type VerificationStats } from "./scorecard";
import { cleanStanceReason } from "./momentum";

function tryParse<T>(text: string): { ok: true; value: T } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as T };
  } catch {
    return { ok: false };
  }
}

/**
 * Find the end of the balanced {...} block that starts at `start`, skipping braces inside
 * JSON strings. Returns -1 if the block never closes.
 */
function matchingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Parse a JSON response from Claude, handling markdown fences and malformed output.
 * Order: the whole text, then fenced blocks, then each "{" position in turn until a
 * balanced object parses.
 */
export function parseResponse<T>(raw: string): T | null {
  // Strip a leading/trailing markdown code fence if present
  let cleaned = raw.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  cleaned = cleaned.trim();

  const whole = tryParse<T>(cleaned);
  if (whole.ok) return whole.value;

  // Fenced blocks anywhere in the text
  for (const fence of raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const fenced = tryParse<T>(fence[1].trim());
    if (fenced.ok) return fenced.value;
  }

  // Each "{" in turn, so prose containing braces before the JSON does not break parsing
  for (let start = cleaned.indexOf("{"); start !== -1; start = cleaned.indexOf("{", start + 1)) {
    const end = matchingBrace(cleaned, start);
    if (end === -1) continue;
    const candidate = tryParse<T>(cleaned.slice(start, end + 1));
    if (candidate.ok) return candidate.value;
  }
  return null;
}

/** The momentum or stance evaluator's reply, read for the route. */
export interface EvaluatorReply {
  /** 0–100, or null when the reply holds no finite score (the route then shows 50). */
  score: number | null;
  /** The reason, cleaned by cleanStanceReason; null with no score, or when nothing usable is left. */
  reason: string | null;
}

/** Keys a reason has been seen under. The prompt asks for "reason"; the others are read too. */
const REASON_KEYS = ["reason", "rationale", "explanation", "why"] as const;

function scoreOf(value: unknown): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null;
}

/** The first string under a reason key (any case), or undefined. */
function reasonOf(obj: Record<string, unknown>): unknown {
  const lower = new Map(Object.entries(obj).map(([k, v]) => [k.toLowerCase(), v]));
  for (const key of REASON_KEYS) {
    const v = lower.get(key);
    if (typeof v === "string") return v;
  }
  return undefined;
}

/**
 * Read a reply that is almost JSON: the shape {"score": n, "reason": "..."} with double quotes
 * left unescaped inside the reason (He checked "did I get that right"), which JSON.parse
 * refuses. The score is the first number after "score"; the reason runs from its opening quote
 * to the first quote that is followed by the end of the object or by the next key.
 */
function lenientEvaluatorReply(text: string): { score: number | null; reason: unknown } {
  const scoreMatch = /"score"\s*:\s*"?\s*(-?\d+(?:\.\d+)?)/i.exec(text);
  const score = scoreMatch ? scoreOf(Number(scoreMatch[1])) : null;
  const open = /"(?:reason|rationale|explanation|why)"\s*:\s*"/i.exec(text);
  if (!open) return { score, reason: undefined };
  const rest = text.slice(open.index + open[0].length);
  const close = /"\s*(?:,\s*"[A-Za-z_]+"\s*:|\})/.exec(rest);
  if (!close) return { score, reason: undefined };
  const reason = rest
    .slice(0, close.index)
    .replace(/\\n/g, " ")
    .replace(/\\(["\\/])/g, "$1");
  return { score, reason };
}

/**
 * Parse the momentum or stance evaluator's reply, so that a valid reply always yields its
 * reason. Reads, in order: the JSON object (bare, fenced, or after prose, via parseResponse),
 * then, if that has no finite score, the same shape with unescaped quotes inside the reason.
 * The reason is taken from "reason" or a near synonym, and is kept only with a finite score.
 * A reply cut off at the token ceiling never reaches here: readModelText returns "" for it.
 */
export function parseEvaluatorReply(raw: string): EvaluatorReply {
  const parsed = parseResponse<unknown>(raw);
  let score: number | null = null;
  let reason: unknown;
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    score = scoreOf(obj.score);
    reason = reasonOf(obj);
  }
  if (score === null) ({ score, reason } = lenientEvaluatorReply(raw));
  if (score === null) return { score: null, reason: null };
  return { score, reason: cleanStanceReason(reason) };
}

/**
 * Parsed drill response.
 */
export interface ParsedDrillResponse {
  score: number;
  verdict: string;
  whatWorked: string[];
  whatToImprove: string[];
}

/**
 * Parse drill grading response with safe fallbacks.
 */
export function parseDrillResponse(raw: string): ParsedDrillResponse | null {
  const parsed = parseResponse<Record<string, unknown>>(raw);
  if (!parsed || typeof parsed.score !== "number") return null;

  return {
    score: Math.max(0, Math.min(100, parsed.score)),
    verdict: typeof parsed.verdict === "string" ? parsed.verdict : "No verdict provided.",
    whatWorked: Array.isArray(parsed.whatWorked) ? (parsed.whatWorked as string[]).slice(0, 3) : [],
    whatToImprove: Array.isArray(parsed.whatToImprove) ? (parsed.whatToImprove as string[]).slice(0, 3) : [],
  };
}

/**
 * Plan adherence data from debrief when prep plan was provided.
 */
export interface PlanAdherence {
  score: number;
  assessment: string;
  stuckTo: string[];
  deviations: string[];
}

/**
 * The debrief as the route uses it: a verified scorecard (every quote checked against the
 * user's own messages, see lib/scorecard.ts), the overall score computed from its levels,
 * turn annotations and, with a prep plan, plan adherence.
 */
export interface ParsedDebrief {
  scorecard: Scorecard;
  stats: VerificationStats;
  overall: OverallScore;
  annotations: string[];
  planAdherence?: PlanAdherence;
}

function planAdherenceOf(raw: unknown): PlanAdherence | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const p = raw as Record<string, unknown>;
  if (typeof p.score !== "number" || !Number.isFinite(p.score)) return undefined;
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 3) : [];
  return {
    score: Math.round(Math.max(0, Math.min(100, p.score))),
    assessment: typeof p.assessment === "string" ? p.assessment : "",
    stuckTo: strings(p.stuckTo),
    deviations: strings(p.deviations),
  };
}

/**
 * The entries of every "competencies" array that sits directly in the reply's top-level object,
 * in order, or null when the key appears fewer than twice there. The grader sometimes writes the
 * key once per competency (`"competencies": [{...discovery}], "competencies": [{...listening}], …`).
 * That is valid JSON, but JSON.parse keeps only the last value, so all but one rating would be
 * lost and the overall withheld. The scan skips strings, so a quote containing the word cannot
 * match; an array that does not parse is skipped.
 */
export function repeatedCompetencyEntries(raw: string): unknown[] | null {
  const KEY = '"competencies"';
  let depth = 0;
  let inString = false;
  let escaped = false;
  let found = 0;
  const entries: unknown[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      if (depth === 1 && raw.startsWith(KEY, i)) {
        const colon = /^\s*:\s*\[/.exec(raw.slice(i + KEY.length));
        if (colon) {
          const open = i + KEY.length + colon[0].length - 1;
          const close = matchingBracket(raw, open);
          if (close !== -1) {
            found++;
            const arr = tryParse<unknown>(raw.slice(open, close + 1));
            if (arr.ok && Array.isArray(arr.value)) entries.push(...arr.value);
            i = close;
            continue;
          }
        }
      }
      inString = true;
    } else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") depth--;
  }
  return found >= 2 ? entries : null;
}

/** The end of the balanced [...] block that starts at `start`, skipping strings; -1 if it never closes. */
function matchingBracket(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Parse and verify the grader's reply against the user's messages (turn order). Null when the
 * reply is not JSON or has no competency list: the route's "Failed to analyze" path. A reply that
 * repeats the "competencies" key has its arrays joined (repeatedCompetencyEntries).
 */
export function parseDebriefResponse(raw: string, userMessages: readonly string[]): ParsedDebrief | null {
  const parsed = parseResponse<Record<string, unknown>>(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const repeated = repeatedCompetencyEntries(raw);
  if (repeated && repeated.length > (Array.isArray(parsed.competencies) ? parsed.competencies.length : 0)) {
    parsed.competencies = repeated;
  }
  const verified = verifyScorecard(parsed, userMessages);
  if (!verified) return null;
  const annotations = Array.isArray(parsed.annotations)
    ? parsed.annotations.filter((a): a is string => typeof a === "string").slice(0, userMessages.length)
    : [];
  return {
    scorecard: verified.scorecard,
    stats: verified.stats,
    overall: overallFromLevels(verified.scorecard.competencies),
    annotations,
    planAdherence: planAdherenceOf(parsed.planAdherence),
  };
}
