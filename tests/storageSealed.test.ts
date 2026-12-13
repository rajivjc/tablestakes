import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildHistoryExport,
  getSessions,
  importHistory,
  sanitizeSealedSession,
  sanitizeSession,
  saveSession,
  sessionTurnCount,
  withoutSealedSession,
  wrappedUpAfter,
  type SessionResult,
} from "@/lib/storage";
import { verifyScorecard } from "@/lib/scorecard";
import { overallFromLevels } from "@/lib/rubric";
import { graderReply } from "./helpers/debrief";
import { REPLAY_SESSION_MAX_AGE_MS } from "@/lib/replay";
import { historyReplayAvailability } from "@/lib/historyReplay";
import { HOUR, NOW, TOKEN, macAt, packGame, personalGame, sealed } from "./helpers/sealedSession";

const SESSION_KEY = "tablestakes_sessions";

class MemoryStorage {
  store = new Map<string, string>();
  writes = 0;
  getItem(key: string) {
    return this.store.has(key) ? (this.store.get(key) as string) : null;
  }
  setItem(key: string, value: string) {
    if (key === SESSION_KEY) this.writes++;
    this.store.set(key, String(value));
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
}

let storage: MemoryStorage;

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal("localStorage", storage);
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

const stored = (): Record<string, unknown>[] => JSON.parse(storage.getItem(SESSION_KEY) || "[]");

describe("a finished game's sealed session (replay from History)", () => {
  it("is saved with the game and read back unchanged while under 24 hours old", () => {
    const game = personalGame();
    saveSession(game);
    expect(getSessions()).toEqual([game]);
    const pack = packGame();
    saveSession(pack);
    expect(getSessions()[0]).toEqual(pack);
  });

  it("is removed on read once its start is over 24 hours old, from storage too", () => {
    const fresh = personalGame("fresh");
    const old = personalGame("old", { sealedSession: sealed({}, NOW - REPLAY_SESSION_MAX_AGE_MS - 1) });
    storage.setItem(SESSION_KEY, JSON.stringify([fresh, old]));
    storage.writes = 0;
    const read = getSessions();
    expect(read.map((s) => s.id)).toEqual(["fresh", "old"]);
    expect(read[0].sealedSession).toEqual(fresh.sealedSession);
    expect(read[1]).not.toHaveProperty("sealedSession");
    expect(read[1]).toEqual(withoutSealedSession(old));
    // Written back without it; the fresh one is kept
    expect(storage.writes).toBe(1);
    expect(stored()[1]).not.toHaveProperty("sealedSession");
    expect(stored()[0].sealedSession).toEqual(fresh.sealedSession);
    // Nothing left to remove: the next read writes nothing
    getSessions();
    expect(storage.writes).toBe(1);
  });

  it("expires as time passes: kept at 24 hours, removed just after", () => {
    saveSession(personalGame("t", { sealedSession: sealed({}, NOW) }));
    vi.setSystemTime(NOW + REPLAY_SESSION_MAX_AGE_MS);
    expect(getSessions()[0].sealedSession).toBeDefined();
    vi.setSystemTime(NOW + REPLAY_SESSION_MAX_AGE_MS + 1);
    expect(getSessions()[0]).not.toHaveProperty("sealedSession");
    expect(stored()[0]).not.toHaveProperty("sealedSession");
  });

  it("keeps the session's start once the sealed session is removed, so History still says it is too old", () => {
    // A replay saved 20 hours into its original's session, read 25 hours after that start
    const start = NOW;
    saveSession(personalGame("late", { sealedSession: sealed({}, start), timestamp: new Date(start + 20 * HOUR).toISOString(), replayOf: "game-1", replayFromTurn: 3 }));
    vi.setSystemTime(start + 25 * HOUR);
    const read = getSessions()[0];
    expect(read).not.toHaveProperty("sealedSession");
    expect(read.sessionStartedAt).toBe(start);
    expect(stored()[0].sessionStartedAt).toBe(start);
    expect(historyReplayAvailability(read, start + 25 * HOUR)).toEqual({ kind: "expired" });
  });

  it("reads the session's start from the sealed session when it was not saved on its own", () => {
    const game = personalGame();
    const raw: Record<string, unknown> = { ...game };
    delete raw.sessionStartedAt;
    expect(sanitizeSession(raw, { now: NOW })?.sessionStartedAt).toBe(game.sealedSession!.startedAt);
  });

  it.each<[string, unknown]>([
    ["in the future", NOW + 5 * 60_000],
    ["not a number", "yesterday"],
    ["not finite", Number.POSITIVE_INFINITY],
    ["zero", 0],
  ])("drops a session start %s", (_label, value) => {
    const game = personalGame("s", { sealedSession: undefined, sessionStartedAt: value as number });
    expect(sanitizeSession(game, { now: NOW })).not.toHaveProperty("sessionStartedAt");
  });

  it("a read that removes nothing never writes", () => {
    storage.setItem(SESSION_KEY, JSON.stringify([personalGame("a"), personalGame("b", { sealedSession: undefined })]));
    storage.writes = 0;
    getSessions();
    expect(storage.writes).toBe(0);
  });

  it("is dropped by default (an import) and kept only when asked (this browser's own history)", () => {
    const game = personalGame();
    expect(sanitizeSession(game)).toEqual(withoutSealedSession(game));
    expect(sanitizeSession(game, { keepSealedSession: true, now: NOW })).toEqual(game);
  });

  it.each<[string, (s: SessionResult) => unknown]>([
    ["a malformed token", (s) => ({ ...s.sealedSession, token: "not-a-token" })],
    ["a MAC of the wrong shape", (s) => ({ ...s.sealedSession, replyMacs: [...s.sealedSession!.replyMacs.slice(0, 5), "short"] })],
    ["five MACs for six turns", (s) => ({ ...s.sealedSession, replyMacs: s.sealedSession!.replyMacs.slice(0, 5) })],
    ["a start in the future", (s) => ({ ...s.sealedSession, startedAt: NOW + 5 * 60_000 })],
    ["a start that is not a number", (s) => ({ ...s.sealedSession, startedAt: "yesterday" })],
    ["an unknown strategy choice", (s) => ({ ...s.sealedSession, strategyChoice: "mystery" })],
    ["no scenario text", (s) => ({ ...s.sealedSession, scenario: undefined })],
    ["a blank scenario", (s) => ({ ...s.sealedSession, scenario: "   " })],
    ["a scenario over 2000 characters", (s) => ({ ...s.sealedSession, scenario: "x".repeat(2001) })],
    ["not an object", () => "token"],
  ])("is dropped for %s; the session is kept", (_label, make) => {
    const game = personalGame();
    const out = sanitizeSession({ ...game, sealedSession: make(game) }, { keepSealedSession: true, now: NOW });
    expect(out).toEqual(withoutSealedSession(game));
  });

  it("needs a complete six-turn scorecard session of schema 3", () => {
    const keep = { keepSealedSession: true, now: NOW };
    const short = personalGame("short");
    short.turns = short.turns.slice(0, 5);
    expect(sanitizeSession(short, keep)).not.toHaveProperty("sealedSession");
    const blankTurn = personalGame("blank");
    blankTurn.turns = blankTurn.turns.map((t, i) => (i === 2 ? { ...t, aiResponse: " " } : t));
    expect(sanitizeSession(blankTurn, keep)).not.toHaveProperty("sealedSession");
    const v2 = sanitizeSession({ ...personalGame("v2"), schemaVersion: 2 }, keep);
    expect(v2?.schemaVersion).toBe(2);
    expect(v2).not.toHaveProperty("sealedSession");
  });

  it("a client pack's session needs its opening and the opening's MAC first (seven MACs)", () => {
    const keep = { keepSealedSession: true, now: NOW };
    const pack = packGame();
    expect(sanitizeSession(pack, keep)).toEqual(pack);
    const noOpening = { ...pack, opening: undefined };
    expect(sanitizeSession(noOpening, keep)).not.toHaveProperty("sealedSession");
    const sixMacs = { ...pack, sealedSession: { ...pack.sealedSession, replyMacs: [0, 1, 2, 3, 4, 5].map(macAt) } };
    expect(sanitizeSession(sixMacs, keep)).not.toHaveProperty("sealedSession");
    // Client mode never hides a chosen strategy: the choice must read "random"
    const chosen = { ...pack, sealedSession: { ...pack.sealedSession, strategyChoice: "hardball" } };
    expect(sanitizeSession(chosen, keep)).not.toHaveProperty("sealedSession");
    // A pack is sent by id: no scenario text is kept
    const withText = { ...pack, sealedSession: { ...pack.sealedSession, scenario: "Some text" } };
    expect(sanitizeSealedSession(withText.sealedSession, pack, NOW)).not.toHaveProperty("scenario");
  });

  it("a replay keeps its own sealed session (the original's token, the replay's MACs)", () => {
    const replay = personalGame("r", { replayFromTurn: 4, replayOf: "game-1", sealedSession: sealed({ replyMacs: [0, 1, 2, 6, 5, 4].map(macAt) }) });
    saveSession(replay);
    expect(getSessions()[0]).toEqual(replay);
  });

  it("older sessions read unchanged, with no sealed session: schema 2, legacy, and schema 3 without one", () => {
    const v3 = personalGame("v3", { sealedSession: undefined });
    const v2 = { ...personalGame("v2", { sealedSession: undefined }), schemaVersion: 2 as const };
    const legacy: SessionResult = {
      ...personalGame("legacy", { sealedSession: undefined }),
      schemaVersion: undefined,
      scorecard: undefined,
      score: 61,
    };
    delete legacy.schemaVersion;
    delete legacy.scorecard;
    storage.setItem(SESSION_KEY, JSON.stringify([v3, v2, legacy]));
    storage.writes = 0;
    expect(getSessions()).toEqual([v3, v2, legacy]);
    expect(storage.writes).toBe(0);
  });
});

describe("export and import never carry a sealed session", () => {
  it("export strips it; the stored session keeps it", () => {
    const game = personalGame();
    saveSession(game);
    const exported = buildHistoryExport(new Date(NOW));
    expect(exported.sessions).toEqual([withoutSealedSession(game)]);
    expect(JSON.stringify(exported)).not.toContain(TOKEN);
    expect(getSessions()[0].sealedSession).toEqual(game.sealedSession);
  });

  it("import ignores one in the file (the session is imported without it)", () => {
    const file = { version: 1, exportedAt: new Date(NOW).toISOString(), sessions: [personalGame("in-file")], drills: [] };
    const result = importHistory(JSON.stringify(file));
    expect(result).toEqual({ ok: true, sessions: 1, drills: 0, skipped: 0 });
    expect(getSessions()[0]).toEqual(withoutSealedSession(personalGame("in-file")));
    expect(JSON.stringify(stored())).not.toContain(TOKEN);
  });

  it("import keeps this browser's own sealed sessions, and an existing id wins over the file's", () => {
    const mine = personalGame("mine");
    saveSession(mine);
    const file = {
      version: 1,
      exportedAt: new Date(NOW).toISOString(),
      sessions: [withoutSealedSession(personalGame("mine")), personalGame("other", { timestamp: new Date(NOW - 3 * HOUR).toISOString() })],
      drills: [],
    };
    const result = importHistory(JSON.stringify(file));
    expect(result).toEqual({ ok: true, sessions: 1, drills: 0, skipped: 1 });
    const read = getSessions();
    expect(read.find((s) => s.id === "mine")?.sealedSession).toEqual(mine.sealedSession);
    expect(read.find((s) => s.id === "other")).not.toHaveProperty("sealedSession");
  });

  it("export then import round-trips the session itself", () => {
    saveSession(personalGame("rt"));
    const text = JSON.stringify(buildHistoryExport(new Date(NOW)));
    storage.store.clear();
    expect(importHistory(text)).toEqual({ ok: true, sessions: 1, drills: 0, skipped: 0 });
    expect(getSessions()).toEqual([withoutSealedSession(personalGame("rt"))]);
  });
});

describe("a Client conversation the user wrapped up (4 or 5 turns)", () => {
  /** A pack game wrapped up on turn `turns`, with its scorecard verified against those turns. */
  function wrapped(turns: number, id = `wrapped-${turns}`): SessionResult {
    const base = packGame(id);
    const kept = base.turns.slice(0, turns);
    const scorecard = verifyScorecard(graderReply(), kept.map((t) => t.userMessage))!.scorecard;
    return packGame(id, {
      turns: kept,
      momentum: base.momentum.slice(0, turns),
      scorecard,
      score: overallFromLevels(scorecard.competencies).score,
      debrief: { ...base.debrief, summary: scorecard.nextTime, keyTakeaway: scorecard.nextTime },
      sealedSession: { ...base.sealedSession!, replyMacs: base.sealedSession!.replyMacs.slice(0, turns + 1) },
    });
  }

  it.each([4, 5])("a %i-turn game is saved with its sealed session and read back unchanged", (turns) => {
    const game = wrapped(turns);
    saveSession(game);
    expect(getSessions()).toEqual([game]);
    expect(sessionTurnCount(game)).toBe(turns);
    expect(wrappedUpAfter(game)).toBe(turns);
  });

  it("keeps the sealed session only with one MAC per turn played (and the opening's)", () => {
    const keep = { keepSealedSession: true, now: NOW };
    const game = wrapped(4);
    const sixTurnsOfMacs = { ...game, sealedSession: { ...game.sealedSession!, replyMacs: [0, 1, 2, 3, 4, 5, 6].map(macAt) } };
    expect(sanitizeSession(sixTurnsOfMacs, keep)).not.toHaveProperty("sealedSession");
    const tooFew = { ...game, sealedSession: { ...game.sealedSession!, replyMacs: [0, 1, 2, 3].map(macAt) } };
    expect(sanitizeSession(tooFew, keep)).not.toHaveProperty("sealedSession");
  });

  it("a Personal game, or a client game of three turns, keeps no sealed session", () => {
    const keep = { keepSealedSession: true, now: NOW };
    const personal = personalGame("p4");
    personal.turns = personal.turns.slice(0, 4);
    personal.sealedSession = sealed({ replyMacs: [0, 1, 2, 3].map(macAt) });
    expect(sanitizeSession(personal, keep)).not.toHaveProperty("sealedSession");
    expect(wrappedUpAfter(personal)).toBeNull();
    const three = wrapped(4, "three");
    three.turns = three.turns.slice(0, 3);
    expect(sanitizeSession(three, keep)).not.toHaveProperty("sealedSession");
    expect(wrappedUpAfter(three)).toBeNull();
  });

  it("older sessions read as six turns, not wrapped up", () => {
    for (const s of [personalGame("old-p"), packGame("old-c"), { ...personalGame("v2", { sealedSession: undefined }), schemaVersion: 2 as const }]) {
      expect(sessionTurnCount(s)).toBe(6);
      expect(wrappedUpAfter(s)).toBeNull();
    }
    // A malformed turns list reads as six
    expect(sessionTurnCount({ turns: [] })).toBe(6);
  });

  it("export then import round-trips a wrapped-up session (without its sealed session)", () => {
    saveSession(wrapped(5, "rt5"));
    const text = JSON.stringify(buildHistoryExport(new Date(NOW)));
    storage.store.clear();
    expect(importHistory(text)).toEqual({ ok: true, sessions: 1, drills: 0, skipped: 0 });
    const read = getSessions();
    expect(read).toEqual([withoutSealedSession(wrapped(5, "rt5"))]);
    expect(wrappedUpAfter(read[0])).toBe(5);
  });
});
