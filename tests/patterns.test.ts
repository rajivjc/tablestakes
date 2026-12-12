import { describe, expect, it } from "vitest";
import { detectPatterns, recommendDrill, RECOMMENDATION_WINDOW, type DrillRecommendation } from "@/lib/patterns";
import type { DrillResult, SessionResult } from "@/lib/storage";
import { COMPETENCY_IDS, type CompetencyId } from "@/lib/rubric";
import type { Scorecard } from "@/lib/scorecard";

/** A scorecard session with the given levels (others not observed). Evidence is a placeholder. */
function sc(levels: Partial<Record<CompetencyId, 0 | 1 | 2 | 3>>, score: number | null = 60): SessionResult {
  const scorecard: Scorecard = {
    rubricVersion: 1,
    competencies: COMPETENCY_IDS.map((id) => {
      const level = levels[id] ?? 0;
      return { id, level, evidence: level ? [{ turn: 1, quote: "x" }] : [], why: "" };
    }),
    rewrites: [],
    nextTime: "",
    languageFlags: [],
  };
  return { ...session(0), schemaVersion: 2, score, scorecard };
}

let counter = 0;

function session(score: number, strategy?: { id: string; name: string }): SessionResult {
  counter++;
  return {
    id: `s${counter}`,
    timestamp: new Date(2026, 0, counter).toISOString(),
    scenario: { title: "Salary", description: "Raise talk", isCustom: false },
    // A unique strategy per session keeps the strategy checks quiet unless a test opts in.
    strategy: strategy ?? { id: `strategy-${counter}`, name: `Strategy ${counter}` },
    score,
    momentum: [50, 50, 50, 50, 50, 50],
    turns: [],
    debrief: {
      summary: "",
      annotations: [],
      tacticsUsed: [],
      missedOpportunities: [],
      languageFlags: [],
      keyTakeaway: "",
    },
  };
}

/** Scores are newest-first, matching how sessions are stored. */
function sessions(scores: number[], strategy?: { id: string; name: string }): SessionResult[] {
  return scores.map((s) => session(s, strategy));
}

const HARDBALL = { id: "hardball", name: "Hardball" };

const MESSAGES = {
  improvement: "You're on a roll — scores improving over your last 3 sessions.",
  decline: "Scores have dipped in your last 3 sessions. Try a different approach.",
  highStreak: "Strong streak — 3 sessions above 70 in a row.",
  lowStreak: "Tough stretch. Review your past debriefs for common patterns.",
  consistent: "Very consistent performance — your scores barely vary.",
  volatile: "Your scores swing a lot. Your approach may depend too much on the scenario.",
};

describe("detectPatterns guard", () => {
  it("returns nothing for 0, 1 or 2 sessions", () => {
    expect(detectPatterns([])).toEqual([]);
    expect(detectPatterns(sessions([90]))).toEqual([]);
    expect(detectPatterns(sessions([90, 80]))).toEqual([]);
  });

  it("returns nothing for 2 sessions that would otherwise trigger checks", () => {
    expect(detectPatterns(sessions([95, 95], HARDBALL))).toEqual([]);
  });

  it("returns nothing for 3 unremarkable sessions", () => {
    expect(detectPatterns(sessions([50, 60, 55]))).toEqual([]);
  });
});

describe("1. improving trend", () => {
  it("fires when newest > middle > oldest", () => {
    expect(detectPatterns(sessions([60, 50, 40]))).toEqual([{ type: "improvement", message: MESSAGES.improvement }]);
  });

  it("does not fire on a tie", () => {
    expect(detectPatterns(sessions([60, 60, 40]))).toEqual([]);
  });

  it("only looks at the 3 newest sessions", () => {
    expect(detectPatterns(sessions([60, 50, 40, 99])).map((i) => i.type)).toContain("improvement");
    expect(detectPatterns(sessions([50, 60, 40, 30])).map((i) => i.type)).not.toContain("improvement");
  });
});

describe("2. declining trend", () => {
  it("fires when newest < middle < oldest", () => {
    expect(detectPatterns(sessions([40, 50, 60]))).toEqual([{ type: "decline", message: MESSAGES.decline }]);
  });

  it("does not fire on a tie", () => {
    expect(detectPatterns(sessions([40, 50, 50]))).toEqual([]);
  });
});

describe("3. strategy weakness", () => {
  it("fires when 3+ sessions against one strategy average under 45", () => {
    expect(detectPatterns(sessions([44, 44, 44], HARDBALL))).toEqual([
      { type: "weakness", message: "You tend to struggle against Hardball counterparts. Practice more against this style." },
    ]);
  });

  it("does not fire at an average of exactly 45", () => {
    expect(detectPatterns(sessions([45, 45, 45], HARDBALL))).toEqual([]);
  });

  it("does not fire with fewer than 3 sessions for that strategy", () => {
    const list = [...sessions([44, 44], HARDBALL), session(44)];
    expect(detectPatterns(list)).toEqual([]);
  });
});

describe("4. strategy strength", () => {
  it("fires when 3+ sessions against one strategy average over 70, with a rounded average", () => {
    // avg 73.33 -> 73; no trend and no streak.
    expect(detectPatterns(sessions([90, 60, 70], HARDBALL))).toEqual([
      { type: "strength", message: "You handle Hardball counterparts well — avg score 73." },
    ]);
  });

  it("does not fire at an average of exactly 70", () => {
    expect(detectPatterns(sessions([80, 60, 70], HARDBALL))).toEqual([]);
  });
});

describe("3–4. client sessions", () => {
  /** A Client conversations session on a pack, or on a custom scenario (no pack). */
  function client(score: number, packId: string | null, strategy: { id: string; name: string }): SessionResult {
    const s = session(score, strategy);
    return {
      ...s,
      mode: "client",
      ...(packId ? { packId } : {}),
      scenario: { title: packId ? "Renewal with a price rise" : "Custom Scenario", description: "", isCustom: !packId },
    };
  }
  const PROFILE = { id: "renewal-price-rise", name: "Needs a visible win" };

  it("words a weak pack per pack, not as \"<profile> counterparts\"", () => {
    const list = [30, 30, 30].map((sc) => client(sc, "renewal-price-rise", PROFILE));
    expect(detectPatterns(list)).toEqual([
      { type: "streak", message: MESSAGES.lowStreak },
      { type: "weakness", message: "Your reviews on \u201cRenewal with a price rise\u201d average 30. Worth another run." },
    ]);
  });

  it("words a strong pack per pack, and strips quotes the title already has", () => {
    const list = [90, 60, 70].map((sc) => client(sc, "fee-objection", { id: "fee-objection", name: "Assumes it's included" }));
    const messages = detectPatterns(list).map((i) => i.message);
    expect(messages).toEqual(["Your reviews on \u201cYou\u2019re too expensive\u201d average 73."]);
    expect(messages.join(" ")).not.toMatch(/counterparts|Assumes/);
  });

  it("keeps a custom client scenario out of the Personal group with the same strategy id", () => {
    // Two Personal Hardball games plus one custom client scenario that drew hardball: no group
    // reaches 3, so no Hardball insight. Before, the three were mixed under one label.
    const list = [
      session(44, HARDBALL),
      client(44, null, { id: "hardball", name: "Hard-line" }),
      session(44, HARDBALL),
    ];
    expect(detectPatterns(list)).toEqual([]);
  });

  it("forms no group from custom client scenarios, whatever strategy they drew", () => {
    const list = [44, 44, 44].map((sc) => client(sc, null, { id: "hardball", name: "Hard-line" }));
    expect(detectPatterns(list)).toEqual([]);
  });

  it("still reports Personal Hardball once three Personal games exist, with client games beside them", () => {
    const list = [
      ...sessions([44, 44, 44], HARDBALL),
      client(44, null, { id: "hardball", name: "Hard-line" }),
    ];
    expect(detectPatterns(list).filter((i) => i.type === "weakness")).toEqual([
      { type: "weakness", message: "You tend to struggle against Hardball counterparts. Practice more against this style." },
    ]);
  });
});

describe("5. high score streak", () => {
  it("fires when the last 3 scores are all above 70", () => {
    expect(detectPatterns(sessions([80, 80, 80]))).toEqual([{ type: "streak", message: MESSAGES.highStreak }]);
  });

  it("does not fire when one score is exactly 70", () => {
    expect(detectPatterns(sessions([80, 80, 70]))).toEqual([]);
  });
});

describe("6. low score streak", () => {
  it("fires when the last 3 scores are all below 40", () => {
    expect(detectPatterns(sessions([30, 30, 30]))).toEqual([{ type: "streak", message: MESSAGES.lowStreak }]);
  });

  it("does not fire when one score is exactly 40", () => {
    expect(detectPatterns(sessions([30, 30, 40]))).toEqual([]);
  });
});

describe("7. consistency", () => {
  it("fires when the last 5 scores have a standard deviation under 8", () => {
    // sd = 6.4
    expect(detectPatterns(sessions([50, 50, 50, 50, 66]))).toEqual([{ type: "streak", message: MESSAGES.consistent }]);
  });

  it("does not fire with fewer than 5 sessions", () => {
    expect(detectPatterns(sessions([55, 55, 55, 55]))).toEqual([]);
  });

  it("does not fire when the standard deviation is 8 or more", () => {
    // sd = 8.94
    expect(detectPatterns(sessions([40, 60, 40, 60, 50]))).toEqual([]);
  });

  it("ignores sessions older than the newest 5", () => {
    expect(detectPatterns(sessions([55, 55, 55, 55, 55, 0]))).toEqual([{ type: "streak", message: MESSAGES.consistent }]);
  });
});

describe("8. volatility", () => {
  it("fires when the last 5 scores have a standard deviation over 25", () => {
    // sd = 35.8
    expect(detectPatterns(sessions([10, 90, 10, 90, 50]))).toEqual([{ type: "streak", message: MESSAGES.volatile }]);
  });

  it("does not fire with fewer than 5 sessions", () => {
    expect(detectPatterns(sessions([10, 90, 10, 90]))).toEqual([]);
  });

  it("does not fire when the standard deviation is 25 or less", () => {
    expect(detectPatterns(sessions([40, 60, 40, 60, 50]))).toEqual([]);
  });
});

describe("ordering and cap", () => {
  it("orders trend, then streaks, then strategy insights, and returns at most 3", () => {
    // improvement + high streak + consistency (sd 5.1) + Hardball strength (avg 82)
    const result = detectPatterns(sessions([90, 85, 80, 78, 76], HARDBALL));
    expect(result).toEqual([
      { type: "improvement", message: MESSAGES.improvement },
      { type: "streak", message: MESSAGES.highStreak },
      { type: "streak", message: MESSAGES.consistent },
    ]);
  });

  it("places streaks ahead of strategy insights", () => {
    // weakness (avg 30) + low streak
    expect(detectPatterns(sessions([30, 30, 30], HARDBALL)).map((i) => i.type)).toEqual(["streak", "weakness"]);
  });
});

// ── recommendDrill ──

type DebriefOverrides = Partial<SessionResult["debrief"]>;

function rs(
  opts: {
    missed?: string[];
    used?: string[];
    flags?: SessionResult["debrief"]["languageFlags"][number]["type"][];
    momentum?: number[];
    plan?: number;
    score?: number;
    debrief?: DebriefOverrides;
  } = {}
): SessionResult {
  const base = session(opts.score ?? 60);
  return {
    ...base,
    momentum: opts.momentum ?? [50, 52, 54, 56, 58, 60, 62],
    ...(opts.plan !== undefined
      ? { planAdherence: { score: opts.plan, assessment: "", stuckTo: [], deviations: [] } }
      : {}),
    debrief: {
      ...base.debrief,
      missedOpportunities: opts.missed ?? [],
      tacticsUsed: opts.used ?? [],
      languageFlags: (opts.flags ?? []).map((type, i) => ({ type, label: type, detail: "", turnNumber: i + 1 })),
      ...opts.debrief,
    },
  };
}

let drillCounter = 0;
function dr(type: DrillResult["type"], score: number): DrillResult {
  drillCounter++;
  return {
    id: `d${drillCounter}`,
    timestamp: 1_000_000 - drillCounter,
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

/** One result of every type at the given score. */
const allDrills = (score: number) =>
  (["anchoring", "countering", "walking-away", "reframing"] as const).map((t) => dr(t, score));

const SLIDE = [50, 60, 70, 72, 65, 55, 50]; // peak 72, final 50: -22

describe("recommendDrill: defaults and robustness", () => {
  it("recommends anchoring with no history", () => {
    expect(recommendDrill([], [])).toEqual({ type: "anchoring", rule: "default", reason: expect.any(String) });
  });

  it("does not throw on malformed input", () => {
    const junk = [
      null,
      42,
      { id: "x" },
      { debrief: null, momentum: "x" },
      { debrief: { missedOpportunities: "batna", languageFlags: [null, { type: 5 }], tacticsUsed: {} } },
    ] as unknown as SessionResult[];
    const badDrills = [null, { type: "bluffing", score: 10 }, { type: "anchoring", score: "x" }] as unknown as DrillResult[];
    expect(() => recommendDrill(junk, badDrills)).not.toThrow();
    expect(recommendDrill(junk, badDrills).rule).toBe("default");
    expect(recommendDrill(null as unknown as SessionResult[], undefined as unknown as DrillResult[]).rule).toBe("default");
  });

  it("is deterministic and does not mutate its input", () => {
    const sessionsIn = Object.freeze([rs({ missed: ["No BATNA named"] }), rs({ missed: ["Never mentioned an alternative"] })]);
    const drillsIn = Object.freeze([dr("anchoring", 50)]);
    const snapshot = JSON.stringify([sessionsIn, drillsIn]);
    const a = recommendDrill(sessionsIn as SessionResult[], drillsIn as DrillResult[]);
    const b = recommendDrill(sessionsIn as SessionResult[], drillsIn as DrillResult[]);
    expect(a).toEqual(b);
    expect(JSON.stringify([sessionsIn, drillsIn])).toBe(snapshot);
  });
});

describe("recommendDrill: rule 1, plan adherence", () => {
  it("recommends walking away when the latest planned session scored below 50", () => {
    expect(recommendDrill([rs({ plan: 40 })], [])).toMatchObject({ type: "walking-away", rule: "plan" });
  });

  it("looks at the latest session that had a plan, skipping unplanned ones", () => {
    expect(recommendDrill([rs(), rs({ plan: 30 })], []).rule).toBe("plan");
    expect(recommendDrill([rs({ plan: 70 }), rs({ plan: 30 })], []).rule).toBe("default");
  });

  it("does not fire at exactly 50", () => {
    expect(recommendDrill([rs({ plan: 50 })], []).rule).toBe("default");
  });

  it(`ignores sessions older than the last ${RECOMMENDATION_WINDOW}`, () => {
    const list = [...Array.from({ length: RECOMMENDATION_WINDOW }, () => rs()), rs({ plan: 10 })];
    expect(recommendDrill(list, []).rule).toBe("default");
  });

  it("is skipped when walking away was just drilled well", () => {
    const drills = [dr("walking-away", 85), dr("walking-away", 90)];
    expect(recommendDrill([rs({ plan: 20 })], drills).rule).not.toBe("plan");
  });

  it("still fires if only one of the last two walking-away drills was strong", () => {
    const drills = [dr("walking-away", 90), dr("walking-away", 60)];
    expect(recommendDrill([rs({ plan: 20 })], drills).rule).toBe("plan");
  });
});

describe("recommendDrill: rule 2, repeated misses", () => {
  it.each([
    ["anchoring", ["Never anchored first", "Let them name the first number"]],
    ["countering", ["Gave a concession without asking for anything", "Conceded too early"]],
    ["walking-away", ["Never named a BATNA", "Did not mention the competing offer"]],
    ["reframing", ["Could have reframed around shared goals", "Missed their underlying interests"]],
  ] as const)("maps misses to %s", (type, lines) => {
    const result = recommendDrill([rs({ missed: [lines[0]] }), rs({ missed: [lines[1]] })], []);
    expect(result).toMatchObject({ type, rule: "missed" });
  });

  it("needs the miss in at least two sessions, not two lines in one", () => {
    const one = rs({ missed: ["No BATNA", "No alternative mentioned", "Never threatened to walk away"] });
    expect(recommendDrill([one], []).rule).toBe("default");
  });

  it("is case-insensitive", () => {
    expect(recommendDrill([rs({ missed: ["NO BATNA"] }), rs({ missed: ["no batna"] })], []).type).toBe("walking-away");
  });

  it("picks the skill missed in the most sessions", () => {
    const list = [
      rs({ missed: ["No anchor", "Never reframed"] }),
      rs({ missed: ["No anchor", "Never reframed"] }),
      rs({ missed: ["Never reframed"] }),
    ];
    expect(recommendDrill(list, []).type).toBe("reframing");
  });

  it("breaks a tie by the skill used least, then by drill order", () => {
    const tied = [rs({ missed: ["No anchor", "No BATNA"] }), rs({ missed: ["No anchor", "No BATNA"] })];
    expect(recommendDrill(tied, []).type).toBe("anchoring");
    const anchoredOften = [
      rs({ missed: ["No anchor", "No BATNA"], used: ["Strong anchor"] }),
      rs({ missed: ["No anchor", "No BATNA"], used: ["Anchoring"] }),
    ];
    expect(recommendDrill(anchoredOften, []).type).toBe("walking-away");
  });

  it("skips a skill just drilled well and takes the next one", () => {
    const list = [rs({ missed: ["No anchor", "No BATNA"] }), rs({ missed: ["No anchor", "No BATNA"] })];
    const drills = [dr("anchoring", 92), dr("anchoring", 88)];
    expect(recommendDrill(list, drills)).toMatchObject({ type: "walking-away", rule: "missed" });
  });

  it("ignores unrelated miss lines", () => {
    expect(recommendDrill([rs({ missed: ["Spoke too fast"] }), rs({ missed: ["Spoke too fast"] })], []).rule).toBe("default");
  });
});

describe("recommendDrill: rule 3, language flags", () => {
  it("recommends anchoring after 3 hedging or vague flags", () => {
    expect(recommendDrill([rs({ flags: ["hedging", "vague"] }), rs({ flags: ["hedging"] })], [])).toMatchObject({
      type: "anchoring",
      rule: "hedging",
    });
  });

  it("does not fire on 2 hedging flags", () => {
    expect(recommendDrill([rs({ flags: ["hedging", "vague"] })], []).rule).toBe("default");
  });

  it("recommends reframing after 2 emotional flags", () => {
    expect(recommendDrill([rs({ flags: ["emotional"] }), rs({ flags: ["emotional"] })], [])).toMatchObject({
      type: "reframing",
      rule: "emotional",
    });
  });

  it("ignores assertive and specific flags", () => {
    expect(recommendDrill([rs({ flags: ["assertive", "specific", "assertive", "specific"] })], []).rule).toBe("default");
  });

  it("checks hedging before emotional, and falls to emotional if anchoring was just drilled well", () => {
    const list = [rs({ flags: ["hedging", "hedging", "hedging", "emotional", "emotional"] })];
    expect(recommendDrill(list, []).rule).toBe("hedging");
    expect(recommendDrill(list, [dr("anchoring", 90), dr("anchoring", 95)]).rule).toBe("emotional");
  });
});

describe("recommendDrill: rule 4, late momentum slide", () => {
  it("recommends countering after two late slides", () => {
    expect(recommendDrill([rs({ momentum: SLIDE }), rs({ momentum: SLIDE })], [])).toMatchObject({
      type: "countering",
      rule: "late-slide",
    });
  });

  it("needs two sessions with a slide", () => {
    expect(recommendDrill([rs({ momentum: SLIDE }), rs()], []).rule).toBe("default");
  });

  it("needs a drop of at least 15 from the earlier peak", () => {
    const small = [50, 60, 70, 72, 65, 60, 58]; // -14
    expect(recommendDrill([rs({ momentum: small }), rs({ momentum: small })], []).rule).toBe("default");
    const exact = [50, 60, 70, 72, 65, 60, 57]; // -15
    expect(recommendDrill([rs({ momentum: exact }), rs({ momentum: exact })], []).rule).toBe("late-slide");
  });

  it("ignores a drop that happened before the final turns", () => {
    const early = [50, 80, 40, 45, 50, 55, 60]; // peak early, recovers
    expect(recommendDrill([rs({ momentum: early }), rs({ momentum: early })], []).rule).toBe("default");
  });

  it("ignores short or malformed momentum arrays", () => {
    const list = [rs({ momentum: [80, 50] }), rs({ momentum: [90, "x", 40] as unknown as number[] })];
    expect(recommendDrill(list, []).rule).toBe("default");
  });
});

describe("recommendDrill: rule 5, drill history", () => {
  it("recommends the first drill type not yet tried, once any drill exists", () => {
    expect(recommendDrill([], [dr("anchoring", 90)])).toMatchObject({ type: "countering", rule: "untried" });
    expect(recommendDrill([], [dr("anchoring", 90), dr("countering", 90), dr("reframing", 90)]).type).toBe(
      "walking-away"
    );
  });

  it("recommends the weakest drill type when its average is below 60", () => {
    const drills = [...allDrills(75), dr("reframing", 30)]; // reframing avg 52.5
    expect(recommendDrill([], drills)).toMatchObject({ type: "reframing", rule: "weakest" });
  });

  it("averages every result of a type, not just the latest", () => {
    const drills = [dr("countering", 90), ...allDrills(70), dr("countering", 10)]; // countering avg 56.7
    expect(recommendDrill([], drills).type).toBe("countering");
  });

  it("falls back to the default when every drill average is 60 or more", () => {
    expect(recommendDrill([], allDrills(60)).rule).toBe("default");
  });

  it("breaks a weakest-average tie by drill order", () => {
    expect(recommendDrill([], allDrills(40)).type).toBe("anchoring");
  });
});

describe("recommendDrill: rule order", () => {
  it("plan beats missed beats language beats slide beats drills", () => {
    const everything = [
      rs({ plan: 20, missed: ["No anchor"], flags: ["hedging", "hedging", "hedging"], momentum: SLIDE }),
      rs({ missed: ["No anchor"], momentum: SLIDE }),
    ];
    const weakDrills = [dr("reframing", 10)];
    expect(recommendDrill(everything, weakDrills).rule).toBe("plan");
    const noPlan = everything.map((s) => ({ ...s, planAdherence: undefined }));
    expect(recommendDrill(noPlan, weakDrills).rule).toBe("missed");
    const noMissed = noPlan.map((s) => ({ ...s, debrief: { ...s.debrief, missedOpportunities: [] } }));
    expect(recommendDrill(noMissed, weakDrills).rule).toBe("hedging");
    const noFlags = noMissed.map((s) => ({ ...s, debrief: { ...s.debrief, languageFlags: [] } }));
    expect(recommendDrill(noFlags, weakDrills).rule).toBe("late-slide");
    const noSlide = noFlags.map((s) => ({ ...s, momentum: [50, 52, 54, 56, 58, 60, 62] }));
    expect(recommendDrill(noSlide, weakDrills).rule).toBe("untried");
  });
});

describe("recommendDrill: reason lines", () => {
  const cases: [string, DrillRecommendation][] = [
    ["default", recommendDrill([], [])],
    ["plan", recommendDrill([rs({ plan: 10 })], [])],
    ["hedging", recommendDrill([rs({ flags: ["hedging", "hedging", "vague"] })], [])],
    ["emotional", recommendDrill([rs({ flags: ["emotional", "emotional"] })], [])],
    ["late-slide", recommendDrill([rs({ momentum: SLIDE }), rs({ momentum: SLIDE })], [])],
    ["untried", recommendDrill([], [dr("anchoring", 90)])],
    ["weakest", recommendDrill([], allDrills(40))],
    ...((["value", "objections", "positions"] as const).map((id) => [
      "competency",
      recommendDrill([sc({ [id]: 1, closing: 3 })], []),
    ]) as [string, DrillRecommendation][]),
    ...(["No anchor", "Conceded early", "No BATNA", "Never reframed"].map((line) => [
      "missed",
      recommendDrill([rs({ missed: [line] }), rs({ missed: [line] })], []),
    ]) as [string, DrillRecommendation][]),
  ];

  it("covers every rule", () => {
    expect(new Set(cases.map(([, r]) => r.rule))).toEqual(
      new Set(["default", "plan", "competency", "missed", "hedging", "emotional", "late-slide", "untried", "weakest"])
    );
    expect(cases.map(([, r]) => r.rule)).toEqual(cases.map(([rule]) => rule));
  });

  it.each(cases)("%s reason is one deadpan line of at most 12 words", (_rule, r) => {
    expect(r.reason.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(12);
    expect(r.reason).not.toMatch(/\n|!|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    expect(r.reason).toMatch(/\.$/);
  });

  it("gives each missed skill its own reason", () => {
    const missed = cases.filter(([rule]) => rule === "missed").map(([, r]) => r.reason);
    expect(new Set(missed).size).toBe(4);
  });
});

describe("recommendDrill: scorecard sessions (rule competency)", () => {
  it("picks the drill for the lowest observed competency that has one", () => {
    const r = recommendDrill([sc({ value: 3, objections: 1, positions: 2 })], []);
    expect(r).toEqual({ type: "countering", rule: "competency", reason: expect.stringContaining("Objection handling") });
  });

  it("averages each competency over the recent scorecards it was observed in", () => {
    // value: (1 + 3) / 2 = 2; positions: 2.5 in one, so value (reframing) is lowest
    const r = recommendDrill([sc({ value: 1, positions: 2 }), sc({ value: 3, positions: 3 })], []);
    expect(r.type).toBe("reframing");
  });

  it("skips competencies with no drill even when they are the lowest", () => {
    const r = recommendDrill([sc({ discovery: 1, listening: 1, closing: 1, positions: 2 })], []);
    expect(r).toMatchObject({ type: "anchoring", rule: "competency" });
  });

  it("does not fire when every drillable competency observed is strong, or none is observed", () => {
    expect(recommendDrill([sc({ value: 3, objections: 3, discovery: 1 })], []).rule).toBe("default");
    expect(recommendDrill([sc({ discovery: 1, closing: 2 })], []).rule).toBe("default");
  });

  it("ties go to rubric order (value framing first)", () => {
    expect(recommendDrill([sc({ value: 2, objections: 2, positions: 2 })], []).type).toBe("reframing");
  });

  it("comes after the plan rule and before the legacy rules", () => {
    const planned = { ...sc({ positions: 1, value: 3 }), planAdherence: { score: 20, assessment: "", stuckTo: [], deviations: [] } };
    expect(recommendDrill([planned], []).rule).toBe("plan");
    const legacyMiss = rs({ missed: ["Never reframed"] });
    expect(recommendDrill([sc({ positions: 1, value: 3 }), legacyMiss, rs({ missed: ["Never reframed"] })], []).rule).toBe("competency");
  });

  it("skips a type the user just drilled well", () => {
    const r = recommendDrill([sc({ objections: 1, positions: 2 })], [dr("countering", 90), dr("countering", 85)]);
    expect(r).toMatchObject({ type: "anchoring", rule: "competency" });
  });
});

describe("detectPatterns: sessions without an overall score", () => {
  it("leaves unscored scorecard sessions out of the score patterns", () => {
    const list = [session(80), sc({ value: 2 }, null), session(75), session(72)];
    expect(detectPatterns(list).map((i) => i.message)).toContain(MESSAGES.highStreak);
    expect(detectPatterns([session(80), sc({}, null), session(75)])).toEqual([]);
  });
});

// ── recommendDrill in Client conversations ──

/** A client scorecard session. */
const csc = (levels: Partial<Record<CompetencyId, 0 | 1 | 2 | 3>>): SessionResult => ({ ...sc(levels), mode: "client" });

let clientDrillCounter = 0;
/** A client drill result; newest first when created in order (timestamps fall). */
function cdr(type: DrillResult["type"], score: number, n = 1): DrillResult {
  clientDrillCounter++;
  return { ...dr(type, score), id: `c${clientDrillCounter}`, mode: "client", schemaVersion: 2, scenarioId: `client-${type}-${n}` };
}

const CLIENT_ORDER = ["discovery", "listening", "reframing", "countering", "anchoring", "walking-away", "closing"] as const;

describe("recommendDrill: Client conversations", () => {
  const expected: [CompetencyId, DrillResult["type"]][] = [
    ["discovery", "discovery"],
    ["listening", "listening"],
    ["value", "reframing"],
    ["objections", "countering"],
    ["positions", "anchoring"],
    ["closing", "closing"],
  ];

  it.each(expected)("recommends the client drill for a weak %s (%s), unpractised, with a short reason", (id, type) => {
    const levels = Object.fromEntries(COMPETENCY_IDS.map((c) => [c, 3])) as Record<CompetencyId, 3>;
    const r = recommendDrill([csc({ ...levels, [id]: 1 })], [], "client");
    expect(r).toMatchObject({ type, rule: "competency", scenarioId: `client-${type}-1` });
    expect(r.reason.split(/\s+/).length).toBeLessThanOrEqual(12);
    expect(r.reason).toMatch(/scorecards/);
  });

  it("names the first client drill of that type not yet practised", () => {
    const drills = [cdr("discovery", 50, 1), cdr("discovery", 55, 2)];
    expect(recommendDrill([csc({ discovery: 1 })], drills, "client").scenarioId).toBe("client-discovery-3");
  });

  it("once all three are practised, names the one practised longest ago", () => {
    // Newest first: 2, then 3, then 1 (oldest)
    const drills = [cdr("closing", 50, 2), cdr("closing", 50, 3), cdr("closing", 50, 1)];
    expect(recommendDrill([csc({ closing: 1 })], drills, "client").scenarioId).toBe("client-closing-1");
  });

  it("reads client sessions and client drills only", () => {
    // A Personal scorecard with weak discovery, and Personal drills, change nothing
    const personalWeak = sc({ discovery: 1 });
    expect(recommendDrill([personalWeak], allDrills(20), "client")).toMatchObject({ type: "discovery", rule: "default" });
  });

  it("skips a client moment just drilled well", () => {
    const r = recommendDrill([csc({ listening: 1, closing: 2 })], [cdr("listening", 90, 1), cdr("listening", 85, 2)], "client");
    expect(r).toMatchObject({ type: "closing", rule: "competency" });
  });

  it("keeps the plan rule first", () => {
    const planned = { ...csc({ discovery: 1 }), planAdherence: { score: 20, assessment: "", stuckTo: [], deviations: [] } };
    expect(recommendDrill([planned], [], "client")).toMatchObject({ type: "walking-away", rule: "plan", scenarioId: "client-walking-away-1" });
  });

  it("then an untried moment, in conversation order, naming it", () => {
    const r = recommendDrill([], [cdr("discovery", 90)], "client");
    expect(r).toMatchObject({ type: "listening", rule: "untried", reason: "Not tried yet: showing you heard them." });
  });

  it("then the weakest moment average below 60, else the default", () => {
    const every = ["discovery", "listening", "reframing", "countering", "anchoring", "walking-away", "closing"] as const;
    const low = every.map((t) => cdr(t, t === "closing" ? 30 : 70));
    expect(recommendDrill([], low, "client")).toMatchObject({ type: "closing", rule: "weakest" });
    const high = every.map((t) => cdr(t, 75));
    expect(recommendDrill([], high, "client")).toMatchObject({ type: "discovery", rule: "default", reason: "Start with a question. The rest follows from the answer." });
  });

  it("every client reason is one deadpan line of at most 12 words", () => {
    const reasons = [
      ...COMPETENCY_IDS.map((id) => recommendDrill([csc({ [id]: 1 })], [], "client").reason),
      // The untried reason for each moment: every other moment already practised
      ...CLIENT_ORDER.map((t) => {
        const r = recommendDrill([], CLIENT_ORDER.filter((o) => o !== t).map((o) => cdr(o, 90)), "client");
        expect(r).toMatchObject({ type: t, rule: "untried" });
        return r.reason;
      }),
      recommendDrill([], [], "client").reason,
    ];
    for (const reason of reasons) {
      expect(reason.split(/\s+/).filter(Boolean).length, reason).toBeLessThanOrEqual(12);
      expect(reason).toMatch(/\.$/);
    }
  });
});

describe("recommendDrill: Personal ignores client drills", () => {
  it("gives the same recommendation with or without client drill results", () => {
    const sessions = [rs({ missed: ["No anchor"] }), rs({ missed: ["No anchor"] })];
    const personal = [dr("anchoring", 50)];
    const clientDrills = [cdr("anchoring", 95), cdr("anchoring", 95), cdr("discovery", 10)];
    expect(recommendDrill(sessions, [...clientDrills, ...personal])).toEqual(recommendDrill(sessions, personal));
    expect(recommendDrill([], clientDrills)).toEqual(recommendDrill([], []));
  });

  it("never recommends a client-only type, and names no scenario", () => {
    const r = recommendDrill([sc({ discovery: 1, listening: 1, closing: 1 })], []);
    expect(["anchoring", "countering", "walking-away", "reframing"]).toContain(r.type);
    expect(r).not.toHaveProperty("scenarioId");
  });
});
