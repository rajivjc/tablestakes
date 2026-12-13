/**
 * localStorage-based session history for TableStakes.
 * All functions fail silently if localStorage is unavailable.
 */

import { type Difficulty } from "@/lib/difficulty";
import { STRATEGIES } from "@/lib/strategies";
import { isGuessUnscoredReason, type GuessUnscoredReason } from "@/lib/guess";
import { isKnownRubricVersion, overallFromLevels } from "@/lib/rubric";
import { verifyScorecard, type Scorecard } from "@/lib/scorecard";
import { isMode, type Mode } from "@/lib/modes";
import { getPackById } from "@/lib/packs";
import { isDrillType, isPersonalDrillType, type DrillType } from "@/lib/drillScenarios";
import { cleanStanceReason } from "@/lib/momentum";
import { TOTAL_TURNS, isFinishedTurnCount } from "@/lib/config";
import { MAC_PATTERN, TOKEN_PATTERN } from "@/lib/inProgress";
import { REPLAY_SESSION_MAX_AGE_MS } from "@/lib/replay";

/**
 * Session record versions. 1 (or absent): the legacy debrief, a model-given 0–100 score plus
 * prose. 2: the evidence scorecard, with the score computed from its levels (null when too
 * little was observed). 3: a scorecard session that may be a replay (`replayOf`,
 * `replayFromTurn`). All render; new games are saved as 3. Replay fields are read on version 3
 * only, so every older session reads as a game, not a replay. A version 3 session may also carry
 * its sealed session (`sealedSession`, optional: sessions saved without it read unchanged), kept
 * for 24 hours so the game can be replayed from History, never exported or imported.
 */
export const SESSION_SCHEMA_VERSION = 3;

export interface Annotation {
  turnNumber: number;
  text: string;
}

export interface LanguageFlag {
  type: 'hedging' | 'assertive' | 'emotional' | 'vague' | 'specific';
  label: string;
  detail: string;
  turnNumber: number;
}

export interface TurnRecord {
  turnNumber: number;
  userMessage: string;
  aiResponse: string;
  momentum: number;
  /**
   * The stance (Client) or momentum (Personal) observer's short reason for this turn's reading,
   * cleaned with cleanStanceReason (one line, at most 12 words). Absent on sessions saved before
   * reasons were kept, and on turns where the observer gave none.
   */
  stanceReason?: string;
}

export interface StrategyGuess {
  guessedId: string;
  correct: boolean;
}

/**
 * A finished game's sealed session, saved with it so a turn can be replayed from History while
 * the server still accepts the session (24 hours from its start). Never exported, never
 * imported, and removed on the first read after the 24 hours.
 */
export interface StoredSealedSession {
  /** The opaque session token, exactly as the server issued it. */
  token: string;
  /** One reply MAC per turn, as sent to the server: a client pack's opening MAC first. */
  replyMacs: string[];
  /** When the browser received the token (ms since the epoch). */
  startedAt: number;
  /** Personal: "random" or the chosen strategy id (a replay never asks the guess). Client: "random". */
  strategyChoice: string;
  /** The scenario text as sent to the server; absent on a client pack's session (sent by id). */
  scenario?: string;
}

/** A guess the server answered without a score, as saved with the session. */
export interface StoredUnscoredGuess {
  guessedId: string;
  reason: GuessUnscoredReason;
}

export interface SessionResult {
  /** 2 or 3 for scorecard sessions (3: may be a replay); absent or 1 for legacy sessions. */
  schemaVersion?: 1 | 2 | 3;
  id: string;
  timestamp: string;
  /** The practice mode. Absent on sessions saved before modes existed (all Personal). */
  mode?: Mode;
  /** Client conversations: the pack played. Absent for custom scenarios and Personal sessions. */
  packId?: string;
  /**
   * A pack's conversation: the client's opening line, said before the user's first turn. Kept
   * only with `packId`. Absent on every other session and on pack sessions saved before the
   * client opened the conversation. An optional field: older sessions read unchanged.
   */
  opening?: string;
  scenario: {
    title: string;
    description: string;
    isCustom: boolean;
  };
  /**
   * Who played the other side. Personal: the strategy id and label. Client conversations: the
   * pack id (or, for a custom scenario, the strategy id) and the client profile's label.
   */
  strategy: {
    id: string;
    name: string;
  };
  difficulty?: Difficulty;
  prepPlan?: {
    batna: string;
    walkAway: string;
    openingStrategy: string;
  };
  planAdherence?: {
    score: number;
    assessment: string;
    stuckTo: string[];
    deviations: string[];
  };
  curveballLabel?: string;
  curveballTurn?: number;
  /** Random-strategy games only: the player's guess before the reveal. Absent if skipped. */
  strategyGuess?: StrategyGuess;
  /**
   * Random-strategy games only: a guess the server did not score (the session's one scored guess
   * was already used, or could not be recorded). Never counted in the guess accuracy. Optional:
   * sessions saved before it read unchanged. Never present together with `strategyGuess`.
   */
  unscoredGuess?: StoredUnscoredGuess;
  /**
   * A replay (schema 3): the turn the player went back to. Present on every replay; a session
   * without it is a game. Replays are practice and are left out of the trend, the averages and
   * the pattern insights (lib/history.ts).
   */
  replayFromTurn?: number;
  /**
   * A replay: the local id of the original game it replays (a replay of a replay names the
   * same original). Absent when the original was not saved.
   */
  replayOf?: string;
  /**
   * Schema 3 only: the sealed session behind this finished game, for replaying from History.
   * Present for up to 24 hours from the session's start; absent on older sessions, imported
   * sessions and once expired (lib/historyReplay.ts reads it).
   */
  sealedSession?: StoredSealedSession;
  /**
   * Schema 3 only: when the browser received the session token (ms since the epoch), the same
   * time as `sealedSession.startedAt` but not secret, so it stays once the sealed session is
   * removed. A replay keeps its original's start (it plays on in the same session). History
   * judges the 24 hours by it (lib/historyReplay.ts); absent on older sessions.
   */
  sessionStartedAt?: number;
  /**
   * 0–100. Legacy sessions: the grader's number. Scorecard sessions: computed from the levels
   * (lib/rubric.ts overallFromLevels), or null when fewer than 2 competencies were observed.
   */
  score: number | null;
  momentum: number[];
  /**
   * One record per turn played: six, or four or five in a Client conversation the user wrapped
   * up (sessionTurnCount, wrappedUpAfter). Every session saved before wrapping up existed has
   * six, so the count needs no field of its own and older sessions read unchanged.
   */
  turns: TurnRecord[];
  /** Scorecard sessions only (schemaVersion 2). Verified against `turns` on every read. */
  scorecard?: Scorecard;
  /**
   * Legacy prose. Scorecard sessions keep `annotations`, put the next-time line in `summary`
   * and `keyTakeaway`, and leave the other lists empty.
   */
  debrief: {
    summary: string;
    annotations: Annotation[];
    tacticsUsed: string[];
    missedOpportunities: string[];
    languageFlags: LanguageFlag[];
    keyTakeaway: string;
  };
}

/** A session that has an overall score. */
export type ScoredSession = SessionResult & { score: number };

/**
 * Sessions with an overall score, in the given order. Scorecard sessions with too little
 * evidence have none and are left out of averages, bests, trends and score patterns.
 */
export function scoredSessions(sessions: readonly SessionResult[]): ScoredSession[] {
  return sessions.filter(
    (s): s is ScoredSession => !!s && typeof s.score === "number" && Number.isFinite(s.score)
  );
}

/** True for a replay: practice from a turn of an earlier game, not counted as progress. */
export function isReplay(s: Pick<SessionResult, "replayFromTurn">): boolean {
  return typeof s?.replayFromTurn === "number";
}

/** The games (every session that is not a replay), in the given order. */
export function gameSessions<T extends Pick<SessionResult, "replayFromTurn">>(sessions: readonly T[]): T[] {
  return sessions.filter((s) => !!s && !isReplay(s));
}

/** A session's mode: sessions saved before modes existed are Personal. */
export function sessionModeOf(s: Pick<SessionResult, "mode">): Mode {
  return s?.mode === "client" ? "client" : "personal";
}

/**
 * The turns a session's game ran: the length of its `turns`. Six on every Personal game and on
 * every session saved before Client conversations could be wrapped up; four or five on a Client
 * conversation the user wrapped up. A session with no turns (or more than six) reads as six.
 */
export function sessionTurnCount(s: Pick<SessionResult, "turns">): number {
  const n = Array.isArray(s?.turns) ? s.turns.length : 0;
  return n >= 1 && n <= TOTAL_TURNS ? n : TOTAL_TURNS;
}

/** The turn a Client conversation was wrapped up after (4 or 5), or null for a game that ran to six. */
export function wrappedUpAfter(s: Pick<SessionResult, "turns" | "mode">): number | null {
  const n = sessionTurnCount(s);
  return sessionModeOf(s) === "client" && n < TOTAL_TURNS && isFinishedTurnCount(n, "client") ? n : null;
}

/** The sessions of one mode, in the given order. */
export function sessionsForMode<T extends Pick<SessionResult, "mode">>(sessions: readonly T[], mode: Mode): T[] {
  return sessions.filter((s) => !!s && sessionModeOf(s) === mode);
}

/**
 * How a session's score was given. "scorecard": computed from the evidence scorecard's levels
 * (the current method). "earlier": a legacy session, scored by the earlier single-number grader
 * (schema 1, or a scorecard that could not be read). The two are not on one scale: averages,
 * trends, bests, patterns and comparison deltas never mix them.
 */
export type ScoringMethod = "scorecard" | "earlier";

export function scoringMethodOf(s: Pick<SessionResult, "scorecard">): ScoringMethod {
  return s?.scorecard ? "scorecard" : "earlier";
}

/** Scorecard sessions with an overall number, in the given order: what averages and trends read. */
export function currentMethodSessions(sessions: readonly SessionResult[]): ScoredSession[] {
  return scoredSessions(sessions).filter((s) => scoringMethodOf(s) === "scorecard");
}

/** Legacy sessions (Earlier scoring), in the given order. Every one carries a number. */
export function earlierScoringSessions(sessions: readonly SessionResult[]): ScoredSession[] {
  return scoredSessions(sessions).filter((s) => scoringMethodOf(s) === "earlier");
}

/**
 * Drill result versions. 1 (absent): saved before modes, all Personal, one of the four
 * original types. 2: carries `mode`, and client drills may be any of the seven types.
 */
export const DRILL_SCHEMA_VERSION = 2;

export interface DrillResult {
  /** 2 for results saved with a mode; absent on older results, which read as Personal. */
  schemaVersion?: 2;
  id: string;
  timestamp: number;
  /** Client conversations or Personal. Absent on older results, which are Personal: read it with drillModeOf. */
  mode?: Mode;
  type: DrillType;
  scenarioId: string;
  scenarioTitle: string;
  userResponse: string;
  score: number;
  verdict: string;
  whatWorked: string[];
  whatToImprove: string[];
}

/** A drill result's mode: older results without one are Personal. */
export function drillModeOf(d: Pick<DrillResult, "mode">): Mode {
  return d?.mode === "client" ? "client" : "personal";
}

/** The drill results of one mode, in the given order. */
export function drillsForMode<T extends Pick<DrillResult, "mode">>(drills: readonly T[], mode: Mode): T[] {
  return drills.filter((d) => !!d && drillModeOf(d) === mode);
}

const STORAGE_KEY = 'tablestakes_sessions';
const DRILL_STORAGE_KEY = 'tablestakes-drills';
const MAX_SESSIONS = 50;
const MAX_DRILLS = 100;

export function isStorageAvailable(): boolean {
  try {
    const testKey = '__tablestakes_test__';
    localStorage.setItem(testKey, '1');
    localStorage.getItem(testKey);
    localStorage.removeItem(testKey);
    return true;
  } catch {
    return false;
  }
}

/**
 * Keep at most `cap` sessions (newest first). Over the cap the oldest replays go first, so
 * practice retries never push a game out of history; then the oldest games. The newest session
 * (the one just saved) is always kept.
 */
export function capSessions<T extends Pick<SessionResult, "replayFromTurn">>(sessions: readonly T[], cap = MAX_SESSIONS): T[] {
  let excess = sessions.length - cap;
  if (excess <= 0) return [...sessions];
  const drop = new Set<number>();
  for (let i = sessions.length - 1; i > 0 && excess > 0; i--) {
    if (sessions[i] && isReplay(sessions[i])) {
      drop.add(i);
      excess--;
    }
  }
  return sessions.filter((_, i) => !drop.has(i)).slice(0, cap);
}

export function saveSession(result: SessionResult): void {
  try {
    if (!isStorageAvailable()) return;
    const sessions = capSessions([result, ...getSessions()]);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    // Fail silently
  }
}

export function getSessions(): SessionResult[] {
  try {
    if (!isStorageAvailable()) return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    // Valid JSON that is not an array (e.g. a hand-edited value) is treated as empty
    if (!Array.isArray(parsed)) return [];
    // Same validation as import: invalid entries are dropped, malformed nested fields repaired,
    // so hand-edited or outdated storage cannot crash the history views. Valid entries are
    // returned unchanged (sanitizeSession rebuilds an equal object). Unlike import, a session's
    // sealed session is kept while it is under 24 hours old.
    const now = Date.now();
    const sessions: SessionResult[] = [];
    let removedSeal = false;
    for (const raw of parsed) {
      const session = sanitizeSession(raw, { keepSealedSession: true, now });
      if (isObj(raw) && raw.sealedSession !== undefined && !session?.sealedSession) removedSeal = true;
      if (session) sessions.push(session);
    }
    // An expired (or malformed) sealed session is removed from storage, not only from this read
    if (removedSeal) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
      } catch {
        // Read-only or full storage: it is still never used, and removed at the next write
      }
    }
    return sessions;
  } catch {
    return [];
  }
}

export function getSession(id: string): SessionResult | null {
  try {
    const sessions = getSessions();
    return sessions.find((s) => s.id === id) || null;
  } catch {
    return null;
  }
}

/**
 * Delete saved sessions: all of them, or only one mode's (History clears the mode it shows and
 * keeps the other mode's sessions).
 */
export function clearSessions(mode?: Mode): void {
  try {
    if (!isStorageAvailable()) return;
    if (!mode) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    const kept = getSessions().filter((s) => sessionModeOf(s) !== mode);
    if (kept.length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    // Fail silently
  }
}

// ── Drill Storage ──

export function saveDrillResult(result: DrillResult): void {
  try {
    if (!isStorageAvailable()) return;
    const results = getDrillResults();
    results.unshift(result);
    if (results.length > MAX_DRILLS) {
      results.length = MAX_DRILLS;
    }
    localStorage.setItem(DRILL_STORAGE_KEY, JSON.stringify(results));
  } catch {
    // Fail silently
  }
}

export function getDrillResults(): DrillResult[] {
  try {
    if (!isStorageAvailable()) return [];
    const raw = localStorage.getItem(DRILL_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Same validation as import (see getSessions)
    return parsed.map(sanitizeDrill).filter((d): d is DrillResult => d !== null);
  } catch {
    return [];
  }
}

/** Delete saved drill results: all of them, or only one mode's (older results are Personal). */
export function clearDrillResults(mode?: Mode): void {
  try {
    if (!isStorageAvailable()) return;
    if (!mode) {
      localStorage.removeItem(DRILL_STORAGE_KEY);
      return;
    }
    const kept = getDrillResults().filter((d) => drillModeOf(d) !== mode);
    if (kept.length === 0) localStorage.removeItem(DRILL_STORAGE_KEY);
    else localStorage.setItem(DRILL_STORAGE_KEY, JSON.stringify(kept));
  } catch {
    // Fail silently
  }
}

// ── Export / Import ──
//
// Export writes both histories to a JSON file. Import validates every entry, rebuilds it from
// known fields only (wrong-typed nested fields fall back to safe defaults, unknown keys are
// dropped), merges by id with what is already stored, and enforces the same caps as saving.
// Imported data stays in localStorage and is only ever rendered as React text.

export const HISTORY_EXPORT_VERSION = 1;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const IMPORT_NOT_EXPORT_MESSAGE = "That file isn't a TableStakes export.";
export const IMPORT_TOO_LARGE_MESSAGE = "That file is too large to import. The limit is 2MB.";
export const IMPORT_SAVE_FAILED_MESSAGE = "Couldn't save the import. Storage is full or unavailable.";

export interface HistoryExport {
  version: typeof HISTORY_EXPORT_VERSION;
  exportedAt: string;
  sessions: SessionResult[];
  drills: DrillResult[];
}

export type ImportResult =
  | { ok: true; sessions: number; drills: number; skipped: number }
  | { ok: false; error: string };

const DIFFICULTY_VALUES: readonly Difficulty[] = ["easy", "medium", "hard"];
/** A pack's opening line is one short sentence; anything longer is not one. */
const MAX_OPENING_LENGTH = 500;

type Obj = Record<string, unknown>;

/** The longest scenario text the route accepts (lib/security.ts validateInput). */
const MAX_SEALED_SCENARIO_LENGTH = 2000;
/** A start time this far in the future (a clock moved back) is not trusted. */
const SEALED_CLOCK_SKEW_MS = 60_000;

export interface SanitizeSessionOptions {
  /**
   * Keep a valid sealed session under 24 hours old (reading this browser's own history). Off by
   * default, so an import never brings one in.
   */
  keepSealedSession?: boolean;
  /** The time to judge the 24 hours against (ms since the epoch). */
  now?: number;
}

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function isScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function strArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function objArray(value: unknown): Obj[] {
  return Array.isArray(value) ? value.filter(isObj) : [];
}

/**
 * Rebuild a session from untrusted input, or null if a required field is missing or invalid.
 * A session with a scorecard is re-verified against its own turns (every quote must be in the
 * turn it cites) and its score recomputed from the levels; a stored score is never trusted.
 * A scorecard that fails the check falls back to the legacy shape if the session has a valid
 * legacy score, and is dropped otherwise.
 */
export function sanitizeSession(raw: unknown, options: SanitizeSessionOptions = {}): SessionResult | null {
  if (!isObj(raw)) return null;
  const { id, timestamp, score, turns } = raw;
  if (typeof id !== "string" || !id) return null;
  if (typeof timestamp !== "string" || Number.isNaN(Date.parse(timestamp))) return null;
  if (!Array.isArray(turns)) return null;

  const turnRecords: TurnRecord[] = objArray(turns).map((t, i) => {
    // Text only, one line, at most 12 words; anything else (or nothing left) is no reason
    const stanceReason = cleanStanceReason(t.stanceReason);
    return {
      turnNumber: num(t.turnNumber, i + 1),
      userMessage: str(t.userMessage),
      aiResponse: str(t.aiResponse),
      momentum: num(t.momentum, 50),
      ...(stanceReason ? { stanceReason } : {}),
    };
  });
  // A scorecard is re-verified against the rubric version it names (v1 and v2 are both read,
  // with the same checks and the same overall maths). An unknown version is ignored: the
  // session falls back to its stored legacy score, or is dropped when that score is null.
  const scorecard =
    isObj(raw.scorecard) && isKnownRubricVersion(raw.scorecard.rubricVersion)
      ? verifyScorecard(raw.scorecard, turnRecords.map((t) => t.userMessage), raw.scorecard.rubricVersion)
          ?.scorecard ?? null
      : null;
  if (!scorecard && !isScore(score)) return null;

  const scenario = isObj(raw.scenario) ? raw.scenario : {};
  const strategy = isObj(raw.strategy) ? raw.strategy : {};
  const debrief = isObj(raw.debrief) ? raw.debrief : {};

  const result: SessionResult = {
    id,
    timestamp,
    scenario: {
      title: str(scenario.title, "Untitled scenario"),
      description: str(scenario.description),
      isCustom: scenario.isCustom === true,
    },
    strategy: {
      id: str(strategy.id, "unknown"),
      name: str(strategy.name, "Unknown"),
    },
    score: scorecard ? overallFromLevels(scorecard.competencies).score : (score as number),
    momentum: Array.isArray(raw.momentum)
      ? raw.momentum.filter((m): m is number => typeof m === "number" && Number.isFinite(m))
      : [],
    turns: turnRecords,
    debrief: {
      summary: str(debrief.summary),
      annotations: objArray(debrief.annotations)
        .filter((a) => typeof a.text === "string")
        .map((a, i) => ({ turnNumber: num(a.turnNumber, i + 1), text: a.text as string })),
      tacticsUsed: strArray(debrief.tacticsUsed),
      missedOpportunities: strArray(debrief.missedOpportunities),
      languageFlags: objArray(debrief.languageFlags).map((f) => ({
        type: str(f.type) as LanguageFlag["type"],
        label: str(f.label),
        detail: str(f.detail),
        turnNumber: num(f.turnNumber),
      })),
      keyTakeaway: str(debrief.keyTakeaway),
    },
  };

  if (scorecard) {
    // A version 2 session keeps its version; replay fields exist from version 3 on
    result.schemaVersion = raw.schemaVersion === 3 ? 3 : 2;
    result.scorecard = scorecard;
    if (result.schemaVersion === 3) {
      const replay = sanitizeReplayFields(raw, id);
      if (replay) Object.assign(result, replay);
    }
  } else if (raw.schemaVersion === 1) {
    result.schemaVersion = 1;
  }
  if (DIFFICULTY_VALUES.includes(raw.difficulty as Difficulty)) {
    result.difficulty = raw.difficulty as Difficulty;
  }
  if (isMode(raw.mode)) {
    result.mode = raw.mode;
    // A pack id is kept only on a client session and only when it names a known pack
    if (raw.mode === "client" && getPackById(raw.packId)) {
      result.packId = raw.packId as string;
      // The client's opening line, only on a pack session: one line of text
      if (typeof raw.opening === "string" && raw.opening.trim() && raw.opening.length <= MAX_OPENING_LENGTH) {
        result.opening = raw.opening;
      }
    }
  }
  if (isObj(raw.prepPlan)) {
    result.prepPlan = {
      batna: str(raw.prepPlan.batna),
      walkAway: str(raw.prepPlan.walkAway),
      openingStrategy: str(raw.prepPlan.openingStrategy),
    };
  }
  if (isObj(raw.planAdherence) && isScore(raw.planAdherence.score)) {
    result.planAdherence = {
      score: raw.planAdherence.score,
      assessment: str(raw.planAdherence.assessment),
      stuckTo: strArray(raw.planAdherence.stuckTo),
      deviations: strArray(raw.planAdherence.deviations),
    };
  }
  if (typeof raw.curveballLabel === "string" && raw.curveballLabel) {
    result.curveballLabel = raw.curveballLabel;
  }
  if (typeof raw.curveballTurn === "number" && Number.isFinite(raw.curveballTurn)) {
    result.curveballTurn = raw.curveballTurn;
  }
  // The strategy guess exists in Personal mode only
  const guess = result.mode === "client" ? null : sanitizeStrategyGuess(raw.strategyGuess, result.strategy.id);
  if (guess) result.strategyGuess = guess;
  // An unscored guess: Personal only, and never alongside a scored one
  const unscored = result.mode === "client" || guess ? null : sanitizeUnscoredGuess(raw.unscoredGuess);
  if (unscored) result.unscoredGuess = unscored;
  if (result.schemaVersion === 3) {
    const now = options.now ?? Date.now();
    // The session's start: saved with it, else read from its sealed session (kept when the
    // sealed session itself is removed)
    const startedAt = sanitizeSessionStart(raw.sessionStartedAt, now)
      ?? (isObj(raw.sealedSession) ? sanitizeSessionStart(raw.sealedSession.startedAt, now) : null);
    if (startedAt !== null) result.sessionStartedAt = startedAt;
    if (options.keepSealedSession) {
      const sealed = sanitizeSealedSession(raw.sealedSession, result, now);
      if (sealed) result.sealedSession = sealed;
    }
  }
  return result;
}

/** A session's start time, or null: a positive finite number of ms, not in the future. */
function sanitizeSessionStart(value: unknown, now: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= now + SEALED_CLOCK_SKEW_MS ? value : null;
}

/**
 * A saved sealed session, or null: kept only on a complete scorecard session (six turns, or four
 * or five in a Client conversation the user wrapped up), with a token and one MAC per turn (a client pack's opening MAC first, so a pack session needs its
 * opening), a start time not in the future and under the server's 24 hours, a known strategy
 * choice ("random" in Client mode), and the scenario text unless the session is a pack's.
 */
export function sanitizeSealedSession(raw: unknown, session: SessionResult, now: number): StoredSealedSession | null {
  if (!isObj(raw) || !session.scorecard) return null;
  const { token, replyMacs, startedAt, strategyChoice, scenario } = raw;
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return null;
  if (startedAt > now + SEALED_CLOCK_SKEW_MS || now - startedAt > REPLAY_SESSION_MAX_AGE_MS) return null;
  // Six turns, or four or five in a Client conversation the user wrapped up: one MAC each
  const turns = session.turns.length;
  if (!isFinishedTurnCount(turns, sessionModeOf(session))) return null;
  if (!session.turns.every((t, i) => t.turnNumber === i + 1 && t.userMessage.trim() && t.aiResponse.trim())) return null;
  const pack = session.mode === "client" && !!session.packId;
  if (pack && !session.opening) return null;
  const expectedMacs = turns + (pack ? 1 : 0);
  if (!Array.isArray(replyMacs) || replyMacs.length !== expectedMacs) return null;
  if (!replyMacs.every((m) => typeof m === "string" && MAC_PATTERN.test(m))) return null;
  if (typeof strategyChoice !== "string") return null;
  if (session.mode === "client" ? strategyChoice !== "random" : strategyChoice !== "random" && !STRATEGIES.some((s) => s.id === strategyChoice)) {
    return null;
  }
  let text: string | undefined;
  if (!pack) {
    if (typeof scenario !== "string" || !scenario.trim() || scenario.length > MAX_SEALED_SCENARIO_LENGTH) return null;
    text = scenario;
  }
  return { token, replyMacs: [...(replyMacs as string[])], startedAt, strategyChoice, ...(text !== undefined ? { scenario: text } : {}) };
}

/** A session without its sealed session (what an export writes). */
export function withoutSealedSession(session: SessionResult): SessionResult {
  if (!session.sealedSession) return session;
  const rest = { ...session };
  delete rest.sealedSession;
  return rest;
}

/** The longest local id kept in `replayOf` (ids are UUIDs). */
const MAX_REPLAY_OF_LENGTH = 200;

/**
 * A replay's fields, or null for a game: `replayFromTurn` an integer turn 1..TOTAL_TURNS, and
 * `replayOf` (optional) a non-empty id other than the session's own.
 */
function sanitizeReplayFields(raw: Obj, ownId: string): Pick<SessionResult, "replayFromTurn" | "replayOf"> | null {
  const turn = raw.replayFromTurn;
  if (typeof turn !== "number" || !Number.isInteger(turn) || turn < 1 || turn > TOTAL_TURNS) return null;
  const of = raw.replayOf;
  const validOf = typeof of === "string" && of.length > 0 && of.length <= MAX_REPLAY_OF_LENGTH && of !== ownId;
  return { replayFromTurn: turn, ...(validOf ? { replayOf: of } : {}) };
}

/**
 * A strategy guess is kept only when it is well formed: a known strategy id, a boolean
 * `correct`, and `correct` agreeing with the session's actual strategy. Anything else is dropped.
 */
export function sanitizeStrategyGuess(raw: unknown, actualStrategyId: string): StrategyGuess | null {
  if (!isObj(raw)) return null;
  const { guessedId, correct } = raw;
  if (typeof guessedId !== "string" || !STRATEGIES.some((s) => s.id === guessedId)) return null;
  if (typeof correct !== "boolean") return null;
  if (correct !== (guessedId === actualStrategyId)) return null;
  return { guessedId, correct };
}

/** An unscored guess is kept only with a known strategy id and a known reason. */
export function sanitizeUnscoredGuess(raw: unknown): StoredUnscoredGuess | null {
  if (!isObj(raw)) return null;
  const { guessedId, reason } = raw;
  if (typeof guessedId !== "string" || !STRATEGIES.some((s) => s.id === guessedId)) return null;
  if (!isGuessUnscoredReason(reason)) return null;
  return { guessedId, reason };
}

/**
 * Share of guessed sessions that were read correctly, or null below `minGuesses` guesses. Only
 * scored guesses count: an unscored guess (`unscoredGuess`) is neither right nor wrong here.
 */
export function readAccuracy(sessions: SessionResult[], minGuesses = 3): { percent: number; guesses: number } | null {
  const guessed = sessions.filter((s) => s.strategyGuess);
  if (guessed.length < minGuesses) return null;
  const correct = guessed.filter((s) => s.strategyGuess?.correct).length;
  return { percent: Math.round((correct / guessed.length) * 100), guesses: guessed.length };
}

/** Rebuild a drill result from untrusted input, or null if a required field is missing or invalid. */
export function sanitizeDrill(raw: unknown): DrillResult | null {
  if (!isObj(raw)) return null;
  const { id, type, score, timestamp } = raw;
  if (typeof id !== "string" || !id) return null;
  if (!isDrillType(type)) return null;
  if (!isScore(score)) return null;
  // Needed to sort and to render the relative date
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return null;
  // No mode: saved before modes existed. Such a result keeps its version 1 shape (no mode, no
  // schemaVersion) and reads as Personal (drillModeOf), as sanitizeSession keeps legacy
  // sessions. Discovery, listening and closing exist only as client drills, so those are
  // client whatever the stored mode says.
  const mode: Mode | undefined = !isPersonalDrillType(type) ? "client" : isMode(raw.mode) ? raw.mode : undefined;
  return {
    ...(mode ? { schemaVersion: DRILL_SCHEMA_VERSION, mode } : {}),
    id,
    timestamp,
    type,
    scenarioId: str(raw.scenarioId),
    scenarioTitle: str(raw.scenarioTitle),
    userResponse: str(raw.userResponse),
    score,
    verdict: str(raw.verdict),
    whatWorked: strArray(raw.whatWorked),
    whatToImprove: strArray(raw.whatToImprove),
  };
}

export function buildHistoryExport(now: Date = new Date()): HistoryExport {
  return {
    version: HISTORY_EXPORT_VERSION,
    exportedAt: now.toISOString(),
    // The sealed session stays in this browser: an export never carries it
    sessions: getSessions().map(withoutSealedSession),
    drills: getDrillResults(),
  };
}

/** tablestakes-history-YYYY-MM-DD.json, using the local date. */
export function exportFilename(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `tablestakes-history-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
}

/** Download both histories as a JSON file. Browser only. */
export function exportHistory(): void {
  if (typeof document === "undefined") return;
  const now = new Date();
  const blob = new Blob([JSON.stringify(buildHistoryExport(now), null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = exportFilename(now);
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sessionTime(s: SessionResult): number {
  const t = Date.parse(s?.timestamp);
  return Number.isNaN(t) ? -Infinity : t;
}

function drillTime(d: DrillResult): number {
  return typeof d?.timestamp === "number" && Number.isFinite(d.timestamp) ? d.timestamp : -Infinity;
}

/**
 * Merge new valid entries into existing ones: existing ids win, duplicates within the file
 * count once, newest first, capped. Returns the merged list and how many new entries survived.
 */
function mergeById<T extends { id: string }>(
  existing: T[],
  incoming: unknown[],
  sanitize: (raw: unknown) => T | null,
  time: (item: T) => number,
  cap: (sorted: T[]) => T[]
): { merged: T[]; added: number } {
  const seen = new Set(existing.map((item) => item?.id));
  const fresh: T[] = [];
  for (const raw of incoming) {
    const item = sanitize(raw);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    fresh.push(item);
  }
  const merged = cap([...existing, ...fresh].sort((a, b) => time(b) - time(a)));
  const kept = new Set(merged);
  return { merged, added: fresh.filter((item) => kept.has(item)).length };
}

/** Validate and merge an export file's text into stored history. */
export function importHistory(text: string): ImportResult {
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, error: IMPORT_TOO_LARGE_MESSAGE };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: IMPORT_NOT_EXPORT_MESSAGE };
  }
  if (
    !isObj(data) ||
    data.version !== HISTORY_EXPORT_VERSION ||
    !Array.isArray(data.sessions) ||
    !Array.isArray(data.drills)
  ) {
    return { ok: false, error: IMPORT_NOT_EXPORT_MESSAGE };
  }
  if (!isStorageAvailable()) return { ok: false, error: IMPORT_SAVE_FAILED_MESSAGE };

  // An imported session never brings a sealed session (sanitizeSession's default drops it)
  const sessions = mergeById(getSessions(), data.sessions, (raw) => sanitizeSession(raw), sessionTime, (s) => capSessions(s));
  const drills = mergeById(getDrillResults(), data.drills, sanitizeDrill, drillTime, (d) => d.slice(0, MAX_DRILLS));

  // Write both or neither
  const previousSessions = localStorage.getItem(STORAGE_KEY);
  const previousDrills = localStorage.getItem(DRILL_STORAGE_KEY);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions.merged));
    localStorage.setItem(DRILL_STORAGE_KEY, JSON.stringify(drills.merged));
  } catch {
    try {
      if (previousSessions === null) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, previousSessions);
      if (previousDrills === null) localStorage.removeItem(DRILL_STORAGE_KEY);
      else localStorage.setItem(DRILL_STORAGE_KEY, previousDrills);
    } catch {
      // Nothing more to do
    }
    return { ok: false, error: IMPORT_SAVE_FAILED_MESSAGE };
  }

  const total = data.sessions.length + data.drills.length;
  return {
    ok: true,
    sessions: sessions.added,
    drills: drills.added,
    skipped: total - sessions.added - drills.added,
  };
}
