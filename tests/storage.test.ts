import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDrillResults,
  clearSessions,
  getDrillResults,
  getSession,
  getSessions,
  isStorageAvailable,
  saveDrillResult,
  saveSession,
  type DrillResult,
  type SessionResult,
} from "@/lib/storage";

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
