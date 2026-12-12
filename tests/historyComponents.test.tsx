import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PatternInsights from "@/components/PatternInsights";
import DrillHistory from "@/components/DrillHistory";
import ScoreTrend from "@/components/ScoreTrend";
import SessionCard from "@/components/SessionCard";
import type { PatternInsight } from "@/lib/patterns";
import type { SessionResult } from "@/lib/storage";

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
  it("shows the call to action only when a callback is passed", () => {
    expect(text(renderToStaticMarkup(<DrillHistory onStartDrill={() => {}} />))).toContain("Try a one-move drill");
    expect(text(renderToStaticMarkup(<DrillHistory />))).not.toContain("Try a one-move drill");
  });
});

describe("ScoreTrend with one session", () => {
  it("plots one point and says when the trend appears", () => {
    const html = renderToStaticMarkup(<ScoreTrend sessions={[session()]} />);
    expect((html.match(/<circle/g) ?? []).length).toBe(1);
    expect(text(html)).toContain("1 down. Trend appears after 2.");
    expect(text(html)).not.toContain("avg");
  });

  it("keeps the average line and drops the note from two sessions", () => {
    const t = text(renderToStaticMarkup(<ScoreTrend sessions={[session(), session({ id: "s2", score: 70 })]} />));
    expect(t).toContain("avg");
    expect(t).not.toContain("1 down");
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

  it("omits the takeaway line when there is none", () => {
    const html = renderToStaticMarkup(<SessionCard session={session({ debrief: { ...session().debrief, keyTakeaway: "" } })} />);
    expect(html).not.toContain('data-testid="session-takeaway"');
  });
});
