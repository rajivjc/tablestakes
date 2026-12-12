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
 * Language flag as returned by the debrief AI.
 */
export interface ParsedLanguageFlag {
  type: string;
  label: string;
  detail: string;
  turnNumber: number;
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
 * Extended debrief response with new Phase 1 fields.
 */
export interface ParsedDebrief {
  overallScore: number;
  annotations: string[];
  keyTakeaway: string;
  tacticsUsed: string[];
  missedOpportunities: string[];
  languageFlags: ParsedLanguageFlag[];
  planAdherence?: PlanAdherence;
}

/**
 * Parse debrief response with safe fallbacks for new fields.
 */
export function parseDebriefResponse(raw: string): ParsedDebrief | null {
  const parsed = parseResponse<Record<string, unknown>>(raw);
  if (!parsed || typeof parsed.overallScore !== 'number') return null;

  return {
    overallScore: parsed.overallScore,
    annotations: Array.isArray(parsed.annotations) ? parsed.annotations as string[] : [],
    keyTakeaway: typeof parsed.keyTakeaway === 'string' ? parsed.keyTakeaway : '',
    tacticsUsed: Array.isArray(parsed.tacticsUsed) ? parsed.tacticsUsed as string[] : [],
    missedOpportunities: Array.isArray(parsed.missedOpportunities) ? parsed.missedOpportunities as string[] : [],
    languageFlags: Array.isArray(parsed.languageFlags)
      ? (parsed.languageFlags as ParsedLanguageFlag[]).filter(
          (f) => f && typeof f.type === 'string' && typeof f.detail === 'string'
        )
      : [],
    planAdherence: parsed.planAdherence && typeof (parsed.planAdherence as Record<string, unknown>).score === 'number'
      ? {
          score: Math.max(0, Math.min(100, (parsed.planAdherence as Record<string, unknown>).score as number)),
          assessment: typeof (parsed.planAdherence as Record<string, unknown>).assessment === 'string'
            ? (parsed.planAdherence as Record<string, unknown>).assessment as string
            : '',
          stuckTo: Array.isArray((parsed.planAdherence as Record<string, unknown>).stuckTo)
            ? ((parsed.planAdherence as Record<string, unknown>).stuckTo as string[]).slice(0, 3)
            : [],
          deviations: Array.isArray((parsed.planAdherence as Record<string, unknown>).deviations)
            ? ((parsed.planAdherence as Record<string, unknown>).deviations as string[]).slice(0, 3)
            : [],
        }
      : undefined,
  };
}
