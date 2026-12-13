/**
 * Shared fixtures for replay from History: a finished six-turn scorecard session (schema 3)
 * saved with its sealed session. Not a test file (vitest only runs *.test.ts[x]).
 */
import { verifyScorecard } from "@/lib/scorecard";
import type { SessionResult, StoredSealedSession } from "@/lib/storage";
import { OPPONENT_TURNS, USER_TURNS, graderReply } from "./debrief";

// Shaped like the server's token and MACs; the browser never reads inside them
export const TOKEN = "s1." + "A".repeat(300);
/** Distinct MACs: index 0..6, each 43 characters. */
export const macAt = (i: number) => String.fromCharCode(66 + i).repeat(43);

export const PERSONAL_SCENARIO = "You are asking your manager for a raise after a strong year.";
export const PACK_ID = "renewal-price-rise";
export const OPENING = "Before you start, I should say the budget for next year is already tight.";

export const HOUR = 60 * 60 * 1000;
/** A fixed "now" for the pure functions. */
export const NOW = Date.parse("2026-12-13T12:00:00.000Z");

export function sealed(over: Partial<StoredSealedSession> = {}, startedAt = NOW - 2 * HOUR): StoredSealedSession {
  return {
    token: TOKEN,
    replyMacs: [0, 1, 2, 3, 4, 5].map(macAt),
    startedAt,
    strategyChoice: "random",
    scenario: PERSONAL_SCENARIO,
    ...over,
  };
}

/**
 * The session's start as the page saves it: the sealed session's, unless `over` sets
 * `sessionStartedAt` itself (an override without a sealed session has none).
 */
function withStart(session: SessionResult, over: Partial<SessionResult>): SessionResult {
  if ("sessionStartedAt" in over) return session;
  const rest = { ...session };
  delete rest.sessionStartedAt;
  return session.sealedSession ? { ...rest, sessionStartedAt: session.sealedSession.startedAt } : rest;
}

/** A Personal Random game (the strategy revealed as Hardball), saved an hour ago with its sealed session. */
export function personalGame(id = "game-1", over: Partial<SessionResult> = {}): SessionResult {
  const scorecard = verifyScorecard(graderReply(), USER_TURNS)!.scorecard;
  return withStart({
    schemaVersion: 3,
    id,
    timestamp: new Date(NOW - HOUR).toISOString(),
    mode: "personal",
    scenario: { title: "Custom Scenario", description: PERSONAL_SCENARIO, isCustom: true },
    strategy: { id: "hardball", name: "Hardball" },
    difficulty: "medium",
    score: 89,
    momentum: [55, 60, 52, 48, 61, 66],
    turns: USER_TURNS.map((u, i) => ({
      turnNumber: i + 1,
      userMessage: u,
      aiResponse: OPPONENT_TURNS[i],
      momentum: [55, 60, 52, 48, 61, 66][i],
      ...(i % 2 === 0 ? { stanceReason: `reason ${i + 1}` } : {}),
    })),
    scorecard,
    debrief: {
      summary: scorecard.nextTime,
      annotations: [
        { turnNumber: 1, text: "Opened with a question." },
        { turnNumber: 4, text: "Traded the term for the fee." },
        { turnNumber: 4, text: "Kept the number." },
      ],
      tacticsUsed: [],
      missedOpportunities: [],
      languageFlags: [],
      keyTakeaway: scorecard.nextTime,
    },
    sealedSession: sealed(),
    ...over,
  }, over);
}

/** A client pack's game: the client opened, so the opening's MAC comes first. */
export function packGame(id = "pack-1", over: Partial<SessionResult> = {}): SessionResult {
  const base = personalGame(id);
  return withStart({
    ...base,
    mode: "client",
    packId: PACK_ID,
    opening: OPENING,
    scenario: { title: "Renewal", description: "A renewal with a price rise.", isCustom: false },
    strategy: { id: PACK_ID, name: "Finance-led buyer" },
    sealedSession: { token: TOKEN, replyMacs: [0, 1, 2, 3, 4, 5, 6].map(macAt), startedAt: NOW - 2 * HOUR, strategyChoice: "random" },
    ...over,
  }, over);
}
