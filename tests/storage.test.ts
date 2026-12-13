import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildHistoryExport,
  clearDrillResults,
  exportFilename,
  exportHistory,
  importHistory,
  IMPORT_NOT_EXPORT_MESSAGE,
  IMPORT_SAVE_FAILED_MESSAGE,
  IMPORT_TOO_LARGE_MESSAGE,
  MAX_IMPORT_BYTES,
  sanitizeDrill,
  sanitizeSession,
  drillModeOf,
  drillsForMode,
  DRILL_SCHEMA_VERSION,
  sanitizeStrategyGuess,
  readAccuracy,
  sanitizeUnscoredGuess,
  clearSessions,
  getDrillResults,
  getSession,
  getSessions,
  isStorageAvailable,
  saveDrillResult,
  saveSession,
  scoredSessions,
  sessionModeOf,
  sessionsForMode,
  scoringMethodOf,
  currentMethodSessions,
  earlierScoringSessions,
  gameSessions,
  capSessions,
  isReplay,
  SESSION_SCHEMA_VERSION,
  type DrillResult,
  type SessionResult,
} from "@/lib/storage";
import { verifyScorecard } from "@/lib/scorecard";
import { OPPONENT_TURNS, USER_TURNS, graderReply } from "./helpers/debrief";

const SESSION_KEY = "tablestakes_sessions";
const DRILL_KEY = "tablestakes-drills";

/** Minimal in-memory localStorage. */
class MemoryStorage {
  store = new Map<string, string>();
  getItem(key: string) {
    return this.store.has(key) ? (this.store.get(key) as string) : null;
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
}

let storage: MemoryStorage;

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal("localStorage", storage);
});

function session(id: string, score = 50): SessionResult {
  return {
    id,
    timestamp: "2026-12-12T00:00:00.000Z",
    scenario: { title: "Salary", description: "Raise talk", isCustom: false },
    strategy: { id: "hardball", name: "Hardball" },
    difficulty: "medium",
    score,
    momentum: [50, 55, 60, 52, 48, 61],
    turns: [{ turnNumber: 1, userMessage: "I want $150K.", aiResponse: "No.", momentum: 55 }],
    debrief: {
      summary: "",
      annotations: [{ turnNumber: 1, text: "Turn 1: anchored." }],
      tacticsUsed: [],
      missedOpportunities: [],
      languageFlags: [],
      keyTakeaway: "Anchor first.",
    },
  };
}

function drill(id: string, score = 60): DrillResult {
  return {
    id,
    timestamp: 1_765_497_600_000,
    type: "anchoring",
    scenarioId: "anchoring-1",
    scenarioTitle: "Salary Negotiation Opening",
    userResponse: "I'm targeting $185K.",
    score,
    verdict: "Clear anchor.",
    whatWorked: ["Specific number"],
    whatToImprove: ["Justify it"],
  };
}

describe("isStorageAvailable", () => {
  it("is true with a working localStorage and leaves no test key behind", () => {
    expect(isStorageAvailable()).toBe(true);
    expect(storage.store.size).toBe(0);
  });

  it("is false when localStorage is missing", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(isStorageAvailable()).toBe(false);
  });

  it("is false when localStorage throws", () => {
    vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(isStorageAvailable()).toBe(false);
  });
});

describe("negotiation sessions", () => {
  it("returns an empty list when nothing is stored", () => {
    expect(getSessions()).toEqual([]);
  });

  it("saves under tablestakes_sessions and reads back", () => {
    saveSession(session("a"));
    expect(JSON.parse(storage.getItem(SESSION_KEY) as string)).toEqual([session("a")]);
    expect(getSessions()).toEqual([session("a")]);
  });

  it("stores newest first", () => {
    saveSession(session("a"));
    saveSession(session("b"));
    saveSession(session("c"));
    expect(getSessions().map((s) => s.id)).toEqual(["c", "b", "a"]);
  });

  it("finds a session by id and returns null for an unknown id", () => {
    saveSession(session("a", 41));
    saveSession(session("b", 77));
    expect(getSession("a")?.score).toBe(41);
    expect(getSession("missing")).toBeNull();
  });

  it("caps history at 50, dropping the oldest", () => {
    for (let i = 0; i < 55; i++) saveSession(session(`s${i}`));
    const ids = getSessions().map((s) => s.id);
    expect(ids).toHaveLength(50);
    expect(ids[0]).toBe("s54");
    expect(ids[49]).toBe("s5");
  });

  it("clears sessions without touching drills", () => {
    saveSession(session("a"));
    saveDrillResult(drill("d"));
    clearSessions();
    expect(storage.getItem(SESSION_KEY)).toBeNull();
    expect(getSessions()).toEqual([]);
    expect(getDrillResults()).toHaveLength(1);
  });

  it("returns an empty list for corrupted JSON", () => {
    storage.setItem(SESSION_KEY, "{not json");
    expect(getSessions()).toEqual([]);
    expect(getSession("a")).toBeNull();
  });

  it("overwrites corrupted JSON on the next save", () => {
    storage.setItem(SESSION_KEY, "[{broken");
    saveSession(session("a"));
    expect(getSessions().map((s) => s.id)).toEqual(["a"]);
  });

  it.each(['{"a":1}', "42", '"text"', "null", "true"])(
    "treats valid JSON that is not an array (%s) as empty, and later saves still work",
    (stored) => {
      storage.setItem(SESSION_KEY, stored);
      expect(getSessions()).toEqual([]);
      expect(getSession("a")).toBeNull();
      saveSession(session("a"));
      saveSession(session("b"));
      expect(getSessions().map((s) => s.id)).toEqual(["b", "a"]);
    }
  );

  it("fails silently when localStorage is unavailable", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(() => saveSession(session("a"))).not.toThrow();
    expect(() => clearSessions()).not.toThrow();
    expect(getSessions()).toEqual([]);
    expect(getSession("a")).toBeNull();
  });

  it("fails silently when a write throws (quota exceeded)", () => {
    saveSession(session("a"));
    const original = storage.setItem.bind(storage);
    vi.spyOn(storage, "setItem").mockImplementation((key: string, value: string) => {
      if (key === SESSION_KEY) throw new Error("QuotaExceededError");
      original(key, value);
    });
    expect(() => saveSession(session("b"))).not.toThrow();
    expect(getSessions().map((s) => s.id)).toEqual(["a"]);
  });
});

describe("drill results", () => {
  it("returns an empty list when nothing is stored", () => {
    expect(getDrillResults()).toEqual([]);
  });

  it("saves under tablestakes-drills, newest first", () => {
    saveDrillResult(drill("a"));
    saveDrillResult(drill("b"));
    expect(JSON.parse(storage.getItem(DRILL_KEY) as string).map((d: DrillResult) => d.id)).toEqual(["b", "a"]);
    expect(getDrillResults().map((d) => d.id)).toEqual(["b", "a"]);
  });

  it("does not mix drills into negotiation history", () => {
    saveDrillResult(drill("a"));
    expect(getSessions()).toEqual([]);
  });

  it("caps drill history at 100, dropping the oldest", () => {
    for (let i = 0; i < 105; i++) saveDrillResult(drill(`d${i}`));
    const ids = getDrillResults().map((d) => d.id);
    expect(ids).toHaveLength(100);
    expect(ids[0]).toBe("d104");
    expect(ids[99]).toBe("d5");
  });

  it("clears drills without touching sessions", () => {
    saveSession(session("a"));
    saveDrillResult(drill("d"));
    clearDrillResults();
    expect(storage.getItem(DRILL_KEY)).toBeNull();
    expect(getSessions()).toHaveLength(1);
  });

  it("returns an empty list for corrupted JSON", () => {
    storage.setItem(DRILL_KEY, "nope");
    expect(getDrillResults()).toEqual([]);
  });

  it.each(['{"a":1}', "7", "null"])(
    "treats valid JSON that is not an array (%s) as empty, and later saves still work",
    (stored) => {
      storage.setItem(DRILL_KEY, stored);
      expect(getDrillResults()).toEqual([]);
      saveDrillResult(drill("a"));
      expect(getDrillResults().map((d) => d.id)).toEqual(["a"]);
    }
  );

  it("fails silently when localStorage is unavailable", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(() => saveDrillResult(drill("a"))).not.toThrow();
    expect(() => clearDrillResults()).not.toThrow();
    expect(getDrillResults()).toEqual([]);
  });
});

// ── Export / import ──

function sessionAt(id: string, iso: string, score = 50): SessionResult {
  return { ...session(id, score), timestamp: iso };
}

function drillAt(id: string, ts: number, score = 60): DrillResult {
  return { ...drill(id, score), timestamp: ts };
}

function exportText(sessions: unknown[], drills: unknown[], extra: Record<string, unknown> = {}) {
  return JSON.stringify({ version: 1, exportedAt: "2026-12-12T00:00:00.000Z", sessions, drills, ...extra });
}

function seedThreeAndTwo() {
  saveSession(sessionAt("s1", "2026-12-01T10:00:00.000Z", 40));
  saveSession(sessionAt("s2", "2026-12-02T10:00:00.000Z", 60));
  saveSession(sessionAt("s3", "2026-12-03T10:00:00.000Z", 80));
  saveDrillResult(drillAt("d1", 1_000));
  saveDrillResult(drillAt("d2", 2_000));
}

describe("buildHistoryExport / exportFilename", () => {
  it("builds a version 1 payload with both arrays", () => {
    seedThreeAndTwo();
    const data = buildHistoryExport(new Date("2026-12-12T08:00:00.000Z"));
    expect(data.version).toBe(1);
    expect(data.exportedAt).toBe("2026-12-12T08:00:00.000Z");
    expect(data.sessions.map((s) => s.id)).toEqual(["s3", "s2", "s1"]);
    expect(data.drills.map((d) => d.id)).toEqual(["d2", "d1"]);
  });

  it("exports empty arrays when nothing is stored", () => {
    const data = buildHistoryExport();
    expect(data.sessions).toEqual([]);
    expect(data.drills).toEqual([]);
  });

  it("names the file with the local date", () => {
    expect(exportFilename(new Date(2026, 0, 5, 23, 59))).toBe("tablestakes-history-2026-01-05.json");
    expect(exportFilename(new Date(2026, 11, 12))).toBe("tablestakes-history-2026-12-12.json");
  });
});

describe("exportHistory", () => {
  it("does nothing without a document (server side)", () => {
    expect(() => exportHistory()).not.toThrow();
  });

  it("downloads a JSON blob with the export filename", async () => {
    seedThreeAndTwo();
    const click = vi.fn();
    const link: Record<string, unknown> = { click, remove: vi.fn() };
    vi.stubGlobal("document", {
      createElement: vi.fn(() => link),
      body: { appendChild: vi.fn() },
    });
    let blob: Blob | undefined;
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn((b: Blob) => {
        blob = b;
        return "blob:x";
      }),
      revokeObjectURL: vi.fn(),
    });
    exportHistory();
    expect(click).toHaveBeenCalledTimes(1);
    expect(link.href).toBe("blob:x");
    expect(link.download).toMatch(/^tablestakes-history-\d{4}-\d{2}-\d{2}\.json$/);
    const parsed = JSON.parse(await (blob as Blob).text());
    expect(parsed.version).toBe(1);
    expect(parsed.sessions).toHaveLength(3);
    expect(parsed.drills).toHaveLength(2);
  });
});

describe("importHistory", () => {
  it("round-trips an export after clearing", () => {
    seedThreeAndTwo();
    const text = JSON.stringify(buildHistoryExport());
    clearSessions();
    clearDrillResults();
    expect(importHistory(text)).toEqual({ ok: true, sessions: 3, drills: 2, skipped: 0 });
    expect(getSessions().map((s) => s.id)).toEqual(["s3", "s2", "s1"]);
    expect(getDrillResults().map((d) => d.id)).toEqual(["d2", "d1"]);
    expect(getSessions()[0]).toEqual(sessionAt("s3", "2026-12-03T10:00:00.000Z", 80));
  });

  it("skips every entry when the same file is imported twice", () => {
    seedThreeAndTwo();
    const text = JSON.stringify(buildHistoryExport());
    expect(importHistory(text)).toEqual({ ok: true, sessions: 0, drills: 0, skipped: 5 });
    expect(getSessions()).toHaveLength(3);
    expect(getDrillResults()).toHaveLength(2);
  });

  it.each([
    ["broken JSON", "{not json"],
    ["plain text", "hello"],
    ["an array", "[]"],
    ["null", "null"],
    ["the wrong version", exportText([], [], { version: 2 })],
    ["a string version", exportText([], [], { version: "1" })],
    ["sessions not an array", JSON.stringify({ version: 1, sessions: {}, drills: [] })],
    ["drills missing", JSON.stringify({ version: 1, sessions: [] })],
  ])("rejects %s with the not-an-export message", (_label, text) => {
    saveSession(session("keep"));
    expect(importHistory(text)).toEqual({ ok: false, error: IMPORT_NOT_EXPORT_MESSAGE });
    expect(getSessions().map((s) => s.id)).toEqual(["keep"]);
  });

  it("rejects text over the size limit", () => {
    const text = " ".repeat(MAX_IMPORT_BYTES + 1);
    expect(importHistory(text)).toEqual({ ok: false, error: IMPORT_TOO_LARGE_MESSAGE });
  });

  it("drops invalid entries and counts them as skipped", () => {
    const good = sessionAt("ok", "2026-12-01T00:00:00.000Z");
    const text = exportText(
      [
        good,
        { ...good, id: "" },
        { ...good, id: 7 },
        { ...good, id: "bad-score", score: 101 },
        { ...good, id: "neg-score", score: -1 },
        { ...good, id: "str-score", score: "80" },
        { ...good, id: "nan-ts", timestamp: "not a date" },
        { ...good, id: "num-ts", timestamp: 123 },
        { ...good, id: "no-turns", turns: undefined },
        { ...good, id: "obj-turns", turns: {} },
        null,
        "string",
      ],
      [
        drillAt("d-ok", 5),
        { ...drillAt("d-type", 5), type: "bluffing" },
        { ...drillAt("d-score", 5), score: 100.5 },
        { ...drillAt("d-ts", 5), timestamp: "yesterday" },
        { ...drillAt("d-id", 5), id: null },
        [],
      ]
    );
    expect(importHistory(text)).toEqual({ ok: true, sessions: 1, drills: 1, skipped: 16 });
    expect(getSessions().map((s) => s.id)).toEqual(["ok"]);
    expect(getDrillResults().map((d) => d.id)).toEqual(["d-ok"]);
  });

  it("counts a duplicate id inside the file once", () => {
    const s = sessionAt("dup", "2026-12-01T00:00:00.000Z");
    const result = importHistory(exportText([s, { ...s, score: 99 }], []));
    expect(result).toEqual({ ok: true, sessions: 1, drills: 0, skipped: 1 });
    expect(getSessions()[0].score).toBe(50);
  });

  it("keeps the existing entry when ids collide", () => {
    saveSession(sessionAt("same", "2026-12-01T00:00:00.000Z", 10));
    importHistory(exportText([sessionAt("same", "2026-12-09T00:00:00.000Z", 90)], []));
    expect(getSessions()).toHaveLength(1);
    expect(getSessions()[0].score).toBe(10);
  });

  it("merges with existing history newest first", () => {
    saveSession(sessionAt("mid", "2026-12-05T00:00:00.000Z"));
    saveDrillResult(drillAt("d-mid", 500));
    importHistory(
      exportText(
        [sessionAt("old", "2026-12-01T00:00:00.000Z"), sessionAt("new", "2026-12-09T00:00:00.000Z")],
        [drillAt("d-old", 100), drillAt("d-new", 900)]
      )
    );
    expect(getSessions().map((s) => s.id)).toEqual(["new", "mid", "old"]);
    expect(getDrillResults().map((d) => d.id)).toEqual(["d-new", "d-mid", "d-old"]);
  });

  it("caps sessions at 50 and drills at 100, keeping the newest", () => {
    const sessions = Array.from({ length: 60 }, (_, i) =>
      sessionAt(`s${i}`, new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString())
    );
    const drills = Array.from({ length: 120 }, (_, i) => drillAt(`d${i}`, i));
    expect(importHistory(exportText(sessions, drills))).toEqual({
      ok: true,
      sessions: 50,
      drills: 100,
      skipped: 30,
    });
    const stored = getSessions();
    expect(stored).toHaveLength(50);
    expect(stored[0].id).toBe("s59");
    expect(stored[49].id).toBe("s10");
    expect(getDrillResults()).toHaveLength(100);
    expect(getDrillResults()[0].id).toBe("d119");
  });

  it("does not count imported entries pushed out by the cap", () => {
    for (let i = 0; i < 50; i++) {
      saveSession(sessionAt(`e${i}`, "2026-12-10T00:00:00.000Z"));
    }
    const result = importHistory(exportText([sessionAt("older", "2020-01-01T00:00:00.000Z")], []));
    expect(result).toEqual({ ok: true, sessions: 0, drills: 0, skipped: 1 });
    expect(getSessions().some((s) => s.id === "older")).toBe(false);
  });

  it("reports a save failure and leaves storage as it was", () => {
    saveSession(session("before"));
    const original = storage.setItem.bind(storage);
    // Sessions are written first, then drills; fail the drills write
    storage.setItem = (key: string, value: string) => {
      if (key === DRILL_KEY) throw new Error("QuotaExceededError");
      original(key, value);
    };
    const result = importHistory(exportText([sessionAt("new", "2026-12-09T00:00:00.000Z")], [drill("d")]));
    expect(result).toEqual({ ok: false, error: IMPORT_SAVE_FAILED_MESSAGE });
    storage.setItem = original;
    expect(getSessions().map((s) => s.id)).toEqual(["before"]);
    expect(storage.getItem(DRILL_KEY)).toBeNull();
  });

  it("reports a save failure when storage is unavailable", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(importHistory(exportText([], []))).toEqual({ ok: false, error: IMPORT_SAVE_FAILED_MESSAGE });
  });
});

describe("sanitizeSession", () => {
  const base = sessionAt("x", "2026-12-01T00:00:00.000Z");

  it("returns an equal object for a well-formed session", () => {
    expect(sanitizeSession(base)).toEqual(base);
  });

  it("keeps markup-looking text as a plain string", () => {
    const payload = "<img src=x onerror=alert(1)>";
    const out = sanitizeSession({ ...base, debrief: { ...base.debrief, keyTakeaway: payload } });
    expect(out?.debrief.keyTakeaway).toBe(payload);
  });

  it("repairs malformed nested fields the UI renders", () => {
    const out = sanitizeSession({
      ...base,
      scenario: "Salary",
      strategy: null,
      difficulty: "nightmare",
      momentum: [50, "60", null, 70],
      turns: [{ turnNumber: "1", userMessage: 5 }, "junk"],
      planAdherence: { score: "high", assessment: "x" },
      prepPlan: { batna: 9 },
      curveballLabel: { text: "x" },
      curveballTurn: "3",
      debrief: {
        annotations: "not an array",
        tacticsUsed: ["Anchoring", 3, { a: 1 }],
        missedOpportunities: null,
        languageFlags: [{ type: "hedging", label: { x: 1 }, detail: "ok", turnNumber: "2" }, 5],
        keyTakeaway: ["array"],
      },
    });
    expect(out).not.toBeNull();
    expect(out!.scenario).toEqual({ title: "Untitled scenario", description: "", isCustom: false });
    expect(out!.strategy).toEqual({ id: "unknown", name: "Unknown" });
    expect(out!.difficulty).toBeUndefined();
    expect(out!.momentum).toEqual([50, 70]);
    expect(out!.turns).toEqual([{ turnNumber: 1, userMessage: "", aiResponse: "", momentum: 50 }]);
    expect(out!.planAdherence).toBeUndefined();
    expect(out!.prepPlan).toEqual({ batna: "", walkAway: "", openingStrategy: "" });
    expect(out!.curveballLabel).toBeUndefined();
    expect(out!.curveballTurn).toBeUndefined();
    expect(out!.debrief).toEqual({
      summary: "",
      annotations: [],
      tacticsUsed: ["Anchoring"],
      missedOpportunities: [],
      languageFlags: [{ type: "hedging", label: "", detail: "ok", turnNumber: 0 }],
      keyTakeaway: "",
    });
  });

  it("drops annotations without text and unknown keys", () => {
    const out = sanitizeSession({
      ...base,
      extra: "dropped",
      debrief: { ...base.debrief, annotations: [{ text: "kept" }, { turnNumber: 2 }, { text: 4 }] },
    }) as unknown as Record<string, unknown> & SessionResult;
    expect(out.extra).toBeUndefined();
    expect(out.debrief.annotations).toEqual([{ turnNumber: 1, text: "kept" }]);
  });
});

describe("modes and client packs", () => {
  const base = sessionAt("m", "2026-12-01T00:00:00.000Z");

  it("keeps a client session's mode and pack, and round-trips it", () => {
    const client = { ...base, mode: "client" as const, packId: "fee-objection", strategy: { id: "fee-objection", name: "Risk-averse" } };
    expect(sanitizeSession(client)).toEqual(client);
    saveSession(client);
    expect(getSessions()[0]).toEqual(client);
    const exported = JSON.stringify(buildHistoryExport());
    storage.clear();
    expect(importHistory(exported)).toMatchObject({ ok: true, sessions: 1 });
    expect(getSessions()[0]).toEqual(client);
  });

  it("keeps a personal session's mode; a session with no mode stays without one", () => {
    expect(sanitizeSession({ ...base, mode: "personal" })?.mode).toBe("personal");
    expect(sanitizeSession(base)).not.toHaveProperty("mode");
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ["an unknown mode", { mode: "game", packId: "fee-objection" }, {}],
    ["a pack on a personal session", { mode: "personal", packId: "fee-objection" }, { mode: "personal" }],
    ["an unknown pack", { mode: "client", packId: "nope" }, { mode: "client" }],
    ["a pack that is not a string", { mode: "client", packId: { id: "fee-objection" } }, { mode: "client" }],
  ])("drops %s", (_label, over, kept) => {
    const out = sanitizeSession({ ...base, ...over }) as SessionResult;
    expect(out).not.toBeNull();
    expect(out).not.toHaveProperty("packId");
    if ("mode" in kept) expect(out.mode).toBe(kept.mode);
    else expect(out).not.toHaveProperty("mode");
  });

  it("keeps a pack session's opening line and round-trips it through export and import", () => {
    const opened = {
      ...base,
      mode: "client" as const,
      packId: "fee-objection",
      opening: "I'll get to the point: your proposal is more than double the other quote we have.",
      strategy: { id: "fee-objection", name: "Risk-averse" },
    };
    expect(sanitizeSession(opened)).toEqual(opened);
    saveSession(opened);
    expect(getSessions()[0]).toEqual(opened);
    const exported = JSON.stringify(buildHistoryExport());
    storage.clear();
    expect(importHistory(exported)).toMatchObject({ ok: true, sessions: 1 });
    expect(getSessions()[0]).toEqual(opened);
    // A pack session saved before the client opened the conversation reads as before
    const older = { ...opened } as Record<string, unknown>;
    delete older.opening;
    expect(sanitizeSession(older)).toEqual(older);
  });

  it.each<[string, Record<string, unknown>]>([
    ["on a personal session", { mode: "personal", packId: undefined }],
    ["on a custom client scenario (no pack)", { mode: "client", packId: undefined }],
    ["with an unknown pack", { mode: "client", packId: "nope" }],
    ["that is not text", { mode: "client", packId: "fee-objection", opening: { text: "Hi" } }],
    ["that is blank", { mode: "client", packId: "fee-objection", opening: "   " }],
    ["that is far too long", { mode: "client", packId: "fee-objection", opening: "x".repeat(501) }],
  ])("drops an opening %s", (_label, over) => {
    const out = sanitizeSession({ ...base, opening: "Hello there.", ...over }) as SessionResult;
    expect(out).not.toBeNull();
    expect(out).not.toHaveProperty("opening");
  });

  it("drops a strategy guess on a client session", () => {
    const out = sanitizeSession({ ...base, mode: "client", strategyGuess: { guessedId: "hardball", correct: true } });
    expect(out).not.toHaveProperty("strategyGuess");
  });
});

describe("sanitizeDrill", () => {
  it("returns an equal object for a well-formed drill", () => {
    const d = drillAt("d", 10);
    expect(sanitizeDrill(d)).toEqual(d);
  });

  it("repairs malformed optional fields", () => {
    expect(
      sanitizeDrill({ id: "d", type: "reframing", score: 0, timestamp: 1, verdict: 5, whatWorked: "x" })
    ).toEqual({
      id: "d",
      timestamp: 1,
      type: "reframing",
      scenarioId: "",
      scenarioTitle: "",
      userResponse: "",
      score: 0,
      verdict: "",
      whatWorked: [],
      whatToImprove: [],
    });
  });
});

describe("drill results with a mode (client drills)", () => {
  const clientDrill = (id: string, type: DrillResult["type"] = "discovery", ts = 2_000): DrillResult => ({
    schemaVersion: DRILL_SCHEMA_VERSION,
    id,
    timestamp: ts,
    mode: "client",
    type,
    scenarioId: `client-${type}-1`,
    scenarioTitle: "New-Business First Call",
    userResponse: "What happened when the server went down?",
    score: 72,
    verdict: "Asked before pitching.",
    whatWorked: ["Open question"],
    whatToImprove: ["Ask about impact"],
  });

  it("keeps an older result without a mode in its old shape, read as Personal", () => {
    const old = drill("old");
    const out = sanitizeDrill(old)!;
    expect(out).toEqual(old);
    expect(out).not.toHaveProperty("mode");
    expect(out).not.toHaveProperty("schemaVersion");
    expect(drillModeOf(out)).toBe("personal");
  });

  it("keeps the mode and version of a new result", () => {
    expect(sanitizeDrill(clientDrill("c"))).toEqual(clientDrill("c"));
    const p = { ...drill("p"), mode: "personal", schemaVersion: 2 };
    expect(sanitizeDrill(p)).toEqual(p);
    expect(drillModeOf(sanitizeDrill(p)!)).toBe("personal");
  });

  it.each(["discovery", "listening", "closing"] as const)("accepts the new %s type, always as a client drill", (type) => {
    expect(sanitizeDrill(clientDrill("c", type))?.type).toBe(type);
    // No mode, or a Personal mode, cannot hold a client-only type
    for (const mode of [undefined, "personal", "bogus"]) {
      const out = sanitizeDrill({ ...drill("x"), type, mode });
      expect(out?.mode).toBe("client");
      expect(out?.schemaVersion).toBe(DRILL_SCHEMA_VERSION);
    }
  });

  it("drops an unknown mode on an original type back to the older shape", () => {
    const out = sanitizeDrill({ ...drill("x"), mode: "team" });
    expect(out).not.toHaveProperty("mode");
    expect(drillModeOf(out!)).toBe("personal");
  });

  it("still rejects an unknown type", () => {
    expect(sanitizeDrill({ ...clientDrill("c"), type: "bluffing" })).toBeNull();
  });

  it("splits results by mode", () => {
    const list = [clientDrill("c1"), drill("p1"), { ...drill("p2"), mode: "personal" as const }, clientDrill("c2", "anchoring")];
    expect(drillsForMode(list, "client").map((d) => d.id)).toEqual(["c1", "c2"]);
    expect(drillsForMode(list, "personal").map((d) => d.id)).toEqual(["p1", "p2"]);
  });

  it("saves, reads, exports and imports both shapes unchanged", () => {
    const old = drillAt("old", 1_000);
    const neu = clientDrill("new", "closing", 3_000);
    saveDrillResult(old);
    saveDrillResult(neu);
    expect(getDrillResults()).toEqual([neu, old]);
    const file = JSON.stringify(buildHistoryExport());
    clearDrillResults();
    expect(importHistory(file)).toEqual({ ok: true, sessions: 0, drills: 2, skipped: 0 });
    expect(getDrillResults()).toEqual([neu, old]);
  });
});

describe("strategyGuess (GUESS-1)", () => {
  const withGuess = (id: string, guessedId: string, correct: boolean): SessionResult => ({
    ...session(id),
    strategyGuess: { guessedId, correct },
  });

  it("is saved and read back with the session", () => {
    saveSession(withGuess("g1", "evasive", false));
    expect(getSessions()[0].strategyGuess).toEqual({ guessedId: "evasive", correct: false });
  });

  it("sanitizeSession keeps a well-formed guess", () => {
    expect(sanitizeSession(withGuess("g1", "hardball", true))?.strategyGuess).toEqual({ guessedId: "hardball", correct: true });
    expect(sanitizeSession(withGuess("g2", "collaborative", false))?.strategyGuess).toEqual({ guessedId: "collaborative", correct: false });
  });

  it.each<[string, unknown]>([
    ["a string", "hardball"],
    ["an unknown strategy id", { guessedId: "nope", correct: false }],
    ["a non-boolean correct", { guessedId: "evasive", correct: "no" }],
    ["a missing correct", { guessedId: "evasive" }],
    ["correct that disagrees with the actual strategy", { guessedId: "evasive", correct: true }],
    ["null", null],
  ])("sanitizeSession drops %s but keeps the session", (_label, guess) => {
    const out = sanitizeSession({ ...session("g3"), strategyGuess: guess });
    expect(out).not.toBeNull();
    expect(out && "strategyGuess" in out).toBe(false);
  });

  it("a session without the field stays without it", () => {
    const out = sanitizeSession(session("plain"));
    expect(out && "strategyGuess" in out).toBe(false);
  });

  it("sanitizeStrategyGuess checks correctness against the actual strategy", () => {
    expect(sanitizeStrategyGuess({ guessedId: "hardball", correct: true }, "hardball")).toEqual({ guessedId: "hardball", correct: true });
    expect(sanitizeStrategyGuess({ guessedId: "hardball", correct: false }, "hardball")).toBeNull();
  });

  it("export then import keeps a well-formed guess and drops a malformed one", () => {
    saveSession(withGuess("good", "evasive", false));
    const exported = buildHistoryExport();
    exported.sessions.push({ ...session("bad"), strategyGuess: { guessedId: "evasive", correct: "yes" } } as unknown as SessionResult);
    clearSessions();
    expect(importHistory(JSON.stringify(exported))).toMatchObject({ ok: true, sessions: 2 });
    const byId = Object.fromEntries(getSessions().map((s) => [s.id, s]));
    expect(byId.good.strategyGuess).toEqual({ guessedId: "evasive", correct: false });
    expect("strategyGuess" in byId.bad).toBe(false);
  });

  it("readAccuracy needs at least 3 guessed sessions", () => {
    const two = [withGuess("a", "hardball", true), withGuess("b", "evasive", false), session("c")];
    expect(readAccuracy(two)).toBeNull();
    const three = [...two, withGuess("d", "hardball", true)];
    expect(readAccuracy(three)).toEqual({ percent: 67, guesses: 3 });
    expect(readAccuracy([])).toBeNull();
  });
});

describe("unscoredGuess (one scored guess per session)", () => {
  const withUnscored = (id: string, raw: unknown) => ({ ...session(id), unscoredGuess: raw }) as unknown as SessionResult;

  it("is saved and read back, and never counts in readAccuracy", () => {
    saveSession(withUnscored("u1", { guessedId: "evasive", reason: "already_scored" }));
    expect(getSessions()[0].unscoredGuess).toEqual({ guessedId: "evasive", reason: "already_scored" });
    const sessions = [
      { ...session("a"), strategyGuess: { guessedId: "hardball", correct: true } },
      { ...session("b"), strategyGuess: { guessedId: "evasive", correct: false } },
      withUnscored("c", { guessedId: "hardball", reason: "unavailable" }),
      withUnscored("d", { guessedId: "hardball", reason: "already_scored" }),
    ].map((x) => sanitizeSession(x)!);
    // Two scored guesses: below the minimum of 3, the unscored two do not make it up
    expect(readAccuracy(sessions)).toBeNull();
    expect(readAccuracy(sessions, 2)).toEqual({ percent: 50, guesses: 2 });
  });

  it.each(["already_scored", "unavailable"])("keeps the reason %s", (reason) => {
    expect(sanitizeUnscoredGuess({ guessedId: "collaborative", reason })).toEqual({ guessedId: "collaborative", reason });
  });

  it.each<[string, unknown]>([
    ["a string", "hardball"],
    ["an unknown strategy id", { guessedId: "nope", reason: "unavailable" }],
    ["an unknown reason", { guessedId: "evasive", reason: "late" }],
    ["a missing reason", { guessedId: "evasive" }],
    ["null", null],
  ])("drops %s but keeps the session", (_label, raw) => {
    const out = sanitizeSession(withUnscored("u2", raw));
    expect(out).not.toBeNull();
    expect(out && "unscoredGuess" in out).toBe(false);
  });

  it("is dropped next to a scored guess, and in a Client session", () => {
    const both = sanitizeSession({
      ...session("u3"),
      strategyGuess: { guessedId: "hardball", correct: true },
      unscoredGuess: { guessedId: "hardball", reason: "already_scored" },
    } as SessionResult);
    expect(both?.strategyGuess).toEqual({ guessedId: "hardball", correct: true });
    expect(both && "unscoredGuess" in both).toBe(false);
    const client = sanitizeSession({ ...withUnscored("u4", { guessedId: "hardball", reason: "unavailable" }), mode: "client" });
    expect(client && "unscoredGuess" in client).toBe(false);
  });

  it("older sessions read unchanged: legacy, schema 1, and a scored guess", () => {
    const legacy = session("old", 64);
    expect(sanitizeSession(legacy)).toEqual(legacy);
    expect(sanitizeSession({ ...legacy, schemaVersion: 1 })).toEqual({ ...legacy, schemaVersion: 1 });
    const guessed = { ...session("old-guess"), strategyGuess: { guessedId: "evasive", correct: false } };
    expect(sanitizeSession(guessed)).toEqual(guessed);
  });

  it("export then import round-trips an unscored guess", () => {
    saveSession(withUnscored("rt", { guessedId: "evasive", reason: "unavailable" }));
    const exported = buildHistoryExport();
    clearSessions();
    expect(importHistory(JSON.stringify(exported))).toMatchObject({ ok: true, sessions: 1 });
    expect(getSessions()[0].unscoredGuess).toEqual({ guessedId: "evasive", reason: "unavailable" });
  });
});

// ── Read-time validation (HARDEN-2, STATUS §5 #21) ──

describe("getSessions / getDrillResults validate stored data", () => {
  const full: SessionResult = {
    id: "full",
    timestamp: "2026-12-08T10:00:00.000Z",
    scenario: { title: "Client Pushback", description: "Late deliverable.", isCustom: false },
    strategy: { id: "emotional", name: "Emotional" },
    difficulty: "hard",
    prepPlan: { batna: "Another client", walkAway: "$7.5K", openingStrategy: "Open at $11K" },
    planAdherence: { score: 68, assessment: "Mostly on plan.", stuckTo: ["Opened at $11K"], deviations: ["Went below floor"] },
    curveballLabel: "Budget freeze",
    curveballTurn: 3,
    score: 74,
    momentum: [52, 58, 61, 55, 63, 74],
    turns: Array.from({ length: 6 }, (_, i) => ({ turnNumber: i + 1, userMessage: `Move ${i + 1}`, aiResponse: `Reply ${i + 1}`, momentum: 50 + i })),
    debrief: {
      summary: "Held the anchor.",
      annotations: Array.from({ length: 6 }, (_, i) => ({ turnNumber: i + 1, text: `Turn ${i + 1}: noted.` })),
      tacticsUsed: ["Anchoring"],
      missedOpportunities: ["No BATNA"],
      languageFlags: [{ type: "hedging", label: "Hedging", detail: "Softens the ask.", turnNumber: 2 }],
      keyTakeaway: "Held the anchor.",
    },
    strategyGuess: { guessedId: "emotional", correct: true },
  } as SessionResult;

  it("returns valid stored sessions and drills unchanged", () => {
    const sessions = [full, session("plain", 50), sessionAt("custom", "2026-12-01T00:00:00.000Z", 10)];
    const drills = [drill("d1", 40), drillAt("d2", 5, 100)];
    storage.setItem(SESSION_KEY, JSON.stringify(sessions));
    storage.setItem(DRILL_KEY, JSON.stringify(drills));
    expect(getSessions()).toEqual(sessions);
    expect(getDrillResults()).toEqual(drills);
  });

  it("round-trips every fixture through save and read", () => {
    clearSessions();
    for (const s of [sessionAt("a", "2026-12-01T00:00:00.000Z"), full]) saveSession(s);
    expect(getSessions()).toEqual([full, sessionAt("a", "2026-12-01T00:00:00.000Z")]);
  });

  it("drops invalid stored entries and repairs malformed nested fields", () => {
    storage.setItem(
      SESSION_KEY,
      JSON.stringify([
        full,
        { id: "no-score" },
        null,
        "junk",
        { ...full, id: "bad-nested", debrief: { ...full.debrief, annotations: "oops", tacticsUsed: { x: 1 } }, scenario: "x" },
      ])
    );
    const read = getSessions();
    expect(read.map((s) => s.id)).toEqual(["full", "bad-nested"]);
    expect(read[1].debrief.annotations).toEqual([]);
    expect(read[1].debrief.tacticsUsed).toEqual([]);
    expect(read[1].scenario.title).toBe("Untitled scenario");
  });

  it("drops invalid stored drills", () => {
    storage.setItem(DRILL_KEY, JSON.stringify([drill("ok", 50), { ...drill("bad-type", 50), type: "bluffing" }, { id: "x" }, 7]));
    expect(getDrillResults().map((d) => d.id)).toEqual(["ok"]);
  });

  it("keeps a session whose optional guess is malformed, minus the guess", () => {
    storage.setItem(SESSION_KEY, JSON.stringify([{ ...full, strategyGuess: { guessedId: 5, correct: "yes" } }]));
    const [s] = getSessions();
    expect(s.id).toBe("full");
    expect(s.strategyGuess).toBeUndefined();
  });

  it("stays fast at the storage caps", () => {
    storage.setItem(SESSION_KEY, JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ ...full, id: `s${i}` }))));
    storage.setItem(DRILL_KEY, JSON.stringify(Array.from({ length: 100 }, (_, i) => drill(`d${i}`, 50))));
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) {
      getSessions();
      getDrillResults();
    }
    expect((performance.now() - t0) / 20).toBeLessThan(25);
  });
});

describe("scorecard sessions (schemaVersion 2)", () => {
  function scorecardSession(id: string, overrides: Partial<SessionResult> = {}): SessionResult {
    const verified = verifyScorecard(graderReply(), USER_TURNS)!.scorecard;
    return {
      ...session(id),
      schemaVersion: 2,
      score: 89,
      turns: USER_TURNS.map((u, i) => ({ turnNumber: i + 1, userMessage: u, aiResponse: OPPONENT_TURNS[i], momentum: 50 })),
      scorecard: verified,
      debrief: {
        summary: verified.nextTime,
        annotations: [],
        tacticsUsed: [],
        missedOpportunities: [],
        languageFlags: [],
        keyTakeaway: verified.nextTime,
      },
      ...overrides,
    };
  }

  it("returns an equal object for a well-formed scorecard session", () => {
    const s = scorecardSession("v2");
    expect(sanitizeSession(s)).toEqual(s);
  });

  it("reads stored scorecards of rubric v1 and v2 alike, each keeping its version", () => {
    const current = scorecardSession("rubric-v2");
    expect(current.scorecard!.rubricVersion).toBe(2);
    const v1 = scorecardSession("rubric-v1", { scorecard: { ...current.scorecard!, rubricVersion: 1 } });
    const outV1 = sanitizeSession(v1);
    const outV2 = sanitizeSession(current);
    expect(outV1).toEqual(v1);
    expect(outV1!.scorecard!.rubricVersion).toBe(1);
    expect(outV2!.scorecard!.rubricVersion).toBe(2);
    // Same levels, same maths: the same overall in either version
    expect(outV1!.score).toBe(outV2!.score);
    expect(outV1!.schemaVersion).toBe(2);
  });

  it("re-verifies a v1 scorecard's quotes like a v2 one (a quote not in its turn is dropped)", () => {
    const base = scorecardSession("v1-bad").scorecard!;
    const tampered = {
      ...base,
      rubricVersion: 1,
      competencies: base.competencies.map((c, i) =>
        i === 0 && c.level > 0 ? { ...c, evidence: [{ turn: 1, quote: "words the player never typed" }] } : c
      ),
    };
    const out = sanitizeSession(scorecardSession("v1-bad", { scorecard: tampered }));
    expect(out!.scorecard!.rubricVersion).toBe(1);
    expect(out!.scorecard!.competencies[0]).toMatchObject({ level: 0, why: "Evidence could not be verified." });
  });

  it("export and import round-trip v1 and v2 scorecard sessions unchanged", () => {
    const v2 = scorecardSession("rt-v2", { timestamp: "2026-12-10T10:00:00.000Z" });
    const v1 = scorecardSession("rt-v1", { timestamp: "2026-12-09T10:00:00.000Z", scorecard: { ...v2.scorecard!, rubricVersion: 1 } });
    clearSessions();
    saveSession(v1);
    saveSession(v2);
    const text = JSON.stringify(buildHistoryExport());
    clearSessions();
    expect(importHistory(text)).toMatchObject({ ok: true, sessions: 2, skipped: 0 });
    const byId = Object.fromEntries(getSessions().map((x) => [x.id, x]));
    expect(byId["rt-v1"]).toEqual(v1);
    expect(byId["rt-v2"]).toEqual(v2);
  });

  it("ignores a scorecard naming an unknown rubric version, as before", () => {
    const sc = scorecardSession("x").scorecard!;
    for (const rubricVersion of [0, 3, "2", null]) {
      const out = sanitizeSession({ ...scorecardSession("future"), score: 61, scorecard: { ...sc, rubricVersion } });
      expect(out?.score).toBe(61);
      expect(out?.scorecard).toBeUndefined();
    }
  });

  it("recomputes the score from the levels and never trusts the stored number", () => {
    expect(sanitizeSession({ ...scorecardSession("v2"), score: 12 })?.score).toBe(89);
    expect(sanitizeSession({ ...scorecardSession("v2"), score: "high" })?.score).toBe(89);
  });

  it("keeps a session with too little evidence, with a null score", () => {
    const sc = scorecardSession("thin").scorecard!;
    const thin = { ...sc, competencies: sc.competencies.map((c, i) => (i === 0 ? c : { ...c, level: 0 as const, evidence: [] })) };
    const out = sanitizeSession({ ...scorecardSession("thin"), score: null, scorecard: thin });
    expect(out?.score).toBeNull();
    expect(out?.schemaVersion).toBe(2);
  });

  it("re-verifies stored quotes against the stored turns: an edited quote is dropped and its rating downgraded", () => {
    const s = scorecardSession("edited");
    const tampered = structuredClone(s.scorecard!);
    tampered.competencies[2].evidence = [{ turn: 3, quote: "We guarantee a 40% saving." }];
    const out = sanitizeSession({ ...s, scorecard: tampered });
    expect(out?.scorecard?.competencies[2]).toEqual({ id: "value", level: 0, evidence: [], why: "Evidence could not be verified." });
    // 5 observed: 2, 3, 2, 3, 3 → 13/5 = 2.6 → 87
    expect(out?.score).toBe(87);
  });

  it("re-verifies when a stored turn is edited after the fact", () => {
    const s = scorecardSession("turn-edit");
    const turns = s.turns.map((t, i) => (i === 5 ? { ...t, userMessage: "Let's talk later." } : t));
    const out = sanitizeSession({ ...s, turns });
    expect(out?.scorecard?.competencies.find((c) => c.id === "closing")?.level).toBe(0);
  });

  it("falls back to the legacy shape when the scorecard is invalid and a legacy score exists", () => {
    const out = sanitizeSession({ ...scorecardSession("bad"), score: 61, scorecard: { rubricVersion: 1, competencies: "x" } });
    expect(out?.score).toBe(61);
    expect(out?.scorecard).toBeUndefined();
    expect(out?.schemaVersion).toBeUndefined();
  });

  it("drops a session whose scorecard is invalid and has no legacy score", () => {
    expect(sanitizeSession({ ...scorecardSession("bad"), score: null, scorecard: { competencies: [] } })).toBeNull();
    expect(sanitizeSession({ ...scorecardSession("bad"), score: null, scorecard: { ...scorecardSession("x").scorecard, rubricVersion: 3 } })).toBeNull();
    expect(sanitizeSession({ ...scorecardSession("bad"), score: null, scorecard: undefined })).toBeNull();
  });

  it("keeps legacy sessions as they were, with no schemaVersion added", () => {
    const legacy = session("legacy", 72);
    const out = sanitizeSession(legacy);
    expect(out).toEqual(legacy);
    expect(out).not.toHaveProperty("schemaVersion");
    expect(sanitizeSession({ ...legacy, schemaVersion: 1 })?.schemaVersion).toBe(1);
    expect(sanitizeSession({ ...legacy, score: null })).toBeNull();
  });

  it("export then import round-trips both shapes", () => {
    const legacy = session("legacy", 72);
    const v2 = scorecardSession("v2");
    saveSession(legacy);
    saveSession(v2);
    const file = JSON.stringify(buildHistoryExport());
    clearSessions();
    expect(importHistory(file)).toEqual({ ok: true, sessions: 2, drills: 0, skipped: 0 });
    const byId = Object.fromEntries(getSessions().map((s) => [s.id, s]));
    expect(byId.legacy).toEqual(legacy);
    expect(byId.v2).toEqual(v2);
  });

  it("scoredSessions leaves out sessions without an overall score", () => {
    const thin = { ...scorecardSession("thin"), score: null };
    expect(scoredSessions([session("a", 40), thin, session("b", 60)]).map((s) => s.id)).toEqual(["a", "b"]);
  });
});

describe("stance reasons kept in saved turns", () => {
  function withReasons(id: string, reasons: unknown[]): SessionResult {
    const base = session(id);
    return {
      ...base,
      turns: reasons.map((r, i) => ({
        turnNumber: i + 1,
        userMessage: `Move ${i + 1}`,
        aiResponse: `Reply ${i + 1}`,
        momentum: 50 + i,
        ...(r === undefined ? {} : { stanceReason: r as string }),
      })),
    };
  }

  it("keeps a clean reason and returns an equal object", () => {
    const s = withReasons("r1", ["Heard the value, still worried about the budget.", undefined]);
    expect(sanitizeSession(s)).toEqual(s);
  });

  it("an older session without reasons reads unchanged, with no reason field added", () => {
    const old = session("old");
    const out = sanitizeSession(old)!;
    expect(out).toEqual(old);
    expect(out.turns[0]).not.toHaveProperty("stanceReason");
  });

  it("strips anything not text, cleans and caps the reason at 12 words", () => {
    const long = "one two three four five six seven eight nine ten eleven twelve thirteen";
    const out = sanitizeSession(
      withReasons("r2", [42, { text: "x" }, "<b>bold</b>", "  - Client  asked\n for proof. ", long, "", "—"])
    )!;
    expect(out.turns.map((t) => t.stanceReason)).toEqual([
      undefined,
      undefined,
      undefined,
      "Client asked for proof.",
      "one two three four five six seven eight nine ten eleven twelve\u2026",
      undefined,
      undefined,
    ]);
    for (const t of out.turns) {
      if (!t.stanceReason) expect(t).not.toHaveProperty("stanceReason");
    }
  });

  it("round-trips through save, read, export and import", () => {
    const s = withReasons("r3", ["Named a number first.", undefined, "Asked what finance needs."]);
    saveSession(s);
    expect(getSessions()[0]).toEqual(s);
    const file = JSON.stringify(buildHistoryExport());
    clearSessions();
    expect(getSessions()).toEqual([]);
    expect(importHistory(file)).toEqual({ ok: true, sessions: 1, drills: 0, skipped: 0 });
    expect(getSessions()[0]).toEqual(s);
    expect(getSessions()[0].turns[2].stanceReason).toBe("Asked what finance needs.");
  });
});

describe("mode and scoring-method helpers", () => {
  const scorecardLike = (id: string, score: number | null, mode?: "client" | "personal"): SessionResult => ({
    ...session(id, 0),
    score,
    schemaVersion: 2,
    ...(mode ? { mode } : {}),
    scorecard: { rubricVersion: 1, competencies: [], rewrites: [], nextTime: "", languageFlags: [] },
  });

  it("reads a session without a mode as Personal", () => {
    expect(sessionModeOf(session("a"))).toBe("personal");
    expect(sessionModeOf({ ...session("b"), mode: "client" })).toBe("client");
    const all = [session("p1"), { ...session("c1"), mode: "client" as const }, { ...session("p2"), mode: "personal" as const }];
    expect(sessionsForMode(all, "personal").map((s) => s.id)).toEqual(["p1", "p2"]);
    expect(sessionsForMode(all, "client").map((s) => s.id)).toEqual(["c1"]);
  });

  it("separates scorecard sessions from Earlier scoring", () => {
    const list = [scorecardLike("sc1", 60), session("legacy", 70), scorecardLike("thin", null), scorecardLike("sc2", 40)];
    expect(scoringMethodOf(list[0])).toBe("scorecard");
    expect(scoringMethodOf(list[1])).toBe("earlier");
    expect(currentMethodSessions(list).map((s) => s.id)).toEqual(["sc1", "sc2"]);
    expect(earlierScoringSessions(list).map((s) => s.id)).toEqual(["legacy"]);
  });
});

describe("clearing one mode", () => {
  it("clearSessions(mode) keeps the other mode's sessions; older sessions are Personal", () => {
    saveSession(session("p-old"));
    saveSession({ ...session("c1"), mode: "client" });
    saveSession({ ...session("p1"), mode: "personal" });
    clearSessions("personal");
    expect(getSessions().map((s) => s.id)).toEqual(["c1"]);
    clearSessions("client");
    expect(getSessions()).toEqual([]);
    expect(storage.getItem(SESSION_KEY)).toBeNull();
  });

  it("clearDrillResults(mode) keeps the other mode's drills; drills without a mode are Personal", () => {
    saveDrillResult(drill("d-old"));
    saveDrillResult({ ...drill("d-client"), schemaVersion: 2, mode: "client", type: "discovery", scenarioId: "client-discovery-1" });
    clearDrillResults("personal");
    expect(getDrillResults().map((d) => d.id)).toEqual(["d-client"]);
    clearDrillResults("client");
    expect(storage.getItem(DRILL_KEY)).toBeNull();
  });

  it("clear without a mode still clears everything", () => {
    saveSession({ ...session("c1"), mode: "client" });
    saveSession(session("p1"));
    clearSessions();
    expect(getSessions()).toEqual([]);
  });
});

describe("replays (schemaVersion 3)", () => {
  function replaySession(id: string, overrides: Partial<SessionResult> = {}): SessionResult {
    const verified = verifyScorecard(graderReply(), USER_TURNS)!.scorecard;
    return {
      ...session(id),
      schemaVersion: 3,
      score: 89,
      turns: USER_TURNS.map((u, i) => ({ turnNumber: i + 1, userMessage: u, aiResponse: OPPONENT_TURNS[i], momentum: 50 })),
      scorecard: verified,
      debrief: { summary: "", annotations: [], tacticsUsed: [], missedOpportunities: [], languageFlags: [], keyTakeaway: "" },
      replayFromTurn: 4,
      replayOf: "orig-1",
      ...overrides,
    };
  }

  it("new sessions are saved as version 3", () => {
    expect(SESSION_SCHEMA_VERSION).toBe(3);
  });

  it("keeps replayOf and replayFromTurn on a version 3 session, unchanged", () => {
    const r = replaySession("r1");
    expect(sanitizeSession(r)).toEqual(r);
    expect(isReplay(r)).toBe(true);
  });

  it("a version 3 session without replay fields is a game", () => {
    const g = replaySession("g3");
    delete g.replayFromTurn;
    delete g.replayOf;
    const out = sanitizeSession(g)!;
    expect(out).toEqual(g);
    expect(isReplay(out)).toBe(false);
  });

  it("reads replay fields on a version 2 (or older) session as a game: old sessions are never replays", () => {
    const v2 = sanitizeSession({ ...replaySession("old"), schemaVersion: 2 })!;
    expect(v2.schemaVersion).toBe(2);
    expect(v2).not.toHaveProperty("replayFromTurn");
    expect(v2).not.toHaveProperty("replayOf");
    expect(isReplay(v2)).toBe(false);
    const legacy = sanitizeSession({ ...session("legacy"), replayFromTurn: 3, replayOf: "x" })!;
    expect(legacy).not.toHaveProperty("replayFromTurn");
    expect(isReplay(legacy)).toBe(false);
  });

  it("keeps a replay with no original id (the original was not saved)", () => {
    const r = replaySession("r2");
    delete r.replayOf;
    expect(sanitizeSession(r)).toEqual(r);
  });

  it.each([
    ["turn 0", { replayFromTurn: 0 }],
    ["turn 7", { replayFromTurn: 7 }],
    ["a fractional turn", { replayFromTurn: 2.5 }],
    ["a string turn", { replayFromTurn: "4" }],
  ])("drops the replay fields for %s (the session reads as a game)", (_label, over) => {
    const out = sanitizeSession({ ...replaySession("bad"), ...over })!;
    expect(out).not.toBeNull();
    expect(out).not.toHaveProperty("replayFromTurn");
    expect(out).not.toHaveProperty("replayOf");
  });

  it.each([
    ["an empty id", ""],
    ["its own id", "self"],
    ["a non-string id", 42],
    ["an overlong id", "x".repeat(201)],
  ])("drops replayOf for %s but keeps the replay", (_label, of) => {
    const out = sanitizeSession({ ...replaySession("self"), replayOf: of })!;
    expect(out.replayFromTurn).toBe(4);
    expect(out).not.toHaveProperty("replayOf");
  });

  it("gameSessions leaves replays out", () => {
    const g = replaySession("g");
    delete g.replayFromTurn;
    const r = replaySession("r");
    expect(gameSessions([r, g]).map((s) => s.id)).toEqual(["g"]);
  });

  it("capSessions drops the oldest replays before any game, and never the newest", () => {
    type Entry = { id: string; replayFromTurn?: number };
    const g = (id: string): Entry => ({ id });
    const r = (id: string): Entry => ({ id, replayFromTurn: 3 });
    const list = [r("r-new"), g("g1"), r("r-mid"), g("g2"), r("r-old"), g("g3")];
    expect(capSessions(list, 6).map((s) => s.id)).toEqual(list.map((s) => s.id));
    expect(capSessions(list, 5).map((s) => s.id)).toEqual(["r-new", "g1", "r-mid", "g2", "g3"]);
    expect(capSessions(list, 4).map((s) => s.id)).toEqual(["r-new", "g1", "g2", "g3"]);
    // Only the newest replay is left: the oldest games go next
    expect(capSessions(list, 3).map((s) => s.id)).toEqual(["r-new", "g1", "g2"]);
    expect(capSessions([r("only"), g("a"), g("b")], 2).map((s) => s.id)).toEqual(["only", "a"]);
  });

  it("saving past the cap pushes out the oldest replay, not a game", () => {
    saveSession(replaySession("r-old", { timestamp: "2026-12-01T00:00:00.000Z" }));
    for (let i = 0; i < 49; i++) saveSession(session(`g${i}`));
    expect(getSessions()).toHaveLength(50);
    saveSession(session("g-new"));
    const ids = getSessions().map((s) => s.id);
    expect(ids).toHaveLength(50);
    expect(ids).not.toContain("r-old");
    expect(ids).toContain("g0");
    expect(ids[0]).toBe("g-new");
  });

  it("a replay saved onto a full history of games is kept; the oldest game goes", () => {
    for (let i = 0; i < 50; i++) saveSession(session(`g${i}`));
    saveSession(replaySession("r-new"));
    const ids = getSessions().map((s) => s.id);
    expect(ids).toHaveLength(50);
    expect(ids[0]).toBe("r-new");
    expect(ids).not.toContain("g0");
  });

  it("an import past the cap drops the oldest replays before any game", () => {
    const games = Array.from({ length: 50 }, (_, i) =>
      sessionAt(`g${i}`, new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString())
    );
    const replays = [replaySession("r1", { timestamp: "2026-01-10T12:00:00.000Z" }), replaySession("r2", { timestamp: "2026-01-11T12:00:00.000Z" })];
    expect(importHistory(exportText([...games, ...replays], []))).toMatchObject({ ok: true, sessions: 50, skipped: 2 });
    const ids = getSessions().map((s) => s.id);
    expect(ids).toHaveLength(50);
    expect(ids.filter((id) => id.startsWith("r"))).toEqual([]);
  });

  it("saves, reads, exports and imports a replay with its original unchanged", () => {
    const original = replaySession("orig-1");
    delete original.replayFromTurn;
    delete original.replayOf;
    const r = replaySession("r-export", { timestamp: "2026-12-12T12:00:00.000Z" });
    saveSession(original);
    saveSession(r);
    expect(getSessions()).toEqual([r, original]);
    const file = JSON.stringify(buildHistoryExport());
    clearSessions();
    expect(importHistory(file)).toMatchObject({ ok: true, sessions: 2 });
    const back = getSessions();
    expect(back.find((s) => s.id === "r-export")).toEqual(r);
    expect(back.find((s) => s.id === "orig-1")).toEqual(original);
  });
});
