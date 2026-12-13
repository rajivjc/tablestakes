import { describe, expect, it } from "vitest";
import { historyReplayAvailability, historyReplayGame } from "@/lib/historyReplay";
import { isValidInProgress } from "@/lib/inProgress";
import {
  REPLAY_AGE_MARGIN_MS,
  REPLAY_SESSION_MAX_AGE_MS,
  REPLAY_TOO_OLD,
  REPLAY_UNAVAILABLE,
  asksStrategyGuess,
  levelsOf,
} from "@/lib/replay";
import { getPackById, packBriefing } from "@/lib/packs";
import { OPPONENT_TURNS, USER_TURNS } from "./helpers/debrief";
import { HOUR, NOW, OPENING, PACK_ID, PERSONAL_SCENARIO, TOKEN, macAt, packGame, personalGame, sealed } from "./helpers/sealedSession";

describe("historyReplayAvailability", () => {
  it("a Personal game with its sealed session: Replay from here from turn 2", () => {
    expect(historyReplayAvailability(personalGame(), NOW)).toEqual({ kind: "available", from: 2 });
  });

  it("a client pack's game (opened by the client): from turn 1", () => {
    expect(historyReplayAvailability(packGame(), NOW)).toEqual({ kind: "available", from: 1 });
  });

  it("a custom client scenario: from turn 2 (the user opened it)", () => {
    const custom = personalGame("c1", { mode: "client", strategy: { id: "hardball", name: "Budget holder" } });
    expect(historyReplayAvailability(custom, NOW)).toEqual({ kind: "available", from: 2 });
  });

  it("expired once the session is within the minute's margin of the server's 24 hours", () => {
    const edge = NOW - (REPLAY_SESSION_MAX_AGE_MS - REPLAY_AGE_MARGIN_MS);
    expect(historyReplayAvailability(personalGame("a", { sealedSession: sealed({}, edge) }), NOW).kind).toBe("available");
    expect(historyReplayAvailability(personalGame("b", { sealedSession: sealed({}, edge - 1) }), NOW)).toEqual({ kind: "expired" });
  });

  it("no sealed session: too old once saved over 24 hours ago, else nothing", () => {
    const recent = personalGame("r", { sealedSession: undefined });
    expect(historyReplayAvailability(recent, NOW)).toEqual({ kind: "none" });
    const old = personalGame("o", { sealedSession: undefined, timestamp: new Date(NOW - 25 * HOUR).toISOString() });
    expect(historyReplayAvailability(old, NOW)).toEqual({ kind: "expired" });
  });

  it("sealed session removed: judged by the session's start, not by when the game was saved", () => {
    // A replay saved 20 hours into its session (it shares its original's start), read at 25 hours
    const start = NOW - 25 * HOUR;
    const lateReplay = personalGame("late", {
      sealedSession: undefined,
      sessionStartedAt: start,
      timestamp: new Date(start + 20 * HOUR).toISOString(),
      replayOf: "game-1",
      replayFromTurn: 3,
    });
    expect(historyReplayAvailability(lateReplay, NOW)).toEqual({ kind: "expired" });
    expect(historyReplayGame(lateReplay, 3, NOW)).toEqual({ ok: false, message: REPLAY_TOO_OLD });
    // Under 24 hours from its start, with no sealed session (such as an import): nothing
    const imported = personalGame("imp", { sealedSession: undefined, sessionStartedAt: NOW - 2 * HOUR });
    expect(historyReplayAvailability(imported, NOW)).toEqual({ kind: "none" });
  });

  it("nothing for a legacy session or a session without six turns", () => {
    const legacy = personalGame("l", { scorecard: undefined, schemaVersion: 1, sealedSession: undefined, timestamp: new Date(NOW - 48 * HOUR).toISOString() });
    expect(historyReplayAvailability(legacy, NOW)).toEqual({ kind: "none" });
    const short = personalGame("s");
    short.turns = short.turns.slice(0, 5);
    expect(historyReplayAvailability(short, NOW)).toEqual({ kind: "none" });
  });
});

describe("historyReplayGame: the replay in progress before turn k", () => {
  it.each([2, 3, 4, 5, 6])("a Personal Random game from turn %i", (k) => {
    const session = personalGame();
    const start = historyReplayGame(session, k, NOW);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    const g = start.game;
    expect(isValidInProgress(g, NOW)).toBe(true);
    expect(g.v).toBe(7);
    expect(g.wrapUpTurn).toBeNull();
    expect(g.savedAt).toBe(NOW);
    expect(g.mode).toBe("personal");
    expect(g.packId).toBeNull();
    expect(g.opened).toBe(false);
    expect(g.scenario).toBe(PERSONAL_SCENARIO);
    expect(g.isCustom).toBe(true);
    expect(g.turnNumber).toBe(k - 1);
    expect(g.messages).toHaveLength((k - 1) * 2);
    expect(g.messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual(USER_TURNS.slice(0, k - 1));
    expect(g.messages.filter((m) => m.role === "assistant").map((m) => m.content)).toEqual(OPPONENT_TURNS.slice(0, k - 1));
    expect(g.sessionToken).toBe(TOKEN);
    expect(g.replyMacs).toEqual([0, 1, 2, 3, 4, 5].slice(0, k - 1).map(macAt));
    expect(g.momentumHistory).toEqual([50, 55, 60, 52, 48, 61].slice(0, k));
    expect(g.stanceReasons).toEqual(["reason 1", null, "reason 3", null, "reason 5"].slice(0, k - 1));
    expect(g.startedAt).toBe(session.sealedSession!.startedAt);
    expect(g.replay).toEqual({
      of: session.id,
      fromTurn: k,
      beforeLine: USER_TURNS[k - 1],
      beforeLevels: levelsOf(session.scorecard!.competencies),
      strategyId: "hardball",
    });
  });

  it("a Random game's replay never asks the strategy guess", () => {
    const start = historyReplayGame(personalGame(), 4, NOW);
    if (!start.ok) throw new Error("expected a replay");
    expect(start.game.strategyChoice).toBe("random");
    expect(asksStrategyGuess(start.game.mode, start.game.strategyChoice, start.game.replay !== null)).toBe(false);
  });

  it("a chosen strategy is restored as chosen", () => {
    const start = historyReplayGame(personalGame("c", { sealedSession: sealed({ strategyChoice: "hardball" }) }), 3, NOW);
    expect(start.ok && start.game.strategyChoice).toBe("hardball");
  });

  it("turn 1 of a game the user opened cannot be replayed (a new session)", () => {
    expect(historyReplayGame(personalGame(), 1, NOW)).toEqual({ ok: false, message: REPLAY_UNAVAILABLE });
    expect(historyReplayGame(personalGame(), 7, NOW)).toEqual({ ok: false, message: REPLAY_UNAVAILABLE });
  });

  it.each([1, 2, 3, 4, 5, 6])("a client pack's game from turn %i: the opening and its MAC first", (k) => {
    const start = historyReplayGame(packGame(), k, NOW);
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    const g = start.game;
    expect(isValidInProgress(g, NOW)).toBe(true);
    expect(g.mode).toBe("client");
    expect(g.packId).toBe(PACK_ID);
    expect(g.opened).toBe(true);
    expect(g.isCustom).toBe(false);
    expect(g.scenario).toBe(packBriefing(getPackById(PACK_ID)!));
    expect(g.strategyChoice).toBe("random");
    expect(g.messages[0]).toEqual({ role: "assistant", content: OPENING });
    expect(g.messages).toHaveLength(1 + (k - 1) * 2);
    expect(g.replyMacs).toEqual([0, 1, 2, 3, 4, 5, 6].slice(0, k).map(macAt));
    // Client mode: no strategy is revealed in the banner
    expect(g.replay?.strategyId).toBeNull();
  });

  it("a replay of a replay names the same original; one whose original was not saved names none", () => {
    const replay = personalGame("r1", { replayFromTurn: 3, replayOf: "game-1" });
    const start = historyReplayGame(replay, 5, NOW);
    expect(start.ok && start.game.replay?.of).toBe("game-1");
    const orphan = personalGame("r2", { replayFromTurn: 3 });
    const orphanStart = historyReplayGame(orphan, 5, NOW);
    expect(orphanStart.ok && orphanStart.game.replay?.of).toBeNull();
  });

  it("keeps a curveball only if it landed before the replayed turn", () => {
    const hard = personalGame("h", { difficulty: "hard", curveballLabel: "Budget Cut", curveballTurn: 3 });
    const after = historyReplayGame(hard, 4, NOW);
    expect(after.ok && [after.game.curveballId, after.game.curveballTurn]).toEqual(["budget-cut", 3]);
    const before = historyReplayGame(hard, 3, NOW);
    expect(before.ok && [before.game.curveballId, before.game.curveballTurn]).toEqual([null, null]);
    expect(after.ok && after.game.difficulty).toBe("hard");
  });

  it("keeps the prep plan, so the replay's analysis grades it again", () => {
    const plan = { batna: "Stay put", walkAway: "160K", openingStrategy: "Anchor high" };
    const start = historyReplayGame(personalGame("p", { prepPlan: plan }), 2, NOW);
    expect(start.ok && start.game.prepPlan).toEqual(plan);
  });

  it("refuses a session too old to replay with the existing message", () => {
    const old = personalGame("old", { sealedSession: sealed({}, NOW - REPLAY_SESSION_MAX_AGE_MS + 30_000) });
    expect(historyReplayGame(old, 3, NOW)).toEqual({ ok: false, message: REPLAY_TOO_OLD });
    const stripped = personalGame("gone", { sealedSession: undefined, timestamp: new Date(NOW - 30 * HOUR).toISOString() });
    expect(historyReplayGame(stripped, 3, NOW)).toEqual({ ok: false, message: REPLAY_TOO_OLD });
  });

  it("refuses a session it cannot put back together", () => {
    expect(historyReplayGame(personalGame("n", { sealedSession: undefined }), 3, NOW)).toEqual({ ok: false, message: REPLAY_UNAVAILABLE });
    // A momentum reading out of range fails the snapshot check
    const bad = personalGame("m");
    bad.turns = bad.turns.map((t, i) => (i === 0 ? { ...t, momentum: 140 } : t));
    expect(historyReplayGame(bad, 3, NOW)).toEqual({ ok: false, message: REPLAY_UNAVAILABLE });
    // Too few MACs for the turns
    const fewMacs = personalGame("f", { sealedSession: sealed({ replyMacs: [0, 1, 2].map(macAt) }) });
    expect(historyReplayGame(fewMacs, 3, NOW)).toEqual({ ok: false, message: REPLAY_UNAVAILABLE });
  });
});

describe("a Client conversation the user wrapped up (4 or 5 turns)", () => {
  /** A pack game wrapped up on turn `turns`: its first turns, the opening's MAC and one per turn. */
  const wrapped = (turns: number, over: Partial<Parameters<typeof packGame>[1]> = {}) => {
    const base = packGame(`wrapped-${turns}`);
    return packGame(`wrapped-${turns}`, {
      turns: base.turns.slice(0, turns),
      momentum: base.momentum.slice(0, turns),
      sealedSession: { ...base.sealedSession!, replyMacs: base.sealedSession!.replyMacs.slice(0, turns + 1) },
      ...over,
    });
  };

  it.each([4, 5])("a %i-turn game is offered from turn 1", (turns) => {
    expect(historyReplayAvailability(wrapped(turns), NOW)).toEqual({ kind: "available", from: 1 });
  });

  it.each([
    [4, 4],
    [5, 3],
  ])("a %i-turn game replays from turn %i: the replay is not wrapped up", (turns, k) => {
    const start = historyReplayGame(wrapped(turns), k, NOW);
    if (!start.ok) throw new Error(start.message);
    expect(isValidInProgress(start.game, NOW)).toBe(true);
    expect(start.game.turnNumber).toBe(k - 1);
    expect(start.game.replyMacs).toEqual([0, 1, 2, 3, 4, 5, 6].slice(0, k).map(macAt));
    expect(start.game.wrapUpTurn).toBeNull();
    expect(start.game.replay?.fromTurn).toBe(k);
  });

  it("refuses a turn after the game's last", () => {
    expect(historyReplayGame(wrapped(4), 5, NOW)).toEqual({ ok: false, message: REPLAY_UNAVAILABLE });
  });

  it("nothing for a Personal game of four turns, or a client game of three", () => {
    const personal = personalGame("p4");
    personal.turns = personal.turns.slice(0, 4);
    expect(historyReplayAvailability(personal, NOW)).toEqual({ kind: "none" });
    expect(historyReplayAvailability(wrapped(3), NOW)).toEqual({ kind: "none" });
  });
});
