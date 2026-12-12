/**
 * Skill profile for the History radar. Pure and deterministic.
 *
 * One axis per drill type, each 0–100 or null when there is no evidence:
 * - Drill evidence: the scores of the last 10 drill results of that type.
 * - Debrief evidence: the last 5 negotiation sessions, matched with the same keyword map
 *   recommendDrill uses (lib/patterns.ts SKILL_KEYWORDS). A session whose tacticsUsed
 *   mentions the skill is one positive; one whose missedOpportunities mentions it is one
 *   negative (a session can be both). Debrief score = (positives + 1) / (positives +
 *   negatives + 2) × 100, so one mention moves the score to 67 or 33, not 100 or 0.
 * - Blend: a weighted average where each drill result and each debrief mention counts once.
 */

import { DRILL_TYPES, type DrillType } from "./drillScenarios";
import { SKILL_KEYWORDS } from "./patterns";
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
  /** Evidence count: drill results used plus debrief mentions. 0 when score is null. */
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

    let positives = 0;
    let negatives = 0;
    for (const s of recentSessions) {
      if (strings(s.debrief?.tacticsUsed).some((line) => SKILL_KEYWORDS[type].test(line))) positives++;
      if (strings(s.debrief?.missedOpportunities).some((line) => SKILL_KEYWORDS[type].test(line))) negatives++;
    }
    const mentions = positives + negatives;

    const nDrills = drillScores.length;
    if (nDrills === 0 && mentions === 0) {
      return { type, label, score: null, n: 0, source: null };
    }

    const drillAvg = nDrills ? drillScores.reduce((a, b) => a + b, 0) / nDrills : 0;
    const debriefScore = mentions ? ((positives + 1) / (mentions + 2)) * 100 : 0;
    const score = Math.round((drillAvg * nDrills + debriefScore * mentions) / (nDrills + mentions));
    const source: SkillSource = nDrills && mentions ? "both" : nDrills ? "drills" : "debriefs";
    return { type, label, score, n: nDrills + mentions, source };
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
