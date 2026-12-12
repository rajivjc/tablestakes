import { describe, expect, it } from "vitest";
import {
  DRILL_COMPETENCY,
  KNOWN_RUBRIC_VERSIONS,
  isKnownRubricVersion,
  COMPETENCIES,
  COMPETENCY_IDS,
  COMPETENCY_WEIGHTS,
  MIN_OBSERVED_FOR_SCORE,
  RUBRIC_VERSION,
  coverageLabel,
  isCompetencyId,
  overallFromLevels,
} from "@/lib/rubric";
import { ANCHOR_LEVELS, RUBRIC_ANCHORS, rubricPromptBlock } from "@/lib/server/rubric";

const levels = (...ls: number[]) => COMPETENCY_IDS.map((id, i) => ({ id, level: ls[i] ?? 0 }));

describe("rubric", () => {
  it("has six competencies in a fixed order, version 2, and reads v1 and v2", () => {
    expect(RUBRIC_VERSION).toBe(2);
    expect(KNOWN_RUBRIC_VERSIONS).toEqual([1, 2]);
    expect(isKnownRubricVersion(1)).toBe(true);
    expect(isKnownRubricVersion(2)).toBe(true);
    for (const v of [0, 3, "2", null, undefined, 1.5]) expect(isKnownRubricVersion(v)).toBe(false);
    expect(COMPETENCY_IDS).toEqual(["discovery", "listening", "value", "objections", "positions", "closing"]);
    expect(COMPETENCIES.map((c) => c.label)).toEqual([
      "Discovery and questioning",
      "Listening and acknowledging",
      "Value framing",
      "Handling objections",
      "Positions and concessions",
      "Closing and next steps",
    ]);
  });

  it("weights every competency equally", () => {
    expect(Object.values(COMPETENCY_WEIGHTS)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(Object.keys(COMPETENCY_WEIGHTS).sort()).toEqual([...COMPETENCY_IDS].sort());
  });

  it("maps every competency to the client drill type that practises it", () => {
    expect(Object.fromEntries(COMPETENCIES.map((c) => [c.id, c.drill]))).toEqual({
      discovery: "discovery",
      listening: "listening",
      value: "reframing",
      objections: "countering",
      positions: "anchoring",
      closing: "closing",
    });
  });

  it("grades each client drill type against one competency, consistent with the recommendation map", () => {
    expect(DRILL_COMPETENCY).toEqual({
      discovery: "discovery",
      listening: "listening",
      reframing: "value",
      countering: "objections",
      anchoring: "positions",
      "walking-away": "positions",
      closing: "closing",
    });
    // The drill recommended for a competency is graded against that competency
    for (const c of COMPETENCIES) expect(DRILL_COMPETENCY[c.drill]).toBe(c.id);
  });

  it("has server-side anchors for every competency and level", () => {
    for (const id of COMPETENCY_IDS) {
      const a = RUBRIC_ANCHORS[id];
      expect([a.observable, a.weak, a.competent, a.strong].every((t) => t.length > 10), id).toBe(true);
    }
    const block = rubricPromptBlock();
    for (const c of COMPETENCIES) expect(block).toContain(`${c.id} — ${c.label}`);
    expect(block).toMatch(/if \.\.\. then/);
  });

  it("v2: every competency has a level-1 line and every level a counts and a does-not-count example", () => {
    const block = rubricPromptBlock();
    for (const id of COMPETENCY_IDS) {
      const a = RUBRIC_ANCHORS[id];
      expect(a.level1Needs, id).toMatch(/^Level 1 needs /);
      expect(a.level1Needs, id).toMatch(/rate (?:\w+ )?0|never 0/);
      expect(block).toContain(a.level1Needs);
      for (const level of ANCHOR_LEVELS) {
        const ex = a.examples[level];
        expect(ex.counts.length, `${id} ${level} counts`).toBeGreaterThanOrEqual(1);
        expect(ex.doesNotCount.length, `${id} ${level} does not count`).toBeGreaterThanOrEqual(1);
        for (const e of [...ex.counts, ...ex.doesNotCount]) {
          expect(e.trim().length, `${id} ${level}`).toBeGreaterThan(10);
          expect(block).toContain(e);
        }
      }
    }
    // Six competencies × three levels, each with at least one example of each kind
    expect(block.match(/^    Counts: /gm)?.length).toBeGreaterThanOrEqual(18);
    expect(block.match(/^    Does not count: /gm)?.length).toBeGreaterThanOrEqual(18);
  });

  it("v2 positions anchors: weak is an untraded or repeated move, competent a reasoned and traded position, strong adds an alternative", () => {
    const p = RUBRIC_ANCHORS.positions;
    expect(p.weak).toMatch(/concession without getting anything back/);
    expect(p.weak).toMatch(/moves more than once in a row without a reason/);
    expect(p.competent).toMatch(/specific position with a reason/);
    expect(p.competent).toMatch(/concession is traded/);
    expect(p.strong).toMatch(/credible alternative or a clean walk-away/);
    expect(p.strong).toMatch(/concessions shrink and each is conditional/);
    expect(p.level1Needs).toMatch(/Accepting their number without a counter is level 1/);
  });

  it("v2 examples do not reuse the player's lines from the eval fixtures", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = "tests/eval/fixtures";
    const userLines = readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .flatMap((f) => (JSON.parse(readFileSync(`${dir}/${f}`, "utf8")).messages as { role: string; content: string }[]))
      .filter((m) => m.role === "user")
      .map((m) => m.content.toLowerCase());
    for (const id of COMPETENCY_IDS) {
      for (const level of ANCHOR_LEVELS) {
        const ex = RUBRIC_ANCHORS[id].examples[level];
        for (const e of [...ex.counts, ...ex.doesNotCount]) {
          // Every quoted phrase in an example is absent from every fixture message
          for (const quoted of e.match(/"([^"]{16,})"/g) ?? []) {
            const phrase = quoted.slice(1, -1).toLowerCase();
            expect(userLines.some((l) => l.includes(phrase)), `${id} ${level}: ${phrase}`).toBe(false);
          }
        }
      }
    }
  });

  it("recognises ids", () => {
    expect(isCompetencyId("positions")).toBe(true);
    expect(isCompetencyId("rapport")).toBe(false);
    expect(isCompetencyId(3)).toBe(false);
  });
});

describe("overallFromLevels", () => {
  it("is round(mean of observed levels / 3 × 100)", () => {
    expect(overallFromLevels(levels(3, 3, 3, 3, 3, 3))).toEqual({ score: 100, observed: 6, total: 6 });
    expect(overallFromLevels(levels(1, 1, 1, 1, 1, 1)).score).toBe(33);
    expect(overallFromLevels(levels(2, 2, 2, 2, 2, 2)).score).toBe(67);
    expect(overallFromLevels(levels(2, 3, 3, 2, 3, 3)).score).toBe(89);
    expect(overallFromLevels(levels(1, 2, 0, 0, 0, 0)).score).toBe(50);
  });

  it("leaves not-observed competencies out of the mean", () => {
    // 3 and 3 observed, four not observed: 100, not 33
    expect(overallFromLevels(levels(3, 3, 0, 0, 0, 0))).toEqual({ score: 100, observed: 2, total: 6 });
  });

  it("gives no score with fewer than 2 observed", () => {
    expect(MIN_OBSERVED_FOR_SCORE).toBe(2);
    expect(overallFromLevels(levels(3, 0, 0, 0, 0, 0))).toEqual({ score: null, observed: 1, total: 6 });
    expect(overallFromLevels(levels())).toEqual({ score: null, observed: 0, total: 6 });
    expect(overallFromLevels([])).toEqual({ score: null, observed: 0, total: 6 });
  });

  it("ignores unknown ids, duplicate ids and out-of-range or fractional levels", () => {
    expect(
      overallFromLevels([
        { id: "discovery", level: 3 },
        { id: "discovery", level: 1 },
        { id: "rapport", level: 1 },
        { id: "value", level: 4 },
        { id: "closing", level: 1.5 },
        { id: "positions", level: 1 },
      ])
    ).toEqual({ score: 67, observed: 2, total: 6 });
  });

  it("labels coverage", () => {
    expect(coverageLabel({ observed: 4, total: 6 })).toBe("4 of 6 observed");
  });
});
