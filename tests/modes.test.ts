import { describe, expect, it } from "vitest";
import { beforeEach, vi } from "vitest";
import {
  DEFAULT_MODE,
  DEFAULT_PREFS,
  MODES,
  MODE_LABELS,
  PREFS_KEY,
  historyModeOf,
  isMode,
  parsePrefs,
  readPrefs,
  serializePrefs,
  updatePrefs,
} from "@/lib/modes";

describe("modes", () => {
  it("has two modes, Client conversations first and default", () => {
    expect(MODES).toEqual(["client", "personal"]);
    expect(DEFAULT_MODE).toBe("client");
    expect(MODE_LABELS).toEqual({ client: "Client conversations", personal: "Personal" });
  });

  it.each([
    ["client", true],
    ["personal", true],
    ["Client", false],
    ["", false],
    [null, false],
    [1, false],
  ])("isMode(%j) is %s", (value, ok) => {
    expect(isMode(value)).toBe(ok);
  });
});

describe("parsePrefs", () => {
  it("defaults to Client conversations with Plan first off", () => {
    expect(DEFAULT_PREFS).toEqual({ planFirst: false, mode: "client", historyMode: null });
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("")).toEqual(DEFAULT_PREFS);
  });

  it("keeps an older Plan-first-only value and gives it the default mode", () => {
    expect(parsePrefs('{"planFirst":true}')).toEqual({ planFirst: true, mode: "client", historyMode: null });
  });

  it("reads a value from before History had its own switch: History follows the mode", () => {
    const prefs = parsePrefs('{"planFirst":false,"mode":"personal"}');
    expect(prefs).toEqual({ planFirst: false, mode: "personal", historyMode: null });
    expect(historyModeOf(prefs)).toBe("personal");
    // The screen passes the mode in play, which wins over the stored one when History has no choice
    expect(historyModeOf(prefs, "client")).toBe("client");
  });

  it("reads History's own choice", () => {
    const prefs = parsePrefs('{"planFirst":true,"mode":"client","historyMode":"personal"}');
    expect(prefs).toEqual({ planFirst: true, mode: "client", historyMode: "personal" });
    expect(historyModeOf(prefs)).toBe("personal");
    expect(historyModeOf(prefs, "client")).toBe("personal");
  });

  it.each([
    ["not json", "{nope"],
    ["an array", "[1,2]"],
    ["a string", '"personal"'],
    ["null", "null"],
  ])("falls back on %s", (_label, raw) => {
    expect(parsePrefs(raw)).toEqual(DEFAULT_PREFS);
  });

  it("falls back per field on wrong types", () => {
    expect(parsePrefs('{"planFirst":"yes","mode":"personal"}')).toEqual({ planFirst: false, mode: "personal", historyMode: null });
    expect(parsePrefs('{"planFirst":true,"mode":"admin"}')).toEqual({ planFirst: true, mode: "client", historyMode: null });
    expect(parsePrefs('{"planFirst":true,"mode":"personal","historyMode":"all"}')).toEqual({ planFirst: true, mode: "personal", historyMode: null });
    expect(parsePrefs('{"historyMode":"personal"}')).toEqual({ planFirst: false, mode: "client", historyMode: "personal" });
  });

  it("round-trips and writes only the known fields (historyMode only when set)", () => {
    const raw = serializePrefs({ planFirst: true, mode: "personal", historyMode: null });
    expect(JSON.parse(raw)).toEqual({ planFirst: true, mode: "personal" });
    expect(parsePrefs(raw)).toEqual({ planFirst: true, mode: "personal", historyMode: null });
    const withHistory = serializePrefs({ planFirst: false, mode: "client", historyMode: "personal" });
    expect(JSON.parse(withHistory)).toEqual({ planFirst: false, mode: "client", historyMode: "personal" });
    expect(parsePrefs(withHistory)).toEqual({ planFirst: false, mode: "client", historyMode: "personal" });
  });

  it("reads the voice note flag only when true; older values read as not shown", () => {
    expect(parsePrefs('{"planFirst":true,"mode":"client"}').voiceNoteSeen).toBeUndefined();
    expect(parsePrefs('{"voiceNoteSeen":"yes"}').voiceNoteSeen).toBeUndefined();
    expect(parsePrefs('{"voiceNoteSeen":false}').voiceNoteSeen).toBeUndefined();
    expect(parsePrefs('{"voiceNoteSeen":true}')).toEqual({ ...DEFAULT_PREFS, voiceNoteSeen: true });
    const raw = serializePrefs({ planFirst: false, mode: "client", historyMode: null, voiceNoteSeen: true });
    expect(JSON.parse(raw)).toEqual({ planFirst: false, mode: "client", voiceNoteSeen: true });
    expect(parsePrefs(raw).voiceNoteSeen).toBe(true);
    expect(JSON.parse(serializePrefs(DEFAULT_PREFS))).not.toHaveProperty("voiceNoteSeen");
  });
});

describe("readPrefs / updatePrefs", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
    });
  });

  it("merges a change and keeps the fields it does not name", () => {
    store.set(PREFS_KEY, JSON.stringify({ planFirst: true, mode: "personal" }));
    updatePrefs({ historyMode: "client" });
    expect(JSON.parse(store.get(PREFS_KEY)!)).toEqual({ planFirst: true, mode: "personal", historyMode: "client" });
    updatePrefs({ planFirst: false });
    expect(readPrefs()).toEqual({ planFirst: false, mode: "personal", historyMode: "client" });
    // Changing the mode on setup clears History's own choice
    updatePrefs({ mode: "client", historyMode: null });
    expect(JSON.parse(store.get(PREFS_KEY)!)).toEqual({ planFirst: false, mode: "client" });
    expect(historyModeOf(readPrefs())).toBe("client");
  });

  it("keeps the voice note flag through other changes", () => {
    updatePrefs({ voiceNoteSeen: true });
    updatePrefs({ mode: "personal", historyMode: null });
    updatePrefs({ planFirst: true });
    expect(JSON.parse(store.get(PREFS_KEY)!)).toEqual({ planFirst: true, mode: "personal", voiceNoteSeen: true });
  });

  it("falls back to the defaults when storage throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    });
    expect(readPrefs()).toEqual(DEFAULT_PREFS);
    expect(() => updatePrefs({ mode: "personal" })).not.toThrow();
  });
});
