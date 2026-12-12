import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CURVEBALLS, getCurveballTurn, getRandomCurveball } from "@/lib/curveballs";
import { DIFFICULTIES, getDifficultyById } from "@/lib/difficulty";
import { DRILL_SCENARIOS, DRILL_TYPES, getRandomDrillScenario, type DrillType } from "@/lib/drillScenarios";
import { SCENARIOS } from "@/lib/scenarios";
import { validateInput } from "@/lib/security";
import { STRATEGIES, getRandomStrategy, getStrategyById } from "@/lib/strategies";
import { SERVER_CURVEBALLS, getServerCurveballById } from "@/lib/server/curveballs";
import { getServerDifficultyById } from "@/lib/server/difficulty";
import { getServerDrillScenarioById } from "@/lib/server/drillGrading";
import { getServerStrategyById } from "@/lib/server/strategies";

const ROOT = path.resolve(__dirname, "..");

afterEach(() => {
  vi.restoreAllMocks();
});

function unique<T>(values: T[]): boolean {
  return new Set(values).size === values.length;
}

describe("drill scenarios", () => {
  const types: DrillType[] = ["anchoring", "countering", "walking-away", "reframing"];

  it("defines the 4 drill types once each", () => {
    expect(DRILL_TYPES.map((t) => t.type)).toEqual(types);
  });

  it("has 16 scenarios with unique ids", () => {
    expect(DRILL_SCENARIOS).toHaveLength(16);
    expect(unique(DRILL_SCENARIOS.map((s) => s.id))).toBe(true);
  });

  it.each(types)("has exactly 4 %s scenarios", (type) => {
    expect(DRILL_SCENARIOS.filter((s) => s.type === type)).toHaveLength(4);
  });

  it("prefixes each id with its type", () => {
    for (const s of DRILL_SCENARIOS) expect(s.id.startsWith(`${s.type}-`)).toBe(true);
  });

  it("fills every text field and has 3 grading criteria per scenario", () => {
    for (const s of DRILL_SCENARIOS) {
      expect(s.title.trim()).not.toBe("");
      expect(s.context.trim()).not.toBe("");
      expect(s.opponentStatement.trim()).not.toBe("");
      expect(getServerDrillScenarioById(s.id)?.gradingFocus).toHaveLength(3);
    }
  });

  it("gives a BATNA to walking-away scenarios only", () => {
    for (const s of DRILL_SCENARIOS) {
      if (s.type === "walking-away") expect(s.batna?.trim()).toBeTruthy();
      else expect(s.batna).toBeUndefined();
    }
  });

  it("returns a scenario of the requested type", () => {
    for (const type of types) expect(getRandomDrillScenario(type).type).toBe(type);
  });

  it("never returns the excluded scenario", () => {
    for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
      vi.spyOn(Math, "random").mockReturnValue(r);
      expect(getRandomDrillScenario("countering", "countering-1").id).not.toBe("countering-1");
      expect(getRandomDrillScenario("countering", "countering-4").id).not.toBe("countering-4");
    }
  });

  it("ignores an exclude id that does not belong to the type", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    expect(getRandomDrillScenario("reframing", "anchoring-1").id).toBe("reframing-1");
  });

  it("can be looked up by id, and an unknown id finds nothing", () => {
    expect(DRILL_SCENARIOS.find((s) => s.id === "walking-away-2")?.title).toBe("Bad Real Estate Deal");
    expect(DRILL_SCENARIOS.find((s) => s.id === "anchoring-9")).toBeUndefined();
  });
});

describe("curveballs", () => {
  it("has 6 curveballs with unique ids and labels", () => {
    expect(CURVEBALLS).toHaveLength(6);
    expect(unique(CURVEBALLS.map((c) => c.id))).toBe(true);
    expect(unique(CURVEBALLS.map((c) => c.label))).toBe(true);
  });

  it("has unique, non-empty prompt instructions", () => {
    expect(SERVER_CURVEBALLS.map((c) => c.id)).toEqual(CURVEBALLS.map((c) => c.id));
    expect(unique(SERVER_CURVEBALLS.map((c) => c.promptInstruction))).toBe(true);
    for (const c of SERVER_CURVEBALLS) expect(c.promptInstruction.startsWith("CURVEBALL: ")).toBe(true);
  });

  it("picks curveball turn 3 or 4 only", () => {
    vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.4999).mockReturnValueOnce(0.5).mockReturnValueOnce(0.9999);
    expect([getCurveballTurn(), getCurveballTurn(), getCurveballTurn(), getCurveballTurn()]).toEqual([3, 3, 4, 4]);
  });

  it("returns 3 or 4 across many random draws", () => {
    for (let i = 0; i < 200; i++) expect([3, 4]).toContain(getCurveballTurn());
  });

  it("picks a random curveball from the list", () => {
    vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.9999);
    expect(getRandomCurveball()).toBe(CURVEBALLS[0]);
    expect(getRandomCurveball()).toBe(CURVEBALLS[5]);
  });
});

describe("strategies", () => {
  it("has the 4 strategies with unique ids", () => {
    expect(STRATEGIES.map((s) => s.id)).toEqual(["hardball", "collaborative", "evasive", "emotional"]);
  });

  it("fills label, description and prompt fragment for each", () => {
    for (const s of STRATEGIES) {
      expect(s.label.trim()).not.toBe("");
      expect(s.description.trim()).not.toBe("");
      expect(getServerStrategyById(s.id)?.promptFragment.trim()).not.toBe("");
    }
  });

  it("looks strategies up by id", () => {
    for (const s of STRATEGIES) expect(getStrategyById(s.id)).toBe(s);
  });

  it("returns undefined for an unknown or differently-cased id", () => {
    expect(getStrategyById("random")).toBeUndefined();
    expect(getStrategyById("")).toBeUndefined();
    expect(getStrategyById("Hardball")).toBeUndefined();
  });

  it("picks a random strategy from the list", () => {
    vi.spyOn(Math, "random").mockReturnValueOnce(0).mockReturnValueOnce(0.9999);
    expect(getRandomStrategy()).toBe(STRATEGIES[0]);
    expect(getRandomStrategy()).toBe(STRATEGIES[3]);
  });
});

describe("difficulties", () => {
  it("has easy, medium and hard", () => {
    expect(DIFFICULTIES.map((d) => d.id)).toEqual(["easy", "medium", "hard"]);
  });

  it("gives medium no prompt modifier and the others a non-empty one", () => {
    expect(getServerDifficultyById("medium")?.promptModifier).toBe("");
    expect(getServerDifficultyById("easy")?.promptModifier).not.toBe("");
    expect(getServerDifficultyById("hard")?.promptModifier).not.toBe("");
  });

  it("looks difficulties up by id and returns undefined for an unknown id", () => {
    expect(getDifficultyById("hard")?.label).toBe("Hard");
    expect(getDifficultyById("extreme")).toBeUndefined();
    expect(getDifficultyById("")).toBeUndefined();
  });
});

describe("server-only prompt data", () => {
  it("resolves every public id and nothing else", () => {
    for (const s of STRATEGIES) expect(getServerStrategyById(s.id)).toMatchObject(s);
    for (const d of DIFFICULTIES) expect(getServerDifficultyById(d.id)).toMatchObject(d);
    for (const c of CURVEBALLS) expect(getServerCurveballById(c.id)).toMatchObject(c);
    for (const s of DRILL_SCENARIOS) expect(getServerDrillScenarioById(s.id)).toMatchObject(s);
    for (const bad of ["nope", "", "__proto__", "constructor", "toString", 1, null, undefined, {}]) {
      expect(getServerStrategyById(bad)).toBeUndefined();
      expect(getServerDifficultyById(bad)).toBeUndefined();
      expect(getServerCurveballById(bad)).toBeUndefined();
      expect(getServerDrillScenarioById(bad)).toBeUndefined();
    }
  });

  it("keeps prompt material out of the client-importable modules", () => {
    for (const s of STRATEGIES) expect(s).not.toHaveProperty("promptFragment");
    for (const d of DIFFICULTIES) expect(d).not.toHaveProperty("promptModifier");
    for (const c of CURVEBALLS) expect(c).not.toHaveProperty("promptInstruction");
    for (const s of DRILL_SCENARIOS) expect(s).not.toHaveProperty("gradingFocus");
  });

  it("is never imported by client code", () => {
    const files = [
      path.join(ROOT, "app/page.tsx"),
      ...fs.readdirSync(path.join(ROOT, "components")).map((f) => path.join(ROOT, "components", f)),
    ];
    for (const file of files) {
      expect(fs.readFileSync(file, "utf8"), file).not.toMatch(/lib\/server\//);
    }
  });
});

describe("preset scenarios", () => {
  it("has 3 scenarios with unique ids", () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual(["salary", "vendor", "client"]);
  });

  it("has briefings that pass the API's input validation", () => {
    // The client sends the briefing text as `scenario`, which the route validates.
    for (const s of SCENARIOS) expect(validateInput(s.briefing)).toEqual({ valid: true });
  });
});
