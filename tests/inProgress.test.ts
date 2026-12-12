import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  IN_PROGRESS_KEY,
  clearInProgress,
  isValidInProgress,
  loadInProgress,
  saveInProgress,
  type InProgressGame,
} from "@/lib/inProgress";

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
}

const game = (over: Partial<InProgressGame> = {}): InProgressGame => ({
  v: 1,
  scenario: "You're asking for a raise.",
  isCustom: false,
  strategyChoice: "random",
  strategyId: "hardball",
  difficulty: "medium",
  prepPlan: null,
  messages: [
    { role: "user", content: "I want 20% more." },
    { role: "assistant", content: "That's not in the budget." },
  ],
  momentumHistory: [50, 46],
  turnNumber: 1,
  curveballId: null,
  curveballTurn: null,
  ...over,
});

let session: MemoryStorage;
let local: MemoryStorage;

beforeEach(() => {
  session = new MemoryStorage();
  local = new MemoryStorage();
  vi.stubGlobal("sessionStorage", session);
  vi.stubGlobal("localStorage", local);
});

describe("isValidInProgress", () => {
  it("accepts a well-formed game", () => {
    expect(isValidInProgress(game())).toBe(true);
    expect(isValidInProgress(game({ curveballId: "budget-cut", curveballTurn: 3, difficulty: "hard" }))).toBe(true);
    expect(isValidInProgress(game({ prepPlan: { batna: "a", walkAway: "b", openingStrategy: "" } }))).toBe(true);
    expect(isValidInProgress(game({ strategyChoice: "hardball" }))).toBe(true);
  });

  it.each<[string, unknown]>([
    ["null", null],
    ["an array", []],
    ["a wrong version", { ...game(), v: 2 }],
    ["an empty scenario", game({ scenario: "  " })],
    ["an unknown strategy", game({ strategyId: "nope" })],
    ["a choice that disagrees with the strategy", game({ strategyChoice: "evasive" })],
    ["an unknown difficulty", { ...game(), difficulty: "insane" }],
    ["turn 0", game({ turnNumber: 0, messages: [], momentumHistory: [50] })],
    ["turn 7", game({ turnNumber: 7 })],
    ["a message count that disagrees with the turn", game({ turnNumber: 2 })],
    ["messages out of role order", game({ messages: [{ role: "assistant", content: "a" }, { role: "user", content: "b" }] })],
    ["an empty message", game({ messages: [{ role: "user", content: "" }, { role: "assistant", content: "b" }] })],
    ["a short momentum history", game({ momentumHistory: [50] })],
    ["a momentum value out of range", game({ momentumHistory: [50, 140] })],
    ["an unknown curveball", game({ curveballId: "meteor", curveballTurn: 3 })],
    ["a curveball without a turn", game({ curveballId: "budget-cut", curveballTurn: null })],
    ["a malformed prep plan", { ...game(), prepPlan: { batna: 1 } }],
  ])("rejects %s", (_label, value) => {
    expect(isValidInProgress(value)).toBe(false);
  });
});

describe("save / load / clear", () => {
  it("round-trips through sessionStorage only", () => {
    saveInProgress(game());
    expect(session.getItem(IN_PROGRESS_KEY)).not.toBeNull();
    expect(local.store.size).toBe(0);
    expect(loadInProgress()).toEqual(game());
  });

  it("returns null and removes an invalid entry", () => {
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ v: 1, scenario: "x" }));
    expect(loadInProgress()).toBeNull();
    expect(session.getItem(IN_PROGRESS_KEY)).toBeNull();
  });

  it("returns null and removes unparseable JSON", () => {
    session.setItem(IN_PROGRESS_KEY, "{not json");
    expect(loadInProgress()).toBeNull();
    expect(session.getItem(IN_PROGRESS_KEY)).toBeNull();
  });

  it("clears the key", () => {
    saveInProgress(game());
    clearInProgress();
    expect(loadInProgress()).toBeNull();
  });

  it("never throws when sessionStorage is unavailable", () => {
    const throwing = {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("denied"); },
      removeItem: () => { throw new Error("denied"); },
    };
    vi.stubGlobal("sessionStorage", throwing);
    expect(() => saveInProgress(game())).not.toThrow();
    expect(loadInProgress()).toBeNull();
    expect(() => clearInProgress()).not.toThrow();
  });
});
