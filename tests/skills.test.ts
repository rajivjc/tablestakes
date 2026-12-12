import { describe, expect, it } from "vitest";
import {
  clientSkillProfile,
  hasSkillEvidence,
  skillProfile,
  weakestSkill,
  SKILL_DRILL_WINDOW,
  SKILL_SESSION_WINDOW,
  type SkillProfile,
} from "@/lib/skills";
import type { DrillResult, SessionResult } from "@/lib/storage";
import { COMPETENCY_IDS, type CompetencyId } from "@/lib/rubric";

/** A scorecard session with the given levels; legacy prose that would match every keyword. */
function scSession(levels: Partial<Record<CompetencyId, 0 | 1 | 2 | 3>>): SessionResult {
  const base = session(["anchor", "counter", "walk away", "reframe"], ["anchor", "counter", "walk away", "reframe"]);
  return {
    ...base,
    schemaVersion: 2,
    scorecard: {
      rubricVersion: 1,
      competencies: COMPETENCY_IDS.map((id) => {
        const level = levels[id] ?? 0;
        return { id, level, evidence: level ? [{ turn: 1, quote: "x" }] : [], why: "" };
      }),
      rewrites: [],
      nextTime: "",
      languageFlags: [],
    },
  };
}

let n = 0;

function session(used: string[] = [], missed: string[] = []): SessionResult {
  n++;
  return {
    id: `s${n}`,
    timestamp: new Date(2026, 0, n).toISOString(),
    scenario: { title: "Salary", description: "", isCustom: false },
    strategy: { id: "hardball", name: "Hardball" },
    score: 50,
    momentum: [50, 50, 50, 50, 50, 50, 50],
    turns: [],
    debrief: {
      summary: "",
      annotations: [],
      tacticsUsed: used,
      missedOpportunities: missed,
      languageFlags: [],
      keyTakeaway: "",
    },
  };
}

function drill(type: DrillResult["type"], score: number): DrillResult {
  n++;
  return {
    id: `d${n}`,
    timestamp: 1_000_000 - n,
    type,
    scenarioId: `${type}-1`,
    scenarioTitle: "x",
    userResponse: "x",
    score,
    verdict: "x",
    whatWorked: [],
    whatToImprove: [],
  };
}

const axis = (profile: SkillProfile, type: DrillResult["type"]) => profile.find((a) => a.type === type)!;

describe("skillProfile shape", () => {
  it("returns the four axes in drill order with labels, all null without evidence", () => {
    expect(skillProfile([], [])).toEqual([
      { type: "anchoring", label: "Anchoring", score: null, n: 0, source: null },
      { type: "countering", label: "Countering", score: null, n: 0, source: null },
      { type: "walking-away", label: "Walking Away", score: null, n: 0, source: null },
      { type: "reframing", label: "Reframing", score: null, n: 0, source: null },
    ]);
  });

  it("stays null for sessions whose debriefs mention no skill", () => {
    const profile = skillProfile([session(["Spoke clearly"], ["Talked too fast"])], []);
    expect(profile.every((a) => a.score === null)).toBe(true);
  });

  it("does not throw on malformed input", () => {
    const junk = [null, 7, { debrief: null }, { debrief: { tacticsUsed: "anchor", missedOpportunities: [1, null] } }];
    const badDrills = [null, { type: "anchoring", score: "90" }, { type: "bluffing", score: 50 }, { type: "anchoring", score: NaN }];
    expect(() => skillProfile(junk as unknown as SessionResult[], badDrills as unknown as DrillResult[])).not.toThrow();
    expect(skillProfile(junk as unknown as SessionResult[], badDrills as unknown as DrillResult[]).every((a) => a.score === null)).toBe(true);
    expect(skillProfile(null as unknown as SessionResult[], undefined as unknown as DrillResult[])).toHaveLength(4);
  });

  it("is deterministic and leaves its input alone", () => {
    const sessions = Object.freeze([session(["Strong anchor"], ["No BATNA"])]) as unknown as SessionResult[];
    const drills = Object.freeze([drill("countering", 70)]) as unknown as DrillResult[];
    const before = JSON.stringify([sessions, drills]);
    expect(skillProfile(sessions, drills)).toEqual(skillProfile(sessions, drills));
    expect(JSON.stringify([sessions, drills])).toBe(before);
  });
});

describe("skillProfile from drills", () => {
  it("averages the drill scores of each type", () => {
    const profile = skillProfile([], [drill("anchoring", 80), drill("anchoring", 61), drill("reframing", 40)]);
    expect(axis(profile, "anchoring")).toMatchObject({ score: 71, n: 2, source: "drills" });
    expect(axis(profile, "reframing")).toMatchObject({ score: 40, n: 1, source: "drills" });
    expect(axis(profile, "countering").score).toBeNull();
  });

  it(`uses only the newest ${SKILL_DRILL_WINDOW} results of a type`, () => {
    const drills = [...Array.from({ length: SKILL_DRILL_WINDOW }, () => drill("countering", 90)), drill("countering", 0)];
    expect(axis(skillProfile([], drills), "countering")).toMatchObject({ score: 90, n: SKILL_DRILL_WINDOW });
  });

  it("clamps out-of-range drill scores", () => {
    expect(axis(skillProfile([], [drill("anchoring", 140), drill("anchoring", -20)]), "anchoring").score).toBe(50);
  });
});

describe("skillProfile from debriefs", () => {
  it("scores one positive mention at 67 and one negative at 33", () => {
    expect(axis(skillProfile([session(["Anchored high"])], []), "anchoring")).toMatchObject({
      score: 67,
      n: 1,
      source: "debriefs",
    });
    expect(axis(skillProfile([session([], ["No BATNA named"])], []), "walking-away")).toMatchObject({
      score: 33,
      n: 1,
      source: "debriefs",
    });
  });

  it("counts a session once per side, however many lines match", () => {
    const s = session(["Anchor", "Strong opening offer", "Anchored again"]);
    expect(axis(skillProfile([s], []), "anchoring")).toMatchObject({ score: 67, n: 1 });
  });

  it("counts a session as both positive and negative when both lists mention the skill", () => {
    expect(axis(skillProfile([session(["Good counter"], ["Conceded too early"])], []), "countering")).toMatchObject({
      score: 50,
      n: 2,
    });
  });

  it("moves toward 100 or 0 as mentions agree", () => {
    const pos = Array.from({ length: 4 }, () => session(["Reframed around shared goals"]));
    expect(axis(skillProfile(pos, []), "reframing").score).toBe(83); // 5/6
    const neg = Array.from({ length: 4 }, () => session([], ["Missed their underlying interests"]));
    expect(axis(skillProfile(neg, []), "reframing").score).toBe(17); // 1/6
  });

  it(`uses only the newest ${SKILL_SESSION_WINDOW} sessions`, () => {
    const list = [...Array.from({ length: SKILL_SESSION_WINDOW }, () => session()), session([], ["No anchor"])];
    expect(axis(skillProfile(list, []), "anchoring").score).toBeNull();
  });

  it("uses the same keyword map as recommendDrill", () => {
    const profile = skillProfile([session(["Named the BATNA", "Pushed back on price", "Reframed the ask"], ["Let them anchor first"])], []);
    expect(profile.map((a) => a.score)).toEqual([33, 67, 67, 67]);
  });
});

describe("skillProfile blend", () => {
  it("weights each drill result and each debrief mention once", () => {
    // drills 80, 80 and one negative mention (33.3): (160 + 33.3) / 3 = 64.4
    const profile = skillProfile([session([], ["Caved on price"])], [drill("countering", 80), drill("countering", 80)]);
    expect(axis(profile, "countering")).toMatchObject({ score: 64, n: 3, source: "both" });
  });

  it("returns integers in 0–100", () => {
    const profile = skillProfile(
      [session(["anchor"], ["anchor"]), session(["counter"])],
      [drill("anchoring", 33), drill("anchoring", 34), drill("walking-away", 100)]
    );
    for (const a of profile) {
      if (a.score === null) continue;
      expect(Number.isInteger(a.score)).toBe(true);
      expect(a.score).toBeGreaterThanOrEqual(0);
      expect(a.score).toBeLessThanOrEqual(100);
    }
  });
});

describe("weakestSkill", () => {
  it("returns the lowest axis with data", () => {
    const profile = skillProfile([], [drill("anchoring", 70), drill("walking-away", 42), drill("reframing", 55)]);
    expect(weakestSkill(profile)).toMatchObject({ type: "walking-away", score: 42 });
  });

  it("breaks ties by drill order and ignores null axes", () => {
    const profile = skillProfile([], [drill("reframing", 50), drill("countering", 50)]);
    expect(weakestSkill(profile)?.type).toBe("countering");
  });

  it("returns null when no axis has data", () => {
    expect(weakestSkill(skillProfile([], []))).toBeNull();
  });
});

describe("hasSkillEvidence", () => {
  it.each([
    [0, 0, false],
    [2, 3, false],
    [3, 0, true],
    [0, 4, true],
    [2, 4, true],
  ])("%i sessions, %i drills → %s", (s, d, expected) => {
    expect(hasSkillEvidence(s, d)).toBe(expected);
  });
});

describe("skillProfile: scorecard sessions", () => {
  const axis = (p: SkillProfile, type: string) => p.find((a) => a.type === type)!;

  it("reads competency levels instead of prose: value → reframing, objections → countering, positions → anchoring", () => {
    const p = skillProfile([scSession({ value: 3, objections: 1, positions: 2 })], []);
    expect(axis(p, "reframing")).toMatchObject({ score: 100, n: 1, source: "debriefs" });
    expect(axis(p, "countering")).toMatchObject({ score: 33, n: 1, source: "debriefs" });
    expect(axis(p, "anchoring")).toMatchObject({ score: 67, n: 1, source: "debriefs" });
    // No competency maps to walking away, and the session's prose is not read
    expect(axis(p, "walking-away")).toMatchObject({ score: null, n: 0, source: null });
  });

  it("adds nothing for a competency that was not observed", () => {
    const p = skillProfile([scSession({ discovery: 3 })], []);
    expect(p.every((a) => a.score === null)).toBe(true);
  });

  it("blends levels with drills and legacy sessions, each counting once", () => {
    // anchoring: drill 40, level 3 (100), legacy session with one positive mention (67)
    const p = skillProfile([scSession({ positions: 3 }), session(["Strong anchor"])], [drill("anchoring", 40)]);
    expect(axis(p, "anchoring")).toMatchObject({ score: Math.round((40 + 100 + (2 / 3) * 100) / 3), n: 3, source: "both" });
  });

  it("counts one level per scorecard session in the window", () => {
    const list = Array.from({ length: SKILL_SESSION_WINDOW + 2 }, () => scSession({ value: 1 }));
    expect(axis(skillProfile(list, []), "reframing")).toMatchObject({ score: 33, n: SKILL_SESSION_WINDOW });
  });
});

// ── Client conversations radar ──

const clientDrill = (type: DrillResult["type"], score: number): DrillResult => ({ ...drill(type, score), mode: "client", schemaVersion: 2 });
const clientSession = (levels: Partial<Record<CompetencyId, 0 | 1 | 2 | 3>>): SessionResult => ({ ...scSession(levels), mode: "client" });
const cAxis = (profile: ReturnType<typeof clientSkillProfile>, id: CompetencyId) => profile.find((a) => a.id === id)!;

describe("clientSkillProfile", () => {
  it("returns the six competency axes in rubric order with short labels, all null without evidence", () => {
    expect(clientSkillProfile([], [])).toEqual([
      { id: "discovery", label: "Discovery", score: null, n: 0, source: null },
      { id: "listening", label: "Listening", score: null, n: 0, source: null },
      { id: "value", label: "Value framing", score: null, n: 0, source: null },
      { id: "objections", label: "Objections", score: null, n: 0, source: null },
      { id: "positions", label: "Positions", score: null, n: 0, source: null },
      { id: "closing", label: "Closing", score: null, n: 0, source: null },
    ]);
  });

  it("reads each client drill type into the competency it is graded against", () => {
    const p = clientSkillProfile([], [
      clientDrill("discovery", 70),
      clientDrill("listening", 60),
      clientDrill("closing", 50),
      clientDrill("reframing", 40),
      clientDrill("countering", 30),
      clientDrill("anchoring", 80),
      clientDrill("walking-away", 60),
    ]);
    expect(cAxis(p, "discovery")).toMatchObject({ score: 70, n: 1, source: "drills" });
    expect(cAxis(p, "listening")).toMatchObject({ score: 60, n: 1 });
    expect(cAxis(p, "closing")).toMatchObject({ score: 50, n: 1 });
    expect(cAxis(p, "value")).toMatchObject({ score: 40, n: 1 });
    expect(cAxis(p, "objections")).toMatchObject({ score: 30, n: 1 });
    // Positions reads anchoring and walking away: (80 + 60) / 2
    expect(cAxis(p, "positions")).toMatchObject({ score: 70, n: 2 });
  });

  it("blends client scorecard levels with client drills, each counting once", () => {
    const p = clientSkillProfile([clientSession({ discovery: 3, closing: 1 })], [clientDrill("discovery", 40)]);
    expect(cAxis(p, "discovery")).toEqual({ id: "discovery", label: "Discovery", score: 70, n: 2, source: "both" });
    expect(cAxis(p, "closing")).toMatchObject({ score: 33, n: 1, source: "debriefs" });
    expect(cAxis(p, "listening").score).toBeNull();
  });

  it("ignores Personal sessions, Personal drills and older drills without a mode", () => {
    const p = clientSkillProfile([scSession({ discovery: 3, positions: 1 })], [drill("anchoring", 10), { ...drill("countering", 10), mode: "personal" }]);
    expect(p.every((a) => a.score === null)).toBe(true);
  });

  it("uses the last 5 client scorecard sessions and the last 10 client drills per axis", () => {
    const sessions = [
      ...Array.from({ length: SKILL_SESSION_WINDOW }, () => clientSession({ listening: 3 })),
      clientSession({ listening: 1 }),
    ];
    expect(cAxis(clientSkillProfile(sessions, []), "listening")).toMatchObject({ score: 100, n: SKILL_SESSION_WINDOW });
    const drills = [
      ...Array.from({ length: SKILL_DRILL_WINDOW }, () => clientDrill("closing", 90)),
      clientDrill("closing", 0),
    ];
    expect(cAxis(clientSkillProfile([], drills), "closing")).toMatchObject({ score: 90, n: SKILL_DRILL_WINDOW });
  });

  it("weakestSkill works on competency axes too", () => {
    const p = clientSkillProfile([], [clientDrill("discovery", 70), clientDrill("closing", 20)]);
    expect(weakestSkill(p)?.id).toBe("closing");
  });
});

describe("skillProfile (Personal) leaves client drills out", () => {
  it("gives the same four axes with or without client drill results", () => {
    const personal = [drill("anchoring", 60), drill("reframing", 40)];
    const client = [clientDrill("anchoring", 100), clientDrill("discovery", 100), clientDrill("countering", 0)];
    expect(skillProfile([], [...client, ...personal])).toEqual(skillProfile([], personal));
    expect(skillProfile([], [...client, ...personal]).map((a) => a.type)).toEqual(["anchoring", "countering", "walking-away", "reframing"]);
  });
});
