import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PatternInsights from "@/components/PatternInsights";
import DrillHistory from "@/components/DrillHistory";
import ScoreTrend from "@/components/ScoreTrend";
import SessionCard, { TurnNotes } from "@/components/SessionCard";
import StatsRow from "@/components/StatsRow";
import CompareView from "@/components/CompareView";
import TurnTimeline from "@/components/TurnTimeline";
import type { PatternInsight } from "@/lib/patterns";
import type { SessionResult } from "@/lib/storage";
import type { Scorecard } from "@/lib/scorecard";
import { COMPETENCY_IDS } from "@/lib/rubric";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

function session(over: Partial<SessionResult> = {}): SessionResult {
  return {
    id: "s1",
    timestamp: "2026-12-03T10:00:00.000Z",
    scenario: { title: "Salary Negotiation", description: "", isCustom: false },
    strategy: { id: "hardball", name: "Hardball" },
    difficulty: "hard",
    score: 61,
    momentum: [50, 55, 60, 58, 62, 64],
    turns: [],
    debrief: { summary: "", annotations: [], tacticsUsed: [], missedOpportunities: [], languageFlags: [], keyTakeaway: "Hold the anchor longer." },
    ...over,
  };
}

const SCORECARD: Scorecard = {
  rubricVersion: 1,
  competencies: COMPETENCY_IDS.map((id) => ({
    id,
    level: id === "positions" ? 2 : 0,
    evidence: id === "positions" ? [{ turn: 1, quote: "x" }] : [],
    why: "",
  })),
  rewrites: [],
  nextTime: "Ask first.",
  languageFlags: [],
};

/** A scorecard session (the current method). */
function scored(over: Partial<SessionResult> = {}): SessionResult {
  return session({ schemaVersion: 2, scorecard: SCORECARD, ...over });
}

describe("PatternInsights display order", () => {
  it("lists weakness insights first and keeps the rest in their given order", () => {
    const insights: PatternInsight[] = [
      { type: "improvement", message: "A improving" },
      { type: "streak", message: "B streak" },
      { type: "weakness", message: "C weak" },
    ];
    const t = text(renderToStaticMarkup(<PatternInsights insights={insights} />));
    expect(t.indexOf("C weak")).toBeLessThan(t.indexOf("A improving"));
    expect(t.indexOf("A improving")).toBeLessThan(t.indexOf("B streak"));
  });

  it("does not mutate the insights it is given", () => {
    const insights: PatternInsight[] = [
      { type: "improvement", message: "A" },
      { type: "weakness", message: "W" },
    ];
    renderToStaticMarkup(<PatternInsights insights={insights} />);
    expect(insights.map((i) => i.message)).toEqual(["A", "W"]);
  });
});

describe("DrillHistory empty state", () => {
  it("renders for both modes", () => {
    expect(text(renderToStaticMarkup(<DrillHistory mode="client" />))).toContain("No drills yet");
    expect(text(renderToStaticMarkup(<DrillHistory mode="personal" />))).toContain("No drills yet");
  });

  it("shows the call to action only when a callback is passed", () => {
    expect(text(renderToStaticMarkup(<DrillHistory onStartDrill={() => {}} />))).toContain("Try a one-move drill");
    expect(text(renderToStaticMarkup(<DrillHistory />))).not.toContain("Try a one-move drill");
  });
});

describe("ScoreTrend with one session", () => {
  it("plots one point and says when the trend appears", () => {
    const html = renderToStaticMarkup(<ScoreTrend sessions={[scored()]} />);
    expect((html.match(/<circle/g) ?? []).length).toBe(1);
    expect(text(html)).toContain("1 down. Trend appears after 2.");
    expect(text(html)).not.toContain("avg");
  });

  it("keeps the average line and drops the note from two sessions", () => {
    const t = text(renderToStaticMarkup(<ScoreTrend sessions={[scored(), scored({ id: "s2", score: 70 })]} />));
    expect(t).toContain("avg");
    expect(t).not.toContain("1 down");
    expect(t).not.toContain("Earlier scoring");
  });
});

describe("ScoreTrend with Earlier scoring", () => {
  it("draws legacy sessions as a separate faint series, labelled, outside the line and the average", () => {
    const html = renderToStaticMarkup(
      <ScoreTrend sessions={[scored({ id: "a", score: 60 }), scored({ id: "b", score: 40 }), session({ id: "c", score: 95 })]} />
    );
    // Two scorecard points on the line, one hollow legacy point in its own group
    expect((html.match(/data-testid="trend-point"/g) ?? []).length).toBe(2);
    const earlier = html.match(/<g data-testid="trend-earlier"[\s\S]*?<\/g>/)?.[0] ?? "";
    expect((earlier.match(/<circle/g) ?? []).length).toBe(1);
    expect(text(html)).toContain("Earlier scoring: a different method, not in the line or the average.");
    // A text summary of both series for screen readers; the chart itself is hidden from them
    expect(text(html)).toContain("2 scorecard sessions on the line, average 50. 1 with the earlier scoring method, shown apart and not averaged.");
    expect(html).toMatch(/<svg viewBox="0 0 320 160" aria-hidden="true"/);
    // The average line is at 50 ((60 + 40) / 2), not 65 with the legacy 95 in it
    const chartH = 160 - 16 - 28;
    const avgY = 16 + chartH - (50 / 100) * chartH;
    expect(html).toContain(`y1="${avgY}"`);
  });

  it("with legacy sessions only: no line, no average, and the trend starts with the next game", () => {
    const html = renderToStaticMarkup(<ScoreTrend sessions={[session({ id: "a", score: 70 }), session({ id: "b", score: 50 })]} />);
    expect(html).not.toContain('data-testid="trend-point"');
    expect(text(html)).not.toContain("avg");
    expect(text(html)).not.toContain("1 down");
    expect(text(html)).toContain("Earlier scoring: a different method. Your trend starts with your next game.");
  });
});

describe("StatsRow", () => {
  it("averages scorecard sessions with a number only and says how many were scored", () => {
    const t = text(
      renderToStaticMarkup(
        <StatsRow sessions={[scored({ id: "a", score: 60 }), scored({ id: "b", score: 40 }), scored({ id: "c", score: null }), session({ id: "d", score: 95 })]} />
      )
    );
    expect(t).toMatch(/^4 Sessions 50 Avg Score 60 Best Score/);
    expect(t).toContain("2 scored. 1 with earlier scoring, not averaged.");
  });

  it("shows no note when every session is scored", () => {
    const html = renderToStaticMarkup(<StatsRow sessions={[scored({ id: "a", score: 60 }), scored({ id: "b", score: 70 })]} />);
    expect(html).not.toContain('data-testid="stats-scored"');
  });

  it("legacy only: dashes for the average and best", () => {
    const t = text(renderToStaticMarkup(<StatsRow sessions={[session({ id: "a", score: 70 })]} />));
    expect(t).toMatch(/^1 Sessions — Avg Score — Best Score 0 scored\. 1 with earlier scoring, not averaged\./);
  });
});

describe("CompareView across scoring methods", () => {
  const older = session({ id: "old", timestamp: "2026-12-01T10:00:00.000Z", score: 70, debrief: { ...session().debrief, tacticsUsed: ["Silence"] } });
  const newer = scored({ id: "new", timestamp: "2026-12-08T10:00:00.000Z", score: 67 });

  it("labels the score row and shows no delta", () => {
    const html = renderToStaticMarkup(<CompareView a={older} b={newer} onBack={() => {}} />);
    const scoreRow = html.match(/<section[^>]*data-testid="compare-score-row"[\s\S]*?<\/section>/)?.[0] ?? "";
    expect(text(scoreRow)).toMatch(/^Different scoring methods Earlier · Dec 1 70 Earlier scoring Later · Dec 8 67 Scorecard$/);
    expect(scoreRow).not.toContain('data-testid="compare-delta"');
    expect(text(html)).toContain("Different scoring methods.");
  });

  it("shows the competency row for the scorecard side only", () => {
    const html = renderToStaticMarkup(<CompareView a={older} b={newer} onBack={() => {}} />);
    const row = html.match(/<section[^>]*data-testid="compare-competency-row"[\s\S]*?<\/section>/)?.[0] ?? "";
    expect((row.match(/data-testid="compare-levels"/g) ?? []).length).toBe(1);
    expect(text(row)).not.toContain("Earlier · Dec 1");
    expect(text(row)).toContain("Later · Dec 8");
    expect(text(html)).not.toContain("Not rated by competency");
    // The one cell takes the full width; the two-sided score row keeps two columns
    expect(row).not.toContain("sm:grid-cols-2");
    const scoreRow = html.match(/<section[^>]*data-testid="compare-score-row"[\s\S]*?<\/section>/)?.[0] ?? "";
    expect(scoreRow).toContain("sm:grid-cols-2");
  });

  it("two scorecard sessions keep the Score row and its delta", () => {
    const a = scored({ id: "a", timestamp: "2026-12-01T10:00:00.000Z", score: 50 });
    const b = scored({ id: "b", timestamp: "2026-12-08T10:00:00.000Z", score: 67 });
    const html = renderToStaticMarkup(<CompareView a={a} b={b} onBack={() => {}} />);
    expect(text(html)).toContain("Score up 17.");
    expect(text(html)).not.toContain("Different scoring methods");
    expect(html).toContain('data-testid="compare-delta"');
  });
});

describe("CompareView across rubric versions", () => {
  const v1 = scored({ id: "v1", timestamp: "2026-12-01T10:00:00.000Z", score: 50, scorecard: { ...SCORECARD, rubricVersion: 1 } });
  const v2 = scored({ id: "v2", timestamp: "2026-12-08T10:00:00.000Z", score: 67, scorecard: { ...SCORECARD, rubricVersion: 2 } });

  it('notes "Rubric v1" on the v1 side only, under the score and the levels, and keeps the delta', () => {
    const html = renderToStaticMarkup(<CompareView a={v2} b={v1} onBack={() => {}} />);
    const scoreRow = html.match(/<section[^>]*data-testid="compare-score-row"[\s\S]*?<\/section>/)?.[0] ?? "";
    expect(text(scoreRow)).toMatch(/^Score Earlier · Dec 1 50 Rubric v1 Later · Dec 8 67 \+17/);
    expect(scoreRow).toContain('data-testid="compare-delta"');
    const row = html.match(/<section[^>]*data-testid="compare-competency-row"[\s\S]*?<\/section>/)?.[0] ?? "";
    expect((row.match(/data-testid="compare-levels"/g) ?? []).length).toBe(2);
    expect((html.match(/data-testid="compare-rubric-note"/g) ?? []).length).toBe(2);
    expect(text(row)).toMatch(/Earlier · Dec 1 .* Rubric v1 Later · Dec 8/);
    expect(text(html)).toContain("Score up 17.");
    expect(text(html)).not.toContain("Rubric v2");
  });

  it("adds no note when both sides share a rubric version", () => {
    for (const version of [1, 2]) {
      const a = scored({ id: "a", timestamp: "2026-12-01T10:00:00.000Z", scorecard: { ...SCORECARD, rubricVersion: version } });
      const b = scored({ id: "b", timestamp: "2026-12-08T10:00:00.000Z", scorecard: { ...SCORECARD, rubricVersion: version } });
      expect(renderToStaticMarkup(<CompareView a={a} b={b} onBack={() => {}} />)).not.toContain("compare-rubric-note");
    }
  });

  it("a legacy session beside a v1 scorecard keeps the scoring-method labels, not a rubric note", () => {
    const html = renderToStaticMarkup(<CompareView a={session({ id: "old", timestamp: "2026-11-01T10:00:00.000Z" })} b={v1} onBack={() => {}} />);
    expect(html).not.toContain("compare-rubric-note");
    expect(text(html)).toContain("Different scoring methods.");
  });
});

describe("TurnTimeline stance reason", () => {
  it("shows the reason next to the stance delta, and nothing when there is none", () => {
    const html = renderToStaticMarkup(
      <TurnTimeline
        annotations={["Turn 1: Opened.", "Turn 2: Asked."]}
        details={[
          { user: "u1", them: "t1", delta: 6, reason: "Heard the value, still worried about the budget." },
          { user: "u2", them: "t2", delta: -2, reason: null },
        ]}
        expanded={[1, 2]}
        mode="client"
      />
    );
    expect(text(html)).toContain("Stance +6 · Heard the value, still worried about the budget.");
    expect(html).toContain('data-testid="turn-reason-1"');
    expect(html).not.toContain('data-testid="turn-reason-2"');
    expect(text(html)).toMatch(/Stance −2 *$/);
  });

  it("cleans a reason again before showing it", () => {
    const html = renderToStaticMarkup(
      <TurnTimeline annotations={["Turn 1: x"]} details={[{ user: "u", them: "t", delta: 1, reason: "{\"json\": 1}" }]} expanded={[1]} />
    );
    expect(html).not.toContain('data-testid="turn-reason-1"');
  });
});

describe("SessionCard summary row", () => {
  it("leads with strategy · difficulty · date, then a one-line clamped takeaway and the tags", () => {
    const html = renderToStaticMarkup(
      <SessionCard session={session({ strategyGuess: { guessedId: "hardball", correct: true } } as Partial<SessionResult>)} />
    );
    expect(text(html)).toMatch(/Hardball · Hard · (Today|Yesterday|\d+ days ago|Dec 3)/);
    expect(html).toMatch(/class="[^"]*line-clamp-1[^"]*"[^>]*data-testid="session-takeaway"/);
    expect(text(html)).toContain("Hold the anchor longer.");
    expect(text(html)).toContain("Salary Negotiation");
    expect(html).toContain('data-testid="guess-tag"');
    expect(text(html)).toContain("read");
  });

  it("tags a legacy session's score as Earlier scoring, and a scorecard session not at all", () => {
    expect(renderToStaticMarkup(<SessionCard session={session()} />)).toContain('data-testid="earlier-scoring-tag"');
    expect(renderToStaticMarkup(<SessionCard session={scored()} />)).not.toContain('data-testid="earlier-scoring-tag"');
  });

  it("tags a Client conversation the user wrapped up, and nothing else", () => {
    const turns = (n: number) => Array.from({ length: n }, (_, i) => ({ turnNumber: i + 1, userMessage: `u${i}`, aiResponse: `a${i}`, momentum: 50 }));
    const wrapped = renderToStaticMarkup(<SessionCard session={scored({ mode: "client", turns: turns(4) })} />);
    expect(wrapped).toContain('data-testid="wrapped-up-tag"');
    expect(text(wrapped)).toContain("Wrapped up at turn 4");
    for (const s of [scored({ mode: "client", turns: turns(6) }), scored({ mode: "personal", turns: turns(4) }), scored()]) {
      expect(renderToStaticMarkup(<SessionCard session={s} />)).not.toContain('data-testid="wrapped-up-tag"');
    }
  });

  it("omits the takeaway line when there is none", () => {
    const html = renderToStaticMarkup(<SessionCard session={session({ debrief: { ...session().debrief, keyTakeaway: "" } })} />);
    expect(html).not.toContain('data-testid="session-takeaway"');
  });
});

describe("History card turn notes with stance reasons", () => {
  const turns = [
    { turnNumber: 1, userMessage: "a", aiResponse: "b", momentum: 56, stanceReason: "Named the value before the price." },
    { turnNumber: 2, userMessage: "c", aiResponse: "d", momentum: 52 },
  ];

  it("shows each turn's change and reason under its note; a turn without a reason shows none", () => {
    const html = renderToStaticMarkup(
      <TurnNotes annotations={[{ turnNumber: 1, text: "Opened." }, { turnNumber: 2, text: "Asked." }]} turns={turns} client />
    );
    expect(text(html)).toBe("Turn-by-Turn Opened. Stance +6 · Named the value before the price. Asked.");
    expect(html).not.toContain('data-testid="session-turn-reason-2"');
  });

  it("says Momentum in Personal sessions", () => {
    const html = renderToStaticMarkup(<TurnNotes annotations={[{ turnNumber: 1, text: "Opened." }]} turns={turns} client={false} />);
    expect(text(html)).toContain("Momentum +6 · Named the value before the price.");
  });

  it("lists turns with a reason when there are no notes, and renders nothing when there is neither", () => {
    expect(text(renderToStaticMarkup(<TurnNotes annotations={[]} turns={turns} client />))).toBe(
      "Turn-by-Turn Turn 1 Stance +6 · Named the value before the price."
    );
    expect(renderToStaticMarkup(<TurnNotes annotations={[]} turns={[turns[1]]} client />)).toBe("");
  });

  it("keeps a reason for a turn with no note, and shows a reason once when a turn has two notes", () => {
    const withReasons = [
      turns[0],
      { turnNumber: 2, userMessage: "c", aiResponse: "d", momentum: 52, stanceReason: "Gave ground without asking." },
    ];
    const missing = renderToStaticMarkup(<TurnNotes annotations={[{ turnNumber: 2, text: "Asked." }]} turns={withReasons} client />);
    expect(text(missing)).toBe(
      "Turn-by-Turn Turn 1 Stance +6 · Named the value before the price. Asked. Stance −4 · Gave ground without asking."
    );
    const doubled = renderToStaticMarkup(
      <TurnNotes annotations={[{ turnNumber: 1, text: "Opened." }, { turnNumber: 1, text: "Held." }]} turns={turns} client />
    );
    expect(text(doubled)).toBe("Turn-by-Turn Opened. Held. Stance +6 · Named the value before the price.");
    expect(doubled.split('data-testid="session-turn-reason-1"').length).toBe(2);
  });
});
