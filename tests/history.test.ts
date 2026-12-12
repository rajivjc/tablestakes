import { describe, expect, it } from "vitest";
import { groupReplays, historyForMode, historyPatterns, historyStats, trendSeries } from "@/lib/history";
import { clientSkillProfile, skillProfile } from "@/lib/skills";
import { compareSessions } from "@/lib/compare";
import type { DrillResult, SessionResult } from "@/lib/storage";
import type { Scorecard } from "@/lib/scorecard";
import { COMPETENCY_IDS, type CompetencyId } from "@/lib/rubric";

let n = 0;

function legacy(score: number, over: Partial<SessionResult> = {}): SessionResult {
  n++;
  return {
    id: `l${n}`,
    timestamp: new Date(Date.UTC(2026, 0, n)).toISOString(),
    scenario: { title: "Salary", description: "", isCustom: false },
    strategy: { id: "hardball", name: "Hardball" },
    score,
    momentum: [50, 50, 50, 50, 50, 50],
    turns: [],
    debrief: { summary: "", annotations: [], tacticsUsed: [], missedOpportunities: [], languageFlags: [], keyTakeaway: "" },
    ...over,
  };
}

function scorecard(levels: Partial<Record<CompetencyId, 0 | 1 | 2 | 3>> = { positions: 2, value: 2 }): Scorecard {
  return {
    rubricVersion: 1,
    competencies: COMPETENCY_IDS.map((id) => {
      const level = levels[id] ?? 0;
      return { id, level, evidence: level ? [{ turn: 1, quote: "x" }] : [], why: "" };
    }),
    rewrites: [],
    nextTime: "",
    languageFlags: [],
  };
}

function scored(score: number | null, over: Partial<SessionResult> = {}): SessionResult {
  return { ...legacy(0), schemaVersion: 2, score, scorecard: scorecard(), ...over };
}

const client = (score: number | null, over: Partial<SessionResult> = {}) =>
  scored(score, { mode: "client", packId: "renewal-price-rise", ...over });

function drill(id: string, mode: "client" | "personal" | undefined, type: DrillResult["type"], score: number): DrillResult {
  return {
    id,
    timestamp: 1_765_497_600_000,
    ...(mode ? { mode, schemaVersion: 2 as const } : {}),
    type,
    scenarioId: `${mode === "client" ? "client-" : ""}${type}-1`,
    scenarioTitle: "Seeded",
    userResponse: "x",
    score,
    verdict: "",
    whatWorked: [],
    whatToImprove: [],
  };
}

describe("historyForMode", () => {
  it("splits sessions and drills by mode; no mode means Personal", () => {
    // Newest first, as stored: 2 client scorecard, 1 personal scorecard, 2 legacy (no mode)
    const sessions = [client(70), client(50), scored(60, { mode: "personal" }), legacy(55), legacy(45)];
    const drills = [drill("d1", "client", "discovery", 80), drill("d2", undefined, "anchoring", 60), drill("d3", "personal", "reframing", 40)];
    const c = historyForMode(sessions, drills, "client");
    expect(c.sessions.map((s) => s.mode)).toEqual(["client", "client"]);
    expect(c.drills.map((d) => d.id)).toEqual(["d1"]);
    expect(c.other).toEqual({ mode: "personal", sessions: 3, drills: 2 });
    const p = historyForMode(sessions, drills, "personal");
    expect(p.sessions).toHaveLength(3);
    expect(p.drills.map((d) => d.id)).toEqual(["d2", "d3"]);
    expect(p.other).toEqual({ mode: "client", sessions: 2, drills: 1 });
  });

  it("feeds every History computation from the selected mode only", () => {
    const personal = [scored(40, { mode: "personal" }), scored(42, { mode: "personal" }), scored(44, { mode: "personal" })];
    const clients = [client(90), client(92), client(94)];
    const all = [...clients, ...personal];
    const drills = [drill("c1", "client", "closing", 90), drill("p1", "personal", "anchoring", 20)];
    const c = historyForMode(all, drills, "client");
    const p = historyForMode(all, drills, "personal");
    // Stats and trend
    expect(historyStats(c.sessions)).toMatchObject({ sessions: 3, average: 92, best: 94 });
    expect(historyStats(p.sessions)).toMatchObject({ sessions: 3, average: 42, best: 44 });
    expect(trendSeries(c.sessions).current.map((pt) => pt.score)).toEqual([94, 92, 90]);
    expect(trendSeries(p.sessions).current.map((pt) => pt.score)).toEqual([44, 42, 40]);
    // Patterns: a Personal streak of sub-45s is not hidden by the client 90s, and vice versa
    expect(historyPatterns(c.sessions).map((i) => i.message)).toContain("Strong streak — 3 sessions above 70 in a row.");
    expect(historyPatterns(p.sessions).map((i) => i.message)).not.toContain("Strong streak — 3 sessions above 70 in a row.");
    // Radar: the client profile reads client sessions and drills only; Personal reads Personal only
    const closing = clientSkillProfile(c.sessions, c.drills).find((a) => a.id === "closing");
    expect(closing).toMatchObject({ score: 90, n: 1, source: "drills" });
    const anchoring = skillProfile(p.sessions, p.drills).find((a) => a.type === "anchoring");
    // One Personal drill at 20 plus each Personal scorecard's positions level 2 (67)
    expect(anchoring?.n).toBe(4);
    expect(clientSkillProfile(p.sessions, p.drills).every((a) => a.score === null)).toBe(true);
  });
});

describe("historyStats: the average counts scorecard sessions with a number only", () => {
  it("never averages Earlier scoring with scorecard numbers", () => {
    const sessions = [scored(60), scored(40), scored(null), legacy(90), legacy(10)];
    expect(historyStats(sessions)).toEqual({ sessions: 5, replays: 0, scored: 2, earlier: 2, average: 50, best: 60 });
  });

  it("has no average or best with legacy sessions only", () => {
    expect(historyStats([legacy(70), legacy(60)])).toEqual({ sessions: 2, replays: 0, scored: 0, earlier: 2, average: null, best: null });
    expect(historyStats([])).toEqual({ sessions: 0, replays: 0, scored: 0, earlier: 0, average: null, best: null });
  });
});

describe("trendSeries", () => {
  it("keeps the two methods in separate series on one time axis, oldest first", () => {
    // Stored newest first: two scorecard games after two legacy ones
    const sessions = [scored(70), scored(null), scored(50), legacy(90), legacy(30)];
    const t = trendSeries(sessions);
    expect(t.total).toBe(4);
    expect(t.earlier.map((p) => [p.index, p.score, p.method])).toEqual([
      [0, 30, "earlier"],
      [1, 90, "earlier"],
    ]);
    expect(t.current.map((p) => [p.index, p.score, p.method])).toEqual([
      [2, 50, "scorecard"],
      [3, 70, "scorecard"],
    ]);
    // The current method only: (50 + 70) / 2, not (30 + 90 + 50 + 70) / 4
    expect(t.average).toBe(60);
  });

  it("draws no average below two current points", () => {
    expect(trendSeries([scored(70), legacy(10), legacy(20)]).average).toBeNull();
    expect(trendSeries([legacy(10), legacy(20)])).toMatchObject({ current: [], average: null, total: 2 });
    expect(trendSeries([])).toEqual({ current: [], earlier: [], total: 0, average: null });
  });
});

describe("historyPatterns", () => {
  it("reads the current method only", () => {
    // Three legacy sessions above 70 would make a streak; with the method split they are ignored
    expect(historyPatterns([legacy(80), legacy(85), legacy(90)])).toEqual([]);
    expect(historyPatterns([scored(80), legacy(10), scored(85), scored(90)]).map((i) => i.message)).toContain(
      "Strong streak — 3 sessions above 70 in a row."
    );
    // A legacy dip in the middle does not break or join the run
    expect(historyPatterns([scored(30), legacy(95), scored(35), scored(38)]).map((i) => i.message)).toContain(
      "Tough stretch. Review your past debriefs for common patterns."
    );
  });
});

describe("compareSessions across scoring methods", () => {
  it("labels a legacy and a scorecard session as different methods, with no score delta", () => {
    const old = legacy(70, { timestamp: "2026-12-01T10:00:00.000Z" });
    const sc = scored(50, { timestamp: "2026-12-08T10:00:00.000Z" });
    const c = compareSessions(sc, old);
    expect(c.methods).toBe("different");
    expect(c.score).toEqual({ older: 70, newer: 50, delta: null, text: null, words: null });
    expect(c.summary.startsWith("Different scoring methods.")).toBe(true);
    expect(c.summary).not.toMatch(/Score (up|down)/);
  });

  it("keeps the delta when both sides use the same method", () => {
    const a = scored(40, { timestamp: "2026-12-01T10:00:00.000Z" });
    const b = scored(52, { timestamp: "2026-12-08T10:00:00.000Z" });
    expect(compareSessions(a, b)).toMatchObject({ methods: "same", score: { delta: 12, text: "+12" } });
    const l1 = legacy(40, { timestamp: "2026-12-01T10:00:00.000Z" });
    const l2 = legacy(30, { timestamp: "2026-12-08T10:00:00.000Z" });
    expect(compareSessions(l1, l2)).toMatchObject({ methods: "same", score: { delta: -10 } });
  });
});

describe("replays: practice, never progress", () => {
  const replayOf = (of: string, score: number | null, turn = 4) =>
    scored(score, { mode: "personal", schemaVersion: 3, replayOf: of, replayFromTurn: turn });

  it("leaves replays out of the session count, average and best, and counts them apart", () => {
    const g1 = scored(40, { mode: "personal" });
    const g2 = scored(60, { mode: "personal" });
    const sessions = [replayOf(g1.id, 100), g2, replayOf(g1.id, 90, 2), g1];
    expect(historyStats(sessions)).toEqual({ sessions: 2, replays: 2, scored: 2, earlier: 0, average: 50, best: 60 });
  });

  it("leaves replays off the trend line and its average", () => {
    const g1 = scored(40, { mode: "personal" });
    const g2 = scored(60, { mode: "personal" });
    const t = trendSeries([replayOf(g2.id, 100), g2, g1]);
    expect(t.current.map((p) => p.score)).toEqual([40, 60]);
    expect(t.total).toBe(2);
    expect(t.average).toBe(50);
  });

  it("leaves replays out of pattern insights", () => {
    const games = [scored(40, { mode: "personal" }), scored(42, { mode: "personal" }), scored(44, { mode: "personal" })];
    // Three high-scoring replays would make a "strong streak" if they counted
    const replays = [replayOf(games[0].id, 90), replayOf(games[0].id, 92), replayOf(games[0].id, 94)];
    const messages = historyPatterns([...replays, ...games]).map((i) => i.message);
    expect(messages).not.toContain("Strong streak — 3 sessions above 70 in a row.");
    expect(historyPatterns(replays)).toEqual([]);
  });

  it("nests each replay under its original, in stored order; a lone replay stands where it falls", () => {
    const g1 = scored(40, { mode: "personal" });
    const g2 = scored(60, { mode: "personal" });
    const r1 = replayOf(g1.id, 70);
    const r2 = replayOf(g1.id, 50, 2);
    const lone = replayOf("gone", 80);
    const groups = groupReplays([r1, g2, lone, r2, g1]);
    expect(groups.map((g) => g.session.id)).toEqual([g2.id, lone.id, g1.id]);
    expect(groups[0].replays).toEqual([]);
    expect(groups[1].replays).toEqual([]);
    expect(groups[2].replays.map((r) => r.id)).toEqual([r1.id, r2.id]);
  });

  it("a replay with no original id (the original was not saved) stands alone", () => {
    const g = scored(40, { mode: "personal" });
    const r = scored(60, { mode: "personal", schemaVersion: 3, replayFromTurn: 3 });
    expect(groupReplays([r, g]).map((x) => [x.session.id, x.replays.length])).toEqual([
      [r.id, 0],
      [g.id, 0],
    ]);
  });

  it("groups games only as games when there are no replays", () => {
    const sessions = [scored(40), legacy(50)];
    expect(groupReplays(sessions)).toEqual(sessions.map((session) => ({ session, replays: [] })));
  });
});
