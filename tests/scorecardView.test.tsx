import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ScorecardView, {
  ClientFlags,
  CompetencyStrip,
  NextTime,
  OverallScore,
  PRACTICE_FEEDBACK_LINE,
  Rewrites,
} from "@/components/Scorecard";
import SessionCard from "@/components/SessionCard";
import StatsRow from "@/components/StatsRow";
import ScoreTrend from "@/components/ScoreTrend";
import { verifyScorecard } from "@/lib/scorecard";
import type { SessionResult } from "@/lib/storage";
import { OPPONENT_TURNS, USER_TURNS, graderReply } from "./helpers/debrief";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const reply = graderReply({
  languageFlags: [{ turn: 5, quote: "We have another client waiting for that slot.", issue: "Possible false urgency." }],
});
const scorecard = verifyScorecard(reply, USER_TURNS)!.scorecard;

describe("CompetencyStrip", () => {
  it("renders every competency with its level, why and first quote with its turn", () => {
    const html = renderToStaticMarkup(<CompetencyStrip scorecard={scorecard} />);
    const t = text(html);
    expect((html.match(/data-testid="competency-(?!strip)/g) ?? []).length).toBe(6);
    expect(t).toContain("Discovery and questioning");
    expect(t).toContain("Competent");
    expect(t).toContain("Strong");
    expect(t).toContain("Tied the fee to an outcome the client stated.");
    expect(t).toContain("“That is tied to the two weeks of onboarding you said you lose every quarter.” Turn 3");
  });

  it("lists observed competencies first, then the not observed ones, each in rubric order", () => {
    const thin = {
      competencies: scorecard.competencies.map((c) =>
        c.id === "discovery" || c.id === "value" ? { ...c, level: 0 as const, evidence: [], why: "Not observed in this conversation." } : c
      ),
    };
    const html = renderToStaticMarkup(<CompetencyStrip scorecard={thin} />);
    const order = [...html.matchAll(/data-testid="competency-(?!strip)([a-z]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(["listening", "objections", "positions", "closing", "discovery", "value"]);
    expect(html).toMatch(/data-testid="competency-discovery" data-level="0"/);
  });

  it("renders a turn button with a 44px target only when the page can jump to the turn", () => {
    const withJump = renderToStaticMarkup(<CompetencyStrip scorecard={scorecard} onJumpToTurn={() => {}} />);
    expect(withJump).toContain('aria-label="Show turn 3"');
    expect(withJump).toMatch(/min-h-\[44px\] min-w-\[44px\]/);
    expect(renderToStaticMarkup(<CompetencyStrip scorecard={scorecard} />)).not.toContain("<button");
  });

  it("renders quotes as text, never markup", () => {
    const turns = [...USER_TURNS];
    turns[0] = "<img src=x onerror=alert(1)> what matters most to you?";
    const sc = verifyScorecard(
      graderReply({
        competencies: [{ id: "discovery", level: 2, evidence: [{ turn: 1, quote: "<img src=x onerror=alert(1)>" }], why: "x" }],
      }),
      turns
    )!.scorecard;
    const html = renderToStaticMarkup(<CompetencyStrip scorecard={sc} />);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("NextTime, Rewrites and ClientFlags", () => {
  it("shows what to change next time, and nothing when empty", () => {
    expect(text(renderToStaticMarkup(<NextTime text={scorecard.nextTime} />))).toBe(
      "What to change next time After answering an objection, ask whether it is resolved before moving on."
    );
    expect(renderToStaticMarkup(<NextTime text="" />)).toBe("");
  });

  it("shows each rewrite as You said / Stronger with the competency and turn", () => {
    const t = text(renderToStaticMarkup(<Rewrites rewrites={scorecard.rewrites} />));
    expect(t).toContain("Say this instead");
    expect(t).toContain("Objections Turn 4 You said I hear the budget concern. Stronger I hear the budget concern. Is it the total");
    expect(renderToStaticMarkup(<Rewrites rewrites={[]} />)).toBe("");
  });

  it("labels language flags a practice aid, not scored", () => {
    const t = text(renderToStaticMarkup(<ClientFlags flags={scorecard.languageFlags} />));
    expect(t).toContain("Language flags Practice aid. Not scored.");
    expect(t).toContain("“We have another client waiting for that slot.” Turn 5 Possible false urgency.");
    expect(renderToStaticMarkup(<ClientFlags flags={[]} />)).toBe("");
  });
});

describe("OverallScore", () => {
  it("shows the dial without a band label, coverage, difficulty and the practice line", () => {
    const html = renderToStaticMarkup(<OverallScore score={89} observed={6} difficultyLabel="Hard" />);
    const t = text(html);
    expect(html).toContain('data-testid="debrief-dial"');
    expect(t).toContain("89");
    expect(t).not.toMatch(/Masterful|Strong|Solid/);
    expect(t).toContain("6 of 6 observed · Hard");
    expect(t).toContain(PRACTICE_FEEDBACK_LINE);
    expect(PRACTICE_FEEDBACK_LINE).toBe("Practice feedback, not a performance rating.");
  });

  it("keeps the practice line beside the number, after the coverage", () => {
    const html = renderToStaticMarkup(<OverallScore score={70} observed={4} />);
    expect(html.indexOf('data-testid="overall-practice-line"')).toBeGreaterThan(html.indexOf('data-testid="coverage"'));
    expect(text(html)).toContain(PRACTICE_FEEDBACK_LINE);
  });

  it("shows no number when there is not enough evidence", () => {
    const html = renderToStaticMarkup(<OverallScore score={null} observed={1} />);
    expect(text(html)).toContain("Not enough evidence for an overall score.");
    expect(text(html)).toContain("1 of 6 observed");
    expect(html).not.toContain("<svg");
  });
});

describe("ScorecardView order (History)", () => {
  it("renders strip, next time, rewrites, flags, then the overall score", () => {
    const html = renderToStaticMarkup(<ScorecardView scorecard={scorecard} score={89} />);
    const at = (id: string) => html.indexOf(`data-testid="${id}"`);
    const ids = ["competency-strip", "next-time", "rewrites", "client-flags", "overall-score"];
    expect(ids.map(at).every((v, i, a) => v > -1 && (i === 0 || v > a[i - 1]))).toBe(true);
  });
});

function v2Session(score: number | null): SessionResult {
  return {
    id: "v2",
    timestamp: "2026-12-03T10:00:00.000Z",
    scenario: { title: "Client Pushback", description: "", isCustom: false },
    strategy: { id: "hardball", name: "Hardball" },
    difficulty: "medium",
    schemaVersion: 2,
    score,
    momentum: [],
    turns: USER_TURNS.map((u, i) => ({ turnNumber: i + 1, userMessage: u, aiResponse: OPPONENT_TURNS[i], momentum: 50 })),
    scorecard,
    debrief: { summary: scorecard.nextTime, annotations: [], tacticsUsed: [], missedOpportunities: [], languageFlags: [], keyTakeaway: scorecard.nextTime },
  };
}

describe("History with scorecard sessions", () => {
  it("SessionCard shows a dash, not a number, for a session without an overall score", () => {
    const html = renderToStaticMarkup(<SessionCard session={v2Session(null)} />);
    expect(text(html)).toContain("— No overall score");
    expect(text(html)).toContain(scorecard.nextTime);
  });

  it("StatsRow counts every session but averages only scored ones", () => {
    const t = text(renderToStaticMarkup(<StatsRow sessions={[v2Session(null), v2Session(80), { ...v2Session(60), id: "b" }]} />));
    expect(t).toContain("3 Sessions 70 Avg Score 80 Best Score");
    expect(text(renderToStaticMarkup(<StatsRow sessions={[v2Session(null)]} />))).toContain("1 Sessions — Avg Score — Best Score");
  });

  it("ScoreTrend plots only sessions with a score", () => {
    const html = renderToStaticMarkup(<ScoreTrend sessions={[v2Session(null), v2Session(70)]} />);
    expect((html.match(/<circle/g) ?? []).length).toBe(1);
    expect(text(renderToStaticMarkup(<ScoreTrend sessions={[v2Session(null)]} />))).toContain("Complete more sessions to see your trend.");
  });
});

describe("CompareView with scorecard sessions", () => {
  it("shows competency levels and drops the legacy tactics and missed rows when both have scorecards", async () => {
    const { default: CompareView } = await import("@/components/CompareView");
    const older = { ...v2Session(70), id: "o", timestamp: "2026-12-01T10:00:00.000Z" };
    const html = renderToStaticMarkup(<CompareView a={older} b={v2Session(null)} onBack={() => {}} />);
    const t = text(html);
    expect(t).toContain("Competencies");
    expect((html.match(/data-testid="compare-levels"/g) ?? []).length).toBe(2);
    expect(t).not.toContain("Tactics used");
    expect(t).toContain("Scores unavailable.");
  });
});
