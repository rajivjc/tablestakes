"use client";

import { cleanStanceReason, formatDelta } from "@/lib/momentum";
import type { Mode } from "@/lib/modes";

export interface TurnDetail {
  /** What the player said that turn. */
  user: string;
  /** The opponent's reply. */
  them: string;
  /** Momentum change over the turn (m[N] − m[N−1]), or null if unknown. */
  delta: number | null;
  /** The observer's short reason for this turn's reading; null or absent renders nothing. */
  reason?: string | null;
  /** True when the curveball landed on this turn. */
  curveball?: boolean;
}

/** Replay from a turn (the live review, and a game opened from History). */
export interface TurnReplayActions {
  /** The first turn that can be replayed (lib/replay.ts firstReplayTurn). */
  from: number;
  onReplay: (turn: number) => void;
  /** Earlier turns (turn 1 of a game the user opened) offer this instead: a new session. */
  onStartOver?: () => void;
}

interface TurnTimelineProps {
  annotations: string[];
  /** Per-turn detail, index 0 = turn 1. Rows without detail are not expandable. */
  details?: TurnDetail[];
  /** Turn numbers (1-based) currently expanded. */
  expanded?: number[];
  onToggle?: (turn: number) => void;
  /**
   * "client": the other side is the client and the reading is their stance (neutral colours).
   * "personal" (default): Them / Momentum, green or red.
   */
  mode?: Mode;
  /** "Replay from here" on each row with detail ("Start over" before `from`). */
  replay?: TurnReplayActions;
  /**
   * Prefix for the rows' element ids, so several timelines on one screen (History's open
   * sessions) keep their ids unique. Default none: the live review's ids (turnRowId).
   */
  idPrefix?: string;
}

export function turnRowId(turn: number, idPrefix = ""): string {
  return `${idPrefix}turn-row-${turn}`;
}

export default function TurnTimeline({ annotations, details = [], expanded = [], onToggle, mode = "personal", replay, idPrefix = "" }: TurnTimelineProps) {
  const client = mode === "client";
  return (
    <div className="relative pl-6">
      {/* Vertical connector line */}
      <div className="absolute left-[7px] top-2 bottom-2 w-px timeline-line" />

      <div className="space-y-2">
        {annotations.map((annotation, i) => {
          const turn = i + 1;
          // Extract turn number prefix if present
          const text = annotation.replace(/^Turn\s*\d+:\s*/i, "");
          const detail = details[i];
          const reason = detail ? cleanStanceReason(detail.reason) : null;
          const isOpen = expanded.includes(turn);
          const panelId = `${idPrefix}turn-detail-${turn}`;

          const marker = (
            <div
              className="absolute -left-6 top-[14px] w-[15px] h-[15px] rounded-full border-2 flex items-center justify-center text-[8px] font-mono font-bold"
              style={{
                borderColor: "#d4a843",
                backgroundColor: "#111114",
                color: "#d4a843",
              }}
            >
              {turn}
            </div>
          );

          return (
            <div key={i} id={turnRowId(turn, idPrefix)} data-testid={`turn-row-${turn}`} className="relative scroll-mt-24">
              {marker}
              {detail ? (
                <button
                  type="button"
                  onClick={() => onToggle?.(turn)}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  className="w-full min-h-[44px] py-2 flex items-start gap-3 text-left rounded-lg hover:bg-surface-raised/60 transition-colors"
                >
                  <span className="flex-1 text-sm text-gray-300 leading-relaxed">
                    {detail.curveball && (
                      <span className="mr-2 align-middle text-[10px] font-mono px-1.5 py-0.5 rounded bg-red-400/15 text-red-400 tracking-wider uppercase">
                        Curveball
                      </span>
                    )}
                    {text}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`shrink-0 pt-1 text-xs text-muted transition-transform ${isOpen ? "rotate-90" : ""}`}
                  >
                    ▸
                  </span>
                </button>
              ) : (
                <p className="py-2 text-sm text-gray-300 leading-relaxed">{text}</p>
              )}

              {detail && replay && (turn >= replay.from || replay.onStartOver) && (
                <div className="flex justify-end -mt-1">
                  {turn >= replay.from ? (
                    <button
                      type="button"
                      data-testid={`replay-from-${turn}`}
                      onClick={() => replay.onReplay(turn)}
                      className="min-h-[44px] px-2 text-[11px] font-mono text-muted hover:text-accent tracking-wider uppercase transition-colors"
                    >
                      Replay from here
                      <span className="sr-only"> (turn {turn})</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid={`start-over-${turn}`}
                      onClick={() => replay.onStartOver?.()}
                      className="min-h-[44px] px-2 text-[11px] font-mono text-muted hover:text-accent tracking-wider uppercase transition-colors"
                    >
                      Start over
                    </button>
                  )}
                </div>
              )}

              {detail && isOpen && (
                <div
                  id={panelId}
                  data-testid={`turn-detail-${turn}`}
                  className="mt-1 mb-2 bg-surface-raised border border-subtle rounded-lg p-3 space-y-2"
                >
                  <p className="text-sm text-gray-200 leading-relaxed">
                    <span className="font-mono text-[11px] text-muted mr-1.5">You:</span>
                    {detail.user}
                  </p>
                  <p className="text-sm text-gray-300 leading-relaxed">
                    <span className="font-mono text-[11px] text-muted mr-1.5">{client ? "Client:" : "Them:"}</span>
                    {detail.them}
                  </p>
                  {detail.delta !== null && (
                    <p className="text-[11px] font-mono text-muted">
                      {client ? "Stance" : "Momentum"}{" "}
                      <span
                        data-testid={`turn-delta-${turn}`}
                        className={
                          client || detail.delta === 0
                            ? "text-gray-300"
                            : detail.delta > 0
                              ? "text-emerald-400"
                              : "text-red-400"
                        }
                      >
                        {formatDelta(detail.delta)}
                      </span>
                      {reason && (
                        <span data-testid={`turn-reason-${turn}`} className="font-sans text-xs text-gray-400">
                          {" · "}
                          {reason}
                        </span>
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
