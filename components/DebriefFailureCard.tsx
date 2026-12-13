import type { Ref } from "react";
import { REPLAY_TOO_OLD } from "@/lib/replay";
import { SERVICE_UNAVAILABLE } from "@/lib/serviceUnavailable";

/**
 * Why the debrief request failed: "failed" can be retried; "unavailable" (the AI service refused
 * our account) can be retried later; "expired" (a replay past 24 hours) cannot.
 */
export type DebriefFailure = "failed" | "unavailable" | "expired";

interface DebriefFailureCardProps {
  failure: DebriefFailure;
  isClient: boolean;
  isAnalyzing: boolean;
  onRetry: () => void;
  onStartOver: () => void;
  cardRef?: Ref<HTMLDivElement>;
}

/**
 * Shown under the transcript when the analysis after the last turn did not come back. An outage
 * on our side says so (the user did nothing wrong) and keeps Retry. A replay whose sealed session
 * has expired gets the replay message and no Retry, which could not succeed.
 */
export default function DebriefFailureCard({ failure, isClient, isAnalyzing, onRetry, onStartOver, cardRef }: DebriefFailureCardProps) {
  const expired = failure === "expired";
  return (
    <div
      ref={cardRef}
      data-testid="debrief-failure"
      data-failure={failure}
      className="mt-4 bg-surface-raised border border-danger/30 rounded-lg p-4 space-y-3"
    >
      <p role="alert" className="text-sm text-gray-200">
        {expired ? REPLAY_TOO_OLD : failure === "unavailable" ? SERVICE_UNAVAILABLE : <>The analysis didn&apos;t come back.</>}
      </p>
      <p className="text-xs text-muted">
        {expired ? "" : isClient ? "Your six replies are kept. " : "Your six moves are kept. "}
        Nothing has been saved to history yet.
      </p>
      <div className="flex gap-2">
        {!expired && (
          <button
            onClick={onRetry}
            disabled={isAnalyzing}
            className="btn-primary flex-1 min-h-[44px] rounded-lg text-sm"
          >
            Retry analysis
          </button>
        )}
        <button
          onClick={onStartOver}
          className="flex-1 min-h-[44px] rounded-lg text-sm text-muted border border-subtle hover:border-muted hover:text-gray-200 transition-colors"
        >
          Start over
        </button>
      </div>
    </div>
  );
}
