import { describe, expect, it } from "vitest";
import { DEFAULT_MODE, DEFAULT_PREFS, MODES, MODE_LABELS, isMode, parsePrefs, serializePrefs } from "@/lib/modes";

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
    expect(DEFAULT_PREFS).toEqual({ planFirst: false, mode: "client" });
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("")).toEqual(DEFAULT_PREFS);
  });

  it("keeps an older Plan-first-only value and gives it the default mode", () => {
    expect(parsePrefs('{"planFirst":true}')).toEqual({ planFirst: true, mode: "client" });
  });

  it("reads both fields", () => {
    expect(parsePrefs('{"planFirst":false,"mode":"personal"}')).toEqual({ planFirst: false, mode: "personal" });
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
    expect(parsePrefs('{"planFirst":"yes","mode":"personal"}')).toEqual({ planFirst: false, mode: "personal" });
    expect(parsePrefs('{"planFirst":true,"mode":"admin"}')).toEqual({ planFirst: true, mode: "client" });
  });

  it("round-trips and writes only the two known fields", () => {
    const raw = serializePrefs({ planFirst: true, mode: "personal" });
    expect(JSON.parse(raw)).toEqual({ planFirst: true, mode: "personal" });
    expect(parsePrefs(raw)).toEqual({ planFirst: true, mode: "personal" });
  });
});
