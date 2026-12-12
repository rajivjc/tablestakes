/**
 * Pattern detection for session history.
 * Pure functions — no side effects. Also home to recommendDrill (rule-based next-drill pick).
 */

import { scoredSessions, type SessionResult, type DrillResult } from './storage';
import { DRILL_TYPES, type DrillType } from './drillScenarios';
import { COMPETENCIES, type CompetencyId } from './rubric';
import { getPackById } from './packs';

export interface PatternInsight {
  type: 'streak' | 'weakness' | 'strength' | 'improvement' | 'decline';
  message: string;
}

function stdDeviation(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const squaredDiffs = values.map((v) => (v - mean) ** 2);
  return Math.sqrt(squaredDiffs.reduce((a, b) => a + b, 0) / values.length);
}

/** A pack title in curly quotes, without doubling quotes the title already has. */
function quoted(title: string): string {
  return `\u201c${title.replace(/^["\u201c\u201d]+|["\u201c\u201d]+$/g, '')}\u201d`;
}

export function detectPatterns(allSessions: SessionResult[]): PatternInsight[] {
  // Score patterns read only sessions with an overall score
  const sessions = scoredSessions(allSessions);
  if (sessions.length < 3) return [];

  const insights: PatternInsight[] = [];
  const scores = sessions.map((s) => s.score);
  // sessions are newest-first, so last 3 = [0], [1], [2]
  const last3 = scores.slice(0, 3);

  // 1. Improving trend (newest > middle > oldest)
  if (last3[0] > last3[1] && last3[1] > last3[2]) {
    insights.push({
      type: 'improvement',
      message: "You're on a roll — scores improving over your last 3 sessions.",
    });
  }

  // 2. Declining trend
  if (last3[0] < last3[1] && last3[1] < last3[2]) {
    insights.push({
      type: 'decline',
      message: 'Scores have dipped in your last 3 sessions. Try a different approach.',
    });
  }

  // 3–4. Who played the other side, grouped by mode as well as id: a custom client scenario
  // can carry a strategy id ("hardball") that a Personal session also uses, and the two must
  // not share a group. Personal groups by strategy ("<label> counterparts"); Client
  // conversations by pack, worded per pack. Custom client scenarios are each different, so
  // they form no group.
  const counterpartGroups = new Map<string, { label: string; client: boolean; scores: number[] }>();
  for (const s of sessions) {
    const mode = s.mode ?? 'personal';
    let key: string;
    let label: string;
    if (mode === 'client') {
      const pack = s.packId ? getPackById(s.packId) : undefined;
      if (!pack) continue;
      key = `client:${pack.id}`;
      label = quoted(pack.title);
    } else {
      key = `personal:${s.strategy.id}`;
      label = s.strategy.name;
    }
    const group = counterpartGroups.get(key) || { label, client: mode === 'client', scores: [] };
    group.scores.push(s.score);
    counterpartGroups.set(key, group);
  }

  // 3. Weakness
  for (const [, group] of counterpartGroups) {
    if (group.scores.length >= 3) {
      const avg = group.scores.reduce((a, b) => a + b, 0) / group.scores.length;
      if (avg < 45) {
        insights.push({
          type: 'weakness',
          message: group.client
            ? `Your reviews on ${group.label} average ${Math.round(avg)}. Worth another run.`
            : `You tend to struggle against ${group.label} counterparts. Practice more against this style.`,
        });
      }
    }
  }

  // 4. Strength
  for (const [, group] of counterpartGroups) {
    if (group.scores.length >= 3) {
      const avg = Math.round(group.scores.reduce((a, b) => a + b, 0) / group.scores.length);
      if (avg > 70) {
        insights.push({
          type: 'strength',
          message: group.client
            ? `Your reviews on ${group.label} average ${avg}.`
            : `You handle ${group.label} counterparts well — avg score ${avg}.`,
        });
      }
    }
  }

  // 5. High score streak
  if (last3.every((s) => s > 70)) {
    insights.push({
      type: 'streak',
      message: 'Strong streak — 3 sessions above 70 in a row.',
    });
  }

  // 6. Low score streak
  if (last3.every((s) => s < 40)) {
    insights.push({
      type: 'streak',
      message: 'Tough stretch. Review your past debriefs for common patterns.',
    });
  }

  // 7. Consistency (last 5 scores)
  if (scores.length >= 5) {
    const last5 = scores.slice(0, 5);
    const sd = stdDeviation(last5);
    if (sd < 8) {
      insights.push({
        type: 'streak',
        message: 'Very consistent performance — your scores barely vary.',
      });
    }
    // 8. Volatility
    if (sd > 25) {
      insights.push({
        type: 'streak',
        message: 'Your scores swing a lot. Your approach may depend too much on the scenario.',
      });
    }
  }

  // Sort: streaks first, then strategy-specific, then statistical
  const typeOrder: Record<string, number> = {
    improvement: 0,
    decline: 0,
    streak: 1,
    weakness: 2,
    strength: 2,
  };

  insights.sort((a, b) => (typeOrder[a.type] ?? 3) - (typeOrder[b.type] ?? 3));

  return insights.slice(0, 3);
}

// ── Drill recommendation ──
//
// recommendDrill picks the next drill type from stored history with fixed, ordered rules.
// The first rule that matches wins. Deterministic: same input, same output, no API call.
// Ties break in DRILL_TYPES order (anchoring, countering, walking away, reframing).
//
//   1. plan        Latest session with a prep plan scored plan adherence below 50.
//   1b. competency Scorecard sessions: the competency with a drill (value framing → reframing,
//                  objections → countering, positions → anchoring) whose mean observed level
//                  across the recent scorecards is lowest, if below 3. Ties go to rubric order.
//                  Competencies with no drill yet (discovery, listening, closing) are skipped.
//   2. missed      A skill appears in missedOpportunities in 2+ of the recent sessions.
//   3. hedging     3+ hedging/vague language flags across recent sessions → anchoring.
//      emotional   2+ emotional language flags across recent sessions → reframing.
//   4. late-slide  Final momentum 15+ below the late-game peak (3 readings before it), 2+ sessions.
//   5. untried     A drill type with no results yet.
//      weakest     The drill type with the lowest average, if that average is below 60.
//   6. default     Anchoring.
//
// Rules 1–4 skip a type the user has just drilled well (last two scores of that type ≥ 80).
// Rules 2–4 read legacy debrief fields, which scorecard sessions leave empty.
// Reason lines are deadpan and at most 12 words.


export type DrillRecommendationRule =
  | 'plan'
  | 'competency'
  | 'missed'
  | 'hedging'
  | 'emotional'
  | 'late-slide'
  | 'untried'
  | 'weakest'
  | 'default';

export interface DrillRecommendation {
  type: DrillType;
  reason: string;
  rule: DrillRecommendationRule;
}

/** How many of the newest sessions the debrief rules look at. */
export const RECOMMENDATION_WINDOW = 5;

const DRILL_ORDER: DrillType[] = DRILL_TYPES.map((d) => d.type);

/** Keywords that tie free-text debrief lines to a drill type. Checked case-insensitively. Shared with lib/skills.ts. */
export const SKILL_KEYWORDS: Record<DrillType, RegExp> = {
  anchoring: /\banchor|opening (offer|number|ask|move|position)|first (number|offer)|name[sd]? a (number|figure|price)|specific (number|figure|ask)/i,
  countering: /\bcounter|concession|conced|gave (ground|in|away)|caved|push(ed|ing)? back|trade[sd]?\b|trading|in return|reciproc/i,
  'walking-away': /walk[- ]?away|\bbatna\b|alternative|\bfloor\b|bottom line|\bleave\b|\bleaving\b|competing offer|other options?/i,
  reframing: /refram|\bframe\b|framing|underlying|interests?\b|mutual|shared (goal|problem)|perspective|reposition/i,
};

const REASONS = {
  plan: 'You broke your own plan last time. Practice holding the line.',
  competency: {
    value: 'Value framing rates lowest on your scorecards. Tie price to outcomes.',
    objections: 'Objection handling rates lowest on your scorecards. Answer the real concern.',
    positions: 'Positions and concessions rate lowest on your scorecards. Trade, do not give.',
  } as Partial<Record<CompetencyId, string>>,
  missed: {
    anchoring: 'Your debriefs keep flagging the opening number.',
    countering: 'Your debriefs keep flagging concessions you gave too easily.',
    'walking-away': 'Your debriefs keep flagging a missing walk-away or alternative.',
    reframing: 'Your debriefs keep flagging chances to change the frame.',
  } as Record<DrillType, string>,
  hedging: 'You hedge a lot. Practice saying a number and stopping.',
  emotional: 'Emotion keeps steering your replies. Practice shifting the frame.',
  lateSlide: 'You lose ground in the final turns. Practice pushing back.',
  untried: "You haven't tried this drill yet.",
  weakest: 'Your lowest drill average so far. Worth another round.',
  default: 'Start with the opening move. The rest follows from it.',
};

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function numbers(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    : [];
}

function average(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Drill types whose two most recent results both scored 80 or more. */
function recentlyMastered(drills: DrillResult[]): Set<DrillType> {
  const mastered = new Set<DrillType>();
  for (const type of DRILL_ORDER) {
    const recent = drills.filter((d) => d.type === type).slice(0, 2);
    if (recent.length === 2 && recent.every((d) => d.score >= 80)) mastered.add(type);
  }
  return mastered;
}

/** Final momentum is 15+ below the late-game peak: the three readings just before it. */
function slidLate(momentum: number[]): boolean {
  if (momentum.length < 4) return false;
  const latePeak = Math.max(...momentum.slice(-4, -1));
  return latePeak - momentum[momentum.length - 1] >= 15;
}

/**
 * Recommend the next drill type from stored negotiation sessions and drill results.
 * Both lists are expected newest-first, as lib/storage returns them. Malformed entries are
 * ignored rather than thrown on.
 */
export function recommendDrill(sessions: SessionResult[], drills: DrillResult[]): DrillRecommendation {
  const recent = (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s && typeof s === 'object')
    .slice(0, RECOMMENDATION_WINDOW);
  const drillList = (Array.isArray(drills) ? drills : []).filter(
    (d) => d && DRILL_ORDER.includes(d.type) && typeof d.score === 'number' && Number.isFinite(d.score)
  );
  const mastered = recentlyMastered(drillList);
  const allowed = (type: DrillType) => !mastered.has(type);

  // 1. Plan adherence: the latest session that had a plan
  const planned = recent.find((s) => s.planAdherence && typeof s.planAdherence.score === 'number');
  if (planned && planned.planAdherence!.score < 50 && allowed('walking-away')) {
    return { type: 'walking-away', reason: REASONS.plan, rule: 'plan' };
  }

  // 1b. Lowest observed competency on the recent scorecards (competencies with a drill only)
  const levels = new Map<CompetencyId, number[]>();
  for (const s of recent) {
    for (const c of Array.isArray(s.scorecard?.competencies) ? s.scorecard!.competencies : []) {
      if (!c || typeof c.level !== 'number' || c.level < 1 || c.level > 3) continue;
      levels.set(c.id, [...(levels.get(c.id) ?? []), c.level]);
    }
  }
  let lowest: { id: CompetencyId; type: DrillType; avg: number } | null = null;
  for (const { id, drill } of COMPETENCIES) {
    const seen = levels.get(id);
    if (!drill || !seen || !allowed(drill)) continue;
    const avg = average(seen);
    if (avg < 3 && (!lowest || avg < lowest.avg)) lowest = { id, type: drill, avg };
  }
  if (lowest) {
    return { type: lowest.type, reason: REASONS.competency[lowest.id] as string, rule: 'competency' };
  }

  // 2. Repeated misses: count sessions whose missedOpportunities mention each skill
  const missedIn: Record<DrillType, number> = { anchoring: 0, countering: 0, 'walking-away': 0, reframing: 0 };
  const usedIn: Record<DrillType, number> = { anchoring: 0, countering: 0, 'walking-away': 0, reframing: 0 };
  for (const s of recent) {
    const missed = strings(s.debrief?.missedOpportunities);
    const used = strings(s.debrief?.tacticsUsed);
    for (const type of DRILL_ORDER) {
      if (missed.some((line) => SKILL_KEYWORDS[type].test(line))) missedIn[type]++;
      if (used.some((line) => SKILL_KEYWORDS[type].test(line))) usedIn[type]++;
    }
  }
  // Most sessions with the miss; then the skill used least; then DRILL_TYPES order
  const missedPick = DRILL_ORDER.filter((t) => missedIn[t] >= 2 && allowed(t)).sort(
    (a, b) => missedIn[b] - missedIn[a] || usedIn[a] - usedIn[b] || DRILL_ORDER.indexOf(a) - DRILL_ORDER.indexOf(b)
  )[0];
  if (missedPick) {
    return { type: missedPick, reason: REASONS.missed[missedPick], rule: 'missed' };
  }

  // 3. Language flags across recent sessions
  let hedging = 0;
  let emotional = 0;
  for (const s of recent) {
    const flags = Array.isArray(s.debrief?.languageFlags) ? s.debrief.languageFlags : [];
    for (const flag of flags) {
      if (flag?.type === 'hedging' || flag?.type === 'vague') hedging++;
      if (flag?.type === 'emotional') emotional++;
    }
  }
  if (hedging >= 3 && allowed('anchoring')) {
    return { type: 'anchoring', reason: REASONS.hedging, rule: 'hedging' };
  }
  if (emotional >= 2 && allowed('reframing')) {
    return { type: 'reframing', reason: REASONS.emotional, rule: 'emotional' };
  }

  // 4. Late momentum slide
  const slides = recent.filter((s) => slidLate(numbers(s.momentum))).length;
  if (slides >= 2 && allowed('countering')) {
    return { type: 'countering', reason: REASONS.lateSlide, rule: 'late-slide' };
  }

  // 5. Drill coverage, then the weakest drill average
  const untried = DRILL_ORDER.find((t) => !drillList.some((d) => d.type === t));
  if (untried && drillList.length > 0) {
    return { type: untried, reason: REASONS.untried, rule: 'untried' };
  }
  if (drillList.length > 0) {
    const averages = DRILL_ORDER.map((t) => ({
      type: t,
      avg: average(drillList.filter((d) => d.type === t).map((d) => d.score)),
    }));
    const weakest = averages.reduce((lo, cur) => (cur.avg < lo.avg ? cur : lo));
    if (weakest.avg < 60) {
      return { type: weakest.type, reason: REASONS.weakest, rule: 'weakest' };
    }
  }

  // 6. Default
  return { type: 'anchoring', reason: REASONS.default, rule: 'default' };
}
