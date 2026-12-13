"use client";

import { useState } from "react";
import TurnTimeline, { type TurnDetail } from "@/components/TurnTimeline";
import { TOTAL_TURNS } from "@/lib/config";
import type { InProgressGame } from "@/lib/inProgress";
import { historyReplayGame } from "@/lib/historyReplay";
import { sessionModeOf, type SessionResult } from "@/lib/storage";

/**
 * A saved session's turns as the live review shows them: one row per turn with its notes, and
 * the turn's lines, reading and reason when opened. Rows are built from the stored turns only.
 */
export function storedTurnRows(session: SessionResult): { annotations: string[]; details: TurnDetail[] } {
  const annotations: string[] = [];
  const details: TurnDetail[] = [];
  for (let n = 1; n <= TOTAL_TURNS; n++) {
    const turn = session.turns[n - 1];
    if (!turn) break;
    const notes = session.debrief.annotations.filter((a) => a.turnNumber === n).map((a) => a.text.trim()).filter(Boolean);
    annotations.push(notes.length > 0 ? notes.join(" ") : `Turn ${n}`);
    const prev = n === 1 ? 50 : session.turns[n - 2]?.momentum;
    details.push({
      user: turn.userMessage,
      them: turn.aiResponse,
      delta: typeof prev === "number" ? Math.round(turn.momentum - prev) : null,
      reason: turn.stanceReason ?? null,
      curveball: !!session.curveballLabel && session.curveballTurn === n,
    });
  }
  return { annotations, details };
}

interface SessionReplayTurnsProps {
  session: SessionResult;
  /** The first turn that can be replayed (1 on a client pack's game, else 2). */
  from: number;
  /** Starts the replay: the game restored before the chosen turn, as a replay in progress. */
  onReplay: (game: InProgressGame) => void;
  /** Turns open on first render (default none). */
  initialExpanded?: number[];
}

/**
 * History's turn rows for a finished game whose session can still be replayed: "Replay from
 * here" under each opened turn from `from` on, as on the live review. A turn that cannot be replayed any more (the session
 * passed its 24 hours while History was open) says so instead of starting.
 */
export default function SessionReplayTurns({ session, from, onReplay, initialExpanded = [] }: SessionReplayTurnsProps) {
  const [expanded, setExpanded] = useState<number[]>(initialExpanded);
  const [error, setError] = useState<string | null>(null);
  const { annotations, details } = storedTurnRows(session);
  const toggle = (turn: number) =>
    setExpanded((open) => (open.includes(turn) ? open.filter((t) => t !== turn) : [...open, turn]));
  const replay = (turn: number) => {
    const start = historyReplayGame(session, turn);
    if (start.ok) onReplay(start.game);
    else setError(start.message);
  };
  return (
    <div data-testid="session-replay-turns" className="space-y-2">
      <p className="text-xs font-mono text-muted tracking-wider uppercase">Turn-by-Turn</p>
      {error && (
        <p role="alert" data-testid="history-replay-error" className="text-sm text-red-400">
          {error}
        </p>
      )}
      <TurnTimeline
        annotations={annotations}
        details={details}
        expanded={expanded}
        onToggle={toggle}
        mode={sessionModeOf(session)}
        replay={{ from, onReplay: replay }}
        idPrefix={`session-${session.id}-`}
      />
    </div>
  );
}
