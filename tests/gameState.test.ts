import { describe, expect, it } from "vitest";
import { gameReducer, initialGameState, lastDeltaOf, lastTurnOf, momentumOf, type GameState, type RestoredConversation } from "@/lib/gameState";
import { CURVEBALLS } from "@/lib/curveballs";
import { levelsOf } from "@/lib/replay";
import { MESSAGES } from "./helpers/debrief";
import { NOW, OPENING, TOKEN, macAt } from "./helpers/sealedSession";

const PLAN = { batna: "Another offer", walkAway: "120", openingStrategy: "" };

/** A finished game on its review, with every flag a transition could leave behind set. */
function finished(over: Partial<GameState> = {}): GameState {
  return {
    ...initialGameState,
    screen: "debrief",
    messages: MESSAGES,
    turnNumber: 6,
    momentumHistory: [50, 55, 60, 52, 48, 61, 66],
    stanceReasons: ["a", null, "c", null, null, "f"],
    isLoading: true,
    userInput: "half-typed",
    error: "Request failed",
    debrief: { scorecard: { rubricVersion: 2, competencies: [], rewrites: [], nextTime: "", languageFlags: [] }, overallScore: 60, observed: 3, strategyLabel: "Hardball", annotations: [] },
    isAnalyzing: true,
    briefOpen: false,
    meterPulse: true,
    debriefFailed: "failed",
    limitMessage: "Daily limit reached.",
    failedTurnText: "again",
    sessionToken: TOKEN,
    replyMacs: [0, 1, 2, 3, 4, 5].map(macAt),
    sessionStartedAt: NOW,
    replayOrigin: { of: "g", fromTurn: 3, beforeLine: "x", beforeLevels: levelsOf([]), strategyId: null },
    replayError: "This session is too old to replay. Start a new one.",
    opening: { content: OPENING, mac: macAt(6) },
    openFailed: true,
    prepPlan: PLAN,
    curveball: CURVEBALLS[0],
    curveballTurn: 3,
    showToast: true,
    guessAnswered: true,
    strategyGuess: { guessedId: "hardball", correct: true },
    awaitingGuess: { finalMessages: MESSAGES, macs: [] },
    ...over,
  };
}

const conversation = (over: Partial<RestoredConversation> = {}): RestoredConversation => ({
  messages: MESSAGES.slice(0, 4),
  replyMacs: [macAt(0), macAt(1)],
  momentumHistory: [50, 55, 60],
  stanceReasons: ["a", null],
  turnNumber: 2,
  curveball: null,
  curveballTurn: null,
  replayOrigin: null,
  userInput: "",
  wrapUpTurn: null,
  ...over,
});

describe("gameReducer", () => {
  it("starts on setup with the meter at 50 and nothing in play", () => {
    expect(initialGameState.screen).toBe("setup");
    expect(momentumOf(initialGameState)).toBe(50);
    expect(initialGameState.briefOpen).toBe(true);
    expect(initialGameState.sessionToken).toBeNull();
  });

  it("patch sets exactly the fields given", () => {
    const before = finished();
    const after = gameReducer(before, { type: "patch", patch: { userInput: "x", screen: "history" } });
    expect(after).toEqual({ ...before, userInput: "x", screen: "history" });
  });

  it("newGame clears the session, the conversation and the guess, and keeps the plan and the typed line", () => {
    const s = gameReducer(finished(), { type: "newGame" });
    expect(s).toMatchObject({
      screen: "negotiation",
      messages: [],
      turnNumber: 0,
      momentumHistory: [50],
      stanceReasons: [],
      sessionToken: null,
      replyMacs: [],
      sessionStartedAt: null,
      replayOrigin: null,
      replayError: null,
      debrief: null,
      opening: null,
      openFailed: false,
      error: null,
      debriefFailed: null,
      limitMessage: null,
      failedTurnText: null,
      briefOpen: true,
      meterPulse: false,
      curveball: null,
      curveballTurn: null,
      guessAnswered: false,
      strategyGuess: null,
      awaitingGuess: null,
    });
    // As before the split: Start keeps these (startOver sets the line itself; prep sets the plan first)
    expect(s.prepPlan).toBe(PLAN);
    expect(s.userInput).toBe("half-typed");
    expect(s.isLoading).toBe(true);
    expect(s.showToast).toBe(true);
    expect(s.isAnalyzing).toBe(true);
  });

  it("reset goes back to setup with the game, the plan and the typed line cleared", () => {
    const s = gameReducer(finished(), { type: "reset", stopLoading: false });
    expect(s).toMatchObject({
      screen: "setup",
      messages: [],
      momentumHistory: [50],
      prepPlan: null,
      userInput: "",
      showToast: false,
      sessionToken: null,
      opening: null,
      curveball: null,
      guessAnswered: false,
      awaitingGuess: null,
    });
    // A request still on its way keeps its spinner unless the opening was the one pending
    expect(s.isLoading).toBe(true);
    expect(gameReducer(finished(), { type: "reset", stopLoading: true }).isLoading).toBe(false);
    // Untouched by a reset, as before
    expect(s.briefOpen).toBe(false);
    expect(s.meterPulse).toBe(true);
  });

  it("restore puts the conversation back, clears the review and its errors, then applies the path's own fields", () => {
    const origin = { of: "g1", fromTurn: 3, beforeLine: "old line", beforeLevels: levelsOf([]), strategyId: "hardball" };
    const s = gameReducer(finished(), {
      type: "restore",
      conversation: conversation({ replayOrigin: origin, userInput: "try this", curveball: CURVEBALLS[2], curveballTurn: 2 }),
      also: { showToast: false, meterPulse: false },
    });
    expect(s).toMatchObject({
      screen: "negotiation",
      messages: MESSAGES.slice(0, 4),
      turnNumber: 2,
      momentumHistory: [50, 55, 60],
      replayOrigin: origin,
      userInput: "try this",
      curveball: CURVEBALLS[2],
      curveballTurn: 2,
      debrief: null,
      error: null,
      debriefFailed: null,
      limitMessage: null,
      failedTurnText: null,
      replayError: null,
      briefOpen: false,
      showToast: false,
      meterPulse: false,
      guessAnswered: false,
      strategyGuess: null,
      awaitingGuess: null,
    });
    expect(momentumOf(s)).toBe(60);
    // A replay keeps the session it replays
    expect(s.sessionToken).toBe(TOKEN);
    expect(s.opening?.content).toBe(OPENING);
  });

  it("restore for a resume takes the snapshot's session, opening and plan", () => {
    const s = gameReducer(initialGameState, {
      type: "restore",
      conversation: conversation(),
      also: { sessionToken: TOKEN, sessionStartedAt: NOW, opening: null, openFailed: false, prepPlan: PLAN },
    });
    expect(s).toMatchObject({ sessionToken: TOKEN, sessionStartedAt: NOW, opening: null, prepPlan: PLAN, screen: "negotiation", turnNumber: 2 });
  });

  it("turnReplied appends the reading and reason, and starts the session only when told", () => {
    const sent = { ...initialGameState, screen: "negotiation" as const, turnNumber: 1, isLoading: true };
    const s = gameReducer(sent, {
      type: "turnReplied",
      turn: 1,
      messages: MESSAGES.slice(0, 2),
      replyMacs: [macAt(0)],
      sessionToken: TOKEN,
      sessionStartedAt: NOW,
      momentum: 58,
      reason: "Asked first.",
    });
    expect(s).toMatchObject({ messages: MESSAGES.slice(0, 2), replyMacs: [macAt(0)], sessionToken: TOKEN, sessionStartedAt: NOW, momentumHistory: [50, 58], stanceReasons: ["Asked first."] });
    expect(s.isLoading).toBe(true);
    expect(s.meterPulse).toBe(false);
    expect(lastDeltaOf(s.momentumHistory)).toBe(8);

    const next = gameReducer({ ...s, sessionStartedAt: 1 }, {
      type: "turnReplied",
      turn: 2,
      messages: MESSAGES.slice(0, 4),
      replyMacs: [macAt(0), macAt(1)],
      sessionToken: TOKEN,
      curveball: CURVEBALLS[1],
      momentum: 40,
      reason: null,
    });
    expect(next.sessionStartedAt).toBe(1);
    expect(next.stanceReasons).toEqual(["Asked first.", null]);
    expect(next).toMatchObject({ curveball: CURVEBALLS[1], curveballTurn: 2, meterPulse: true });
  });

  it("turnReplied replaces a reason left past this turn", () => {
    const s = gameReducer({ ...initialGameState, momentumHistory: [50, 52], stanceReasons: ["a", "stale"] }, {
      type: "turnReplied",
      turn: 2,
      messages: MESSAGES.slice(0, 4),
      replyMacs: [macAt(0), macAt(1)],
      sessionToken: TOKEN,
      momentum: 49,
      reason: "b",
    });
    expect(s.stanceReasons).toEqual(["a", "b"]);
  });
});

describe("wrapping up (Client conversations)", () => {
  it("the last turn is the wrap-up turn when set, else the sixth", () => {
    expect(lastTurnOf(initialGameState)).toBe(6);
    expect(initialGameState.wrapUpArmed).toBe(false);
    expect(lastTurnOf({ wrapUpTurn: 4 })).toBe(4);
    expect(lastTurnOf({ wrapUpTurn: 5 })).toBe(5);
  });

  it("a new game, a reset and a restore each clear Wrap up; a resume brings back its wrap-up turn", () => {
    const wrapped = finished({ wrapUpArmed: true, wrapUpTurn: 4, turnNumber: 4 });
    for (const s of [gameReducer(wrapped, { type: "newGame" }), gameReducer(wrapped, { type: "reset", stopLoading: false })]) {
      expect(s.wrapUpArmed).toBe(false);
      expect(s.wrapUpTurn).toBeNull();
    }
    const replay = gameReducer(wrapped, { type: "restore", conversation: conversation(), also: {} });
    expect(replay.wrapUpArmed).toBe(false);
    expect(replay.wrapUpTurn).toBeNull();
    const resumed = gameReducer(initialGameState, { type: "restore", conversation: conversation({ turnNumber: 4, wrapUpTurn: 4 }), also: {} });
    expect(resumed.wrapUpTurn).toBe(4);
    expect(lastTurnOf(resumed)).toBe(4);
  });
});

describe("lastDeltaOf", () => {
  it("is null before the first reading and the last change after", () => {
    expect(lastDeltaOf([50])).toBeNull();
    expect(lastDeltaOf([50, 62, 57])).toBe(-5);
  });
});

describe("game modules' layering", () => {
  it("the pure game modules import nothing from components/", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const file of ["game.ts", "gameState.ts"]) {
      const src = readFileSync(join(__dirname, "..", "lib", file), "utf8");
      expect(src, file).not.toMatch(/from\s+["']@\/components\//);
    }
  });
});
