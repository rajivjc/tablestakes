/**
 * The rubric: the six competencies the debrief rates, their display labels and the score maths.
 * Client-safe (no prompt text). The anchors the grader is given live in lib/server/rubric.ts.
 *
 * Versions: 1 (the first scorecard) and 2 (rewritten anchors: behavioural, with "counts" and
 * "does not count" examples and an explicit line for what level 1 needs). Both use the same six
 * competencies, the same 0–3 levels, equal weights and the same overall maths, so a stored v1
 * scorecard is re-verified and scored exactly like a v2 one (lib/storage.ts sanitizeSession).
 *
 * Levels: 0 not observed, 1 weak, 2 competent, 3 strong. "Not observed" is not a failure:
 * six turns cannot show every competency, so it is left out of the overall score.
 */

import type { DrillType } from "./drillScenarios";

/** The rubric new scorecards are graded against. */
export const RUBRIC_VERSION = 2;

/**
 * Every rubric version a stored scorecard may name and still be read. A scorecard naming any
 * other version is ignored (its session falls back to a legacy score, or is dropped).
 */
export const KNOWN_RUBRIC_VERSIONS: readonly number[] = [1, 2];

export function isKnownRubricVersion(value: unknown): value is number {
  return typeof value === "number" && KNOWN_RUBRIC_VERSIONS.includes(value);
}

export type CompetencyId =
  | "discovery"
  | "listening"
  | "value"
  | "objections"
  | "positions"
  | "closing";

export type CompetencyLevel = 0 | 1 | 2 | 3;

export interface CompetencyInfo {
  id: CompetencyId;
  /** Display label, e.g. "Discovery and questioning". */
  label: string;
  /** Short label for tight spaces, e.g. "Discovery". */
  short: string;
  /**
   * The client drill type recommended for this competency (lib/patterns.ts recommendDrill). In
   * Personal mode only the four Personal types (anchoring, countering, walking away, reframing)
   * are used, so discovery, listening and closing have no Personal drill.
   */
  drill: DrillType;
}

/** Display order. The overall score and every downstream view use this order for ties. */
export const COMPETENCIES: readonly CompetencyInfo[] = [
  { id: "discovery", label: "Discovery and questioning", short: "Discovery", drill: "discovery" },
  { id: "listening", label: "Listening and acknowledging", short: "Listening", drill: "listening" },
  { id: "value", label: "Value framing", short: "Value framing", drill: "reframing" },
  { id: "objections", label: "Handling objections", short: "Objections", drill: "countering" },
  { id: "positions", label: "Positions and concessions", short: "Positions", drill: "anchoring" },
  { id: "closing", label: "Closing and next steps", short: "Closing", drill: "closing" },
];

/**
 * The competency a client drill is graded against, and whose radar axis its score feeds.
 * Walking away is a positions skill (using an alternative, leaving cleanly), so both anchoring
 * and walking-away drills grade against positions and concessions. Countering is graded as
 * objection handling, matching the drill recommended for that competency.
 */
export const DRILL_COMPETENCY: Readonly<Record<DrillType, CompetencyId>> = {
  discovery: "discovery",
  listening: "listening",
  reframing: "value",
  countering: "objections",
  anchoring: "positions",
  "walking-away": "positions",
  closing: "closing",
};

export const COMPETENCY_IDS: readonly CompetencyId[] = COMPETENCIES.map((c) => c.id);

export const LEVEL_LABELS: Record<CompetencyLevel, string> = {
  0: "Not observed",
  1: "Weak",
  2: "Competent",
  3: "Strong",
};

/**
 * Weight of each competency in the overall score. Equal in v1 and v2. The overall is the weighted
 * mean of the observed levels, so a weight only matters relative to the others observed.
 */
export const COMPETENCY_WEIGHTS: Readonly<Record<CompetencyId, number>> = {
  discovery: 1,
  listening: 1,
  value: 1,
  objections: 1,
  positions: 1,
  closing: 1,
};

/** Below this many observed competencies there is no overall score. */
export const MIN_OBSERVED_FOR_SCORE = 2;

/** Text shown in place of a number when too little was observed. */
export const NOT_ENOUGH_EVIDENCE = "Not enough evidence for an overall score";

/** The why line for a rating the server downgraded because no quote survived verification. */
export const UNVERIFIED_WHY = "Evidence could not be verified.";

/** The why line for a competency the grader did not return. */
export const NOT_ASSESSED_WHY = "Not observed in this conversation.";

export function competencyInfo(id: string): CompetencyInfo | undefined {
  return COMPETENCIES.find((c) => c.id === id);
}

export function isCompetencyId(value: unknown): value is CompetencyId {
  return typeof value === "string" && (COMPETENCY_IDS as readonly string[]).includes(value);
}

export interface OverallScore {
  /** 0–100, or null when fewer than MIN_OBSERVED_FOR_SCORE competencies were observed. */
  score: number | null;
  /** How many competencies were observed (level ≥ 1). */
  observed: number;
  /** How many competencies the rubric has. */
  total: number;
}

/**
 * The overall score, computed in code from the levels: round(weighted mean of the observed
 * levels / 3 × 100). Levels outside 1–3 and unknown ids are ignored.
 */
export function overallFromLevels(
  competencies: readonly { id: string; level: number }[]
): OverallScore {
  let weighted = 0;
  let weights = 0;
  let observed = 0;
  const seen = new Set<string>();
  for (const c of competencies) {
    if (!isCompetencyId(c.id) || seen.has(c.id)) continue;
    seen.add(c.id);
    if (!Number.isInteger(c.level) || c.level < 1 || c.level > 3) continue;
    const w = COMPETENCY_WEIGHTS[c.id];
    weighted += w * c.level;
    weights += w;
    observed++;
  }
  const total = COMPETENCIES.length;
  if (observed < MIN_OBSERVED_FOR_SCORE || weights === 0) return { score: null, observed, total };
  return { score: Math.round(((weighted / weights) / 3) * 100), observed, total };
}

/** "4 of 6 observed". */
export function coverageLabel(overall: Pick<OverallScore, "observed" | "total">): string {
  return `${overall.observed} of ${overall.total} observed`;
}
