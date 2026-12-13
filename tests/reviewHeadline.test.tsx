import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ReviewHeadline, { SuggestedReplay } from "@/components/ReviewHeadline";
import DebriefScreen from "@/components/DebriefScreen";
import { PRACTICE_FEEDBACK_LINE } from "@/components/Scorecard";
import { COMPETENCY_IDS, type CompetencyId } from "@/lib/rubric";
import { levelsOf, type ReplayOrigin } from "@/lib/replay";
import type { DebriefData, Message } from "@/lib/game";
import type { GameController } from "@/lib/useGame";
import type { Scorecard } from "@/lib/scorecard";
import type { Mode } from "@/lib/modes";
import { CURVEBALLS } from "@/lib/curveballs";
import { markFairnessAnswered, resetFairnessForTests } from "@/lib/feedback";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const count = (html: string, needle: string) => html.split(needle).length - 1;
const at = (html: string, id: string) => html.indexOf(`data-testid="${id}"`);
const noop = () => {};

const LEVELS: Partial<Record<CompetencyId, 0 | 1 | 2 | 3>> = { discovery: 2, objections: 1, positions: 2 };
const USER = Array.from({ length: 6 }, (_, i) => `I can do 170K for move ${i + 1}, if the start date moves.`);

function scorecard(rewrites = 3): Scorecard {
  return {
    rubricVersion: 2,
    competencies: COMPETENCY_IDS.map((id) => {
      const level = LEVELS[id] ?? 0;
      return { id, level, evidence: level > 0 ? [{ turn: 2, quote: "I can do 170K" }] : [], why: level > 0 ? "Named a number." : "" };
    }),
    rewrites: Array.from({ length: rewrites }, (_, i) => ({
      turn: i + 2,
      original: USER[i + 1],
      better: `Stronger line ${i + 1}.`,
      competency: "objections" as CompetencyId,
    })),
    nextTime: "Answer the objection before you restate the number.",
    languageFlags: [{ turn: 5, quote: "this offer ends today", issue: "Pressure claim." }],
  };
}

function debrief(over: Partial<DebriefData> = {}): DebriefData {
  return {
    scorecard: scorecard(),
    overallScore: 56,
    observed: 3,
    strategy: "hardball",
    strategyLabel: "Hardball",
    annotations: Array.from({ length: 6 }, (_, i) => `Turn ${i + 1}: note ${i + 1}`),
    ...over,
  };
}

describe("SuggestedReplay", () => {
  it("Client copy: the client cooled, with the stance drop", () => {
    const t = text(renderToStaticMarkup(<SuggestedReplay turn={4} delta={-18} mode="client" onReplay={noop} />));
    expect(t).toContain("Suggested replay");
    expect(t).toContain("Replay turn 4, where the client cooled");
    expect(t).toContain("Stance −18 on that turn");
  });

  it("Personal copy: you lost ground, with the momentum drop", () => {
    const t = text(renderToStaticMarkup(<SuggestedReplay turn={3} delta={-6} mode="personal" onReplay={noop} />));
    expect(t).toContain("Replay turn 3, where you lost ground");
    expect(t).toContain("Momentum −6 on that turn");
  });
});

describe("ReviewHeadline", () => {
  it("overall, How this is assessed, next time, one rewrite with Try this line, then the suggested replay", () => {
    const html = renderToStaticMarkup(
      <ReviewHeadline
        debrief={debrief()}
        difficultyLabel="Medium"
        onTryLine={noop}
        suggested={{ turn: 4, delta: -10, mode: "client", onReplay: noop }}
      />
    );
    const ids = ["overall-score", "debrief-how-assessed", "next-time", "rewrites", "try-line", "suggested-replay"];
    const pos = ids.map((id) => at(html, id));
    expect(pos.every((v, i) => v > -1 && (i === 0 || v > pos[i - 1]))).toBe(true);
    expect(count(html, 'data-testid="rewrite"')).toBe(1);
    expect(text(html)).toContain("Stronger line 1.");
    expect(text(html)).not.toContain("Stronger line 2.");
    expect(text(html)).toContain("3 of 6 observed · Medium");
    // The practice line stays beside the number (the review repeats it in its footnote)
    expect(count(text(html), PRACTICE_FEEDBACK_LINE)).toBe(1);
    expect(at(html, "overall-practice-line")).toBeLessThan(at(html, "debrief-how-assessed"));
    expect(html).toContain('href="/about#assessment"');
  });

  it("no number: the coverage line leads; no rewrite, no suggestion, no plan chip without them", () => {
    const html = renderToStaticMarkup(
      <ReviewHeadline debrief={debrief({ overallScore: null, observed: 1, scorecard: scorecard(0) })} />
    );
    expect(text(html)).toContain("Not enough evidence for an overall score.");
    expect(text(html)).toContain("1 of 6 observed");
    expect(html).not.toContain('data-testid="rewrites"');
    expect(html).not.toContain('data-testid="suggested-replay"');
    expect(html).not.toContain('data-testid="plan-chip"');
    expect(html).not.toContain('data-testid="try-line"');
  });

  it("a prep game shows the plan chip beside the overall", () => {
    const html = renderToStaticMarkup(
      <ReviewHeadline debrief={debrief({ planAdherence: { score: 68, assessment: "x", stuckTo: [], deviations: [] } })} />
    );
    expect(text(html)).toContain("Plan 68");
    expect(at(html, "plan-chip")).toBeLessThan(at(html, "next-time"));
  });
});

/** The live review rendered from a game controller holding a finished game. */
function review({
  mode = "personal",
  momentum = [50, 46, 52, 40, 50, 55, 60],
  replayOrigin = null,
  sessionToken = "tok",
  opening = null,
  d = debrief(),
  curveballTurn = null,
  sessionStartedAt = null,
}: {
  mode?: Mode;
  momentum?: number[];
  replayOrigin?: ReplayOrigin | null;
  sessionToken?: string | null;
  opening?: { message: string; replyMac: string } | null;
  d?: DebriefData;
  curveballTurn?: number | null;
  sessionStartedAt?: number | null;
} = {}): string {
  const messages: Message[] = USER.flatMap((u, i) => [
    { role: "user" as const, content: u },
    { role: "assistant" as const, content: `Their reply ${i + 1}.` },
  ]);
  const game = {
    setup: { scenario: "A scenario.", strategyChoice: "hardball", difficulty: "medium", isCustomScenario: false, mode },
    state: {
      debrief: d,
      messages,
      momentumHistory: momentum,
      stanceReasons: [],
      curveball: curveballTurn ? CURVEBALLS[0] : null,
      curveballTurn,
      sessionToken,
      sessionStartedAt,
      opening,
      replayOrigin,
      replayError: null,
      strategyGuess: null,
      showToast: true,
      wrapUpTurn: null,
    },
    isClient: mode === "client",
    startReplay: noop,
    startOver: noop,
    replayErrorRef: { current: null },
    resetGame: noop,
    storageAvailable: true,
    goTo: noop,
  } as unknown as GameController;
  return renderToStaticMarkup(<DebriefScreen game={game} />);
}

describe("DebriefScreen: feedback", () => {
  afterEach(() => resetFairnessForTests());

  for (const mode of ["client", "personal"] as Mode[]) {
    it(`${mode}: the fairness question and the feedback link sit under the actions, above the footnote`, () => {
      const html = review({ mode });
      expect(at(html, "review-feedback")).toBeGreaterThan(at(html, "debrief-actions-column"));
      expect(at(html, "review-feedback")).toBeLessThan(at(html, "debrief-footnote"));
      expect(at(html, "fairness-question")).toBeGreaterThan(-1);
      expect(text(html)).toContain("Was this feedback fair?");
      expect(html).toContain('href="mailto:hello@kitarun.com?subject=TableStakes%20feedback"');
      expect(count(html, 'data-testid="review-feedback-link"')).toBe(1);
    });
  }

  it("a replay's review leaves the question out once its game was answered, and keeps the link", () => {
    const origin: ReplayOrigin = {
      of: "g1",
      fromTurn: 3,
      beforeLine: USER[2],
      beforeLevels: levelsOf(scorecard().competencies),
      strategyId: "hardball",
    };
    expect(at(review({ replayOrigin: origin }), "fairness-question")).toBeGreaterThan(-1);
    markFairnessAnswered("tok");
    const html = review({ replayOrigin: origin });
    expect(at(html, "fairness-question")).toBe(-1);
    expect(at(html, "review-feedback-link")).toBeGreaterThan(-1);
  });
});

describe("DebriefScreen: headline first", () => {
  it("reads headline, scorecard, more rewrites, flags, who they were, turn by turn, then the footnote", () => {
    const html = review();
    const ids = [
      "review-headline",
      "overall-score",
      "overall-practice-line",
      "next-time",
      "rewrites",
      "suggested-replay",
      "competency-strip",
      "more-rewrites",
      "client-flags",
      "strategy-reveal",
      "turn-row-1",
      "debrief-actions-column",
      "debrief-footnote",
      "debrief-ai-line",
      "debrief-practice-line",
    ];
    const pos = ids.map((id) => at(html, id));
    expect(pos.every((v, i) => v > -1 && (i === 0 || v > pos[i - 1]))).toBe(true);
    // The first rewrite in the headline, the other two under the strip; each can be tried
    expect(count(html, 'data-testid="rewrite"')).toBe(3);
    expect(count(html, 'data-testid="try-line"')).toBe(3);
    expect(text(html)).toContain("More rewrites");
    // One AI line, at the bottom; the practice line under the number and again at the bottom
    expect(count(text(html), "AI assessment. Not professional advice.")).toBe(1);
    expect(count(text(html), PRACTICE_FEEDBACK_LINE)).toBe(2);
  });

  it("Personal: suggests the turn where momentum dropped most (turn 3: −12, turn 1 is not replayable)", () => {
    const t = text(review());
    expect(t).toContain("Replay turn 3, where you lost ground");
    expect(t).toContain("Momentum −12 on that turn");
  });

  it("no Replay from here on a closed turn row", () => {
    const html = review();
    expect(html).not.toContain('data-testid="replay-from-');
    expect(html).not.toContain('data-testid="start-over-');
  });

  it("Client pack: turn 1 counts (it follows the client's opening)", () => {
    const t = text(
      review({ mode: "client", momentum: [50, 20, 38, 50, 62, 75, 72], opening: { message: "Hello.", replyMac: "m" } })
    );
    expect(t).toContain("Replay turn 1, where the client cooled");
    expect(t).toContain("Stance −30 on that turn");
  });

  it("no suggestion when nothing dropped, or without the sealed session", () => {
    expect(review({ momentum: [50, 52, 54, 56, 58, 60, 62] })).not.toContain('data-testid="suggested-replay"');
    expect(review({ sessionToken: null })).not.toContain('data-testid="suggested-replay"');
  });

  it("skips the curveball's turn for the next-largest drop (Hard)", () => {
    const momentum = [50, 52, 45, 33, 40, 45, 50];
    expect(text(review({ momentum }))).toContain("Replay turn 3, where you lost ground");
    const t = text(review({ momentum, curveballTurn: 3 }));
    expect(t).toContain("Replay turn 2, where you lost ground");
    expect(t).toContain("Momentum −7 on that turn");
  });

  it("no suggestion once the session is too old to replay", () => {
    expect(review({ sessionStartedAt: Date.now() - 60_000 })).toContain('data-testid="suggested-replay"');
    expect(review({ sessionStartedAt: Date.now() - 25 * 60 * 60 * 1000 })).not.toContain('data-testid="suggested-replay"');
  });

  it("a replay's review: the comparison leads and no replay is suggested", () => {
    const origin: ReplayOrigin = {
      of: "g1",
      fromTurn: 3,
      beforeLine: "Before.",
      beforeLevels: levelsOf(COMPETENCY_IDS.map((id) => ({ id, level: 0 }))),
      strategyId: "hardball",
    };
    const html = review({ replayOrigin: origin });
    expect(at(html, "replay-comparison")).toBeGreaterThan(-1);
    expect(at(html, "replay-comparison")).toBeLessThan(at(html, "review-headline"));
    expect(html).not.toContain('data-testid="suggested-replay"');
  });

  it("only one rewrite: no More rewrites section", () => {
    const html = review({ d: debrief({ scorecard: scorecard(1) }) });
    expect(count(html, 'data-testid="rewrite"')).toBe(1);
    expect(html).not.toContain('data-testid="more-rewrites"');
  });
});
