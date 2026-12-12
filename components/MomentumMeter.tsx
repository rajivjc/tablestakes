"use client";

import { cleanStanceReason, formatDelta, momentumBand, momentumFill, stanceBand } from "@/lib/momentum";
import type { Mode } from "@/lib/modes";

interface MomentumMeterProps {
  score: number; // 0-100, 50 = neutral
  /** Change over the last completed turn; null before the first turn. */
  delta: number | null;
  /** Completed moves. */
  completed: number;
  totalTurns: number;
  /** Brief red pulse (the curveball turn); styled only when motion is allowed. */
  pulse?: boolean;
  /**
   * "client": the reading is the client's stance (Resistant … Receptive), with no winner or
   * loser. "personal": momentum between Them and You.
   */
  mode?: Mode;
  /**
   * The evaluator's short reason for the last reading, shown under the meter. Cleaned again
   * here: a missing, blank or punctuation-only reason renders nothing at all.
   */
  reason?: string | null;
}

const TONE_TEXT = {
  them: "text-red-400",
  even: "text-muted",
  you: "text-emerald-400",
} as const;

export default function MomentumMeter({ score, delta, completed, totalTurns, pulse = false, mode = "personal", reason = null }: MomentumMeterProps) {
  const client = mode === "client";
  const band = client ? stanceBand(score) : momentumBand(score);
  const fill = momentumFill(score);
  const current = Math.min(completed + 1, totalTurns);
  const shownReason = cleanStanceReason(reason);

  return (
    <div data-testid="momentum-meter" className={`w-full px-1 rounded-md ${pulse ? "momentum-pulse" : ""}`}>
      {/* Progress dots and label */}
      <div className="flex items-center justify-between mb-2 gap-3">
        <div className="flex items-center gap-1.5" data-testid="move-dots">
          <span className="sr-only">Move {current} of {totalTurns}</span>
          {Array.from({ length: totalTurns }, (_, i) => {
            const n = i + 1;
            const state = n <= completed ? "done" : n === current ? "current" : "todo";
            return (
              <span
                key={n}
                aria-hidden="true"
                data-state={state}
                className={`w-2 h-2 rounded-full ${
                  state === "done"
                    ? "bg-gray-400"
                    : state === "current"
                      ? "bg-accent"
                      : "border border-subtle"
                }`}
              />
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          {delta !== null && (
            <span
              key={completed}
              data-testid="momentum-delta"
              className={`text-[11px] font-mono px-1.5 py-0.5 rounded bg-surface-overlay ${
                client ? "text-gray-200" : delta > 0 ? "text-emerald-400" : delta < 0 ? "text-red-400" : "text-muted"
              }`}
            >
              {formatDelta(delta)}
            </span>
          )}
          {client && (
            <span className="text-[10px] font-mono text-muted tracking-wider uppercase">Client stance</span>
          )}
          <span
            data-testid="momentum-label"
            className={`text-xs font-medium transition-colors duration-300 ${client ? "text-gray-200" : TONE_TEXT[band.tone]}`}
          >
            {band.label}
          </span>
        </div>
      </div>

      {/* Meter track: the fill grows from the centre marker */}
      <div className="relative w-full h-2 bg-surface-overlay rounded-full overflow-hidden">
        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-subtle z-10" />
        <div
          data-testid="momentum-fill"
          data-side={fill.side}
          className="momentum-fill absolute top-0 h-full"
          style={{
            left: `${fill.left}%`,
            width: `${fill.width}%`,
            background:
              // Client stance: no winning or losing colours. Grey toward Resistant, the amber
              // accent toward Receptive. Personal: red toward Them, green toward You.
              client
                ? fill.side === "you"
                  ? "linear-gradient(90deg, #a8893f, #d4a843)"
                  : "linear-gradient(90deg, #6b6b78, #8b8b98)"
                : fill.side === "you"
                  ? "linear-gradient(90deg, #4b9c6b, #5ab87a)"
                  : "linear-gradient(90deg, #d4655a, #c44b4b)",
          }}
        />
      </div>

      {/* Axis labels */}
      <div className="flex justify-between mt-1">
        <span className="text-[10px] text-muted">{client ? "Resistant" : "Them"}</span>
        <span className="text-[10px] text-muted">{client ? "Receptive" : "You"}</span>
      </div>

      {/* Why the last reading moved (the evaluator's reason, at most 12 words); nothing when absent */}
      {shownReason && (
        <p data-testid="stance-reason" aria-live="polite" className="mt-1 text-[11px] text-gray-400 leading-snug">
          {shownReason}
        </p>
      )}
    </div>
  );
}
