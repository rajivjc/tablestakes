import { overallFromLevels, type OverallScore } from "./rubric";
import { verifyScorecard, type Scorecard, type VerificationStats } from "./scorecard";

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
 * Parse and verify the grader's reply against the user's messages (turn order). Null when the
 * reply is not JSON or has no competency list: the route's "Failed to analyze" path.
 */
export function parseDebriefResponse(raw: string, userMessages: readonly string[]): ParsedDebrief | null {
  const parsed = parseResponse<Record<string, unknown>>(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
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
