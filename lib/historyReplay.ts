/**
 * Replay from History: a finished game opened from History can be replayed from one of its
 * turns while its sealed session is still under 24 hours old. Pure and client-safe.
 *
 * The game's sealed session (the token, the reply MACs and when it started) is saved with it
 * (lib/storage.ts `sealedSession`) and removed once the 24 hours have passed. Replaying turns
 * the saved game into a replay in progress, exactly the snapshot a reload resumes
 * (lib/inProgress.ts), restored to the end of the turn before the chosen one
 * (lib/replay.ts restoreForReplay). The page resumes it like a reloaded game, so the replay
 * plays on in the same sealed session, never asks the strategy guess, and its review is
 * compared and saved under the original, as a replay from the live review is.
 */
import { isFinishedTurnCount } from "./config";
import { CURVEBALLS } from "./curveballs";
import { DIFFICULTIES } from "./difficulty";
import { IN_PROGRESS_VERSION, isValidInProgress, type InProgressGame, type InProgressMessage } from "./inProgress";
import { cleanStanceReason } from "./momentum";
import { getPackById, packBriefing } from "./packs";
import {
  REPLAY_AGE_MARGIN_MS,
  REPLAY_SESSION_MAX_AGE_MS,
  REPLAY_TOO_OLD,
  REPLAY_UNAVAILABLE,
  firstReplayTurn,
  levelsOf,
  restoreForReplay,
  sessionTooOldToReplay,
} from "./replay";
import { STRATEGIES } from "./strategies";
import { isReplay, sessionModeOf, type SessionResult } from "./storage";

/**
 * What History's session detail offers for replaying:
 * - available: "Replay from here" from turn `from` (1 on a client pack's game, else 2);
 * - expired: the session is past the server's 24 hours (REPLAY_TOO_OLD instead of the buttons);
 * - none: nothing (a legacy session, or one under 24 hours old saved without its sealed
 *   session, such as an import).
 * Once the sealed session is removed, the 24 hours run from the session's saved start
 * (`sessionStartedAt`), else from when the game was saved.
 */
export type HistoryReplayAvailability = { kind: "available"; from: number } | { kind: "expired" } | { kind: "none" };

/** True when the session was played with a client pack's opening (its turn 1 can be replayed). */
function openedSession(session: SessionResult): boolean {
  return sessionModeOf(session) === "client" && !!session.packId && !!session.opening;
}

/** What History offers for replaying `session` at time `now`. */
export function historyReplayAvailability(session: SessionResult, now = Date.now()): HistoryReplayAvailability {
  // A finished game: six turns, or four or five in a Client conversation the user wrapped up
  if (!session.scorecard || !isFinishedTurnCount(session.turns.length, sessionModeOf(session))) return { kind: "none" };
  const sealed = session.sealedSession;
  if (sealed) {
    return sessionTooOldToReplay(sealed.startedAt, now)
      ? { kind: "expired" }
      : { kind: "available", from: firstReplayTurn(openedSession(session)) };
  }
  // No sealed session (removed once expired, or never saved): judged by when the session
  // started, which a replay shares with its original; without it, by when it was saved
  if (typeof session.sessionStartedAt === "number") {
    return sessionTooOldToReplay(session.sessionStartedAt, now) ? { kind: "expired" } : { kind: "none" };
  }
  const saved = Date.parse(session.timestamp);
  return Number.isFinite(saved) && now - saved > REPLAY_SESSION_MAX_AGE_MS - REPLAY_AGE_MARGIN_MS
    ? { kind: "expired" }
    : { kind: "none" };
}

export type HistoryReplayStart = { ok: true; game: InProgressGame } | { ok: false; message: string };

/**
 * The replay in progress for replaying `session` from turn `fromTurn`: the conversation before
 * that turn with its readings, reasons, token and MACs, and where the replay came from (the
 * original game's id, the line said before, the levels before and, in Personal mode, the
 * strategy, already revealed). The result is checked as a reload's snapshot would be. Fails
 * with REPLAY_TOO_OLD when the session is too old, else REPLAY_UNAVAILABLE.
 */
export function historyReplayGame(session: SessionResult, fromTurn: number, now = Date.now()): HistoryReplayStart {
  const sealed = session.sealedSession;
  const availability = historyReplayAvailability(session, now);
  if (availability.kind === "expired") return { ok: false, message: REPLAY_TOO_OLD };
  if (availability.kind !== "available" || !sealed || !session.scorecard) return { ok: false, message: REPLAY_UNAVAILABLE };

  const mode = sessionModeOf(session);
  const opened = openedSession(session);
  const pack = opened ? getPackById(session.packId) : undefined;
  if (opened && !pack) return { ok: false, message: REPLAY_UNAVAILABLE };

  const messages: InProgressMessage[] = session.turns.flatMap((t) => [
    { role: "user" as const, content: t.userMessage },
    { role: "assistant" as const, content: t.aiResponse },
  ]);
  const turnMacs = opened ? sealed.replyMacs.slice(1) : sealed.replyMacs;
  const curveball = CURVEBALLS.find((c) => c.label === session.curveballLabel);
  const restored = restoreForReplay(
    {
      messages,
      replyMacs: turnMacs,
      momentumHistory: [50, ...session.turns.map((t) => t.momentum)],
      stanceReasons: session.turns.map((t) => cleanStanceReason(t.stanceReason)),
      curveball: curveball && typeof session.curveballTurn === "number" ? { id: curveball.id, turn: session.curveballTurn } : null,
    },
    fromTurn,
    opened
  );
  if (!restored) return { ok: false, message: REPLAY_UNAVAILABLE };

  const strategyId = mode === "personal" && STRATEGIES.some((s) => s.id === session.strategy.id) ? session.strategy.id : null;
  const opening = opened ? [{ role: "assistant" as const, content: session.opening as string }] : [];
  const game: InProgressGame = {
    v: IN_PROGRESS_VERSION,
    savedAt: now,
    mode,
    packId: pack ? pack.id : null,
    scenario: pack ? packBriefing(pack) : sealed.scenario ?? "",
    isCustom: pack ? false : session.scenario.isCustom,
    strategyChoice: mode === "client" ? "random" : sealed.strategyChoice,
    difficulty: DIFFICULTIES.some((d) => d.id === session.difficulty) && session.difficulty ? session.difficulty : "medium",
    prepPlan: session.prepPlan ? { ...session.prepPlan } : null,
    opened,
    messages: [...opening, ...restored.messages],
    momentumHistory: restored.momentumHistory,
    stanceReasons: restored.stanceReasons,
    turnNumber: restored.turnNumber,
    sessionToken: sealed.token,
    replyMacs: opened ? [sealed.replyMacs[0], ...restored.replyMacs] : restored.replyMacs,
    curveballId: restored.curveball ? restored.curveball.id : null,
    curveballTurn: restored.curveball ? restored.curveball.turn : null,
    startedAt: sealed.startedAt,
    replay: {
      // A replay of a replay names the same original game
      of: isReplay(session) ? session.replayOf ?? null : session.id,
      fromTurn,
      beforeLine: session.turns[fromTurn - 1].userMessage,
      beforeLevels: levelsOf(session.scorecard.competencies),
      strategyId,
    },
    // The replay may wrap up again or go on to the last turn
    wrapUpTurn: null,
  };
  return isValidInProgress(game, now) ? { ok: true, game } : { ok: false, message: REPLAY_UNAVAILABLE };
}
