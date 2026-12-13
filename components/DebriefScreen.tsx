"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SCENARIOS } from "@/lib/scenarios";
import { STRATEGIES } from "@/lib/strategies";
import { DIFFICULTIES } from "@/lib/difficulty";
import { buildCardUrl } from "@/lib/shareCard";
import { firstReplayTurn, sessionTooOldToReplay, suggestedReplayTurn } from "@/lib/replay";
import { track } from "@/lib/analytics";
import { isUnscoredGuess } from "@/lib/guess";
import { turnDetailsOf } from "@/lib/game";
import type { GameController } from "@/lib/useGame";
import ReplayComparison from "@/components/ReplayComparison";
import { prefersReducedMotion } from "@/components/ScoreDial";
import { CompetencyStrip, Rewrites, ClientFlags, PRACTICE_FEEDBACK_LINE } from "@/components/Scorecard";
import ReviewHeadline, { type SuggestedReplayProps } from "@/components/ReviewHeadline";
import TurnTimeline, { turnRowId } from "@/components/TurnTimeline";
import PassOffer from "@/components/PassOffer";
import ToneCard, { toneForSession } from "@/components/ToneCard";
import GuessResultLine from "@/components/GuessResultLine";
import ReviewFeedback from "@/components/ReviewFeedback";

/**
 * The review, headline first: the overall, what to change next time, one rewrite and the
 * suggested replay, then the competency strip, the other rewrites and the flags, in the left
 * column (from lg), with share, actions, the fairness question and the feedback link under it;
 * who they were, turn by turn, delivery and the plan on the right; the AI line and "Practice
 * feedback, not a performance rating." at the bottom. A replay's review opens with its
 * comparison (and suggests no replay). Mounted fresh for each review, so the expanded turn rows
 * and the share state start empty every time.
 */
export default function DebriefScreen({ game }: { game: GameController }) {
  const {
    setup: { scenario, strategyChoice, difficulty, isCustomScenario, mode },
    state: { debrief, messages, momentumHistory, stanceReasons, curveball, curveballTurn, sessionToken, sessionStartedAt, opening, replayOrigin, replayError, strategyGuess, showToast, wrapUpTurn },
    isClient,
    startReplay,
    startOver,
    replayErrorRef,
    resetGame,
    storageAvailable,
    goTo,
  } = game;

  // Debrief turn rows expanded (1-based turn numbers)
  const [expandedTurns, setExpandedTurns] = useState<number[]>([]);
  // Share
  const [copied, setCopied] = useState(false);
  // The "Copied" reset, cleared if the screen goes before it fires
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
  }, []);
  const [isSharing, setIsSharing] = useState(false);
  const [shareError, setShareError] = useState(false);

  const toneProfileForDebrief = useMemo(() => toneForSession(messages), [messages]);
  const turnDetails = useMemo(
    () => turnDetailsOf(messages, momentumHistory, stanceReasons, curveball, curveballTurn),
    [messages, momentumHistory, stanceReasons, curveball, curveballTurn]
  );

  // The turn where the client's stance or momentum dropped most, if it can be replayed (not the
  // curveball's turn); never on a replay's own review (its comparison leads), without the sealed
  // session, or once the session is too old to replay
  const suggestedTurn =
    sessionToken && !replayOrigin && !sessionTooOldToReplay(sessionStartedAt)
      ? suggestedReplayTurn(
          turnDetails.map((d) => d.delta),
          !!opening,
          curveball && curveballTurn ? curveballTurn : null
        )
      : null;
  const suggestedDelta = suggestedTurn === null ? null : turnDetails[suggestedTurn - 1]?.delta;
  const suggested: SuggestedReplayProps | null =
    suggestedTurn !== null && typeof suggestedDelta === "number"
      ? { turn: suggestedTurn, delta: suggestedDelta, mode, onReplay: (turn) => startReplay(turn) }
      : null;

  const toggleTurn = (turn: number) =>
    setExpandedTurns((open) => (open.includes(turn) ? open.filter((t) => t !== turn) : [...open, turn]));

  // Language-flag "Turn N" tag: expand row N and bring it into view
  const jumpToTurn = (turn: number) => {
    setExpandedTurns((open) => (open.includes(turn) ? open : [...open, turn]));
    requestAnimationFrame(() => {
      document.getElementById(turnRowId(turn))?.scrollIntoView({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        block: "center",
      });
    });
  };

  const shareText = debrief
    ? `I negotiated against an AI playing ${debrief.strategyLabel}. Scored ${debrief.overallScore}/100. Think you can do better?\ntablestakes-sage.vercel.app`
    : "";

  const handleShare = async (platform: "linkedin" | "x" | "copy") => {
    track("share_clicked", { platform: platform === "linkedin" ? "li" : platform });
    if (platform === "copy") {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
      return;
    }
    const encodedText = encodeURIComponent(shareText);
    const url =
      platform === "linkedin"
        ? `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent("https://tablestakes-sage.vercel.app")}`
        : `https://x.com/intent/post?text=${encodedText}`;
    window.open(url, "_blank");
  };

  // Share result: the image comes from the server-rendered /card route (ids and numbers only,
  // never scenario or message text). Native share sheet with the PNG when the browser can share
  // files, otherwise download it.
  const handleShareCard = async () => {
    if (!debrief || isSharing) return;
    setShareError(false);
    const preset = SCENARIOS.find((sc) => sc.briefing === scenario);
    const cardUrl = buildCardUrl({
      score: debrief.overallScore,
      strategy: { id: debrief.strategy },
      difficulty,
      scenario: { title: preset ? preset.label : "Custom Scenario", isCustom: isCustomScenario || !preset },
      momentum: momentumHistory.slice(1),
      curveballLabel: curveball?.label,
      // Only a scored guess is shown on the card
      strategyGuess: strategyGuess && !isUnscoredGuess(strategyGuess) ? strategyGuess : null,
    });
    if (!cardUrl) {
      setShareError(true);
      return;
    }
    setIsSharing(true);
    try {
      const res = await fetch(cardUrl);
      if (!res.ok) throw new Error(`card ${res.status}`);
      const blob = await res.blob();
      const file = new File([blob], "tablestakes-result.png", { type: "image/png" });
      if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        track("share_clicked", { platform: "native" });
        try {
          await navigator.share({ files: [file], text: shareText });
        } catch (err) {
          // The user closing the share sheet is not an error
          if (err instanceof DOMException && err.name === "AbortError") return;
          throw err;
        }
      } else {
        track("share_clicked", { platform: "download" });
        const url = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = url;
        a.download = "tablestakes-result.png";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      setShareError(true);
    } finally {
      setIsSharing(false);
    }
  };

  if (!debrief) return null;

  return (
    <div className="screen-enter px-4 py-6 space-y-8 pb-24">
      {/* Desktop (lg): two columns. Left: the headline (overall, next time, one rewrite, the
          suggested replay), the scorecard, the other rewrites and the flags, then share and
          actions under it. Right: who they were, turn by turn, delivery and the plan. Phones
          stack all of it in that order. */}
      <div
        data-testid="debrief-columns"
        className="space-y-8 lg:space-y-0 lg:grid lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-x-12 lg:items-start"
      >
        <div data-testid="debrief-scorecard-column" className="space-y-8 lg:col-start-1 lg:row-start-1">
          {/* 0. A replay: the line at the replayed turn before and now, and what changed */}
          {replayOrigin && messages[(replayOrigin.fromTurn - 1) * 2] && (
            <ReplayComparison
              fromTurn={replayOrigin.fromTurn}
              beforeLine={replayOrigin.beforeLine}
              replayLine={messages[(replayOrigin.fromTurn - 1) * 2].content}
              beforeLevels={replayOrigin.beforeLevels}
              afterLevels={debrief.scorecard.competencies}
            />
          )}

          {/* 1. Headline: overall, next time, one rewrite, the suggested replay */}
          <ReviewHeadline
            debrief={debrief}
            difficultyLabel={DIFFICULTIES.find((d) => d.id === difficulty)?.label}
            onJumpToTurn={jumpToTurn}
            onTryLine={sessionToken ? (turn, line) => startReplay(turn, line) : undefined}
            suggested={suggested}
          />

          {/* 2. Competencies: level, why, and the player's own words as evidence */}
          <section className="space-y-3" aria-labelledby="scorecard-heading">
            <h2 id="scorecard-heading" className="text-xs font-mono text-muted tracking-wider uppercase">
              Scorecard
            </h2>
            <CompetencyStrip scorecard={debrief.scorecard} onJumpToTurn={jumpToTurn} />
          </section>

          {/* 3. The other rewrites: You said / Stronger */}
          <Rewrites
            rewrites={debrief.scorecard.rewrites.slice(1)}
            heading="More rewrites"
            testId="more-rewrites"
            onJumpToTurn={jumpToTurn}
            onTryLine={sessionToken ? (turn, line) => startReplay(turn, line) : undefined}
          />

          {/* 4. Client-conversation language flags (practice aid, unscored) */}
          <ClientFlags flags={debrief.scorecard.languageFlags} onJumpToTurn={jumpToTurn} />
        </div>

        <div data-testid="debrief-detail-column" className="space-y-8 lg:col-start-2 lg:row-start-1 lg:row-span-2">
          {/* 5. The rest: who they were, turn by turn, delivery, plan */}
          <div data-testid="strategy-reveal" className="text-center space-y-1">
            {isClient && debrief.clientProfile ? (
              <>
                <p className="text-xs font-mono text-muted tracking-wider uppercase">
                  Client profile: {debrief.clientProfile.label}
                </p>
                {debrief.clientProfile.summary && (
                  <p className="text-sm text-gray-400">{debrief.clientProfile.summary}</p>
                )}
              </>
            ) : strategyChoice === "random" ? (
              <>
                <p className="text-xs font-mono text-muted tracking-wider uppercase">
                  Your opponent was playing
                </p>
                <p className="font-display text-xl text-accent italic">
                  {debrief.strategyLabel}
                </p>
                <p className="text-sm text-gray-400">
                  {STRATEGIES.find((s) => s.id === debrief.strategy)
                    ?.description || ""}
                </p>
                {strategyGuess && (
                  <GuessResultLine guess={strategyGuess} strategyLabel={debrief.strategyLabel ?? ""} />
                )}
              </>
            ) : (
              <>
                <p className="text-xs font-mono text-muted tracking-wider uppercase">
                  You practiced against
                </p>
                <p className="font-display text-xl text-accent italic">
                  {debrief.strategyLabel}
                </p>
              </>
            )}
            {curveball && (
              <div className="flex justify-center mt-2 gap-2">
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-red-400/15 text-red-400">
                  Curveball: {curveball.label}
                </span>
              </div>
            )}
          </div>

          {/* Turn by turn (rows expand to You / Them or Client / momentum or stance delta) */}
          <section className="space-y-3">
            <h2 className="text-xs font-mono text-muted tracking-wider uppercase">
              Turn-by-Turn Analysis
            </h2>
            {wrapUpTurn !== null && (
              <p data-testid="wrapped-up-line" className="text-xs text-muted">
                You wrapped up after turn {wrapUpTurn}. Fewer turns can show fewer skills.
              </p>
            )}
            {replayError && (
              <p ref={replayErrorRef} role="alert" data-testid="replay-error" className="text-sm text-red-400">
                {replayError}
              </p>
            )}
            <TurnTimeline
              annotations={debrief.annotations}
              details={turnDetails}
              expanded={expandedTurns}
              onToggle={toggleTurn}
              mode={mode}
              replay={
                sessionToken
                  ? { from: firstReplayTurn(!!opening), onReplay: (turn) => startReplay(turn), onStartOver: () => startOver() }
                  : undefined
              }
            />
          </section>

          {/* Delivery: lexical tone of the user's own messages, computed here (no API call) */}
          <section className="space-y-3" data-testid="delivery">
            <h2 className="text-xs font-mono text-muted tracking-wider uppercase">
              Delivery
            </h2>
            <ToneCard profile={toneProfileForDebrief} turns={turnDetails.length || undefined} />
          </section>

          {/* Plan adherence detail */}
          {debrief.planAdherence && (
            <section data-testid="plan-detail" className="space-y-4">
              <h2 className="text-xs font-mono text-muted tracking-wider uppercase">
                Plan Adherence
              </h2>
              <div className="text-center">
                <p className={`text-3xl font-display font-bold ${
                  debrief.planAdherence.score >= 70 ? 'text-emerald-400' :
                  debrief.planAdherence.score >= 40 ? 'text-amber-400' : 'text-red-400'
                }`}>
                  {debrief.planAdherence.score}
                </p>
                <p className="text-[10px] font-mono text-muted tracking-wider uppercase mt-1">
                  Plan Score
                </p>
              </div>
              <p className="text-sm text-gray-300 leading-relaxed text-center">
                {debrief.planAdherence.assessment}
              </p>
              {debrief.planAdherence.stuckTo.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-mono text-emerald-400/80 tracking-wider uppercase">
                    Stuck to plan
                  </p>
                  {debrief.planAdherence.stuckTo.map((point, i) => (
                    <div key={i} className="flex items-start gap-2 text-sm text-gray-300">
                      <span className="text-emerald-400 mt-0.5 shrink-0">&#10003;</span>
                      <span>{point}</span>
                    </div>
                  ))}
                </div>
              )}
              {debrief.planAdherence.deviations.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-mono text-amber-400/80 tracking-wider uppercase">
                    Deviations
                  </p>
                  {debrief.planAdherence.deviations.map((point, i) => (
                    <div key={i} className="flex items-start gap-2 text-sm text-gray-400">
                      <span className="text-amber-400 mt-0.5 shrink-0">{"↗"}</span>
                      <span>{point}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

        </div>

        {/* Under the scorecard on desktop; last on phones */}
        <div data-testid="debrief-actions-column" className="space-y-8 lg:col-start-1 lg:row-start-2 lg:pt-8">
          {/* Share buttons: Personal only, and only with an overall score (the image is built
              around the number). Client conversations have no share card. */}
          <section className="space-y-3">
            {!isClient && debrief.overallScore !== null && !replayOrigin && (
              <>
              <h2 className="text-xs font-mono text-muted tracking-wider uppercase">
                Share your result
              </h2>
              <button
                onClick={handleShareCard}
                disabled={isSharing}
                className="w-full min-h-[44px] rounded-lg border border-accent/50 text-sm text-accent hover:bg-accent/10 transition-colors disabled:opacity-60"
              >
                {isSharing ? "Making the image..." : "Share result"}
              </button>
              {shareError && (
                <p role="alert" data-testid="share-error" className="text-xs text-red-400">
                  Couldn&apos;t make the image. Try again.
                </p>
              )}
              {/* Secondary text links from sm up; on phones the share sheet covers these */}
              <div className="hidden sm:flex items-center gap-1 text-xs font-mono text-muted">
                <span className="mr-1">Or post:</span>
                <button
                  onClick={() => handleShare("x")}
                  className="min-h-[44px] min-w-[44px] px-2 hover:text-accent transition-colors underline decoration-subtle underline-offset-4"
                >
                  X
                </button>
                <button
                  onClick={() => handleShare("linkedin")}
                  className="min-h-[44px] min-w-[44px] px-2 hover:text-accent transition-colors underline decoration-subtle underline-offset-4"
                >
                  LinkedIn
                </button>
                <button
                  onClick={() => handleShare("copy")}
                  className="min-h-[44px] min-w-[44px] px-2 hover:text-accent transition-colors underline decoration-subtle underline-offset-4"
                >
                  {copied ? "Copied" : "Copy text"}
                </button>
              </div>
              </>
            )}
            {showToast && (
              <p data-testid="session-saved" className="text-[11px] font-mono text-muted">
                Session saved to history.
              </p>
            )}
          </section>

          {/* Actions */}
          <div className="space-y-3">
            <button
              onClick={resetGame}
              className="btn-primary w-full py-3.5 rounded-lg text-sm tracking-wide"
            >
              {isClient ? "New session" : "New Negotiation"}
            </button>
            {storageAvailable && (
              <button
                onClick={() => goTo("history")}
                className="w-full min-h-[44px] py-2.5 rounded-lg text-sm text-muted border border-subtle hover:border-muted hover:text-gray-200 transition-colors"
              >
                View History
              </button>
            )}
          </div>

          {/* Was this feedback fair? (optional, one enum-only event) and the feedback mail link */}
          <ReviewFeedback mode={mode} gameKey={sessionToken} isReplay={!!replayOrigin} />

          {/* Week Pass interest test (Personal only): nothing is sold; see components/PassOffer.tsx */}
          {!isClient && <PassOffer />}
        </div>
      </div>

      {/* What this is, at the bottom of the review */}
      <footer data-testid="debrief-footnote" className="pt-2 border-t border-subtle/60 space-y-1 text-center">
        <p data-testid="debrief-ai-line" className="text-[11px] font-mono text-muted">
          AI assessment. Not professional advice.
        </p>
        <p data-testid="debrief-practice-line" className="text-[11px] font-mono text-muted">
          {PRACTICE_FEEDBACK_LINE}
        </p>
      </footer>
    </div>
  );
}
