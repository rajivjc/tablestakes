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
import { levelsOf, type ReplayOrigin } from "@/lib/replay";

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
  v: 7,
  savedAt: Date.now(),
  mode: "personal",
  packId: null,
  scenario: "You're asking for a raise.",
  isCustom: false,
  strategyChoice: "random",
  difficulty: "medium",
  prepPlan: null,
  opened: false,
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
  startedAt: null,
  replay: null,
  wrapUpTurn: null,
  ...over,
});

const OPENING = { role: "assistant" as const, content: "I'll get to the point: your proposal is more than double the other quote we have." };
const OPENING_MAC = "C".repeat(43);

/** A client pack's game: opened by the client, so the opening and its MAC come first. */
const packGame = (turns = 1, over: Partial<InProgressGame> = {}): InProgressGame =>
  game({
    mode: "client",
    packId: "fee-objection",
    opened: true,
    turnNumber: turns,
    messages: [
      OPENING,
      ...Array.from({ length: turns * 2 }, (_, i) => ({ role: i % 2 === 0 ? ("user" as const) : ("assistant" as const), content: `m${i}` })),
    ],
    momentumHistory: Array.from({ length: turns + 1 }, (_, i) => 50 + i),
    stanceReasons: Array.from({ length: turns }, () => null),
    replyMacs: [OPENING_MAC, ...Array.from({ length: turns }, () => MAC)],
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

  it("accepts client games: a pack (opened by the client), or a custom scenario", () => {
    expect(isValidInProgress(packGame())).toBe(true);
    expect(isValidInProgress(game({ mode: "client", packId: null, isCustom: true }))).toBe(true);
  });

  it("accepts an opened game from its opening on (0 turns) to the sixth turn", () => {
    for (let t = 0; t <= 6; t++) expect(isValidInProgress(packGame(t))).toBe(true);
    expect(isValidInProgress(packGame(4, { curveballId: "budget-cut", curveballTurn: 3, difficulty: "hard" }))).toBe(true);
  });

  it.each<[string, Partial<InProgressGame> | Record<string, unknown>]>([
    ["a pack game that is not opened", { opened: false }],
    ["an opened game that is not a pack's", { packId: null, isCustom: true }],
    ["an opened Personal game", { mode: "personal", packId: null }],
    ["a missing opened flag", { opened: undefined }],
    ["an opened flag that is not a boolean", { opened: "yes" }],
    ["no opening in front of the turns", { messages: packGame().messages.slice(1), replyMacs: [MAC] }],
    ["the opening's MAC missing", { replyMacs: [MAC] }],
    ["an extra MAC", { replyMacs: [OPENING_MAC, MAC, MAC] }],
    ["an empty opening", { messages: [{ role: "assistant", content: " " }, ...packGame().messages.slice(1)] }],
    ["two client lines in a row", { messages: [OPENING, OPENING, { role: "user", content: "x" }] }],
    ["a curveball before any turn", { turnNumber: 0, messages: [OPENING], momentumHistory: [50], stanceReasons: [], replyMacs: [OPENING_MAC], curveballId: "budget-cut", curveballTurn: 1 }],
  ])("rejects an opened game with %s", (_label, over) => {
    expect(isValidInProgress({ ...packGame(), ...over })).toBe(false);
  });

  it("round-trips an opened game at 0 turns (saved as soon as the opening arrives)", () => {
    const g = packGame(0);
    saveInProgress(g);
    expect(loadInProgress()).toEqual(g);
  });

  it.each<[string, Partial<InProgressGame> | Record<string, unknown>]>([
    ["an unknown mode", { mode: "game" }],
    ["a missing mode", { mode: undefined }],
    ["a pack in personal mode", { mode: "personal", packId: "fee-objection" }],
    ["an unknown pack", { mode: "client", packId: "nope" }],
    ["a pack marked custom", { mode: "client", packId: "fee-objection", isCustom: true }],
    ["a named strategy in client mode", { mode: "client", strategyChoice: "hardball", packId: null, isCustom: true }],
  ])("rejects a client/mode mismatch: %s", (_label, over) => {
    expect(isValidInProgress({ ...game(), ...over })).toBe(false);
  });

  it("reads a v2 snapshot (from before modes) as a Personal game with no reasons", () => {
    const rest: Record<string, unknown> = { ...game() };
    delete rest.mode;
    delete rest.packId;
    delete rest.stanceReasons;
    delete rest.opened;
    delete rest.startedAt;
    delete rest.replay;
    delete rest.wrapUpTurn;
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...rest, v: 2 }));
    expect(loadInProgress()).toMatchObject({ v: 7, wrapUpTurn: null, mode: "personal", packId: null, opened: false, scenario: "You're asking for a raise.", stanceReasons: [null] });
  });

  it("reads a v3 snapshot (from before reasons were kept) with no reasons", () => {
    const rest: Record<string, unknown> = { ...game({ mode: "client", packId: null, isCustom: true }) };
    delete rest.stanceReasons;
    delete rest.opened;
    delete rest.startedAt;
    delete rest.replay;
    delete rest.wrapUpTurn;
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...rest, v: 3 }));
    const loaded = loadInProgress();
    expect(loaded).toMatchObject({ v: 7, wrapUpTurn: null, mode: "client", packId: null, opened: false, stanceReasons: [null] });
    expect(loaded?.messages).toEqual(game().messages);
  });

  it("reads a v4 snapshot (from before the client opened packs) as not opened", () => {
    for (const over of [{}, { mode: "client" as const, packId: null, isCustom: true }]) {
      const rest: Record<string, unknown> = { ...game(over) };
      delete rest.opened;
      delete rest.startedAt;
      delete rest.replay;
      delete rest.wrapUpTurn;
      session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...rest, v: 4 }));
      const loaded = loadInProgress();
      expect(loaded).toMatchObject({ v: 7, wrapUpTurn: null, opened: false, turnNumber: 1, stanceReasons: ["Raise asked before any case was made."] });
      expect(loaded?.messages).toEqual(game().messages);
      expect(loaded?.replyMacs).toEqual([MAC]);
    }
  });

  it("discards a v3 or v4 client-pack snapshot: its session has no opening, so it cannot continue", () => {
    for (const v of [3, 4]) {
      const rest: Record<string, unknown> = { ...game({ mode: "client", packId: "fee-objection" }) };
      delete rest.opened;
      delete rest.startedAt;
      delete rest.replay;
      if (v === 3) delete rest.stanceReasons;
      session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...rest, v }));
      expect(loadInProgress()).toBeNull();
      expect(session.getItem(IN_PROGRESS_KEY)).toBeNull();
    }
  });

  it("does not upgrade a v4 snapshot that already claims an opening", () => {
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...game(), v: 4 }));
    expect(loadInProgress()).toBeNull();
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
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...game({ mode: "client", packId: null, isCustom: true }), v: 2 }));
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
    ["turn 0 (only an opened game is saved before its first turn)", game({ turnNumber: 0, messages: [], momentumHistory: [50], stanceReasons: [], replyMacs: [] })],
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

describe("v6: the session's start and a replay in progress", () => {
  const origin = (over: Partial<ReplayOrigin> = {}): ReplayOrigin => ({
    of: "orig-1",
    fromTurn: 2,
    beforeLine: "I want 20% more.",
    beforeLevels: levelsOf([{ id: "positions", level: 1 }]),
    strategyId: "hardball",
    ...over,
  });

  it("saves and resumes a replay with its origin and start time", () => {
    const g = game({ startedAt: Date.now() - 60_000, replay: origin() });
    saveInProgress(g);
    expect(loadInProgress()).toEqual(g);
  });

  it("resumes a pack replay from turn 1 at 0 turns (the opening only)", () => {
    const g = packGame(0, { replay: origin({ fromTurn: 1, strategyId: null }) });
    saveInProgress(g);
    expect(loadInProgress()).toEqual(g);
  });

  it("reads a v5 snapshot with no start time and no replay", () => {
    const g = game();
    const rest: Record<string, unknown> = { ...g };
    delete rest.startedAt;
    delete rest.replay;
    delete rest.wrapUpTurn;
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...rest, v: 5 }));
    expect(loadInProgress()).toEqual(g);
  });

  it("does not upgrade a v5 snapshot that already claims v6 fields", () => {
    const rest: Record<string, unknown> = { ...game() };
    delete rest.wrapUpTurn;
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...rest, v: 5 }));
    expect(loadInProgress()).toBeNull();
  });

  it("discards a snapshot whose session is over 24 hours old, or starts in the future", () => {
    expect(isValidInProgress(game({ startedAt: Date.now() - IN_PROGRESS_MAX_AGE_MS - 1000 }))).toBe(false);
    expect(isValidInProgress(game({ startedAt: Date.now() + 5 * 60_000 }))).toBe(false);
    expect(isValidInProgress({ ...game(), startedAt: "yesterday" })).toBe(false);
    expect(isValidInProgress({ ...game(), startedAt: undefined })).toBe(false);
  });

  it.each([
    ["turn 1 of a game the user opened", { fromTurn: 1 }],
    ["a strategy on a client game", { strategyId: "hardball" }],
    ["fewer turns than the replay keeps", { fromTurn: 3 }],
    ["an unknown strategy", { strategyId: "nope" }],
    ["levels missing", { beforeLevels: [] }],
  ])("refuses a replay with %s", (label, over) => {
    // A game with 1 completed turn; the client case uses a custom client game
    const base = label === "a strategy on a client game" ? { mode: "client" as const, isCustom: true } : {};
    const g = game({ ...base, replay: origin(over as Partial<ReplayOrigin>) });
    expect(isValidInProgress(g)).toBe(false);
    session.setItem(IN_PROGRESS_KEY, JSON.stringify(g));
    expect(loadInProgress()).toBeNull();
  });

  it("refuses a replay without its strategy field, and a replay that is not an object", () => {
    const partial: Record<string, unknown> = { ...origin() };
    delete partial.strategyId;
    expect(isValidInProgress({ ...game(), replay: partial })).toBe(false);
    expect(isValidInProgress({ ...game(), replay: "yes" })).toBe(false);
    expect(isValidInProgress({ ...game(), replay: undefined })).toBe(false);
  });
});

describe("v7: the turn a Client conversation was wrapped up on", () => {
  it("saves and resumes a pack game wrapped up on turn 4 or 5, at that turn", () => {
    for (const turn of [4, 5]) {
      const g = packGame(turn, { wrapUpTurn: turn });
      expect(isValidInProgress(g)).toBe(true);
      saveInProgress(g);
      expect(loadInProgress()).toEqual(g);
    }
  });

  it("saves a custom client scenario wrapped up on turn 4", () => {
    const turns = 4;
    const g = game({
      mode: "client",
      isCustom: true,
      turnNumber: turns,
      messages: Array.from({ length: turns * 2 }, (_, i) => ({ role: i % 2 === 0 ? ("user" as const) : ("assistant" as const), content: `m${i}` })),
      momentumHistory: Array.from({ length: turns + 1 }, () => 50),
      stanceReasons: Array.from({ length: turns }, () => null),
      replyMacs: Array.from({ length: turns }, () => MAC),
      wrapUpTurn: 4,
    });
    expect(isValidInProgress(g)).toBe(true);
  });

  it.each([
    ["a Personal game", () => game({ wrapUpTurn: 1 })],
    ["turn 3 (before wrapping up is offered)", () => packGame(3, { wrapUpTurn: 3 })],
    ["turn 6 (the last turn is not a wrap-up)", () => packGame(6, { wrapUpTurn: 6 })],
    ["a wrap-up turn other than the last completed one", () => packGame(4, { wrapUpTurn: 5 })],
    ["a wrap-up turn before the last completed one", () => packGame(5, { wrapUpTurn: 4 })],
    ["a string", () => ({ ...packGame(4), wrapUpTurn: "4" })],
    ["a missing field", () => {
      const rest: Record<string, unknown> = { ...packGame(4) };
      delete rest.wrapUpTurn;
      return rest;
    }],
  ])("refuses %s", (_label, make) => {
    const g = make();
    expect(isValidInProgress(g)).toBe(false);
    session.setItem(IN_PROGRESS_KEY, JSON.stringify(g));
    expect(loadInProgress()).toBeNull();
  });

  it("reads a v6 snapshot as not wrapped up, and refuses a v6 that already claims the field", () => {
    const g = packGame(4);
    const rest: Record<string, unknown> = { ...g };
    delete rest.wrapUpTurn;
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...rest, v: 6 }));
    expect(loadInProgress()).toEqual({ ...g, wrapUpTurn: null });
    session.setItem(IN_PROGRESS_KEY, JSON.stringify({ ...g, v: 6, wrapUpTurn: 4 }));
    expect(loadInProgress()).toBeNull();
  });
});
