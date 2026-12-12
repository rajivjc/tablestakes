/**
 * What the History screen shows for one mode. Pure and deterministic; no storage access.
 *
 * Every History computation reads the selected mode only: the list, the stats row, the trend,
 * pattern insights, the radar, the Compare picker and the drills tab. Sessions saved before
 * modes existed, and drill results without a mode, are Personal.
 *
 * Scores from two methods are never put on one axis:
 * - "scorecard": the overall computed from the evidence scorecard's levels (the current method);
 * - "earlier": a legacy session's single number from the earlier grader (Earlier scoring).
 * The average, best, trend line and pattern insights read scorecard sessions with a number
 * only. Earlier scoring appears as its own faint series on the trend and is never averaged in.
 *
 * Replays (practice from a turn of an earlier game) are listed under the game they replay and
 * left out of the session count, the average, the best, the trend and pattern insights, so
 * retries do not inflate progress.
 */

import { detectPatterns, type PatternInsight } from "./patterns";
import {
  currentMethodSessions,
  drillsForMode,
  earlierScoringSessions,
  gameSessions,
  isReplay,
  scoringMethodOf,
  scoredSessions,
  sessionsForMode,
  type DrillResult,
  type ScoringMethod,
  type SessionResult,
} from "./storage";
import type { Mode } from "./modes";

export interface HistoryStats {
  /** All games in the mode, scored or not (replays are not counted here). */
  sessions: number;
  /** Replays in the mode: listed, never counted, averaged or trended. */
  replays: number;
  /** Scorecard sessions with an overall number: what the average and best read. */
  scored: number;
  /** Legacy sessions (Earlier scoring): counted in `sessions`, never averaged. */
  earlier: number;
  /** Rounded mean over the scored sessions, or null when there are none. */
  average: number | null;
  best: number | null;
}

/** Average and best over scorecard games with a number; legacy scores and replays are left out. */
export function historyStats(all: readonly SessionResult[]): HistoryStats {
  const sessions = gameSessions(all);
  const scores = currentMethodSessions(sessions).map((s) => s.score);
  return {
    sessions: sessions.length,
    replays: all.length - sessions.length,
    scored: scores.length,
    earlier: earlierScoringSessions(sessions).length,
    average: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    best: scores.length ? Math.max(...scores) : null,
  };
}

export interface TrendPoint {
  id: string;
  score: number;
  method: ScoringMethod;
  /** Position on the x axis, 0 = the oldest plotted session (both series share one axis). */
  index: number;
}

export interface TrendSeries {
  /** Scorecard sessions with a number, oldest first. */
  current: TrendPoint[];
  /** Legacy sessions, oldest first: a separate faint series, never joined to `current`. */
  earlier: TrendPoint[];
  /** Plotted points in all (the x axis length). */
  total: number;
  /** Mean of the current series only; null below 2 points (an average of one is not drawn). */
  average: number | null;
}

/**
 * Trend points for one mode's sessions (stored newest first). Sessions without a number (too
 * little evidence) are not plotted. Both series share one chronological x axis so a legacy
 * point sits where it happened, but only the current series gets the line and the average.
 */
export function trendSeries(sessions: readonly SessionResult[]): TrendSeries {
  const ordered = [...scoredSessions(gameSessions(sessions))].reverse();
  const current: TrendPoint[] = [];
  const earlier: TrendPoint[] = [];
  ordered.forEach((s, index) => {
    const point = { id: s.id, score: s.score, method: scoringMethodOf(s), index };
    (point.method === "scorecard" ? current : earlier).push(point);
  });
  const average =
    current.length >= 2 ? Math.round(current.reduce((a, p) => a + p.score, 0) / current.length) : null;
  return { current, earlier, total: ordered.length, average };
}

/** Pattern insights over the current method only (scorecard games with a number; no replays). */
export function historyPatterns(sessions: readonly SessionResult[]): PatternInsight[] {
  return detectPatterns(currentMethodSessions(gameSessions(sessions)));
}

/** A game and the replays of it, as History lists them. */
export interface SessionGroup {
  /** A game, or a replay whose original is not in this list (shown on its own). */
  session: SessionResult;
  /** Replays of this game, in the given order (newest first as stored). */
  replays: SessionResult[];
}

/**
 * Group one mode's sessions for the list: each game with its replays under it, in the order of
 * the games. A replay whose original is not here (deleted, past the cap, or never saved) is
 * listed on its own where it falls.
 */
export function groupReplays(sessions: readonly SessionResult[]): SessionGroup[] {
  const games = new Set(sessions.filter((s) => !isReplay(s)).map((s) => s.id));
  const groups: SessionGroup[] = [];
  const byGame = new Map<string, SessionGroup>();
  for (const s of sessions) {
    if (!isReplay(s)) {
      const group = { session: s, replays: [] as SessionResult[] };
      byGame.set(s.id, group);
      groups.push(group);
    }
  }
  const orphans: { index: number; group: SessionGroup }[] = [];
  sessions.forEach((s, index) => {
    if (!isReplay(s)) return;
    if (s.replayOf && games.has(s.replayOf)) byGame.get(s.replayOf)?.replays.push(s);
    else orphans.push({ index, group: { session: s, replays: [] } });
  });
  if (orphans.length === 0) return groups;
  // Put each lone replay back where it falls in the stored order
  const position = new Map(sessions.map((s, i) => [s, i]));
  return [...groups.map((g) => ({ index: position.get(g.session) ?? 0, group: g })), ...orphans]
    .sort((a, b) => a.index - b.index)
    .map((x) => x.group);
}

export interface ModeHistory {
  mode: Mode;
  /** This mode's sessions, newest first as stored. */
  sessions: SessionResult[];
  /** This mode's drill results, newest first as stored. */
  drills: DrillResult[];
  /** The other mode's counts, for an empty state that says where the rest of the history is. */
  other: { mode: Mode; sessions: number; drills: number };
}

/** Split stored history by mode. */
export function historyForMode(sessions: readonly SessionResult[], drills: readonly DrillResult[], mode: Mode): ModeHistory {
  const otherMode: Mode = mode === "client" ? "personal" : "client";
  return {
    mode,
    sessions: sessionsForMode(sessions, mode),
    drills: drillsForMode(drills, mode),
    other: {
      mode: otherMode,
      sessions: sessionsForMode(sessions, otherMode).length,
      drills: drillsForMode(drills, otherMode).length,
    },
  };
}
