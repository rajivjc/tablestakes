"use client";

import Link from "next/link";
import { NextTime, OverallScore, Rewrites } from "@/components/Scorecard";
import { formatDelta } from "@/lib/momentum";
import { suggestedReplayLabel } from "@/lib/replay";
import type { Mode } from "@/lib/modes";
import type { DebriefData } from "@/lib/game";

/** The turn the review suggests replaying (lib/replay.ts suggestedReplayTurn) and its drop. */
export interface SuggestedReplayProps {
  turn: number;
  /** The reading's change on that turn (negative). */
  delta: number;
  mode: Mode;
  onReplay: (turn: number) => void;
}

/**
 * One suggested replay: the turn where the client's stance (Client conversations) or momentum
 * (Personal) dropped most. The review shows it only when such a turn can be replayed, and never
 * on a replay's own review, which opens with its comparison.
 */
export function SuggestedReplay({ turn, delta, mode, onReplay }: SuggestedReplayProps) {
  return (
    <section data-testid="suggested-replay" className="space-y-2" aria-labelledby="suggested-replay-heading">
      <h2 id="suggested-replay-heading" className="text-xs font-mono text-muted tracking-wider uppercase">
        Suggested replay
      </h2>
      <button
        type="button"
        data-testid="suggested-replay-button"
        onClick={() => onReplay(turn)}
        className="w-full min-h-[44px] px-3 py-2.5 rounded-lg border border-accent/40 text-left text-sm text-accent hover:bg-accent/10 transition-colors"
      >
        {suggestedReplayLabel(turn, mode)}
        <span data-testid="suggested-replay-delta" className="block mt-0.5 text-[11px] font-mono text-muted">
          {mode === "client" ? "Stance" : "Momentum"} {formatDelta(delta)} on that turn
        </span>
      </button>
    </section>
  );
}

interface ReviewHeadlineProps {
  debrief: DebriefData;
  difficultyLabel?: string;
  onJumpToTurn?: (turn: number) => void;
  /** The live review only: replay from the rewrite's turn with the stronger line ready. */
  onTryLine?: (turn: number, line: string) => void;
  suggested?: SuggestedReplayProps | null;
}

/**
 * The top of the review, both modes: the overall score (or the no-number coverage line), what to
 * change next time, the first rewrite with "Try this line", and the suggested replay. The
 * competency strip and the other rewrites follow it on the review.
 */
export default function ReviewHeadline({ debrief, difficultyLabel, onJumpToTurn, onTryLine, suggested }: ReviewHeadlineProps) {
  const plan = debrief.planAdherence;
  return (
    <div data-testid="review-headline" className="space-y-6">
      <div className="space-y-1">
        {/* The overall, with the plan score beside it in prep-mode games */}
        <div className="relative">
          <OverallScore
            score={debrief.overallScore}
            observed={debrief.observed}
            difficultyLabel={difficultyLabel}
            practiceLine={false}
          />
          {plan && (
            <span
              data-testid="plan-chip"
              className={`absolute top-0 right-0 text-[11px] font-mono px-2 py-1 rounded border ${
                plan.score >= 70
                  ? "border-emerald-400/30 text-emerald-400"
                  : plan.score >= 40
                    ? "border-amber-400/30 text-amber-400"
                    : "border-red-400/30 text-red-400"
              }`}
            >
              Plan {plan.score}
            </span>
          )}
        </div>
        <div className="flex justify-center">
          <Link
            href="/about#assessment"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="debrief-how-assessed"
            className="min-h-[44px] inline-flex items-center text-[11px] font-mono text-muted hover:text-accent transition-colors underline decoration-subtle underline-offset-4"
          >
            How this is assessed
            {/* A new tab: the live review (share, Week Pass) is not restorable once left */}
            <span className="sr-only"> (opens in a new tab)</span>
          </Link>
        </div>
      </div>

      <NextTime text={debrief.scorecard.nextTime} />

      {/* One rewrite here; the others follow the competency strip */}
      <Rewrites rewrites={debrief.scorecard.rewrites.slice(0, 1)} onJumpToTurn={onJumpToTurn} onTryLine={onTryLine} />

      {suggested && <SuggestedReplay {...suggested} />}
    </div>
  );
}
