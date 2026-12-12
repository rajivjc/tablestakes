import { describe, expect, it } from "vitest";
import { detectPatterns } from "@/lib/patterns";
import type { SessionResult } from "@/lib/storage";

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
      { type: "weakness", message: "You tend to struggle against Hardball opponents. Practice more against this style." },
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
      { type: "strength", message: "You handle Hardball opponents well — avg score 73." },
    ]);
  });

  it("does not fire at an average of exactly 70", () => {
    expect(detectPatterns(sessions([80, 60, 70], HARDBALL))).toEqual([]);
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
