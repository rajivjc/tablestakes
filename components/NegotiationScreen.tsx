"use client";

import { useEffect, useRef } from "react";
import { TOTAL_TURNS } from "@/lib/config";
import { lastDeltaOf } from "@/lib/gameState";
import type { GameController } from "@/lib/useGame";
import MomentumMeter from "@/components/MomentumMeter";
import { TypingIndicator } from "@/components/ChatBubble";
import ChatTranscript from "@/components/ChatTranscript";
import { ReplayBanner } from "@/components/ReplayComparison";
import DebriefFailureCard from "@/components/DebriefFailureCard";
import { VoiceButton, VoiceStatus } from "@/components/VoiceInput";
import { useSpeechInput } from "@/lib/useSpeechInput";

/**
 * The conversation: the momentum (or client stance) meter, the pinned brief, the transcript, and
 * the composer, or the limit card once rate limited, or the failure card if the analysis failed.
 */
export default function NegotiationScreen({ game }: { game: GameController }) {
  const {
    setup: { scenario, mode },
    state: {
      messages,
      turnNumber,
      momentumHistory,
      stanceReasons,
      isLoading,
      userInput,
      error,
      isAnalyzing,
      briefOpen,
      meterPulse,
      debriefFailed,
      limitMessage,
      failedTurnText,
      replyMacs,
      replayOrigin,
      opening,
      openFailed,
      prepPlan,
      curveball,
      curveballTurn,
      wrapUpArmed,
    },
    isClient,
    activePack,
    momentum,
    counterpartRole,
    awaitingOpening,
    setUserInput,
    setBriefOpen,
    canWrapUpNext,
    lastTurn,
    setWrapUpArmed,
    sendTurn,
    openConversation,
    requestDebrief,
    requestNewGame,
    startDrillPicker,
    storageAvailable,
    goTo,
  } = game;
  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const failureCardRef = useRef<HTMLDivElement>(null);
  // Voice input fills the reply box; the user still reads, edits and sends it
  const speech = useSpeechInput({
    value: userInput,
    onChange: setUserInput,
    onDone: () => inputRef.current?.focus(),
  });
  // Every send stops the microphone first, so no late words land in the cleared box
  const send = (text?: string) => {
    speech.cancel();
    sendTurn(text);
  };

  const completedTurns = Math.max(0, momentumHistory.length - 1);
  // "Wrap up" pressed on a turn that offers it: this reply ends the conversation
  const wrapUp = canWrapUpNext && wrapUpArmed;
  const lastDelta = lastDeltaOf(momentumHistory);
  // Whether the brief shows the plan's two lines (alternative, walk-away). Deliberately not
  // lib/game.ts planHasContent, which also counts the opening strategy for the debrief and save.
  const prepHasContent = !!prepPlan && !!(prepPlan.batna.trim() || prepPlan.walkAway.trim());

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  // Focus input after AI responds
  useEffect(() => {
    if (!isLoading && turnNumber < lastTurn) {
      inputRef.current?.focus();
    }
  }, [isLoading, turnNumber, lastTurn]);

  // Bring the debrief failure card into view
  useEffect(() => {
    if (debriefFailed && !isAnalyzing) {
      failureCardRef.current?.scrollIntoView({ block: "center" });
    }
  }, [debriefFailed, isAnalyzing]);

  // Keyboard submit
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="screen-enter flex flex-col h-[calc(100dvh-57px)]">
      {/* Momentum meter */}
      <div className="px-4 py-3 border-b border-subtle/30">
        <MomentumMeter
          score={momentum}
          delta={lastDelta}
          completed={Math.min(completedTurns, TOTAL_TURNS)}
          totalTurns={TOTAL_TURNS}
          pulse={meterPulse}
          mode={mode}
          reason={stanceReasons[stanceReasons.length - 1] ?? null}
        />
      </div>

      {/* Chat area */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {messages.length === 0 && !opening && !isLoading && !activePack && (
          <div className="text-center py-12 space-y-2">
            <p className="text-sm text-muted">You speak first.</p>
            <p className="text-[11px] font-mono text-muted">
              {isClient ? "You're talking to an AI client." : "You're negotiating with an AI."}
            </p>
            <p className="text-xs text-muted">
              {isClient ? "Open the conversation." : "Make your opening move."}
            </p>
          </div>
        )}

        {(messages.length > 0 || opening) && (
          <p
            data-testid="ai-disclosure-transcript"
            className="text-[11px] font-mono text-muted text-center mb-4"
          >
            {isClient ? "You're talking to an AI client." : "You're negotiating with an AI."}
          </p>
        )}

        {/* A replay: which turn it restarts from, and (Personal) the strategy already revealed */}
        {replayOrigin && <ReplayBanner fromTurn={replayOrigin.fromTurn} strategyId={replayOrigin.strategyId} />}

        {/* Pinned brief: open before the first move, collapsed after */}
        <details
          data-testid="pinned-brief"
          open={briefOpen}
          onToggle={(e) => setBriefOpen((e.currentTarget as HTMLDetailsElement).open)}
          className="group mb-4 bg-surface-raised border border-subtle rounded-lg"
        >
          <summary className="min-h-[44px] px-3 flex items-center gap-2 cursor-pointer text-[11px] font-mono text-muted tracking-wider uppercase hover:text-gray-300 transition-colors">
            <span aria-hidden="true" className="transition-transform group-open:rotate-90">▸</span>
            Your brief
            <span className="normal-case tracking-normal text-muted">· {isClient ? "with" : "vs"} {counterpartRole}</span>
          </summary>
          <div className="px-3 pb-3 space-y-2">
            <p className="text-sm text-gray-300 leading-relaxed">{scenario}</p>
            {prepHasContent && prepPlan && (
              <dl className="text-xs space-y-1 border-t border-subtle/60 pt-2">
                {prepPlan.batna.trim() && (
                  <div className="flex gap-2">
                    <dt className="font-mono text-muted shrink-0">{isClient ? "Fallback" : "BATNA"}</dt>
                    <dd className="text-gray-300">{prepPlan.batna}</dd>
                  </div>
                )}
                {prepPlan.walkAway.trim() && (
                  <div className="flex gap-2">
                    <dt className="font-mono text-muted shrink-0">{isClient ? "Limit" : "Walk-away"}</dt>
                    <dd className="text-gray-300">{prepPlan.walkAway}</dd>
                  </div>
                )}
              </dl>
            )}
          </div>
        </details>

        <ChatTranscript
          opening={opening?.content ?? null}
          messages={messages}
          isClient={isClient}
          counterpartRole={counterpartRole}
          curveball={curveball}
          curveballTurn={curveballTurn}
        />

        {isLoading && <TypingIndicator label={isClient ? "Thinking it over." : "Considering your offer."} />}

        {/* Debrief request failed after the last turn */}
        {!isAnalyzing && debriefFailed && (
          <DebriefFailureCard
            cardRef={failureCardRef}
            failure={debriefFailed}
            isClient={isClient}
            isAnalyzing={isAnalyzing}
            onRetry={() => requestDebrief(messages, replyMacs)}
            onStartOver={requestNewGame}
          />
        )}

        <div ref={chatEndRef} />
      </div>

      {/* Rate limited: the limit card replaces the composer */}
      {limitMessage && !isAnalyzing && (
        <div
          data-testid="limit-card"
          className="border-t border-subtle/30 px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-3"
        >
          <p role="alert" className="text-sm text-gray-200">{limitMessage}</p>
          <p className="text-xs text-muted">Quick drills still work.</p>
          <div className="flex gap-2">
            <button
              onClick={startDrillPicker}
              className="btn-primary flex-1 min-h-[44px] rounded-lg text-sm"
            >
              Open drills
            </button>
            {storageAvailable && (
              <button
                onClick={() => goTo("history")}
                className="flex-1 min-h-[44px] rounded-lg text-sm text-muted border border-subtle hover:border-muted hover:text-gray-200 transition-colors"
              >
                See your history
              </button>
            )}
          </div>
        </div>
      )}

      {/* Input area */}
      {turnNumber < lastTurn && !isAnalyzing && !limitMessage && (
        <div className="border-t border-subtle/30 px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {error && (
            <div className="flex items-center gap-3 mb-2">
              <p role="alert" className="flex-1 text-xs text-red-400">{error}</p>
              {(failedTurnText || openFailed) && (
                <button
                  onClick={() => (failedTurnText ? send(failedTurnText) : activePack && openConversation(activePack.id))}
                  disabled={isLoading}
                  className="shrink-0 min-h-[44px] min-w-[44px] px-3 rounded-lg text-xs font-mono uppercase tracking-wide text-gray-200 border border-subtle hover:border-muted transition-colors disabled:opacity-50"
                >
                  Retry
                </button>
              )}
            </div>
          )}
          <div className="flex gap-2 items-end">
            <textarea
              ref={inputRef}
              value={userInput}
              onChange={(e) => setUserInput(e.target.value)}
              onKeyDown={handleKeyDown}
              // While the mic listens the box shows what is heard; edit it after Stop
              readOnly={speech.status === "listening"}
              placeholder={
                awaitingOpening
                  ? "The client speaks first..."
                  : turnNumber === 0 && !activePack
                  ? isClient
                    ? "Open the conversation..."
                    : "Make your opening move..."
                  : "Your response..."
              }
              rows={2}
              disabled={isLoading}
              aria-label="Your reply"
              className="flex-1 min-w-0 bg-surface-raised border border-subtle rounded-xl px-4 py-3 text-base text-gray-200 placeholder:text-muted focus:outline-none focus:border-accent/50 resize-none disabled:opacity-50"
            />
            <VoiceButton speech={speech} disabled={isLoading || awaitingOpening} fieldLabel="your reply" />
            <button
              data-testid="send-button"
              onClick={() => send()}
              disabled={!userInput.trim() || isLoading || awaitingOpening}
              className="btn-primary px-4 py-3 rounded-xl text-sm shrink-0 disabled:bg-none disabled:bg-subtle disabled:text-gray-300 disabled:!opacity-100"
            >
              {turnNumber === TOTAL_TURNS - 1 || wrapUp ? (isClient ? "Final reply" : "Final move") : "Send"}
            </button>
          </div>
          <div className="mt-2 flex items-start gap-3">
            <div className="flex-1 min-w-0 space-y-1">
              <p data-testid="reply-length-hint" className="text-[11px] text-muted">
                Two or three sentences is enough.
              </p>
              {/* The live region is mounted with the toggle and filled when it is pressed, so
                  screen readers (VoiceOver included) announce the note */}
              {canWrapUpNext && (
                <div data-testid="wrap-up-live" aria-live="polite">
                  {wrapUp && (
                    <p data-testid="wrap-up-note" className="text-[11px] text-gray-300">
                      This is your last reply. The client answers once, then the review.
                    </p>
                  )}
                </div>
              )}
              <VoiceStatus speech={speech} />
            </div>
            {/* Client conversations, turns 4 and 5: end with this reply instead of going to 6 */}
            {canWrapUpNext && (
              <button
                type="button"
                data-testid="wrap-up-toggle"
                aria-pressed={wrapUp}
                onClick={() => setWrapUpArmed(!wrapUp)}
                disabled={isLoading}
                className={`shrink-0 min-h-[44px] px-3 rounded-lg text-xs font-mono uppercase tracking-wide border transition-colors disabled:opacity-50 ${
                  wrapUp ? "border-accent/60 text-accent bg-accent/10" : "border-subtle text-gray-300 hover:border-muted"
                }`}
              >
                Wrap up
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
