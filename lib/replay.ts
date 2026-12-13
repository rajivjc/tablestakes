/**
 * Replay from a turn: after the review, go back to one of your turns and play on from there.
 * Pure and client-safe.
 *
 * A replay keeps the sealed session. The conversation is restored up to the chosen turn (the
 * messages, the stance or momentum readings and their reasons, the token and the MACs of the
 * earlier turns), the player writes a new message for that turn, and the game runs to the last
 * turn as normal. The server already accepts this: it is a re-roll from turn k, verified like
 * any later turn, and not a new session. A Client conversation the user wrapped up (four or
 * five turns) can be replayed from any of its turns; the replay may wrap up again or go on to
 * the sixth.
 *
 * Turn 1 of a game the user opened has no earlier signed turn to keep, so replaying it would be
 * a new session: the review offers "Start over" instead. A client pack's turn 1 follows the
 * client's signed opening (turn 0), so it can be replayed like any later turn.
 *
 * A replay never asks for or sends a strategy guess (the strategy was revealed in the review it
 * came from). Its review is saved as its own session that names the session it replays
 * (`replayOf`) and the turn (`replayFromTurn`), and History keeps it out of the trend, the
 * averages and the pattern insights.
 */
import { TOTAL_TURNS, WRAP_UP_FROM_TURN } from "./config";
import { COMPETENCIES, LEVEL_LABELS, isCompetencyId, type CompetencyId, type CompetencyLevel } from "./rubric";
import { STRATEGIES } from "./strategies";
import type { Mode } from "./modes";

/** Shown when the session behind a review is too old for the server to continue. */
export const REPLAY_TOO_OLD = "This session is too old to replay. Start a new one.";

/** Shown when the finished game cannot be put back together for a replay (an inconsistent game). */
export const REPLAY_UNAVAILABLE = "This game can't be replayed. Start a new one.";

/** The server's session lifetime (lib/server/sessionSeal.ts SESSION_TTL_MS). */
export const REPLAY_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/**
 * The browser notes the session's start when the token arrives, a moment after the server
 * issued it; a minute's margin means a replay is refused here rather than by the server.
 */
export const REPLAY_AGE_MARGIN_MS = 60 * 1000;

/** The longest player line kept for the comparison (the route refuses longer messages). */
export const MAX_REPLAY_LINE_LENGTH = 2000;

/** The error code the route sends with an expired session's 400. */
export const SESSION_EXPIRED_CODE = "session_expired";

/** At most this many changed competencies are shown in a replay's comparison. */
export const MAX_REPLAY_CHANGES = 3;

/** The first turn a game can be replayed from: 1 when the client opened it, else 2. */
export function firstReplayTurn(opened: boolean): number {
  return opened ? 1 : 2;
}

/** True when turn `turn` of a finished game can be replayed (not a new session). */
export function canReplayFrom(turn: number, opened: boolean): boolean {
  return Number.isInteger(turn) && turn >= firstReplayTurn(opened) && turn <= TOTAL_TURNS;
}

/**
 * True when the session that started at `startedAt` (ms since the epoch, as the browser noted
 * it) is too old to replay. Unknown (null): not refused here; the server still checks.
 */
export function sessionTooOldToReplay(startedAt: number | null, now = Date.now()): boolean {
  if (startedAt === null || !Number.isFinite(startedAt)) return false;
  return now - startedAt > REPLAY_SESSION_MAX_AGE_MS - REPLAY_AGE_MARGIN_MS;
}

/**
 * The strategy guess belongs to a Personal game against a hidden (Random) opponent, and never to
 * a replay: the strategy was already revealed.
 */
export function asksStrategyGuess(mode: Mode, strategyChoice: string, replaying: boolean): boolean {
  return mode === "personal" && strategyChoice === "random" && !replaying;
}

/** A 400 for an expired session (the route sends its code): the replay's message, else null. */
export function replayExpiredMessage(status: number, body: unknown): string | null {
  if (status !== 400 || typeof body !== "object" || body === null) return null;
  return (body as Record<string, unknown>).code === SESSION_EXPIRED_CODE ? REPLAY_TOO_OLD : null;
}

/**
 * The turn the review suggests replaying: the replayable turn (from `firstReplayTurn(opened)`)
 * where the reading dropped most, the client's stance in Client conversations or momentum in
 * Personal. `deltas[i]` is turn i + 1's change (m[n] − m[n−1]); an unknown change (null) is
 * skipped. The turn a Hard game's curveball landed on is skipped too: its drop is mostly the
 * curveball's, and a replay from it lands the same curveball again. Ties go to the earliest turn.
 * Null when no other replayable turn dropped.
 */
export function suggestedReplayTurn(
  deltas: readonly (number | null | undefined)[],
  opened: boolean,
  curveballTurn: number | null = null
): number | null {
  let bestTurn: number | null = null;
  let bestDelta = 0;
  for (let i = 0; i < deltas.length; i++) {
    const turn = i + 1;
    const delta = deltas[i];
    if (typeof delta !== "number" || !Number.isFinite(delta) || delta >= 0) continue;
    if (!canReplayFrom(turn, opened) || turn === curveballTurn) continue;
    // Strictly lower only, so a tie keeps the earlier turn
    if (bestTurn === null || delta < bestDelta) {
      bestTurn = turn;
      bestDelta = delta;
    }
  }
  return bestTurn;
}

/** The suggested replay's button text, e.g. "Replay turn 4, where the client cooled". */
export function suggestedReplayLabel(turn: number, mode: Mode): string {
  return mode === "client"
    ? `Replay turn ${turn}, where the client cooled`
    : `Replay turn ${turn}, where you lost ground`;
}

export interface ReplayMessage {
  role: "user" | "assistant";
  content: string;
}

/** A finished game as the page holds it (the turns only; a pack's opening is kept apart). */
export interface FinishedGame<M extends ReplayMessage = ReplayMessage> {
  /** The user and the other side alternating, user first: two per turn. */
  messages: readonly M[];
  /** One MAC per turn (without the opening's). */
  replyMacs: readonly string[];
  /** The 50 baseline, then one reading per turn. */
  momentumHistory: readonly number[];
  /** One reason (or null) per turn. */
  stanceReasons: readonly (string | null)[];
  /** The curveball and the turn it landed on (Hard), else null. */
  curveball: { id: string; turn: number } | null;
}

export interface RestoredReplay<M extends ReplayMessage = ReplayMessage> {
  messages: M[];
  replyMacs: string[];
  momentumHistory: number[];
  stanceReasons: (string | null)[];
  /** Completed turns: fromTurn − 1. */
  turnNumber: number;
  /** The curveball only if it landed before the replayed turn; a later one lands again. */
  curveball: { id: string; turn: number } | null;
}

/**
 * The game as it stood before turn `fromTurn`: the first fromTurn − 1 turns with their readings,
 * reasons and MACs. Null when the game is not a complete, consistent finished game (six turns,
 * or four or five when a Client conversation was wrapped up) or the turn is out of range (after
 * the game's last turn).
 */
export function restoreForReplay<M extends ReplayMessage>(
  game: FinishedGame<M>,
  fromTurn: number,
  opened: boolean
): RestoredReplay<M> | null {
  if (!canReplayFrom(fromTurn, opened)) return null;
  const { messages, replyMacs, momentumHistory, stanceReasons } = game;
  // The turns played: one MAC each (the caller checks the mode; a Personal game is always six)
  const turns = replyMacs.length;
  if (turns < WRAP_UP_FROM_TURN || turns > TOTAL_TURNS || fromTurn > turns) return null;
  if (messages.length !== turns * 2 || momentumHistory.length !== turns + 1) return null;
  if (!messages.every((m, i) => m.role === (i % 2 === 0 ? "user" : "assistant"))) return null;
  const kept = fromTurn - 1;
  const reasons = Array.from({ length: kept }, (_, i) => stanceReasons[i] ?? null);
  return {
    messages: messages.slice(0, kept * 2),
    replyMacs: replyMacs.slice(0, kept),
    momentumHistory: momentumHistory.slice(0, kept + 1),
    stanceReasons: reasons,
    turnNumber: kept,
    curveball: game.curveball && game.curveball.turn < fromTurn ? { ...game.curveball } : null,
  };
}

/** One competency's level in a scorecard. */
export interface LevelEntry {
  id: CompetencyId;
  level: CompetencyLevel;
}

/**
 * Where a replay came from, kept while it is played (and in the in-progress snapshot) so its
 * review can be compared and saved as a replay.
 */
export interface ReplayOrigin {
  /** The local id of the original (non-replay) session, or null when it was not saved. */
  of: string | null;
  /** The turn replayed from. */
  fromTurn: number;
  /** What the player said at that turn before. */
  beforeLine: string;
  /** The competency levels of the review replayed from, in rubric order. */
  beforeLevels: LevelEntry[];
  /** Personal: the strategy that was revealed (shown from the start of the replay). */
  strategyId: string | null;
}

/** The six levels of a scorecard, in rubric order; a missing competency reads 0. */
export function levelsOf(competencies: readonly { id: string; level: number }[]): LevelEntry[] {
  return COMPETENCIES.map((c) => {
    const found = competencies.find((x) => x.id === c.id);
    const level = found && Number.isInteger(found.level) && found.level >= 0 && found.level <= 3 ? found.level : 0;
    return { id: c.id, level: level as CompetencyLevel };
  });
}

/** Validate an untrusted replay origin (from a snapshot), or null. */
export function sanitizeReplayOrigin(raw: unknown, mode: Mode, opened: boolean): ReplayOrigin | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.of !== null && (typeof r.of !== "string" || !r.of || r.of.length > 200)) return null;
  if (typeof r.fromTurn !== "number" || !canReplayFrom(r.fromTurn, opened)) return null;
  if (typeof r.beforeLine !== "string" || !r.beforeLine.trim() || r.beforeLine.length > MAX_REPLAY_LINE_LENGTH) return null;
  if (!Array.isArray(r.beforeLevels) || r.beforeLevels.length !== COMPETENCIES.length) return null;
  const levels: LevelEntry[] = [];
  for (let i = 0; i < COMPETENCIES.length; i++) {
    const e = r.beforeLevels[i] as Record<string, unknown> | null;
    if (typeof e !== "object" || e === null || !isCompetencyId(e.id) || e.id !== COMPETENCIES[i].id) return null;
    if (typeof e.level !== "number" || !Number.isInteger(e.level) || e.level < 0 || e.level > 3) return null;
    levels.push({ id: e.id, level: e.level as CompetencyLevel });
  }
  let strategyId: string | null = null;
  if (r.strategyId !== null && r.strategyId !== undefined) {
    if (mode !== "personal" || typeof r.strategyId !== "string" || !STRATEGIES.some((s) => s.id === r.strategyId)) return null;
    strategyId = r.strategyId;
  }
  return { of: r.of as string | null, fromTurn: r.fromTurn, beforeLine: r.beforeLine, beforeLevels: levels, strategyId };
}

export interface LevelChange {
  id: CompetencyId;
  label: string;
  before: CompetencyLevel;
  after: CompetencyLevel;
  /** Neutral copy, e.g. "Positions and concessions: Weak → Competent". */
  text: string;
}

/**
 * The competencies whose level changed between the review replayed from and the replay's, at
 * most `max` of them: the largest changes first, then rubric order. Unchanged ones are left out.
 */
export function replayComparison(
  before: readonly { id: string; level: number }[],
  after: readonly { id: string; level: number }[],
  max = MAX_REPLAY_CHANGES
): LevelChange[] {
  const b = levelsOf(before);
  const a = levelsOf(after);
  const changes: (LevelChange & { order: number })[] = [];
  COMPETENCIES.forEach((c, order) => {
    const was = b[order].level;
    const now = a[order].level;
    if (was === now) return;
    changes.push({
      id: c.id,
      label: c.label,
      before: was,
      after: now,
      text: `${c.label}: ${LEVEL_LABELS[was]} → ${LEVEL_LABELS[now]}`,
      order,
    });
  });
  changes.sort((x, y) => Math.abs(y.after - y.before) - Math.abs(x.after - x.before) || x.order - y.order);
  return changes
    .slice(0, Math.max(0, max))
    .map((c) => ({ id: c.id, label: c.label, before: c.before, after: c.after, text: c.text }));
}
