/**
 * Skill profile for the History radar. Pure and deterministic.
 *
 * One axis per drill type, each 0–100 or null when there is no evidence:
 * - Drill evidence: the scores of the last 10 drill results of that type.
 * - Scorecard evidence (sessions with a scorecard, among the last 5): each observed level of
 *   the competency that maps to the axis (lib/rubric.ts COMPETENCIES[].drill: value framing →
 *   Reframing, handling objections → Countering, positions and concessions → Anchoring) counts
 *   once, as level / 3 × 100 (33, 67 or 100). Not observed adds nothing. No competency maps
 *   to Walking Away, so that axis reads drills (and legacy debriefs) only.
 * - Legacy debrief evidence (sessions without a scorecard, among the last 5): matched with the
 *   keyword map recommendDrill uses (lib/patterns.ts SKILL_KEYWORDS). A session whose
 *   tacticsUsed mentions the skill is one positive; one whose missedOpportunities mentions it is
 *   one negative (a session can be both). Score = (positives + 1) / (positives + negatives + 2)
 *   × 100, so one mention moves the score to 67 or 33, not 100 or 0.
 * - Blend: a weighted average where each drill result, each observed level and each legacy
 *   mention counts once.
 */

import { DRILL_TYPES, type DrillType } from "./drillScenarios";
import { SKILL_KEYWORDS } from "./patterns";
import { COMPETENCIES } from "./rubric";
import type { DrillResult, SessionResult } from "./storage";

export const SKILL_DRILL_WINDOW = 10;
export const SKILL_SESSION_WINDOW = 5;

export type SkillSource = "drills" | "debriefs" | "both";

export interface SkillAxis {
  type: DrillType;
  /** Display label, e.g. "Walking Away". */
  label: string;
  /** 0–100, rounded; null when there is no evidence. */
  score: number | null;
  /** Evidence count: drill results, observed scorecard levels and legacy debrief mentions. 0 when score is null. */
  n: number;
  source: SkillSource | null;
}

export type SkillProfile = SkillAxis[];

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export function skillProfile(sessions: SessionResult[], drills: DrillResult[]): SkillProfile {
  const recentSessions = (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s && typeof s === "object")
    .slice(0, SKILL_SESSION_WINDOW);
  const drillList = (Array.isArray(drills) ? drills : []).filter(
    (d) =>
      d &&
      typeof d.score === "number" &&
      Number.isFinite(d.score) &&
      DRILL_TYPES.some((t) => t.type === d.type)
  );

  return DRILL_TYPES.map(({ type, label }) => {
    const drillScores = drillList
      .filter((d) => d.type === type)
      .slice(0, SKILL_DRILL_WINDOW)
      .map((d) => Math.max(0, Math.min(100, d.score)));

    const competencyIds = COMPETENCIES.filter((c) => c.drill === type).map((c) => c.id);
    const levelScores: number[] = [];
    let positives = 0;
    let negatives = 0;
    for (const s of recentSessions) {
      if (s.scorecard && Array.isArray(s.scorecard.competencies)) {
        for (const c of s.scorecard.competencies) {
          if (competencyIds.includes(c.id) && c.level >= 1 && c.level <= 3) levelScores.push((c.level / 3) * 100);
        }
        continue;
      }
      if (strings(s.debrief?.tacticsUsed).some((line) => SKILL_KEYWORDS[type].test(line))) positives++;
      if (strings(s.debrief?.missedOpportunities).some((line) => SKILL_KEYWORDS[type].test(line))) negatives++;
    }
    const mentions = positives + negatives;
    const nLevels = levelScores.length;
    const debriefN = mentions + nLevels;

    const nDrills = drillScores.length;
    if (nDrills === 0 && debriefN === 0) {
      return { type, label, score: null, n: 0, source: null };
    }

    const drillSum = drillScores.reduce((a, b) => a + b, 0);
    const mentionSum = mentions ? ((positives + 1) / (mentions + 2)) * 100 * mentions : 0;
    const levelSum = levelScores.reduce((a, b) => a + b, 0);
    const score = Math.round((drillSum + mentionSum + levelSum) / (nDrills + debriefN));
    const source: SkillSource = nDrills && debriefN ? "both" : nDrills ? "drills" : "debriefs";
    return { type, label, score, n: nDrills + debriefN, source };
  });
}

/** The lowest-scoring axis with data (ties go to drill order), or null if none has data. */
export function weakestSkill(profile: SkillProfile): SkillAxis | null {
  let weakest: SkillAxis | null = null;
  for (const axis of profile) {
    if (axis.score === null) continue;
    if (!weakest || axis.score < (weakest.score as number)) weakest = axis;
  }
  return weakest;
}

/** Show the radar once there are at least 3 sessions or 4 drill results. */
export function hasSkillEvidence(sessionCount: number, drillCount: number): boolean {
  return sessionCount >= 3 || drillCount >= 4;
}
