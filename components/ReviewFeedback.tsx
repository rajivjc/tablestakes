"use client";

import { useState } from "react";
import { track, type AnalyticsMode } from "@/lib/analytics";
import {
  FAIR_ANSWERS,
  FAIRNESS_NOTE,
  FAIRNESS_THANKS,
  fairButtonState,
  fairnessAnswered,
  feedbackMailto,
  markFairnessAnswered,
  type FairAnswer,
} from "@/lib/feedback";

const linkClass =
  "min-h-[44px] inline-flex items-center px-1 text-muted underline decoration-subtle underline-offset-4 hover:text-accent transition-colors";

/**
 * "Send feedback": a mail link with a fixed subject and no body. Used on the review and in the
 * setup footer; nothing from the game goes into it.
 */
export function FeedbackLink({ testId, className = linkClass }: { testId?: string; className?: string }) {
  return (
    <a href={feedbackMailto()} data-testid={testId} className={className}>
      Send feedback
    </a>
  );
}

/**
 * The review's optional "Was this feedback fair?" (Yes / Partly / No) and the feedback link.
 * Choosing sends one enum-only `feedback_fair` event (the answer and the mode), then shows
 * "Thanks." with the buttons aria-disabled (not disabled, so the pressed one keeps focus). A replay's review leaves the question out when its game
 * was already answered on this page load (gameKey: the session token, which a replay keeps).
 */
export default function ReviewFeedback({
  mode,
  gameKey,
  isReplay,
}: {
  mode: AnalyticsMode;
  gameKey: string | null;
  isReplay: boolean;
}) {
  // Read once on mount: this review's own answer keeps the question on screen with "Thanks."
  const [askable] = useState(() => !(isReplay && fairnessAnswered(gameKey)));
  const [answer, setAnswer] = useState<FairAnswer | null>(null);

  const choose = (choice: FairAnswer) => {
    if (answer) return;
    setAnswer(choice);
    markFairnessAnswered(gameKey);
    track("feedback_fair", { answer: choice, mode });
  };

  return (
    <section data-testid="review-feedback" aria-label="Feedback" className="space-y-2">
      {askable && (
        <div data-testid="fairness-question" role="group" aria-labelledby="fairness-heading" className="space-y-2">
          <h2 id="fairness-heading" className="text-xs font-mono text-muted tracking-wider uppercase">
            Was this feedback fair?
          </h2>
          <div className="grid grid-cols-3 gap-2">
            {FAIR_ANSWERS.map(({ id, label }) => {
              const { ariaDisabled, pressed } = fairButtonState(answer, id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => choose(id)}
                  aria-disabled={ariaDisabled}
                  aria-pressed={pressed}
                  data-testid={`fairness-${id}`}
                  className={`min-h-[44px] rounded-lg border text-sm transition-colors ${
                    pressed
                      ? "border-accent/60 text-accent bg-accent/10 cursor-default"
                      : ariaDisabled
                        ? "border-subtle text-gray-300 opacity-50 cursor-default"
                        : "border-subtle text-gray-300 hover:border-muted hover:text-gray-100"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p role="status" data-testid="fairness-status" className="text-[11px] font-mono text-muted min-h-[1rem]">
            {answer ? FAIRNESS_THANKS : FAIRNESS_NOTE}
          </p>
        </div>
      )}
      <p className="text-xs font-mono">
        <FeedbackLink testId="review-feedback-link" />
      </p>
    </section>
  );
}
