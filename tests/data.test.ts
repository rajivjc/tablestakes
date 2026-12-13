import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CURVEBALLS } from "@/lib/curveballs";
import { DIFFICULTIES, getDifficultyById } from "@/lib/difficulty";
import {
  ALL_DRILL_TYPES,
  CLIENT_DRILL_TYPES,
  DRILL_SCENARIOS,
  DRILL_TYPES,
  PERSONAL_DRILL_TYPES,
  drillScenariosFor,
  drillTypesFor,
  getDrillScenarioById,
  getRandomDrillScenario,
  type DrillType,
} from "@/lib/drillScenarios";
import { SCENARIOS } from "@/lib/scenarios";
import { validateInput } from "@/lib/security";
import { STRATEGIES, getStrategyById } from "@/lib/strategies";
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
  const clientTypes: DrillType[] = ["discovery", "listening", "reframing", "countering", "anchoring", "walking-away", "closing"];
  const personal = DRILL_SCENARIOS.filter((s) => s.mode === "personal");
  const client = DRILL_SCENARIOS.filter((s) => s.mode === "client");

  it("defines the 7 drill types once each, the original 4 first", () => {
    expect(DRILL_TYPES.map((t) => t.type)).toEqual([...types, "discovery", "listening", "closing"]);
    expect(ALL_DRILL_TYPES).toEqual(DRILL_TYPES.map((t) => t.type));
    expect(PERSONAL_DRILL_TYPES).toEqual(types);
    expect(CLIENT_DRILL_TYPES).toEqual(clientTypes);
    expect(drillTypesFor("personal")).toEqual(types);
    expect(drillTypesFor("client")).toEqual(clientTypes);
  });

  it("gives the new client moments their lines", () => {
    const by = (t: DrillType) => DRILL_TYPES.find((d) => d.type === t)!;
    expect([by("discovery").moment, by("discovery").momentLine]).toEqual([
      "Opening with a question",
      "Ask about their situation before you pitch.",
    ]);
    expect([by("listening").moment, by("listening").momentLine]).toEqual([
      "Showing you heard them",
      "Say back what they said before you answer.",
    ]);
    expect([by("closing").moment, by("closing").momentLine]).toEqual([
      "Ending with a next step",
      "Name what happens next, who does it and by when.",
    ]);
  });

  it("has 37 scenarios with unique ids: 16 Personal and 21 client", () => {
    expect(DRILL_SCENARIOS).toHaveLength(37);
    expect(unique(DRILL_SCENARIOS.map((s) => s.id))).toBe(true);
    expect(personal).toHaveLength(16);
    expect(client).toHaveLength(21);
    expect(drillScenariosFor("personal")).toEqual(personal);
    expect(drillScenariosFor("client")).toEqual(client);
  });

  it.each(types)("has exactly 4 Personal %s scenarios", (type) => {
    expect(personal.filter((s) => s.type === type)).toHaveLength(4);
  });

  it.each(clientTypes)("has exactly 3 client %s scenarios", (type) => {
    expect(client.filter((s) => s.type === type)).toHaveLength(3);
  });

  it("keeps the Personal ids, prefixed with the type; client ids are client-<type>-<n>", () => {
    for (const s of personal) expect(s.id).toMatch(new RegExp(`^${s.type}-[1-4]$`));
    for (const s of client) expect(s.id).toMatch(new RegExp(`^client-${s.type}-[1-3]$`));
  });

  it("keeps Personal drills on the four original types", () => {
    for (const s of personal) expect(types).toContain(s.type);
  });

  it("uses no real company names or regulated products in client drills", () => {
    const text = client.map((s) => [s.title, s.context, s.opponentStatement, s.batna ?? ""].join(" ")).join(" ");
    expect(text).not.toMatch(/\b(Inc|Ltd|LLC|plc|GmbH)\b|insurance|mortgage|pension|invest|loan|medical|pharma/i);
    expect(text).not.toMatch(/\bopponent\b/i);
  });

  it("returns a client scenario of the requested type, and never the excluded one", () => {
    for (const type of clientTypes) {
      for (const r of [0, 0.5, 0.999]) {
        vi.spyOn(Math, "random").mockReturnValue(r);
        const s = getRandomDrillScenario(type, `client-${type}-1`, "client");
        expect(s.type).toBe(type);
        expect(s.mode).toBe("client");
        expect(s.id).not.toBe(`client-${type}-1`);
      }
    }
  });

  it("finds a drill by id, and nothing for an unknown or non-string id", () => {
    expect(getDrillScenarioById("client-closing-2")?.type).toBe("closing");
    for (const bad of ["client-closing-9", "", 7, null, undefined]) expect(getDrillScenarioById(bad)).toBeUndefined();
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

  it("returns a Personal scenario of the requested type by default", () => {
    for (const type of types) {
      const s = getRandomDrillScenario(type);
      expect(s.type).toBe(type);
      expect(s.mode).toBe("personal");
    }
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
      path.join(ROOT, "lib/useGame.ts"),
      path.join(ROOT, "lib/game.ts"),
      path.join(ROOT, "lib/gameState.ts"),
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
