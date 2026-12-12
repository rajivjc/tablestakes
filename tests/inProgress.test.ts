import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  IN_PROGRESS_KEY,
  IN_PROGRESS_MAX_AGE_MS,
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

// Shaped like the server's token and MACs; the browser never reads inside them
const TOKEN = "s1." + "A".repeat(300);
const MAC = "B".repeat(43);

const game = (over: Partial<InProgressGame> = {}): InProgressGame => ({
  v: 4,
  savedAt: Date.now(),
  mode: "personal",
  packId: null,
  scenario: "You're asking for a raise.",
  isCustom: false,
  strategyChoice: "random",
  difficulty: "medium",
  prepPlan: null,
  messages: [
    { role: "user", content: "I want 20% more." },
    { role: "assistant", content: "That's not in the budget." },
  ],
  momentumHistory: [50, 46],
  stanceReasons: ["Raise asked before any case was made."],
  turnNumber: 1,
  sessionToken: TOKEN,
  replyMacs: [MAC],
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
    const threeTurns = {
      turnNumber: 3,
      messages: Array.from({ length: 6 }, (_, i) => ({ role: i % 2 === 0 ? ("user" as const) : ("assistant" as const), content: `m${i}` })),
      momentumHistory: [50, 52, 48, 55],
      stanceReasons: ["Named a number.", null, "Asked about their budget."],
      replyMacs: [MAC, MAC, MAC],
    };
    expect(isValidInProgress(game({ ...threeTurns, curveballId: "budget-cut", curveballTurn: 3, difficulty: "hard" }))).toBe(true);
    expect(isValidInProgress(game({ prepPlan: { batna: "a", walkAway: "b", openingStrategy: "" } }))).toBe(true);
    expect(isValidInProgress(game({ strategyChoice: "hardball" }))).toBe(true);
  });

  it("accepts client games: a pack, or a custom scenario", () => {
    expect(isValidInProgress(game({ mode: "client", packId: "fee-objection" }))).toBe(true);
    expect(isValidInProgress(game({ mode: "client", packId: null, isCustom: true }))).toBe(true);
  });

  it.each<[string, Partial<InProgressGame> | Record<string, unknown>]>([
    ["an unknown mode", { mode: "game" }],
    ["a missing mode", { mode: undefined }],
    ["a pack in personal mode", { mode: "personal", packId: "fee-objection" }],
    ["an unknown pack", { mode: "client", packId: "nope" }],
    ["a pack marked custom", { mode: "client", packId: "fee-objection", isCustom: true }],
    ["a named strategy in client mode", { mode: "client", strategyChoice: "hardball" }],
  ])("rejects a client/mode mismatch: %s", (_label, over) => {
    expect(isValidInProgress({ ...game(), ...over })).toBe(false);
  });

  it("reads a v2 snapshot (from before modes) as a Personal game with no reasons", () => {
    const rest: Record<string, unknown> = { ...game() };
    delete rest.mode;
    delete rest.packId;
    delete rest.stanceReasons;
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...rest, v: 2 }));
    expect(loadInProgress()).toMatchObject({ v: 4, mode: "personal", packId: null, scenario: "You're asking for a raise.", stanceReasons: [null] });
  });

  it("reads a v3 snapshot (from before reasons were kept) with no reasons", () => {
    const rest: Record<string, unknown> = { ...game({ mode: "client", packId: "fee-objection" }) };
    delete rest.stanceReasons;
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...rest, v: 3 }));
    const loaded = loadInProgress();
    expect(loaded).toMatchObject({ v: 4, mode: "client", packId: "fee-objection", stanceReasons: [null] });
    expect(loaded?.messages).toEqual(game().messages);
  });

  it("does not upgrade a v3 snapshot that already claims reasons", () => {
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...game(), v: 3 }));
    expect(loadInProgress()).toBeNull();
  });

  it("cleans each stored reason on read: text only, one line, at most 12 words", () => {
    const threeTurns = {
      turnNumber: 3,
      messages: Array.from({ length: 6 }, (_, i) => ({ role: i % 2 === 0 ? ("user" as const) : ("assistant" as const), content: `m${i}` })),
      momentumHistory: [50, 52, 48, 55],
      replyMacs: [MAC, MAC, MAC],
    };
    const long = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen";
    session.setItem(
      IN_PROGRESS_KEY,
      JSON.stringify({ ...game(threeTurns), stanceReasons: ["  - Client  heard\n the value. ", { html: "<b>x</b>" }, long] })
    );
    const loaded = loadInProgress();
    expect(loaded?.stanceReasons).toEqual([
      "Client heard the value.",
      null,
      "one two three four five six seven eight nine ten eleven twelve\u2026",
    ]);
    // Markup or braces are never a reason
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...game(), stanceReasons: ["<script>x</script>"] }));
    expect(loadInProgress()?.stanceReasons).toEqual([null]);
  });

  it("keeps the game when the reasons list does not match the turns, with no reasons", () => {
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...game(), stanceReasons: ["a", "b"] }));
    expect(loadInProgress()).toMatchObject({ turnNumber: 1, stanceReasons: [null] });
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...game(), stanceReasons: "Named a number." }));
    expect(loadInProgress()).toMatchObject({ turnNumber: 1, stanceReasons: [null] });
  });

  it("does not upgrade a v2 snapshot that already claims a mode", () => {
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...game({ mode: "client", packId: "fee-objection" }), v: 2 }));
    expect(loadInProgress()).toBeNull();
  });

  it.each<[string, unknown]>([
    ["null", null],
    ["an array", []],
    ["a v1 snapshot (from before sealed sessions)", { ...game(), v: 1, strategyId: "hardball" }],
    ["an empty scenario", game({ scenario: "  " })],
    ["an unknown strategy choice", game({ strategyChoice: "nope" })],
    ["a Random game that names its strategy", { ...game(), strategyChoice: "random", strategyId: "hardball", v: 1 }],
    ["no session token", { ...game(), sessionToken: undefined }],
    ["a token in the wrong format", game({ sessionToken: "eyJzdHJhdGVneUlkIjoiaGFyZGJhbGwifQ" })],
    ["a missing reply MAC", game({ replyMacs: [] })],
    ["one MAC too many", game({ replyMacs: [MAC, MAC] })],
    ["a malformed MAC", game({ replyMacs: ["not-a-mac"] })],
    ["no saved time", { ...game(), savedAt: undefined }],
    ["a snapshot older than the session window", game({ savedAt: Date.now() - IN_PROGRESS_MAX_AGE_MS - 1000 })],
    ["a snapshot from the future", game({ savedAt: Date.now() + 10 * 60_000 })],
    ["a curveball on a turn not yet played", game({ curveballId: "budget-cut", curveballTurn: 3, difficulty: "hard" })],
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
    ["a v3 snapshot passed without upgrading", { ...game(), v: 3 }],
    ["no reasons list", { ...game(), stanceReasons: undefined }],
    ["a reasons list longer than the turns", game({ stanceReasons: ["a", "b"] })],
    ["a reason that is not text", { ...game(), stanceReasons: [42] }],
    ["an empty reason", game({ stanceReasons: [""] })],
  ])("rejects %s", (_label, value) => {
    expect(isValidInProgress(value)).toBe(false);
  });
});

describe("save / load / clear", () => {
  it("round-trips through sessionStorage only, keeping the token and MACs exactly", () => {
    const g = game();
    saveInProgress(g);
    expect(session.getItem(IN_PROGRESS_KEY)).not.toBeNull();
    expect(local.store.size).toBe(0);
    const loaded = loadInProgress();
    expect(loaded).toEqual(g);
    expect(loaded?.sessionToken).toBe(TOKEN);
    expect(loaded?.replyMacs).toEqual([MAC]);
  });

  it("drops an expired snapshot on read", () => {
    saveInProgress(game({ savedAt: Date.now() - IN_PROGRESS_MAX_AGE_MS - 1 }));
    expect(loadInProgress()).toBeNull();
    expect(session.getItem(IN_PROGRESS_KEY)).toBeNull();
  });

  it("never stores a strategy for a Random game", () => {
    saveInProgress(game());
    const raw = session.getItem(IN_PROGRESS_KEY) as string;
    expect(raw).not.toMatch(/hardball|collaborative|evasive|emotional/);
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
