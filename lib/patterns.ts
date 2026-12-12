/**
 * Pattern detection for session history.
 * Pure functions — no side effects. Also home to recommendDrill (rule-based next-drill pick).
 */

import { scoredSessions, drillsForMode, type SessionResult, type DrillResult } from './storage';
import {
  CLIENT_DRILL_TYPES,
  DRILL_TYPES,
  PERSONAL_DRILL_TYPES,
  drillScenariosFor,
  isPersonalDrillType,
  type DrillType,
  type PersonalDrillType,
} from './drillScenarios';
import { COMPETENCIES, type CompetencyId } from './rubric';
import { getPackById } from './packs';
import type { Mode } from './modes';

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
// recommendDrill picks the next drill from stored history with fixed, ordered rules, per mode.
// The first rule that matches wins. Deterministic: same input, same output, no API call.
//
// Personal (the default; unchanged since before Client drills existed). Reads all sessions and
// Personal drill results. Ties break in Personal order (anchoring, countering, walking away,
// reframing).
//   1. plan        Latest session with a prep plan scored plan adherence below 50.
//   1b. competency Scorecard sessions: the competency with a Personal drill (value framing →
//                  reframing, objections → countering, positions → anchoring) whose mean observed
//                  level across the recent scorecards is lowest, if below 3. Ties go to rubric
//                  order. Discovery, listening and closing have no Personal drill and are skipped.
//   2. missed      A skill appears in missedOpportunities in 2+ of the recent sessions.
//   3. hedging     3+ hedging/vague language flags across recent sessions → anchoring.
//      emotional   2+ emotional language flags across recent sessions → reframing.
//   4. late-slide  Final momentum 15+ below the late-game peak (3 readings before it), 2+ sessions.
//   5. untried     A drill type with no results yet.
//      weakest     The drill type with the lowest average, if that average is below 60.
//   6. default     Anchoring.
// Rules 1–4 skip a type the user has just drilled well (last two scores of that type ≥ 80).
// Rules 2–4 read legacy debrief fields, which scorecard sessions leave empty.
//
// Client conversations. Reads client sessions and client drill results only, and names one
// client drill (`scenarioId`): the first of that type not yet practised, else the one
// practised longest ago. Ties break in the client moment order (CLIENT_DRILL_TYPES).
//   1. plan        As Personal → walking away.
//   2. competency  All six competencies: the lowest mean observed level on the recent client
//                  scorecards, if below 3, mapped to its client drill (COMPETENCIES[].drill:
//                  discovery → discovery, listening → listening, value → reframing,
//                  objections → countering, positions → anchoring, closing → closing).
//   3. untried     A client moment with no results yet.
//      weakest     The client moment with the lowest average, if below 60.
//   4. default     Discovery.
// Rules 1–2 skip a type just drilled well, as Personal.
//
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
  /** Client conversations only: the client drill to open (unpractised where one is left). */
  scenarioId?: string;
}

/** How many of the newest sessions the debrief rules look at. */
export const RECOMMENDATION_WINDOW = 5;

const DRILL_ORDER: PersonalDrillType[] = [...PERSONAL_DRILL_TYPES];

/**
 * Keywords that tie free-text (legacy) debrief lines to a Personal drill type. Checked
 * case-insensitively. Shared with lib/skills.ts.
 */
export const SKILL_KEYWORDS: Record<PersonalDrillType, RegExp> = {
  anchoring: /\banchor|opening (offer|number|ask|move|position)|first (number|offer)|name[sd]? a (number|figure|price)|specific (number|figure|ask)/i,
  countering: /\bcounter|concession|conced|gave (ground|in|away)|caved|push(ed|ing)? back|trade[sd]?\b|trading|in return|reciproc/i,
  'walking-away': /walk[- ]?away|\bbatna\b|alternative|\bfloor\b|bottom line|\bleave\b|\bleaving\b|competing offer|other options?/i,
  reframing: /refram|\bframe\b|framing|underlying|interests?\b|mutual|shared (goal|problem)|perspective|reposition/i,
};

const REASONS = {
  plan: 'You broke your own plan last time. Practice holding the line.',
  competency: {
    discovery: 'Discovery rates lowest on your scorecards. Ask before you pitch.',
    listening: 'Listening rates lowest on your scorecards. Say back what you heard.',
    value: 'Value framing rates lowest on your scorecards. Tie price to outcomes.',
    objections: 'Objection handling rates lowest on your scorecards. Answer the real concern.',
    positions: 'Positions and concessions rate lowest on your scorecards. Trade, do not give.',
    closing: 'Closing rates lowest on your scorecards. End on a dated next step.',
  } as Record<CompetencyId, string>,
  missed: {
    anchoring: 'Your debriefs keep flagging the opening number.',
    countering: 'Your debriefs keep flagging concessions you gave too easily.',
    'walking-away': 'Your debriefs keep flagging a missing walk-away or alternative.',
    reframing: 'Your debriefs keep flagging chances to change the frame.',
  } as Record<PersonalDrillType, string>,
  hedging: 'You hedge a lot. Practice saying a number and stopping.',
  emotional: 'Emotion keeps steering your replies. Practice shifting the frame.',
  lateSlide: 'You lose ground in the final turns. Practice pushing back.',
  untried: "You haven't tried this drill yet.",
  weakest: 'Your lowest drill average so far. Worth another round.',
  default: 'Start with the opening move. The rest follows from it.',
  clientDefault: 'Start with a question. The rest follows from the answer.',
};

/** Client "untried" reason: names the moment, e.g. "Not tried yet: opening with a question." */
function untriedClientReason(type: DrillType): string {
  const moment = DRILL_TYPES.find((d) => d.type === type)?.moment ?? type;
  return `Not tried yet: ${moment.charAt(0).toLowerCase()}${moment.slice(1)}.`;
}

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
function recentlyMastered<T extends DrillType>(drills: DrillResult[], order: readonly T[]): Set<T> {
  const mastered = new Set<T>();
  for (const type of order) {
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

/** Well-formed drill results of one mode whose type is in `order`. */
function validDrills(drills: DrillResult[], mode: Mode, order: readonly DrillType[]): DrillResult[] {
  return drillsForMode(
    (Array.isArray(drills) ? drills : []).filter(
      (d) => d && order.includes(d.type) && typeof d.score === 'number' && Number.isFinite(d.score)
    ),
    mode
  );
}

/**
 * The client drill to open for a type: the first not yet practised, else the one whose latest
 * result is oldest. `drills` are client results, newest first.
 */
export function pickClientDrill(type: DrillType, drills: DrillResult[]): string | undefined {
  const scenarios = drillScenariosFor('client').filter((s) => s.type === type);
  let pick: { id: string; lastSeen: number } | undefined;
  for (const s of scenarios) {
    const lastSeen = drills.findIndex((d) => d.scenarioId === s.id);
    if (lastSeen === -1) return s.id;
    if (!pick || lastSeen > pick.lastSeen) pick = { id: s.id, lastSeen };
  }
  return pick?.id;
}

function recommendClientDrill(sessions: SessionResult[], drills: DrillResult[]): DrillRecommendation {
  const recent = (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s && typeof s === 'object' && s.mode === 'client')
    .slice(0, RECOMMENDATION_WINDOW);
  const drillList = validDrills(drills, 'client', CLIENT_DRILL_TYPES);
  const mastered = recentlyMastered(drillList, CLIENT_DRILL_TYPES);
  const allowed = (type: DrillType) => !mastered.has(type);
  const pick = (type: DrillType, reason: string, rule: DrillRecommendationRule): DrillRecommendation => {
    const scenarioId = pickClientDrill(type, drillList);
    return { type, reason, rule, ...(scenarioId ? { scenarioId } : {}) };
  };

  // 1. Plan adherence: the latest client session that had a plan
  const planned = recent.find((s) => s.planAdherence && typeof s.planAdherence.score === 'number');
  if (planned && planned.planAdherence!.score < 50 && allowed('walking-away')) {
    return pick('walking-away', REASONS.plan, 'plan');
  }

  // 2. Lowest observed competency on the recent client scorecards, all six
  const lowest = lowestCompetency(recent, allowed, () => true);
  if (lowest) return pick(lowest.type, REASONS.competency[lowest.id], 'competency');

  // 3. Moment coverage, then the weakest moment average
  const untried = CLIENT_DRILL_TYPES.find((t) => !drillList.some((d) => d.type === t));
  if (untried && drillList.length > 0) return pick(untried, untriedClientReason(untried), 'untried');
  if (drillList.length > 0) {
    const weakest = CLIENT_DRILL_TYPES.map((t) => ({
      type: t,
      avg: average(drillList.filter((d) => d.type === t).map((d) => d.score)),
    })).reduce((lo, cur) => (cur.avg < lo.avg ? cur : lo));
    if (weakest.avg < 60) return pick(weakest.type, REASONS.weakest, 'weakest');
  }

  // 4. Default
  return pick('discovery', REASONS.clientDefault, 'default');
}

/**
 * The competency with the lowest mean observed level on these scorecards, if below 3, among
 * those whose drill is allowed and accepted by `usable`. Ties go to rubric order.
 */
function lowestCompetency(
  recent: SessionResult[],
  allowed: (type: DrillType) => boolean,
  usable: (type: DrillType) => boolean
): { id: CompetencyId; type: DrillType; avg: number } | null {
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
    if (!usable(drill) || !seen || !allowed(drill)) continue;
    const avg = average(seen);
    if (avg < 3 && (!lowest || avg < lowest.avg)) lowest = { id, type: drill, avg };
  }
  return lowest;
}

/**
 * Recommend the next drill from stored negotiation sessions and drill results, for a mode
 * (Personal by default). Both lists are expected newest-first, as lib/storage returns them.
 * Malformed entries are ignored rather than thrown on.
 */
export function recommendDrill(
  sessions: SessionResult[],
  drills: DrillResult[],
  mode: Mode = 'personal'
): DrillRecommendation {
  if (mode === 'client') return recommendClientDrill(sessions, drills);
  const recent = (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s && typeof s === 'object')
    .slice(0, RECOMMENDATION_WINDOW);
  const drillList = validDrills(drills, 'personal', DRILL_ORDER);
  const mastered = recentlyMastered(drillList, DRILL_ORDER);
  const allowed = (type: DrillType) => isPersonalDrillType(type) && !mastered.has(type);

  // 1. Plan adherence: the latest session that had a plan
  const planned = recent.find((s) => s.planAdherence && typeof s.planAdherence.score === 'number');
  if (planned && planned.planAdherence!.score < 50 && allowed('walking-away')) {
    return { type: 'walking-away', reason: REASONS.plan, rule: 'plan' };
  }

  // 1b. Lowest observed competency on the recent scorecards (competencies with a Personal drill only)
  const lowest = lowestCompetency(recent, allowed, isPersonalDrillType);
  if (lowest) {
    return { type: lowest.type, reason: REASONS.competency[lowest.id], rule: 'competency' };
  }

  // 2. Repeated misses: count sessions whose missedOpportunities mention each skill
  const missedIn: Record<PersonalDrillType, number> = { anchoring: 0, countering: 0, 'walking-away': 0, reframing: 0 };
  const usedIn: Record<PersonalDrillType, number> = { anchoring: 0, countering: 0, 'walking-away': 0, reframing: 0 };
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
