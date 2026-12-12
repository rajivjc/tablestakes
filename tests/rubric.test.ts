import { describe, expect, it } from "vitest";
import {
  DRILL_COMPETENCY,
  COMPETENCIES,
  COMPETENCY_IDS,
  COMPETENCY_WEIGHTS,
  MIN_OBSERVED_FOR_SCORE,
  RUBRIC_VERSION,
  coverageLabel,
  isCompetencyId,
  overallFromLevels,
} from "@/lib/rubric";
import { RUBRIC_ANCHORS, rubricPromptBlock } from "@/lib/server/rubric";

const levels = (...ls: number[]) => COMPETENCY_IDS.map((id, i) => ({ id, level: ls[i] ?? 0 }));

describe("rubric v1", () => {
  it("has six competencies in a fixed order, version 1", () => {
    expect(RUBRIC_VERSION).toBe(1);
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

  it("weights every competency equally in v1", () => {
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
