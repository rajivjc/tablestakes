"use client";

import { useState } from "react";
import { isReplay, sessionModeOf, sessionTurnCount, wrappedUpAfter, type SessionResult } from "@/lib/storage";
import { cleanStanceReason, formatDelta } from "@/lib/momentum";
import ToneCard, { toneForSession } from "@/components/ToneCard";
import ScorecardView from "@/components/Scorecard";
import { TOTAL_TURNS } from "@/lib/config";
import { historyReplayAvailability } from "@/lib/historyReplay";
import { REPLAY_TOO_OLD } from "@/lib/replay";
import type { InProgressGame } from "@/lib/inProgress";
import SessionReplayTurns from "@/components/SessionReplayTurns";

interface SessionCardProps {
  session: SessionResult;
  /**
   * Replay from a turn of this session (History). When given, an open scorecard session whose
   * sealed session is still under 24 hours old shows its turn rows with "Replay from here"; one
   * past the 24 hours says it is too old to replay.
   */
  onReplay?: (game: InProgressGame) => void;
}

function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;

  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function scoreColor(score: number | null): string {
  if (score === null) return "text-muted";
  if (score > 70) return "text-emerald-400";
  if (score >= 40) return "text-accent";
  return "text-red-400";
}

function difficultyName(d: SessionResult["difficulty"]): string | undefined {
  if (!d) return undefined;
  return d === "easy" ? "Easy" : d === "hard" ? "Hard" : "Medium";
}

const flagBadgeColor: Record<string, string> = {
  assertive: "bg-emerald-400/15 text-emerald-400",
  specific: "bg-emerald-400/15 text-emerald-400",
  hedging: "bg-amber-400/15 text-amber-400",
  vague: "bg-amber-400/15 text-amber-400",
  emotional: "bg-red-400/15 text-red-400",
};

export default function SessionCard({ session, onReplay }: SessionCardProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="bg-surface-raised border border-subtle rounded-lg overflow-hidden session-card-enter">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full text-left px-4 py-3 flex items-center gap-3"
      >
        {/* Score */}
        <span className={`text-2xl font-display italic ${scoreColor(session.score)} min-w-[2.5rem]`}>
          {session.score === null ? (
            <>
              <span aria-hidden="true">—</span>
              <span className="sr-only">No overall score</span>
            </>
          ) : (
            session.score
          )}
        </span>

        {/* Info: strategy · difficulty · date, then the takeaway on one clamped line */}
        <div className="flex-1 min-w-0">
          <p className="text-sm text-gray-200 truncate" data-testid="session-primary">
            {session.strategy.name}
            {session.difficulty && (
              <>
                {" · "}
                {difficultyName(session.difficulty)}
              </>
            )}
            {" · "}
            {formatRelativeDate(session.timestamp)}
          </p>
          {session.debrief.keyTakeaway && (
            <p className="text-xs text-gray-400 line-clamp-1 break-words mt-0.5" data-testid="session-takeaway">
              {session.debrief.keyTakeaway}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-subtle/50 text-muted max-w-full truncate">
              {session.scenario.title}
            </span>
            {isReplay(session) && (
              // Practice from a turn of an earlier game: listed, never averaged
              <span data-testid="replay-tag" className="text-[10px] font-mono px-1.5 py-0.5 rounded text-accent border border-accent/30">
                Replay from turn {session.replayFromTurn}
              </span>
            )}
            {session.strategyGuess && (
              <span
                data-testid="guess-tag"
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                  session.strategyGuess.correct ? "bg-emerald-400/15 text-emerald-400" : "bg-subtle/50 text-muted"
                }`}
              >
                {session.strategyGuess.correct ? "read" : "missed"}
              </span>
            )}
            {session.unscoredGuess && (
              // The server did not score this guess (one scored guess per session): not in the accuracy
              <span data-testid="guess-tag" data-scored="false" className="text-[10px] font-mono px-1.5 py-0.5 rounded text-muted border border-subtle">
                guess not scored
              </span>
            )}
            {!session.scorecard && (
              // A legacy score: a different method from the scorecard numbers around it
              <span data-testid="earlier-scoring-tag" className="text-[10px] font-mono px-1.5 py-0.5 rounded text-muted border border-subtle">
                Earlier scoring
              </span>
            )}
            {wrappedUpAfter(session) !== null && (
              // A Client conversation the user ended before turn 6
              <span data-testid="wrapped-up-tag" className="text-[10px] font-mono px-1.5 py-0.5 rounded text-muted border border-subtle">
                Wrapped up at turn {wrappedUpAfter(session)}
              </span>
            )}
            {session.curveballLabel && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-red-400/15 text-red-400">
                {session.curveballLabel}
              </span>
            )}
          </div>
        </div>

        {/* Chevron */}
        <span
          className={`text-muted text-xs transition-transform ${expanded ? "rotate-90" : ""}`}
        >
          ▸
        </span>
      </button>

      {/* Expanded: the scorecard for scorecard sessions, the legacy debrief otherwise */}
      {expanded && session.scorecard && (
        <div className="px-4 pb-4 pt-3 space-y-4 border-t border-subtle/30" data-testid="session-scorecard">
          <ScorecardView
            scorecard={session.scorecard}
            score={session.score}
            difficultyLabel={difficultyName(session.difficulty)}
          />
          <SessionTurns session={session} onReplay={onReplay} />
          {session.planAdherence && (
            <div className="space-y-2 pt-2 border-t border-subtle">
              <p className="text-xs font-mono text-muted tracking-wider uppercase">
                Plan Adherence: <span className={scoreColor(session.planAdherence.score)}>{session.planAdherence.score}</span>
              </p>
              <p className="text-xs text-gray-400 leading-relaxed">{session.planAdherence.assessment}</p>
            </div>
          )}
          {session.turns.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-mono text-muted tracking-wider uppercase">Delivery</p>
              <ToneCard profile={toneForSession(session.turns)} turns={sessionTurnCount(session)} />
            </div>
          )}
        </div>
      )}
      {expanded && !session.scorecard && (
        <div className="px-4 pb-4 pt-1 space-y-4 border-t border-subtle/30" data-testid="session-legacy">
          {/* Summary / Key Takeaway */}
          {session.debrief.keyTakeaway && (
            <div className="bg-surface-overlay border border-accent/20 rounded-lg p-3">
              <p className="text-xs font-mono text-accent tracking-wider uppercase mb-1">
                Key Takeaway
              </p>
              <p className="text-sm text-gray-200 leading-relaxed">
                {session.debrief.keyTakeaway}
              </p>
            </div>
          )}

          <TurnNotes annotations={session.debrief.annotations} turns={session.turns} client={sessionModeOf(session) === "client"} />

          {/* Tactics Used */}
          {session.debrief.tacticsUsed.length > 0 && (
            <div>
              <p className="text-xs font-mono text-muted tracking-wider uppercase mb-2">
                Tactics Identified
              </p>
              <ul className="space-y-1">
                {session.debrief.tacticsUsed.map((t, i) => (
                  <li key={i} className="text-xs text-gray-400 flex gap-1.5">
                    <span className="text-accent mt-0.5 shrink-0">·</span>
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Missed Opportunities */}
          {session.debrief.missedOpportunities.length > 0 && (
            <div>
              <p className="text-xs font-mono text-muted tracking-wider uppercase mb-2">
                Missed Opportunities
              </p>
              <ul className="space-y-1">
                {session.debrief.missedOpportunities.map((m, i) => (
                  <li key={i} className="text-xs text-gray-400 flex gap-1.5">
                    <span className="text-subtle mt-0.5 shrink-0">·</span>
                    {m}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Plan Adherence */}
          {session.planAdherence && (
            <div className="space-y-2 pt-2 border-t border-subtle">
              <p className="text-xs font-mono text-muted tracking-wider uppercase">
                Plan Adherence: <span className={scoreColor(session.planAdherence.score)}>{session.planAdherence.score}</span>
              </p>
              <p className="text-xs text-gray-400 leading-relaxed">
                {session.planAdherence.assessment}
              </p>
            </div>
          )}

          {/* Delivery: recomputed from the stored turns (not saved with the session) */}
          {session.turns.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-mono text-muted tracking-wider uppercase">Delivery</p>
              <ToneCard profile={toneForSession(session.turns)} turns={TOTAL_TURNS} />
            </div>
          )}

          {/* Language Flags */}
          {session.debrief.languageFlags.length > 0 && (
            <div>
              <p className="text-xs font-mono text-muted tracking-wider uppercase mb-2">
                Language Analysis
              </p>
              <div className="space-y-1.5">
                {session.debrief.languageFlags.map((flag, i) => (
                  <div key={i} className="bg-surface-overlay/30 rounded px-2.5 py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${flagBadgeColor[flag.type] || "bg-subtle/50 text-muted"}`}
                      >
                        {flag.label}
                      </span>
                      <span className="text-[10px] font-mono text-muted shrink-0">
                        Turn {flag.turnNumber}
                      </span>
                    </div>
                    <p className="text-xs text-gray-400 leading-relaxed">
                      {flag.detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * An open scorecard session's turns. With `onReplay` (History) and a sealed session under 24
 * hours old: the turn rows with "Replay from here". Otherwise the stored notes, and, once the
 * session is past its 24 hours, the line saying it is too old to replay. `now` is read when the
 * card is opened.
 */
export function SessionTurns({
  session,
  onReplay,
  now = Date.now(),
  initialExpanded,
}: {
  session: SessionResult;
  onReplay?: (game: InProgressGame) => void;
  now?: number;
  /** Turn rows open on first render (default none). */
  initialExpanded?: number[];
}) {
  const replay = onReplay ? historyReplayAvailability(session, now) : null;
  return (
    <>
      {replay?.kind === "available" && onReplay ? (
        <SessionReplayTurns session={session} from={replay.from} onReplay={onReplay} initialExpanded={initialExpanded} />
      ) : (
        <TurnNotes annotations={session.debrief.annotations} turns={session.turns} client={sessionModeOf(session) === "client"} />
      )}
      {replay?.kind === "expired" && (
        <p data-testid="history-replay-too-old" className="text-xs text-muted">
          {REPLAY_TOO_OLD}
        </p>
      )}
    </>
  );
}

/**
 * The stored turn-by-turn notes, shown in both the scorecard and the legacy view, each with the
 * observer's stance (Client) or momentum (Personal) change and short reason for that turn when
 * one was kept. A turn without a reason shows no reading line. A turn with a reason but no
 * note is listed under its turn number; a turn with several notes shows its reading once.
 */
export function TurnNotes({ annotations, turns, client }: { annotations: SessionResult["debrief"]["annotations"]; turns: SessionResult["turns"]; client: boolean }) {
  const byTurn = new Map(turns.map((t) => [t.turnNumber, t]));
  const reading = (turnNumber: number) => {
    const t = byTurn.get(turnNumber);
    const reason = cleanStanceReason(t?.stanceReason);
    if (!t || !reason) return null;
    const prev = turnNumber > 1 ? byTurn.get(turnNumber - 1)?.momentum : 50;
    const delta = typeof prev === "number" ? formatDelta(Math.round(t.momentum - prev)) : null;
    return (
      <p className="text-[11px] font-mono text-muted" data-testid={`session-turn-reason-${turnNumber}`}>
        {client ? "Stance" : "Momentum"}
        {delta && <> <span className="text-gray-300">{delta}</span></>}
        <span className="font-sans text-xs text-gray-400">
          {" · "}
          {reason}
        </span>
      </p>
    );
  };
  // One row per turn: every turn with a note, plus every turn with a reason but no note, in
  // turn order. A turn's notes are listed together and its reading is shown once.
  const notesByTurn = new Map<number, string[]>();
  for (const a of annotations) {
    const list = notesByTurn.get(a.turnNumber) ?? [];
    list.push(a.text);
    notesByTurn.set(a.turnNumber, list);
  }
  for (const t of turns) {
    if (!notesByTurn.has(t.turnNumber) && cleanStanceReason(t.stanceReason)) notesByTurn.set(t.turnNumber, []);
  }
  const rows = [...notesByTurn].sort((a, b) => a[0] - b[0]);
  if (rows.length === 0) return null;
  return (
    <div data-testid="session-turn-notes">
      <p className="text-xs font-mono text-muted tracking-wider uppercase mb-2">Turn-by-Turn</p>
      <div className="space-y-1.5">
        {rows.map(([turn, notes]) => (
          <div key={turn} className="space-y-0.5">
            {notes.length > 0 ? (
              notes.map((text, i) => (
                <p key={i} className="text-xs text-gray-400 leading-relaxed">
                  {text}
                </p>
              ))
            ) : (
              <p className="text-[11px] font-mono text-muted">Turn {turn}</p>
            )}
            {reading(turn)}
          </div>
        ))}
      </div>
    </div>
  );
}
