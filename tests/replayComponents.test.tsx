import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import TurnTimeline, { type TurnDetail } from "@/components/TurnTimeline";
import { Rewrites } from "@/components/Scorecard";
import ReplayComparison, { ReplayBanner } from "@/components/ReplayComparison";
import SessionCard from "@/components/SessionCard";
import StatsRow from "@/components/StatsRow";
import type { SessionResult } from "@/lib/storage";
import type { Rewrite } from "@/lib/scorecard";
import { COMPETENCY_IDS, type CompetencyId } from "@/lib/rubric";
import { levelsOf, REPLAY_TOO_OLD, REPLAY_UNAVAILABLE } from "@/lib/replay";
import DebriefFailureCard from "@/components/DebriefFailureCard";
import { SERVICE_UNAVAILABLE } from "@/lib/serviceUnavailable";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const count = (html: string, needle: string) => html.split(needle).length - 1;

const ANNOTATIONS = Array.from({ length: 6 }, (_, i) => `Turn ${i + 1}: note ${i + 1}`);
const DETAILS: TurnDetail[] = Array.from({ length: 6 }, (_, i) => ({ user: `you ${i + 1}`, them: `them ${i + 1}`, delta: 1 }));
const noop = () => {};
const ALL = [1, 2, 3, 4, 5, 6];

describe("TurnTimeline: Replay from here", () => {
  it("only an expanded row shows its replay action, under the turn's detail", () => {
    const closed = renderToStaticMarkup(
      <TurnTimeline annotations={ANNOTATIONS} details={DETAILS} replay={{ from: 2, onReplay: noop, onStartOver: noop }} />
    );
    expect(closed).not.toContain("Replay from here");
    expect(closed).not.toContain("Start over");
    const open = renderToStaticMarkup(
      <TurnTimeline annotations={ANNOTATIONS} details={DETAILS} expanded={[1, 4]} replay={{ from: 2, onReplay: noop, onStartOver: noop }} />
    );
    expect(count(open, "Replay from here")).toBe(1);
    expect(open).toContain('data-testid="replay-from-4"');
    expect(count(open, ">Start over<")).toBe(1);
    expect(open.indexOf('data-testid="turn-detail-4"')).toBeLessThan(open.indexOf('data-testid="replay-from-4"'));
    expect(open.indexOf('data-testid="turn-detail-1"')).toBeLessThan(open.indexOf('data-testid="start-over-1"'));
  });

  it("a game the user opened: Start over on turn 1, Replay from here on turns 2-6", () => {
    const html = renderToStaticMarkup(
      <TurnTimeline annotations={ANNOTATIONS} details={DETAILS} expanded={ALL} replay={{ from: 2, onReplay: noop, onStartOver: noop }} />
    );
    expect(html).toContain('data-testid="start-over-1"');
    expect(html).not.toContain('data-testid="replay-from-1"');
    for (let t = 2; t <= 6; t++) expect(html).toContain(`data-testid="replay-from-${t}"`);
    expect(count(html, "Replay from here")).toBe(5);
    expect(count(html, ">Start over<")).toBe(1);
    // The accessible name keeps the visible words and adds the turn
    expect(text(html)).toContain("Replay from here (turn 4)");
  });

  it("a client pack (opened by the client): every turn, turn 1 included, can be replayed", () => {
    const html = renderToStaticMarkup(
      <TurnTimeline annotations={ANNOTATIONS} details={DETAILS} mode="client" expanded={ALL} replay={{ from: 1, onReplay: noop, onStartOver: noop }} />
    );
    expect(count(html, "Replay from here")).toBe(6);
    expect(html).not.toContain("Start over");
  });

  it("no replay actions outside the live review, or on rows without the turn's detail", () => {
    expect(renderToStaticMarkup(<TurnTimeline annotations={ANNOTATIONS} details={DETAILS} expanded={ALL} />)).not.toContain("Replay from here");
    const partial = renderToStaticMarkup(
      <TurnTimeline annotations={ANNOTATIONS} details={DETAILS.slice(0, 3)} expanded={ALL} replay={{ from: 2, onReplay: noop }} />
    );
    expect(count(partial, "Replay from here")).toBe(2);
    // Without onStartOver, turn 1 offers nothing
    expect(partial).not.toContain("Start over");
  });
});

describe("Rewrites: Try this line", () => {
  const rewrites: Rewrite[] = [
    { turn: 4, original: "I need 170K.", better: "If base is fixed, then 170K from January.", competency: "objections" },
    { turn: 2, original: "Fine.", better: "What would make this work?", competency: "discovery" },
  ];

  it("offers Try this line on each rewrite in the live review", () => {
    const html = renderToStaticMarkup(<Rewrites rewrites={rewrites} onTryLine={noop} />);
    expect(count(html, 'data-testid="try-line"')).toBe(2);
    expect(text(html)).toContain("Try this line (turn 4)");
  });

  it("not in History (no handler)", () => {
    expect(renderToStaticMarkup(<Rewrites rewrites={rewrites} />)).not.toContain("Try this line");
  });
});

describe("ReplayComparison", () => {
  const lv = (over: Partial<Record<CompetencyId, number>>) => COMPETENCY_IDS.map((id) => ({ id, level: over[id] ?? 0 }));

  it("shows the line before and in the replay, and only the competencies that changed", () => {
    const t = text(
      renderToStaticMarkup(
        <ReplayComparison
          fromTurn={4}
          beforeLine="I need 170K."
          replayLine="If base is fixed, then 170K from January."
          beforeLevels={levelsOf(lv({ objections: 1, positions: 2 }))}
          afterLevels={lv({ objections: 2, positions: 2 })}
        />
      )
    );
    expect(t).toContain("Replay from turn 4");
    expect(t).toContain("Practice. Not averaged.");
    expect(t).toContain("Before I need 170K.");
    expect(t).toContain("Replay If base is fixed, then 170K from January.");
    expect(t).toContain("Handling objections: Weak → Competent");
    expect(t).not.toContain("Positions and concessions:");
  });

  it("says so when no level changed", () => {
    const html = renderToStaticMarkup(
      <ReplayComparison fromTurn={2} beforeLine="a" replayLine="b" beforeLevels={levelsOf(lv({ value: 2 }))} afterLevels={lv({ value: 2 })} />
    );
    expect(html).toContain('data-testid="replay-no-change"');
    expect(html).not.toContain('data-testid="replay-change"');
  });

  it("shows at most three changes", () => {
    const html = renderToStaticMarkup(
      <ReplayComparison
        fromTurn={2}
        beforeLine="a"
        replayLine="b"
        beforeLevels={levelsOf(lv({}))}
        afterLevels={lv({ discovery: 1, listening: 1, value: 1, objections: 1, positions: 1, closing: 1 })}
      />
    );
    expect(count(html, 'data-testid="replay-change"')).toBe(3);
  });
});

describe("ReplayBanner", () => {
  it("names the turn and, with a revealed strategy, the strategy's label", () => {
    const html = renderToStaticMarkup(<ReplayBanner fromTurn={4} strategyId="emotional" />);
    expect(text(html)).toContain("Replay from turn 4");
    expect(text(html)).toContain("Practice only: not counted in your averages.");
    expect(html).toContain('data-testid="replay-strategy"');
    expect(text(html)).toContain("They are playing Emotional .");
  });

  it("no strategy line without one (Client conversations, chosen strategies shown elsewhere)", () => {
    const html = renderToStaticMarkup(<ReplayBanner fromTurn={2} strategyId={null} />);
    expect(html).not.toContain("replay-strategy");
  });
});

function session(over: Partial<SessionResult> = {}): SessionResult {
  return {
    id: "s1",
    timestamp: "2026-12-03T10:00:00.000Z",
    scenario: { title: "Salary Negotiation", description: "", isCustom: false },
    strategy: { id: "hardball", name: "Hardball" },
    score: 61,
    momentum: [],
    turns: [],
    debrief: { summary: "", annotations: [], tacticsUsed: [], missedOpportunities: [], languageFlags: [], keyTakeaway: "" },
    ...over,
  };
}

describe("History: replays", () => {
  it("a replay's card says which turn it replays from; a game's does not", () => {
    expect(text(renderToStaticMarkup(<SessionCard session={session({ schemaVersion: 3, replayFromTurn: 4, replayOf: "g1" })} />))).toContain(
      "Replay from turn 4"
    );
    expect(renderToStaticMarkup(<SessionCard session={session()} />)).not.toContain("replay-tag");
  });

  it("the stats count games only: replays are not in the count, the average or the best", () => {
    const scorecard = { rubricVersion: 2, competencies: [], rewrites: [], nextTime: "", languageFlags: [] };
    const g = session({ id: "g", score: 40, schemaVersion: 3, scorecard });
    const r = session({ id: "r", score: 100, schemaVersion: 3, scorecard, replayFromTurn: 3, replayOf: "g" });
    const t = text(renderToStaticMarkup(<StatsRow sessions={[r, g]} />));
    expect(t).toContain("1 Sessions");
    expect(t).toContain("40 Avg Score");
    expect(t).toContain("40 Best Score");
  });
});

describe("DebriefFailureCard", () => {
  it("a failed analysis offers Retry and Start over", () => {
    const html = renderToStaticMarkup(
      <DebriefFailureCard failure="failed" isClient={false} isAnalyzing={false} onRetry={noop} onStartOver={noop} />
    );
    expect(text(html)).toContain("The analysis didn't come back.");
    expect(text(html)).toContain("Your six moves are kept. Nothing has been saved to history yet.");
    expect(html).toContain("Retry analysis");
    expect(html).toContain("Start over");
  });

  it("client wording counts replies", () => {
    const html = renderToStaticMarkup(
      <DebriefFailureCard failure="failed" isClient isAnalyzing={false} onRetry={noop} onStartOver={noop} />
    );
    expect(text(html)).toContain("Your six replies are kept.");
  });

  it("an expired replay shows the replay message and no Retry", () => {
    const html = renderToStaticMarkup(
      <DebriefFailureCard failure="expired" isClient={false} isAnalyzing={false} onRetry={noop} onStartOver={noop} />
    );
    expect(text(html)).toContain(REPLAY_TOO_OLD);
    expect(html).not.toContain("Retry analysis");
    expect(html).not.toContain("didn&#x27;t come back");
    expect(html).toContain("Start over");
    expect(html).toContain('data-failure="expired"');
  });

  it("an outage on our side says so and keeps Retry and the kept-moves line", () => {
    for (const isClient of [false, true]) {
      const html = renderToStaticMarkup(
        <DebriefFailureCard failure="unavailable" isClient={isClient} isAnalyzing={false} onRetry={noop} onStartOver={noop} />
      );
      const t = text(html);
      expect(t).toContain(SERVICE_UNAVAILABLE);
      expect(t).toContain(isClient ? "Your six replies are kept." : "Your six moves are kept.");
      expect(t).toContain("Nothing has been saved to history yet.");
      expect(t).not.toContain("didn't come back");
      expect(html).toContain("Retry analysis");
      expect(html).toContain("Start over");
      expect(html).toContain('data-failure="unavailable"');
      expect(html).toContain('role="alert"');
    }
  });

  it("the replay-unavailable message points to a new game", () => {
    expect(REPLAY_UNAVAILABLE).toBe("This game can't be replayed. Start a new one.");
  });
});
