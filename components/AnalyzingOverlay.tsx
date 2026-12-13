"use client";

import { useEffect, useRef, useState } from "react";
import type { Mode } from "@/lib/modes";
import { STRATEGIES } from "@/lib/strategies";

const ANALYZING_LINE_MS = 2500;
const ANALYZING_LINES: Record<Mode, string[]> = {
  personal: ["Reviewing your six moves.", "Checking what they were playing.", "Counting concessions."],
  client: ["Reading your six replies.", "Checking each quote against your words.", "Rating six competencies."],
};

/** The strategy question's two answers (Random games). */
export interface GuessQuestion {
  onPick: (strategyId: string) => void;
  onSkip: () => void;
}

// Full-column overlay after the sixth move. Only the main line is announced; the rotating
// line is decorative and hidden from assistive tech. In Random games it first asks the player
// to name the opponent's strategy: the analysis is requested only once they answer or skip,
// because the debrief response is what reveals the strategy.
export default function AnalyzingOverlay({ question, analyzing, mode }: { question: GuessQuestion | null; analyzing: boolean; mode: Mode }) {
  const [line, setLine] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const lines = ANALYZING_LINES[mode];
  useEffect(() => {
    const id = setInterval(() => setLine((i) => (i + 1) % lines.length), ANALYZING_LINE_MS);
    return () => clearInterval(id);
  }, [lines.length]);
  const asking = question !== null;
  // Move focus to the question when it appears
  useEffect(() => {
    if (asking) headingRef.current?.focus();
  }, [asking]);
  return (
    <div
      data-testid="analyzing-overlay"
      className="fixed inset-y-0 left-1/2 -translate-x-1/2 w-full max-w-lg z-40 bg-surface/95 flex items-center justify-center px-6"
    >
      <div className="w-full text-center space-y-3">
        {analyzing && (
          <div className="w-8 h-8 mx-auto border-2 border-accent/30 border-t-accent rounded-full motion-safe:animate-spin" aria-hidden="true" />
        )}
        <p role="status" aria-live="polite" className="text-sm text-gray-200">
          {mode === "client"
            ? analyzing
              ? "Reviewing your conversation."
              : "Six exchanges done."
            : analyzing
              ? "Analyzing your negotiation."
              : "Six moves played."}
        </p>
        {analyzing && (
          <p data-testid="analyzing-line" aria-hidden="true" className="text-xs font-mono text-muted">
            {lines[line % lines.length]}
          </p>
        )}
        {question && (
          <div
            data-testid="guess-question"
            role="group"
            aria-labelledby="guess-heading"
            className="pt-6 space-y-3"
          >
            <h2
              id="guess-heading"
              ref={headingRef}
              tabIndex={-1}
              className="font-display text-xl text-gray-100 italic focus:outline-none"
            >
              What were they playing?
            </h2>
            <div className="grid grid-cols-2 gap-2">
              {STRATEGIES.map((st) => (
                <button
                  key={st.id}
                  onClick={() => question.onPick(st.id)}
                  className="min-h-[44px] px-3 rounded-lg border border-subtle text-sm text-gray-200 hover:border-accent hover:text-accent transition-colors"
                >
                  {st.label}
                </button>
              ))}
            </div>
            <button
              onClick={question.onSkip}
              className="min-h-[44px] min-w-[44px] px-4 text-xs font-mono text-muted hover:text-gray-200 tracking-wider uppercase transition-colors"
            >
              Skip
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
