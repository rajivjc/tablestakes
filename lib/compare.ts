/**
 * Side-by-side comparison of two stored negotiation sessions. Pure and deterministic.
 *
 * compareSessions orders the pair by timestamp (older first), works out deltas, marks list
 * items that appear in both sessions, and writes one deadpan summary line of at most 14 words.
 * Malformed fields degrade to nulls and empty lists rather than throwing.
 */

import type { Difficulty } from "./difficulty";
import { SKILL_KEYWORDS } from "./patterns";
import type { PersonalDrillType as DrillType } from "./drillScenarios";
import { scoringMethodOf, type SessionResult } from "./storage";

export interface Delta {
  older: number | null;
  newer: number | null;
  /** newer − older, or null if either side is missing */
  delta: number | null;
  /** "+12", "−8" (U+2212) or "±0"; null when delta is null */
  text: string | null;
  /** Words for screen readers and summaries: "up 12", "down 8", "no change" */
  words: string | null;
}

export interface ComparedItem {
  text: string;
  /** Also appears (after normalising case, spacing and end punctuation) in the other session */
  both: boolean;
}

export type DifficultyChange = "same" | "harder" | "easier" | "unknown";

export interface SessionComparison {
  older: SessionResult;
  newer: SessionResult;
  /**
   * "same" when both sessions were scored the same way; "different" when one is a scorecard
   * session and the other a legacy one (Earlier scoring). Different methods get no score delta.
   */
  methods: "same" | "different";
  /**
   * The rubric version of each side's scorecard (null for a legacy session). `differ` is true
   * when both are scorecard sessions graded against different rubric versions (v1 and v2): the
   * levels and the overall maths are the same, so the delta stands, and the view labels the
   * older version ("Rubric v1").
   */
  rubrics: { older: number | null; newer: number | null; differ: boolean };
  score: Delta;
  planAdherence: Delta | null;
  finalMomentum: Delta;
  momentum: { older: number[]; newer: number[] };
  difficulty: { older: Difficulty | null; newer: Difficulty | null; change: DifficultyChange };
  strategy: { older: string; newer: string; same: boolean };
  tactics: { older: ComparedItem[]; newer: ComparedItem[] };
  missed: { older: ComparedItem[]; newer: ComparedItem[] };
  summary: string;
}

const DIFFICULTY_RANK: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };

/** What the summary calls a skill that was missed both times. */
const MISSED_SKILL_NAME: Record<DrillType, string> = {
  anchoring: "the anchor",
  countering: "the counter",
  "walking-away": "the walk-away",
  reframing: "the reframe",
};
const SKILL_ORDER: DrillType[] = ["anchoring", "countering", "walking-away", "reframing"];

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function finite(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function numbers(v: unknown): number[] {
  return Array.isArray(v) ? v.filter((x): x is number => typeof x === "number" && Number.isFinite(x)) : [];
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!?;:,]+$/, "");
}

function difficultyOf(v: unknown): Difficulty | null {
  return v === "easy" || v === "medium" || v === "hard" ? v : null;
}

export function delta(older: number | null, newer: number | null): Delta {
  if (older === null || newer === null) return { older, newer, delta: null, text: null, words: null };
  const d = Math.round(newer - older);
  return {
    older,
    newer,
    delta: d,
    text: d > 0 ? `+${d}` : d < 0 ? `−${Math.abs(d)}` : "±0",
    words: d > 0 ? `up ${d}` : d < 0 ? `down ${Math.abs(d)}` : "no change",
  };
}

function markShared(a: string[], b: string[]): { older: ComparedItem[]; newer: ComparedItem[] } {
  const inA = new Set(a.map(normalise));
  const inB = new Set(b.map(normalise));
  return {
    older: a.map((text) => ({ text, both: inB.has(normalise(text)) })),
    newer: b.map((text) => ({ text, both: inA.has(normalise(text)) })),
  };
}

/** First skill (in drill order) named in the missed lists of both sessions, if any. */
function skillMissedBothTimes(olderMissed: string[], newerMissed: string[]): DrillType | null {
  for (const type of SKILL_ORDER) {
    const re = SKILL_KEYWORDS[type];
    if (olderMissed.some((l) => re.test(l)) && newerMissed.some((l) => re.test(l))) return type;
  }
  return null;
}

function scoreClause(score: Delta, methods: "same" | "different"): string {
  if (methods === "different") return "Different scoring methods.";
  if (score.delta === null) return "Scores unavailable.";
  if (score.delta > 0) return `Score up ${score.delta}.`;
  if (score.delta < 0) return `Score down ${Math.abs(score.delta)}.`;
  return "Same score.";
}

/** The stored mode; sessions saved before modes existed are Personal. */
function modeOf(raw: unknown): "client" | "personal" {
  return raw === "client" ? "client" : "personal";
}

function contextClause(
  strategySame: boolean,
  change: DifficultyChange,
  missedSkill: DrillType | null,
  sharedMiss: boolean
): string {
  if (missedSkill) return `You missed ${MISSED_SKILL_NAME[missedSkill]} both times.`;
  if (sharedMiss) return "Same miss both times.";
  const opponent = strategySame ? "Same counterpart" : "Different counterpart";
  if (change === "unknown") return `${opponent}.`;
  const level = change === "same" ? "same difficulty" : `${change} difficulty`;
  return `${opponent}, ${level}.`;
}

function time(s: SessionResult): number {
  const t = typeof s?.timestamp === "string" ? Date.parse(s.timestamp) : NaN;
  return Number.isNaN(t) ? NaN : t;
}

/**
 * Compare two sessions. Order of the arguments does not matter: the earlier timestamp is
 * "older". If a timestamp is missing or invalid, the argument order is kept.
 */
export function compareSessions(a: SessionResult, b: SessionResult): SessionComparison {
  const ta = time(a);
  const tb = time(b);
  const [older, newer] = !Number.isNaN(ta) && !Number.isNaN(tb) && tb < ta ? [b, a] : [a, b];
  const o = (isObj(older) ? older : {}) as Partial<SessionResult>;
  const n = (isObj(newer) ? newer : {}) as Partial<SessionResult>;

  // A scorecard number and a legacy number are not on one scale: show both, never a delta
  const methods = scoringMethodOf(o) === scoringMethodOf(n) ? "same" : "different";
  const score =
    methods === "same"
      ? delta(finite(o.score), finite(n.score))
      : { older: finite(o.score), newer: finite(n.score), delta: null, text: null, words: null };

  const rubricOf = (s: Partial<SessionResult>) => {
    const v = isObj(s.scorecard) ? s.scorecard.rubricVersion : null;
    return typeof v === "number" ? v : null;
  };
  const rubricOlder = rubricOf(o);
  const rubricNewer = rubricOf(n);
  const rubrics = {
    older: rubricOlder,
    newer: rubricNewer,
    differ: rubricOlder !== null && rubricNewer !== null && rubricOlder !== rubricNewer,
  };

  const planOlder = isObj(o.planAdherence) ? finite(o.planAdherence.score) : null;
  const planNewer = isObj(n.planAdherence) ? finite(n.planAdherence.score) : null;
  const planAdherence = planOlder !== null && planNewer !== null ? delta(planOlder, planNewer) : null;

  const momentum = { older: numbers(o.momentum), newer: numbers(n.momentum) };
  const finalMomentum = delta(
    momentum.older.length ? momentum.older[momentum.older.length - 1] : null,
    momentum.newer.length ? momentum.newer[momentum.newer.length - 1] : null
  );

  const dOlder = difficultyOf(o.difficulty);
  const dNewer = difficultyOf(n.difficulty);
  const change: DifficultyChange =
    dOlder === null || dNewer === null
      ? "unknown"
      : DIFFICULTY_RANK[dNewer] > DIFFICULTY_RANK[dOlder]
        ? "harder"
        : DIFFICULTY_RANK[dNewer] < DIFFICULTY_RANK[dOlder]
          ? "easier"
          : "same";

  const sOlder: Record<string, unknown> = isObj(o.strategy) ? o.strategy : {};
  const sNewer: Record<string, unknown> = isObj(n.strategy) ? n.strategy : {};
  const strategyIdOlder = typeof sOlder.id === "string" ? sOlder.id : "";
  const strategyIdNewer = typeof sNewer.id === "string" ? sNewer.id : "";
  const strategy = {
    older: typeof sOlder.name === "string" && sOlder.name ? sOlder.name : "Unknown",
    newer: typeof sNewer.name === "string" && sNewer.name ? sNewer.name : "Unknown",
    // Same id and same mode: a custom client scenario can carry a Personal strategy id
    same: strategyIdOlder !== "" && strategyIdOlder === strategyIdNewer && modeOf(o.mode) === modeOf(n.mode),
  };

  const dbO: Record<string, unknown> = isObj(o.debrief) ? o.debrief : {};
  const dbN: Record<string, unknown> = isObj(n.debrief) ? n.debrief : {};
  const tactics = markShared(strings(dbO.tacticsUsed), strings(dbN.tacticsUsed));
  const missedOlder = strings(dbO.missedOpportunities);
  const missedNewer = strings(dbN.missedOpportunities);
  const missed = markShared(missedOlder, missedNewer);

  const summary = `${scoreClause(score, methods)} ${contextClause(
    strategy.same,
    change,
    skillMissedBothTimes(missedOlder, missedNewer),
    missed.newer.some((i) => i.both)
  )}`;

  return {
    older,
    newer,
    methods,
    rubrics,
    score,
    planAdherence,
    finalMomentum,
    momentum,
    difficulty: { older: dOlder, newer: dNewer, change },
    strategy,
    tactics,
    missed,
    summary,
  };
}
