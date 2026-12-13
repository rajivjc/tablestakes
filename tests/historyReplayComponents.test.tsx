import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SessionTurns } from "@/components/SessionCard";
import SessionReplayTurns, { storedTurnRows } from "@/components/SessionReplayTurns";
import HistoryScreen from "@/components/HistoryScreen";
import { REPLAY_TOO_OLD } from "@/lib/replay";
import { HOUR, NOW, packGame, personalGame, sealed } from "./helpers/sealedSession";
import { USER_TURNS } from "./helpers/debrief";

const count = (html: string, needle: string) => html.split(needle).length - 1;
const noop = () => {};
const ALL = [1, 2, 3, 4, 5, 6];

describe("History's session detail: turn rows with Replay from here", () => {
  it("closed rows show no replay button; an opened row shows it under its detail", () => {
    const closed = renderToStaticMarkup(<SessionTurns session={personalGame()} onReplay={noop} now={NOW} />);
    expect(closed).toContain('data-testid="session-replay-turns"');
    expect(closed).not.toContain("Replay from here");
    const one = renderToStaticMarkup(<SessionTurns session={personalGame()} onReplay={noop} now={NOW} initialExpanded={[4]} />);
    expect(count(one, "Replay from here")).toBe(1);
    expect(one.indexOf('data-testid="turn-detail-4"')).toBeLessThan(one.indexOf('data-testid="replay-from-4"'));
  });

  it("a game whose session is under 24 hours old: the turn rows, Replay from here on turns 2-6", () => {
    const html = renderToStaticMarkup(<SessionTurns session={personalGame()} onReplay={noop} now={NOW} initialExpanded={ALL} />);
    expect(html).toContain('data-testid="session-replay-turns"');
    expect(html).not.toContain('data-testid="session-turn-notes"');
    expect(html).not.toContain('data-testid="replay-from-1"');
    for (let t = 2; t <= 6; t++) expect(html).toContain(`data-testid="replay-from-${t}"`);
    expect(count(html, "Replay from here")).toBe(5);
    // Turn 1 would be a new session; History offers no Start over
    expect(html).not.toContain("Start over");
    expect(html).not.toContain(REPLAY_TOO_OLD);
  });

  it("a client pack's game: every turn, turn 1 included", () => {
    const html = renderToStaticMarkup(<SessionTurns session={packGame()} onReplay={noop} now={NOW} initialExpanded={ALL} />);
    expect(count(html, "Replay from here")).toBe(6);
  });

  it("a replay saved under its original can itself be replayed", () => {
    const replay = personalGame("r", { replayFromTurn: 3, replayOf: "game-1" });
    expect(count(renderToStaticMarkup(<SessionTurns session={replay} onReplay={noop} now={NOW} initialExpanded={ALL} />), "Replay from here")).toBe(5);
  });

  it("an expired session shows the existing line instead of the buttons, with the stored notes", () => {
    const nearlyOld = personalGame("n", { sealedSession: sealed({}, NOW - 24 * HOUR + 30_000) });
    const html = renderToStaticMarkup(<SessionTurns session={nearlyOld} onReplay={noop} now={NOW} initialExpanded={ALL} />);
    expect(html).not.toContain("Replay from here");
    expect(html).toContain('data-testid="history-replay-too-old"');
    expect(html).toContain(REPLAY_TOO_OLD);
    expect(html).toContain('data-testid="session-turn-notes"');
    const stripped = personalGame("s", { sealedSession: undefined, timestamp: new Date(NOW - 30 * HOUR).toISOString() });
    expect(renderToStaticMarkup(<SessionTurns session={stripped} onReplay={noop} now={NOW} />)).toContain(REPLAY_TOO_OLD);
  });

  it("a recent session without a sealed session (an import) shows the notes and nothing else", () => {
    const html = renderToStaticMarkup(<SessionTurns session={personalGame("i", { sealedSession: undefined })} onReplay={noop} now={NOW} />);
    expect(html).toContain('data-testid="session-turn-notes"');
    expect(html).not.toContain("Replay from here");
    expect(html).not.toContain(REPLAY_TOO_OLD);
  });

  it("without a replay handler, the notes only, as before", () => {
    const html = renderToStaticMarkup(<SessionTurns session={personalGame()} now={NOW} />);
    expect(html).toContain('data-testid="session-turn-notes"');
    expect(html).not.toContain("Replay from here");
    expect(html).not.toContain(REPLAY_TOO_OLD);
  });

  it("row ids are unique per session (several can be open in History)", () => {
    const html = renderToStaticMarkup(<SessionReplayTurns session={personalGame("abc")} from={2} onReplay={noop} />);
    expect(html).toContain('id="session-abc-turn-row-1"');
    expect(html).not.toContain(' id="turn-row-1"');
  });

  it("History renders with a replay handler and nothing stored", () => {
    const html = renderToStaticMarkup(<HistoryScreen onBack={noop} onNewSession={noop} onReplay={noop} />);
    expect(html).toContain("History");
  });
});

describe("storedTurnRows: a saved session's turns as the review shows them", () => {
  it("one row per turn: the turn's notes joined, else the turn number; lines, change and reason", () => {
    const session = personalGame("rows", { curveballLabel: "Budget Cut", curveballTurn: 3 });
    const { annotations, details } = storedTurnRows(session);
    expect(annotations).toEqual([
      "Opened with a question.",
      "Turn 2",
      "Turn 3",
      "Traded the term for the fee. Kept the number.",
      "Turn 5",
      "Turn 6",
    ]);
    expect(details).toHaveLength(6);
    expect(details[0]).toEqual({ user: USER_TURNS[0], them: session.turns[0].aiResponse, delta: 5, reason: "reason 1", curveball: false });
    expect(details.map((d) => d.delta)).toEqual([5, 5, -8, -4, 13, 5]);
    expect(details.map((d) => d.reason)).toEqual(["reason 1", null, "reason 3", null, "reason 5", null]);
    expect(details.map((d) => d.curveball)).toEqual([false, false, true, false, false, false]);
  });
});
