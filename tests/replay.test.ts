import { describe, expect, it } from "vitest";
import {
  MAX_REPLAY_CHANGES,
  REPLAY_AGE_MARGIN_MS,
  REPLAY_SESSION_MAX_AGE_MS,
  REPLAY_TOO_OLD,
  SESSION_EXPIRED_CODE,
  asksStrategyGuess,
  canReplayFrom,
  firstReplayTurn,
  levelsOf,
  replayComparison,
  replayExpiredMessage,
  restoreForReplay,
  sanitizeReplayOrigin,
  sessionTooOldToReplay,
  suggestedReplayLabel,
  suggestedReplayTurn,
  type FinishedGame,
} from "@/lib/replay";
import { COMPETENCY_IDS, type CompetencyId } from "@/lib/rubric";

/** A finished six-turn game as the page holds it, with distinct values per turn. */
function finished(curveball: FinishedGame["curveball"] = null): FinishedGame {
  const messages: { role: "user" | "assistant"; content: string }[] = [];
  for (let t = 1; t <= 6; t++) {
    messages.push({ role: "user" as const, content: `you ${t}` }, { role: "assistant" as const, content: `them ${t}` });
  }
  return {
    messages,
    replyMacs: [1, 2, 3, 4, 5, 6].map((t) => `mac${t}`),
    momentumHistory: [50, 51, 52, 53, 54, 55, 56],
    stanceReasons: ["r1", null, "r3", "r4", null, "r6"],
    curveball,
  };
}

const levels = (over: Partial<Record<CompetencyId, number>> = {}) => COMPETENCY_IDS.map((id) => ({ id, level: over[id] ?? 0 }));

describe("which turns can be replayed", () => {
  it("turn 1 only when the client opened the conversation (a pack); every later turn always", () => {
    expect(firstReplayTurn(false)).toBe(2);
    expect(firstReplayTurn(true)).toBe(1);
    expect(canReplayFrom(1, false)).toBe(false);
    expect(canReplayFrom(1, true)).toBe(true);
    for (let k = 2; k <= 6; k++) {
      expect(canReplayFrom(k, false)).toBe(true);
      expect(canReplayFrom(k, true)).toBe(true);
    }
    for (const k of [0, 7, 2.5, Number.NaN]) expect(canReplayFrom(k, true)).toBe(false);
  });
});

describe("restoreForReplay: the game as it stood before turn k", () => {
  it.each([2, 3, 4, 5, 6])("from turn %i of a game the user opened", (k) => {
    const r = restoreForReplay(finished(), k, false);
    expect(r).not.toBeNull();
    expect(r!.turnNumber).toBe(k - 1);
    expect(r!.messages).toHaveLength((k - 1) * 2);
    expect(r!.messages.at(-1)?.content).toBe(`them ${k - 1}`);
    expect(r!.replyMacs).toEqual(finished().replyMacs.slice(0, k - 1));
    expect(r!.momentumHistory).toEqual([50, 51, 52, 53, 54, 55].slice(0, k));
    expect(r!.stanceReasons).toEqual(["r1", null, "r3", "r4", null].slice(0, k - 1));
    expect(r!.curveball).toBeNull();
  });

  it("from turn 1 of an opened game: nothing kept but the baseline (the opening is kept apart)", () => {
    const r = restoreForReplay(finished(), 1, true);
    expect(r).toEqual({ messages: [], replyMacs: [], momentumHistory: [50], stanceReasons: [], turnNumber: 0, curveball: null });
  });

  it("refuses turn 1 of a game the user opened (a new session) and turns out of range", () => {
    expect(restoreForReplay(finished(), 1, false)).toBeNull();
    expect(restoreForReplay(finished(), 0, true)).toBeNull();
    expect(restoreForReplay(finished(), 7, true)).toBeNull();
  });

  it("refuses an unfinished or inconsistent game", () => {
    const g = finished();
    expect(restoreForReplay({ ...g, messages: g.messages.slice(0, 10) }, 3, false)).toBeNull();
    expect(restoreForReplay({ ...g, replyMacs: g.replyMacs.slice(0, 5) }, 3, false)).toBeNull();
    expect(restoreForReplay({ ...g, momentumHistory: g.momentumHistory.slice(0, 6) }, 3, false)).toBeNull();
    const swapped = [...g.messages];
    [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
    expect(restoreForReplay({ ...g, messages: swapped }, 3, false)).toBeNull();
  });

  it("keeps a curveball that landed before the replayed turn, and drops one that lands again", () => {
    const g = finished({ id: "budget-cut", turn: 3 });
    expect(restoreForReplay(g, 4, false)?.curveball).toEqual({ id: "budget-cut", turn: 3 });
    expect(restoreForReplay(g, 3, false)?.curveball).toBeNull();
    expect(restoreForReplay(g, 2, false)?.curveball).toBeNull();
  });

  it("does not change the game it reads", () => {
    const g = finished();
    const before = JSON.stringify(g);
    const r = restoreForReplay(g, 4, false)!;
    r.messages.push({ role: "user", content: "new" });
    r.replyMacs.push("x");
    expect(JSON.stringify(g)).toBe(before);
  });

  it("missing reasons read as none", () => {
    const r = restoreForReplay({ ...finished(), stanceReasons: [] }, 4, false);
    expect(r?.stanceReasons).toEqual([null, null, null]);
  });
});

describe("the strategy guess", () => {
  it("is asked in a Personal Random game only, and never in a replay", () => {
    expect(asksStrategyGuess("personal", "random", false)).toBe(true);
    expect(asksStrategyGuess("personal", "random", true)).toBe(false);
    expect(asksStrategyGuess("personal", "hardball", false)).toBe(false);
    expect(asksStrategyGuess("client", "random", false)).toBe(false);
  });
});

describe("a session too old to replay", () => {
  const now = 1_800_000_000_000;
  it("is refused once the session is within a minute of the server's 24 hours", () => {
    expect(sessionTooOldToReplay(now - 60_000, now)).toBe(false);
    expect(sessionTooOldToReplay(now - (REPLAY_SESSION_MAX_AGE_MS - REPLAY_AGE_MARGIN_MS), now)).toBe(false);
    expect(sessionTooOldToReplay(now - (REPLAY_SESSION_MAX_AGE_MS - REPLAY_AGE_MARGIN_MS) - 1, now)).toBe(true);
    expect(sessionTooOldToReplay(now - 2 * REPLAY_SESSION_MAX_AGE_MS, now)).toBe(true);
  });

  it("an unknown start is left to the server", () => {
    expect(sessionTooOldToReplay(null, now)).toBe(false);
    expect(sessionTooOldToReplay(Number.NaN, now)).toBe(false);
  });

  it("the server's expired-session 400 reads as the replay message", () => {
    expect(REPLAY_TOO_OLD).toBe("This session is too old to replay. Start a new one.");
    expect(replayExpiredMessage(400, { error: "This session has expired. Start a new session.", code: SESSION_EXPIRED_CODE })).toBe(REPLAY_TOO_OLD);
    expect(replayExpiredMessage(400, { error: "This session could not be verified. Start a new session." })).toBeNull();
    expect(replayExpiredMessage(500, { code: SESSION_EXPIRED_CODE })).toBeNull();
    expect(replayExpiredMessage(400, null)).toBeNull();
  });
});

describe("replayComparison", () => {
  it("lists only the competencies whose level changed, in neutral wording", () => {
    const changes = replayComparison(levels({ positions: 1, value: 2, closing: 2 }), levels({ positions: 2, value: 2, closing: 2 }));
    expect(changes).toEqual([
      { id: "positions", label: "Positions and concessions", before: 1, after: 2, text: "Positions and concessions: Weak → Competent" },
    ]);
  });

  it("is empty when nothing changed", () => {
    expect(replayComparison(levels({ value: 2 }), levels({ value: 2 }))).toEqual([]);
  });

  it("shows at most three: the largest changes first, then rubric order", () => {
    const changes = replayComparison(
      levels({ discovery: 0, listening: 1, value: 1, objections: 3, positions: 1, closing: 2 }),
      levels({ discovery: 1, listening: 2, value: 3, objections: 1, positions: 2, closing: 1 })
    );
    expect(changes).toHaveLength(MAX_REPLAY_CHANGES);
    expect(changes.map((c) => c.id)).toEqual(["value", "objections", "discovery"]);
    expect(changes.map((c) => c.text)).toEqual([
      "Value framing: Weak → Strong",
      "Handling objections: Strong → Weak",
      "Discovery and questioning: Not observed → Weak",
    ]);
  });

  it("reads a missing or out-of-range level as not observed", () => {
    const changes = replayComparison([{ id: "positions", level: 9 }], [{ id: "positions", level: 2 }, { id: "nope", level: 3 }]);
    expect(changes.map((c) => c.text)).toEqual(["Positions and concessions: Not observed → Competent"]);
  });

  it("levelsOf gives the six levels in rubric order", () => {
    expect(levelsOf([{ id: "closing", level: 3 }]).map((e) => [e.id, e.level])).toEqual(
      COMPETENCY_IDS.map((id) => [id, id === "closing" ? 3 : 0])
    );
  });
});

describe("sanitizeReplayOrigin", () => {
  const origin = { of: "orig-1", fromTurn: 4, beforeLine: "I need 170K.", beforeLevels: levelsOf(levels({ positions: 1 })), strategyId: "hardball" };

  it("keeps a well-formed origin", () => {
    expect(sanitizeReplayOrigin(origin, "personal", false)).toEqual(origin);
    expect(sanitizeReplayOrigin({ ...origin, of: null, strategyId: null }, "client", true)).toEqual({ ...origin, of: null, strategyId: null });
  });

  it.each([
    ["turn 1 of a game the user opened", { fromTurn: 1 }],
    ["a turn out of range", { fromTurn: 7 }],
    ["an empty line", { beforeLine: " " }],
    ["a line over the message limit", { beforeLine: "x".repeat(2001) }],
    ["five levels", { beforeLevels: levelsOf([]).slice(0, 5) }],
    ["a level out of range", { beforeLevels: levelsOf([]).map((e, i) => (i === 0 ? { ...e, level: 4 } : e)) }],
    ["levels out of order", { beforeLevels: [...levelsOf([])].reverse() }],
    ["an unknown strategy", { strategyId: "nope" }],
    ["an empty original id", { of: "" }],
  ])("refuses %s", (_label, over) => {
    expect(sanitizeReplayOrigin({ ...origin, ...over }, "personal", false)).toBeNull();
  });

  it("refuses a strategy on a client replay, and anything not an object", () => {
    expect(sanitizeReplayOrigin(origin, "client", true)).toBeNull();
    expect(sanitizeReplayOrigin(null, "personal", false)).toBeNull();
    expect(sanitizeReplayOrigin([origin], "personal", false)).toBeNull();
  });
});

describe("restoreForReplay: a Client conversation the user wrapped up", () => {
  /** The first `turns` turns of finished(): a game wrapped up on turn `turns`. */
  const wrapped = (turns: number): FinishedGame => {
    const g = finished();
    return {
      ...g,
      messages: g.messages.slice(0, turns * 2),
      replyMacs: g.replyMacs.slice(0, turns),
      momentumHistory: g.momentumHistory.slice(0, turns + 1),
      stanceReasons: g.stanceReasons.slice(0, turns),
    };
  };

  it.each([
    [4, 1],
    [4, 4],
    [5, 2],
    [5, 5],
  ])("a %i-turn game replays from turn %i (opened)", (turns, k) => {
    const r = restoreForReplay(wrapped(turns), k, true);
    expect(r).not.toBeNull();
    expect(r!.turnNumber).toBe(k - 1);
    expect(r!.replyMacs).toEqual(finished().replyMacs.slice(0, k - 1));
    expect(r!.momentumHistory).toEqual(finished().momentumHistory.slice(0, k));
  });

  it("refuses a turn after the game's last, and a game of fewer than four turns", () => {
    expect(restoreForReplay(wrapped(4), 5, true)).toBeNull();
    expect(restoreForReplay(wrapped(5), 6, false)).toBeNull();
    expect(restoreForReplay(wrapped(3), 2, false)).toBeNull();
  });

  it("refuses a wrapped-up game whose MACs, messages or readings disagree on the count", () => {
    const g = wrapped(4);
    expect(restoreForReplay({ ...g, replyMacs: finished().replyMacs.slice(0, 5) }, 2, false)).toBeNull();
    expect(restoreForReplay({ ...g, messages: finished().messages.slice(0, 10) }, 2, false)).toBeNull();
    expect(restoreForReplay({ ...g, momentumHistory: finished().momentumHistory }, 2, false)).toBeNull();
  });
});

describe("suggestedReplayTurn: where the reading dropped most", () => {
  it("picks the largest drop among the replayable turns", () => {
    expect(suggestedReplayTurn([3, -2, 5, -9, 1, -4], false)).toBe(4);
    expect(suggestedReplayTurn([3, -2, 5, -9, 1, -4], true)).toBe(4);
  });

  it("ties go to the earliest turn", () => {
    expect(suggestedReplayTurn([2, -6, 4, -6, -6, 1], false)).toBe(2);
    expect(suggestedReplayTurn([-5, -5, 0, 0, 0, 0], true)).toBe(1);
  });

  it("no drop: none (rises and no change are not drops)", () => {
    expect(suggestedReplayTurn([1, 2, 0, 4, 5, 6], false)).toBeNull();
    expect(suggestedReplayTurn([0, 0, 0, 0, 0, 0], true)).toBeNull();
    expect(suggestedReplayTurn([], true)).toBeNull();
  });

  it("turn 1 of a game the user opened is a new session, so it is never suggested", () => {
    expect(suggestedReplayTurn([-20, 3, -2, 4, 5, 6], false)).toBe(3);
    expect(suggestedReplayTurn([-20, 3, 2, 4, 5, 6], false)).toBeNull();
    // A client pack's turn 1 follows the signed opening: it can be replayed
    expect(suggestedReplayTurn([-20, 3, -2, 4, 5, 6], true)).toBe(1);
  });

  it("unknown readings are skipped; a wrapped-up game's four turns are enough", () => {
    expect(suggestedReplayTurn([null, -3, undefined, Number.NaN, -1], false)).toBe(2);
    expect(suggestedReplayTurn([4, 2, -7, 1], true)).toBe(3);
  });

  it("never past the last turn", () => {
    expect(suggestedReplayTurn([1, 1, 1, 1, 1, 1, -50], true)).toBeNull();
  });

  it("skips the turn a curveball landed on, for the next-largest drop", () => {
    expect(suggestedReplayTurn([3, -2, -20, 1, 1, 1], false, 3)).toBe(2);
    expect(suggestedReplayTurn([3, 2, 1, -20, 1, 1], true, 4)).toBeNull();
    // No curveball, or one on another turn: unchanged
    expect(suggestedReplayTurn([3, -2, -20, 1, 1, 1], false, null)).toBe(3);
    expect(suggestedReplayTurn([3, -2, -20, 1, 1, 1], false, 4)).toBe(3);
  });
});

describe("suggestedReplayLabel", () => {
  it("Client and Personal copy", () => {
    expect(suggestedReplayLabel(4, "client")).toBe("Replay turn 4, where the client cooled");
    expect(suggestedReplayLabel(2, "personal")).toBe("Replay turn 2, where you lost ground");
  });
});
