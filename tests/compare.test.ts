import { describe, expect, it } from "vitest";
import { compareSessions, delta } from "@/lib/compare";
import type { SessionResult } from "@/lib/storage";

let n = 0;

function s(overrides: Partial<SessionResult> & { used?: string[]; missed?: string[] } = {}): SessionResult {
  n++;
  const { used, missed, ...rest } = overrides;
  return {
    id: `s${n}`,
    timestamp: `2026-12-${String(n % 28 + 1).padStart(2, "0")}T10:00:00.000Z`,
    scenario: { title: "Salary Negotiation", description: "", isCustom: false },
    strategy: { id: "hardball", name: "Hardball" },
    difficulty: "medium",
    score: 50,
    momentum: [50, 55, 60, 58, 62, 64, 66],
    turns: [],
    debrief: {
      summary: "",
      annotations: [],
      tacticsUsed: used ?? [],
      missedOpportunities: missed ?? [],
      languageFlags: [],
      keyTakeaway: "",
    },
    ...rest,
  };
}

const EARLY = "2026-12-01T10:00:00.000Z";
const LATE = "2026-12-08T10:00:00.000Z";

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

describe("delta", () => {
  it("formats up, down and no change with a text sign and words", () => {
    expect(delta(50, 62)).toEqual({ older: 50, newer: 62, delta: 12, text: "+12", words: "up 12" });
    expect(delta(70, 62)).toEqual({ older: 70, newer: 62, delta: -8, text: "−8", words: "down 8" });
    expect(delta(60, 60)).toMatchObject({ delta: 0, text: "±0", words: "no change" });
  });

  it("is null when a side is missing", () => {
    expect(delta(null, 60)).toEqual({ older: null, newer: 60, delta: null, text: null, words: null });
  });

  it("rounds fractional differences", () => {
    expect(delta(50.4, 60)).toMatchObject({ delta: 10, text: "+10" });
  });
});

describe("compareSessions ordering", () => {
  it("puts the earlier session first whatever the argument order", () => {
    const early = s({ timestamp: EARLY, score: 40 });
    const late = s({ timestamp: LATE, score: 70 });
    for (const [a, b] of [[early, late], [late, early]]) {
      const c = compareSessions(a, b);
      expect(c.older.id).toBe(early.id);
      expect(c.newer.id).toBe(late.id);
      expect(c.score).toMatchObject({ older: 40, newer: 70, delta: 30, text: "+30" });
    }
  });

  it("keeps argument order when a timestamp is invalid", () => {
    const a = s({ timestamp: "not a date", score: 80 });
    const b = s({ timestamp: EARLY, score: 20 });
    expect(compareSessions(a, b).older.id).toBe(a.id);
  });
});

describe("compareSessions fields", () => {
  it("compares plan adherence only when both sessions have it", () => {
    const plan = (score: number) => ({ score, assessment: "", stuckTo: [], deviations: [] });
    const a = s({ timestamp: EARLY, planAdherence: plan(40) });
    const b = s({ timestamp: LATE, planAdherence: plan(65) });
    expect(compareSessions(a, b).planAdherence).toMatchObject({ delta: 25, text: "+25" });
    expect(compareSessions(a, s({ timestamp: LATE })).planAdherence).toBeNull();
  });

  it("uses the last momentum value as final momentum and keeps the curves", () => {
    const a = s({ timestamp: EARLY, momentum: [50, 40, 30] });
    const b = s({ timestamp: LATE, momentum: [50, 60, 72] });
    const c = compareSessions(a, b);
    expect(c.finalMomentum).toMatchObject({ older: 30, newer: 72, delta: 42 });
    expect(c.momentum).toEqual({ older: [50, 40, 30], newer: [50, 60, 72] });
  });

  it("reports the difficulty change", () => {
    const cases: [SessionResult["difficulty"], SessionResult["difficulty"], string][] = [
      ["easy", "hard", "harder"],
      ["hard", "medium", "easier"],
      ["medium", "medium", "same"],
      [undefined, "hard", "unknown"],
    ];
    for (const [d1, d2, change] of cases) {
      const c = compareSessions(s({ timestamp: EARLY, difficulty: d1 }), s({ timestamp: LATE, difficulty: d2 }));
      expect(c.difficulty.change).toBe(change);
    }
  });

  it("compares strategy by id", () => {
    const a = s({ timestamp: EARLY, strategy: { id: "hardball", name: "Hardball" } });
    expect(compareSessions(a, s({ timestamp: LATE, strategy: { id: "hardball", name: "Hardball" } })).strategy.same).toBe(true);
    expect(compareSessions(a, s({ timestamp: LATE, strategy: { id: "evasive", name: "Evasive" } })).strategy).toEqual({
      older: "Hardball",
      newer: "Evasive",
      same: false,
    });
  });

  it("marks list items that appear in both sessions, ignoring case, spacing and end punctuation", () => {
    const a = s({ timestamp: EARLY, used: ["Anchoring high", "Silence"], missed: ["No BATNA named."] });
    const b = s({ timestamp: LATE, used: ["anchoring  HIGH", "Reframing"], missed: ["no batna named", "Conceded early"] });
    const c = compareSessions(a, b);
    expect(c.tactics.older).toEqual([
      { text: "Anchoring high", both: true },
      { text: "Silence", both: false },
    ]);
    expect(c.tactics.newer).toEqual([
      { text: "anchoring  HIGH", both: true },
      { text: "Reframing", both: false },
    ]);
    expect(c.missed.newer).toEqual([
      { text: "no batna named", both: true },
      { text: "Conceded early", both: false },
    ]);
  });
});

describe("compareSessions rubric versions", () => {
  const card = (rubricVersion: number) => ({ rubricVersion, competencies: [], rewrites: [], nextTime: "", languageFlags: [] });

  it("reports each side's rubric version and whether they differ", () => {
    const c = compareSessions(s({ timestamp: LATE, scorecard: card(2) }), s({ timestamp: EARLY, scorecard: card(1) }));
    expect(c.rubrics).toEqual({ older: 1, newer: 2, differ: true });
    expect(c.methods).toBe("same");
  });

  it("same version, or a legacy side, does not differ", () => {
    expect(compareSessions(s({ timestamp: EARLY, scorecard: card(2) }), s({ timestamp: LATE, scorecard: card(2) })).rubrics).toEqual({
      older: 2,
      newer: 2,
      differ: false,
    });
    expect(compareSessions(s({ timestamp: EARLY }), s({ timestamp: LATE, scorecard: card(1) })).rubrics).toEqual({
      older: null,
      newer: 1,
      differ: false,
    });
  });
});

describe("compareSessions summary", () => {
  it.each([
    [{ score: 50 }, { score: 62, difficulty: "hard" as const }, "Score up 12. Same counterpart, harder difficulty."],
    [{ score: 70 }, { score: 62 }, "Score down 8. Same counterpart, same difficulty."],
    [{ score: 60 }, { score: 60, strategy: { id: "evasive", name: "Evasive" } }, "Same score. Different counterpart, same difficulty."],
    [{ score: 60, difficulty: "hard" as const }, { score: 61, difficulty: "easy" as const, strategy: { id: "emotional", name: "Emotional" } }, "Score up 1. Different counterpart, easier difficulty."],
    [{ score: 60, difficulty: undefined }, { score: 61 }, "Score up 1. Same counterpart."],
    // A custom client scenario that drew hardball is not the same counterpart as Personal Hardball
    [{ score: 60 }, { score: 60, mode: "client" as const, strategy: { id: "hardball", name: "Hard-line" } }, "Same score. Different counterpart, same difficulty."],
    [{ score: 60, mode: "client" as const, packId: "fee-objection", strategy: { id: "fee-objection", name: "P" } }, { score: 60, mode: "client" as const, packId: "fee-objection", strategy: { id: "fee-objection", name: "P" } }, "Same score. Same counterpart, same difficulty."],
  ])("%j → %j", (older, newer, summary) => {
    expect(compareSessions(s({ timestamp: EARLY, ...older }), s({ timestamp: LATE, ...newer })).summary).toBe(summary);
  });

  it("names a skill missed both times, even in different words", () => {
    const a = s({ timestamp: EARLY, score: 70, missed: ["Let them anchor first"] });
    const b = s({ timestamp: LATE, score: 62, missed: ["Never set an opening number"] });
    expect(compareSessions(a, b).summary).toBe("Score down 8. You missed the anchor both times.");
  });

  it("names the first skill in drill order when several were missed both times", () => {
    const a = s({ timestamp: EARLY, missed: ["No BATNA", "Conceded fast"] });
    const b = s({ timestamp: LATE, missed: ["No alternative named", "Gave a concession for nothing"] });
    expect(compareSessions(a, b).summary).toBe("Same score. You missed the counter both times.");
  });

  it("falls back to a generic shared miss when the shared line names no skill", () => {
    const a = s({ timestamp: EARLY, missed: ["Talked too fast"] });
    const b = s({ timestamp: LATE, missed: ["talked too fast."] });
    expect(compareSessions(a, b).summary).toBe("Same score. Same miss both times.");
  });

  it("is at most 14 words, deadpan, for every branch", () => {
    const summaries = [
      compareSessions(s({ timestamp: EARLY, score: 0 }), s({ timestamp: LATE, score: 100, difficulty: "hard", strategy: { id: "x", name: "X" } })).summary,
      compareSessions(s({ timestamp: EARLY, score: 100, missed: ["No walk-away"] }), s({ timestamp: LATE, score: 0, missed: ["No walk away point"] })).summary,
      compareSessions(s({ timestamp: EARLY, score: "x" as unknown as number }), s({ timestamp: LATE })).summary,
    ];
    expect(summaries[1]).toBe("Score down 100. You missed the walk-away both times.");
    expect(summaries[2]).toBe("Scores unavailable. Same counterpart, same difficulty.");
    for (const line of summaries) {
      expect(words(line)).toBeLessThanOrEqual(14);
      expect(line).not.toMatch(/!|\n|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    }
  });
});

describe("compareSessions with malformed input", () => {
  it("degrades to nulls and empty lists instead of throwing", () => {
    const bad = {
      id: "bad",
      timestamp: EARLY,
      score: "high",
      momentum: "up",
      strategy: null,
      difficulty: "nightmare",
      planAdherence: { score: "x" },
      debrief: { tacticsUsed: "anchor", missedOpportunities: [null, 4, "", "No BATNA"] },
    } as unknown as SessionResult;
    const good = s({ timestamp: LATE, score: 60, planAdherence: { score: 50, assessment: "", stuckTo: [], deviations: [] } });
    const c = compareSessions(bad, good);
    expect(c.score).toMatchObject({ older: null, newer: 60, delta: null, text: null });
    expect(c.planAdherence).toBeNull();
    expect(c.momentum.older).toEqual([]);
    expect(c.finalMomentum.delta).toBeNull();
    expect(c.difficulty).toEqual({ older: null, newer: "medium", change: "unknown" });
    expect(c.strategy).toEqual({ older: "Unknown", newer: "Hardball", same: false });
    expect(c.tactics.older).toEqual([]);
    expect(c.missed.older).toEqual([{ text: "No BATNA", both: false }]);
    expect(c.summary).toBe("Scores unavailable. Different counterpart.");
  });

  it("survives null and primitive sessions", () => {
    expect(() => compareSessions(null as unknown as SessionResult, 5 as unknown as SessionResult)).not.toThrow();
    expect(compareSessions({} as SessionResult, {} as SessionResult).summary).toBe("Scores unavailable. Different counterpart.");
  });

  it("is deterministic and does not mutate its input", () => {
    const a = Object.freeze(s({ timestamp: EARLY, used: ["Anchor"] }));
    const b = Object.freeze(s({ timestamp: LATE, used: ["anchor"] }));
    const before = JSON.stringify([a, b]);
    expect(compareSessions(a, b)).toEqual(compareSessions(a, b));
    expect(JSON.stringify([a, b])).toBe(before);
  });
});
