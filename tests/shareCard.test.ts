import { describe, expect, it } from "vitest";
import { buildCardUrl, cardLabels, parseCardParams, CARD_MAX_VALUE_LENGTH } from "@/lib/shareCard";

const VALID = "s=74&st=hardball&d=hard&sc=salary&m=52,58,61,55,63,74&cb=1&g=1";
const parse = (qs: string) => parseCardParams(new URLSearchParams(qs));
const swap = (key: string, value: string | null) => {
  const p = new URLSearchParams(VALID);
  if (value === null) p.delete(key);
  else p.set(key, value);
  return p.toString();
};

describe("parseCardParams", () => {
  it("parses the valid example", () => {
    expect(parse(VALID)).toEqual({
      ok: true,
      data: {
        score: 74,
        strategyId: "hardball",
        difficulty: "hard",
        scenarioId: "salary",
        momentum: [52, 58, 61, 55, 63, 74],
        curveball: true,
        readStrategy: true,
      },
    });
  });

  it("treats g as optional", () => {
    const r = parse(swap("g", null));
    expect(r.ok && r.data.readStrategy).toBeUndefined();
    const r0 = parse(swap("g", "0"));
    expect(r0.ok && r0.data.readStrategy).toBe(false);
  });

  it("accepts every strategy, difficulty and scenario id, and the score edges", () => {
    for (const st of ["hardball", "collaborative", "evasive", "emotional"]) expect(parse(swap("st", st)).ok).toBe(true);
    for (const d of ["easy", "medium", "hard"]) expect(parse(swap("d", d)).ok).toBe(true);
    for (const sc of ["salary", "vendor", "client", "custom"]) expect(parse(swap("sc", sc)).ok).toBe(true);
    for (const s of ["0", "9", "10", "99", "100"]) expect(parse(swap("s", s)).ok).toBe(true);
    expect(parse(swap("m", "0,100,0,100,0,100")).ok).toBe(true);
  });

  it("ignores unknown extra parameters", () => {
    expect(parse(`${VALID}&t=hello&utm_source=x`)).toEqual(parse(VALID));
  });

  it.each([
    ["s", "074"],
    ["s", "7.0"],
    ["s", "+5"],
    ["s", "1e1"],
    ["s", "-1"],
    ["s", "101"],
    ["s", "150"],
    ["s", " 74"],
    ["s", "74 "],
    ["s", "0x4a"],
    ["s", ""],
    ["s", "seventy"],
    ["st", "evil"],
    ["st", "Hardball"],
    ["st", "random"],
    ["d", "expert"],
    ["d", "HARD"],
    ["sc", "My boss owes me money"],
    ["sc", "Salary"],
    ["m", "52,58,61,55,63"],
    ["m", "52,58,61,55,63,74,80"],
    ["m", "52,58,61,55,63,074"],
    ["m", "52,58,61,55,63,101"],
    ["m", "52,58,61,55,63,"],
    ["m", "52, 58,61,55,63,74"],
    ["m", "52;58;61;55;63;74"],
    ["cb", "2"],
    ["cb", "true"],
    ["cb", ""],
    ["g", "yes"],
    ["g", "01"],
  ])("rejects %s=%j", (key, value) => {
    expect(parse(swap(key, value))).toEqual({ ok: false });
  });

  it.each(["s", "st", "d", "sc", "m", "cb"])("rejects a missing %s", (key) => {
    expect(parse(swap(key, null)).ok).toBe(false);
  });

  it("rejects duplicate keys, including an optional one", () => {
    expect(parse(`${VALID}&s=74`).ok).toBe(false);
    expect(parse(`${VALID}&g=1`).ok).toBe(false);
    expect(parse(`${swap("g", null)}&g=1&g=0`).ok).toBe(false);
  });

  it("rejects over-long values before parsing them", () => {
    expect(parse(swap("st", "h".repeat(CARD_MAX_VALUE_LENGTH + 1))).ok).toBe(false);
    expect(parse(swap("m", "100,100,100,100,100,100" + " ".repeat(20))).ok).toBe(false);
  });

  it("rejects an empty query", () => {
    expect(parse("").ok).toBe(false);
  });
});

describe("cardLabels", () => {
  it("resolves ids to fixed labels and never uses scenario text", () => {
    const r = parse(VALID);
    expect(r.ok && cardLabels(r.data)).toEqual({ strategy: "Hardball", difficulty: "Hard", scenario: "Salary Negotiation" });
    const c = parse(swap("sc", "custom"));
    expect(c.ok && cardLabels(c.data).scenario).toBe("Custom scenario");
  });
});

describe("buildCardUrl", () => {
  const session = {
    score: 74,
    strategy: { id: "hardball", name: "Hardball" },
    difficulty: "hard",
    scenario: { title: "Salary Negotiation", description: "You're a senior engineer...", isCustom: false },
    momentum: [52, 58, 61, 55, 63, 74],
    curveballLabel: "Budget freeze",
    strategyGuess: { guessedId: "hardball", correct: true },
  };

  it("builds the canonical URL for a stored session", () => {
    expect(buildCardUrl(session)).toBe(`/card?${VALID}`);
  });

  it("round-trips through parseCardParams", () => {
    const url = buildCardUrl(session) as string;
    const back = parseCardParams(new URLSearchParams(url.split("?")[1]));
    expect(back).toEqual(parse(VALID));
  });

  it("round-trips every combination of ids and flags", () => {
    for (const st of ["hardball", "collaborative", "evasive", "emotional"]) {
      for (const d of ["easy", "medium", "hard"]) {
        for (const [title, isCustom, sc] of [["Vendor Pricing", false, "vendor"], ["Whatever", true, "custom"]] as const) {
          for (const guess of [undefined, { correct: false }, { correct: true }]) {
            const url = buildCardUrl({ ...session, strategy: { id: st }, difficulty: d, scenario: { title, isCustom }, curveballLabel: undefined, strategyGuess: guess });
            const r = parseCardParams(new URLSearchParams((url as string).split("?")[1]));
            expect(r.ok).toBe(true);
            if (r.ok) {
              expect(r.data).toMatchObject({ strategyId: st, difficulty: d, scenarioId: sc, curveball: false });
              expect(r.data.readStrategy).toBe(guess?.correct);
            }
          }
        }
      }
    }
  });

  it("never puts scenario text in the URL", () => {
    const custom = buildCardUrl({ ...session, scenario: { title: "Custom Scenario", description: "Secret deal with ACME", isCustom: true } }) as string;
    expect(custom).toContain("sc=custom");
    expect(custom).not.toMatch(/ACME|Secret|Custom/);
    // A title that is not a preset label also becomes custom
    expect(buildCardUrl({ ...session, scenario: { title: "Renegotiate my lease", isCustom: false } })).toContain("sc=custom");
  });

  it("uses the last six momentum values and rounds them", () => {
    expect(buildCardUrl({ ...session, momentum: [50, 52, 58, 61, 55, 63, 74] })).toBe(`/card?${VALID}`);
    expect(buildCardUrl({ ...session, momentum: [52.4, 58, 61, 55, 63, 73.6] })).toBe(`/card?${VALID}`);
  });

  it("omits g when there was no guess and sets cb from the curveball label", () => {
    const url = buildCardUrl({ ...session, curveballLabel: undefined, strategyGuess: undefined }) as string;
    expect(url).toContain("cb=0");
    expect(url).not.toContain("g=");
  });

  it.each([
    ["no session", null],
    ["score out of range", { ...session, score: 140 }],
    ["score not a number", { ...session, score: "74" }],
    ["unknown strategy", { ...session, strategy: { id: "random" } }],
    ["missing strategy", { ...session, strategy: null }],
    ["missing difficulty", { ...session, difficulty: undefined }],
    ["unknown difficulty", { ...session, difficulty: "expert" }],
    ["too few momentum values", { ...session, momentum: [50, 60, 70] }],
    ["momentum out of range", { ...session, momentum: [52, 58, 61, 55, 63, 140] }],
    ["momentum not numbers", { ...session, momentum: [52, 58, 61, 55, 63, "x"] }],
    ["momentum missing", { ...session, momentum: undefined }],
  ])("returns null for %s", (_label, input) => {
    expect(buildCardUrl(input as never)).toBeNull();
  });
});
