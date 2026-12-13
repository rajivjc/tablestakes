"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { MODE_LABELS, MODES } from "@/lib/modes";
import { STRATEGIES } from "@/lib/strategies";
import { DIFFICULTIES } from "@/lib/difficulty";
import { TOTAL_TURNS } from "@/lib/config";
import { track } from "@/lib/analytics";
import { presetsFor } from "@/lib/game";
import type { GameController } from "@/lib/useGame";
import ScoreDial from "@/components/ScoreDial";
import { FeedbackLink } from "@/components/ReviewFeedback";

/** The positioning line at the top of the Client conversations hero. */
export const POSITIONING_LINE = "Practice the conversation. Get feedback you can check.";

/**
 * Setup, in reading order on phones (one column, the same order and spacing as before the
 * desktop grid, in both modes): the resume banner; the intro (hero, mode, return strip,
 * example); the form (the scenario or client pack, the opponent in Personal, difficulty);
 * "How this works"; the sticky bar with Plan first and Start; the drills link; the legal links.
 * From lg the intro, How this works and the drills link share the left column, the form and
 * the Start bar (still sticky) take the right, and the legal links run under both, so the left
 * column fills the first viewport (beside a long form, it is still blank below the drills link
 * at the end of the scroll). Placement only: the DOM keeps the phone order and nothing is
 * rendered twice, so from lg the tab order runs intro, the form, How this works (left), Plan
 * first and Start (right), the drills link (left), the legal links.
 */
export default function SetupScreen({ game }: { game: GameController }) {
  const {
    setup: { scenario, selectedPreset, strategyChoice, difficulty, isCustomScenario, showStrategies, planFirst, mode },
    isClient,
    activePack,
    animateSetup,
    resumable,
    resumeGame,
    discardResume,
    changeMode,
    lastGame,
    drillRec,
    startDrill,
    selectPreset,
    handleScenarioChange,
    clearScenario,
    togglePlanFirst,
    startFromSetup,
    startDrillPicker,
    updateSetup,
  } = game;
  const setStrategyChoice = (id: string) => updateSetup({ strategyChoice: id });
  const setShowStrategies = (open: boolean) => updateSetup({ showStrategies: open });
  const scenarioInputRef = useRef<HTMLTextAreaElement>(null);
  /** "Write your own" was pressed before the textarea existed; focus it once it mounts. */
  const focusScenarioPending = useRef(false);

  const selectCustom = () => {
    game.selectCustom();
    // In Client conversations the textarea mounts only once the pack is cleared, so the focus
    // waits for the render (effect below). In Personal it is already there.
    if (scenarioInputRef.current) scenarioInputRef.current.focus();
    else focusScenarioPending.current = true;
  };

  useEffect(() => {
    if (focusScenarioPending.current && scenarioInputRef.current) {
      focusScenarioPending.current = false;
      scenarioInputRef.current.focus();
    }
  }, [isCustomScenario, activePack]);

  return (
    <div
      data-testid="setup-screen"
      className={`${animateSetup ? "screen-enter " : ""}px-4 py-6 space-y-8`}
    >
      {/* Resume a game interrupted by a reload (full width on desktop, above the grid) */}
      {resumable && (
        <div
          data-testid="resume-banner"
          className="bg-surface-raised border border-accent/30 rounded-lg p-4 space-y-3"
        >
          <p className="text-sm text-gray-200">
            {resumable.mode === "client" ? "Resume your conversation" : "Resume your game"}{" "}
            {/* A game wrapped up on its last turn goes straight to the review on resume */}
            {resumable.wrapUpTurn !== null
              ? `(wrapped up after turn ${resumable.wrapUpTurn}; review pending)`
              : `(Move ${Math.min(resumable.turnNumber + 1, TOTAL_TURNS)} of ${TOTAL_TURNS})`}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => resumeGame()}
              className="btn-primary flex-1 min-h-[44px] rounded-lg text-sm"
            >
              Resume
            </button>
            <button
              onClick={discardResume}
              className="flex-1 min-h-[44px] rounded-lg text-sm text-muted border border-subtle hover:border-muted hover:text-gray-200 transition-colors"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Phones: one column in DOM order, the order setup had before the grid. From lg, five rows:
          left, the intro (1), How this works (2) and the drills link (3, its area running on into
          4); right, the form (1-3; row 3 takes whatever height the form needs beyond the intro and
          How this works) and the sticky Start bar (4); the legal links under both (5). */}
      <div
        data-testid="setup-grid"
        className="space-y-8 lg:space-y-0 lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_auto_1fr_auto_auto] lg:gap-x-12 lg:gap-y-8 lg:items-start"
      >
        {/* Left column on desktop, top: hero, mode, return strip, example */}
        <div data-testid="setup-intro" data-setup-column="" className="space-y-8 lg:col-start-1 lg:row-start-1">
          {/* Hero (the positioning line leads in Client conversations only) */}
          <div className="text-center lg:text-left space-y-2 pt-4">
            {isClient && (
              <p data-testid="positioning-line" className="text-sm font-medium text-accent leading-snug pb-1">
                <span className="block sm:inline">Practice the conversation.</span>{" "}
                <span className="block sm:inline">Get feedback you can check.</span>
              </p>
            )}
            <p className="font-display text-2xl text-gray-100 italic">
              {isClient ? "Rehearse the client conversation before it happens." : "Practice tough negotiations."}
            </p>
            <p className="text-sm text-muted">
              {isClient
                ? "Renewals, fee pushback, discount requests. Six exchanges with an AI client, then a scored review."
                : "Six moves. Then the truth about how you did."}
            </p>
          </div>

          {/* Mode: Client conversations (default) or Personal, saved with Plan first */}
          <div
            role="group"
            aria-label="Practice mode"
            data-testid="mode-toggle"
            className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-subtle bg-surface-raised"
          >
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => changeMode(m)}
                aria-pressed={mode === m}
                className={`min-h-[44px] rounded-md text-sm font-medium transition-colors ${
                  mode === m ? "bg-accent text-surface" : "text-muted hover:text-gray-200"
                }`}
              >
                {MODE_LABELS[m]}
              </button>
            ))}
          </div>

          {/* Return visit: last game and the recommended drill (hidden on the default rule) */}
          {lastGame && (
            <div
              data-testid="return-strip"
              className="bg-surface-raised border border-subtle rounded-lg px-3 py-2 flex flex-wrap items-center gap-x-3"
            >
              <p className="text-xs text-gray-300">
                {lastGame.mode === "client"
                  ? lastGame.score !== null
                    ? `Last time: ${lastGame.score} on ${lastGame.title}.`
                    : `Last time on ${lastGame.title}: not enough evidence for an overall score.`
                  : lastGame.score !== null
                    ? `Last time: ${lastGame.score} vs ${lastGame.strategyName}.`
                    : `Last time vs ${lastGame.strategyName}: not enough evidence for an overall score.`}
              </p>
              {drillRec && drillRec.rule !== "default" && (
                <button
                  onClick={() => {
                    track("start", { mode: "drill" });
                    startDrill(drillRec.type, drillRec.scenarioId);
                  }}
                  className="min-h-[44px] -my-1 text-left text-xs font-mono text-accent hover:text-accent-bright transition-colors underline decoration-accent/40 underline-offset-4"
                >
                  {drillRec.reason} &rarr;
                </button>
              )}
            </div>
          )}

          {/* Example debrief (static illustration, not a result) */}
          <figure
            aria-label={isClient ? "Example review" : "Example debrief"}
            className="rounded-lg border border-dashed border-subtle px-4 py-3"
          >
            <figcaption className="text-[11px] font-mono text-muted tracking-wider uppercase">
              {isClient ? "Example review" : "Example debrief"}
            </figcaption>
            <div className="mt-2 flex items-center gap-3">
              <div aria-hidden="true" className="shrink-0">
                <ScoreDial score={74} compact showLabel={false} />
              </div>
              <div className="min-w-0 space-y-1.5">
                <p className="text-xs text-muted">
                  Positions and concessions: <span className="text-red-400">Weak</span>
                </p>
                <p className="text-xs text-gray-400 leading-snug">
                  <span className="font-mono text-[11px] text-muted mr-1">Turn 2</span>
                  {isClient ? (
                    <>
                      You said &ldquo;I suppose we could drop the rise.&rdquo; Stronger:
                      &ldquo;The 9% covers two new sites. Which matters more to you?&rdquo;
                    </>
                  ) : (
                    <>
                      You said &ldquo;I could maybe do 150.&rdquo; Stronger: &ldquo;165, based
                      on the offer I already have.&rdquo;
                    </>
                  )}
                </p>
              </div>
            </div>
          </figure>

        </div>

        {/* Right column on desktop, rows 1-3: what to practise (the Start bar follows in row 4) */}
        <div data-testid="setup-form" data-setup-column="" className="space-y-8 lg:col-start-2 lg:row-start-1 lg:row-span-3">
          {/* Scenario Selection */}
          <section className="space-y-3">
            <label className="text-xs font-mono text-muted tracking-wider uppercase block">
              {isClient ? "Client conversation" : "Scenario"}
            </label>
            <div className="space-y-2">
              {presetsFor(mode).map((s) => (
                <button
                  key={s.id}
                  onClick={() => selectPreset(s.id)}
                  aria-pressed={selectedPreset === s.id}
                  className={`chip w-full text-left px-4 py-3 rounded-lg border transition-all ${
                    selectedPreset === s.id
                      ? "border-accent bg-accent/10"
                      : "border-subtle hover:border-muted"
                  }`}
                >
                  <span
                    className={`block text-sm font-medium ${selectedPreset === s.id ? "text-accent" : "text-gray-300"}`}
                  >
                    {s.label}
                  </span>
                  <span className="block text-xs text-muted mt-0.5">
                    {s.stake}
                  </span>
                </button>
              ))}
              <button
                onClick={selectCustom}
                aria-pressed={isCustomScenario}
                className={`chip min-h-[44px] px-4 py-1.5 rounded-full text-sm border ${
                  isCustomScenario
                    ? "chip-selected border-accent"
                    : "border-subtle text-gray-300 hover:border-muted"
                }`}
              >
                Write your own
              </button>
            </div>
            {activePack && (
              <div
                data-testid="pack-details"
                className="bg-surface-raised border border-subtle rounded-lg px-4 py-3 space-y-2 text-sm"
              >
                <p className="text-gray-300 leading-relaxed">
                  <span className="font-mono text-[11px] text-muted tracking-wider uppercase mr-2">You</span>
                  {activePack.userRole}
                </p>
                <p className="text-gray-300 leading-relaxed">
                  <span className="font-mono text-[11px] text-muted tracking-wider uppercase mr-2">Client</span>
                  {activePack.clientName}, {activePack.clientRole}
                </p>
                <p className="text-gray-400 leading-relaxed">{activePack.situation}</p>
                <p className="text-gray-300 leading-relaxed">
                  <span className="font-mono text-[11px] text-muted tracking-wider uppercase mr-2">Goal</span>
                  {activePack.goal}
                </p>
                <p className="text-xs text-muted">
                  The client has a brief you can&apos;t see. Their profile is revealed after the review.
                </p>
              </div>
            )}
            {!activePack && (
            <div className="relative">
              <textarea
                ref={scenarioInputRef}
                value={scenario}
                onChange={(e) => handleScenarioChange(e.target.value)}
                placeholder={isClient ? "Describe the client conversation..." : "Describe your own scenario..."}
                aria-label="Scenario briefing"
                rows={3}
                className="w-full bg-surface-raised border border-subtle rounded-lg px-4 py-3 pr-11 text-base text-gray-200 placeholder:text-muted focus:outline-none focus:border-accent/50 resize-none"
              />
              {scenario && (
                <button
                  onClick={clearScenario}
                  className="group absolute top-0 right-0 w-11 h-11 flex items-center justify-center rounded-lg"
                  aria-label="Clear scenario"
                >
                  <span
                    aria-hidden="true"
                    className="w-5 h-5 flex items-center justify-center rounded-full bg-subtle/50 text-muted group-hover:text-gray-200 group-hover:bg-subtle transition-colors text-xs"
                  >
                    &times;
                  </span>
                </button>
              )}
            </div>
            )}
            {!activePack && (
              <p className="text-xs text-muted">
                Don&apos;t use real names or confidential numbers.
              </p>
            )}
          </section>

          {/* Opponent strategy (Personal only: in Client conversations the pack sets the client) */}
          {!isClient && (
          <section className="space-y-3">
            <label className="text-xs font-mono text-muted tracking-wider uppercase block">
              Opponent Strategy
            </label>
            <div className="space-y-2">
              {/* Random option */}
              <button
                onClick={() => setStrategyChoice("random")}
                className={`chip w-full text-left px-4 py-3 rounded-lg border transition-all ${
                  strategyChoice === "random"
                    ? "border-accent bg-accent/10"
                    : "border-subtle hover:border-muted"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-sm font-medium ${strategyChoice === "random" ? "text-accent" : "text-gray-300"}`}
                  >
                    Random
                  </span>
                  <span className="text-xs text-muted">Recommended</span>
                </div>
                {strategyChoice === "random" && (
                  <p className="text-xs text-muted mt-1">
                    Strategy revealed after the negotiation
                  </p>
                )}
              </button>

              {/* Named strategies, behind a disclosure. Stays open while one is selected. */}
              {(() => {
                const strategiesOpen = showStrategies || strategyChoice !== "random";
                return (
                  <>
                    <button
                      onClick={() => setShowStrategies(!strategiesOpen)}
                      aria-expanded={strategiesOpen}
                      aria-controls="strategy-options"
                      className="min-h-[44px] text-xs font-mono text-muted hover:text-gray-300 tracking-wider uppercase flex items-center gap-1.5 transition-colors"
                    >
                      <span className={`transition-transform ${strategiesOpen ? "rotate-90" : ""}`}>
                        ▸
                      </span>
                      Choose opponent style
                    </button>
                    {strategiesOpen && (
                      <div id="strategy-options" className="space-y-2">
                        {STRATEGIES.map((s) => (
                          <button
                            key={s.id}
                            onClick={() => setStrategyChoice(s.id)}
                            className={`chip w-full text-left px-4 py-3 rounded-lg border transition-all ${
                              strategyChoice === s.id
                                ? "border-accent bg-accent/10"
                                : "border-subtle hover:border-muted"
                            }`}
                          >
                            <span
                              className={`text-sm font-medium ${strategyChoice === s.id ? "text-accent" : "text-gray-300"}`}
                            >
                              {s.label}
                            </span>
                            {strategyChoice === s.id && (
                              <p className="text-xs text-muted mt-1">
                                {s.description}
                              </p>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </section>
          )}

          {/* Difficulty */}
          <section className="space-y-3">
            <label className="text-xs font-mono text-muted tracking-wider uppercase block">
              Difficulty
            </label>
            <div className="flex gap-2">
              {DIFFICULTIES.map((d) => (
                <button
                  key={d.id}
                  onClick={() => updateSetup({ difficulty: d.id })}
                  className={`flex-1 min-h-[44px] px-3 py-1.5 rounded-full text-sm font-medium border transition-all ${
                    difficulty === d.id
                      ? "bg-accent text-surface border-accent"
                      : "border-subtle text-muted hover:border-muted"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted">
              {(() => {
                const d = DIFFICULTIES.find((x) => x.id === difficulty);
                return isClient ? d?.clientDescription : d?.description;
              })()}
              {difficulty === "hard" && " Expect one surprise."}
            </p>
          </section>
        </div>

        {/* How this works (collapsible): on phones it closes the form, above the Start bar; from
            lg it sits in the left column under the intro. */}
        <details data-testid="setup-how" className="group lg:col-start-1 lg:row-start-2">
          <summary className="min-h-[44px] text-xs font-mono text-muted tracking-wider uppercase cursor-pointer hover:text-gray-400 transition-colors flex items-center gap-1.5">
            <span className="transition-transform group-open:rotate-90">
              ▸
            </span>
            How this works
          </summary>
          <div className="mt-3 space-y-2 text-sm text-gray-400 pl-4 border-l border-subtle">
            {isClient ? (
              <>
                <p>
                  You have {TOTAL_TURNS} exchanges with an AI client who has a hidden brief: a
                  real concern, limits and objections. A stance meter shows how open they are
                  after each reply.
                </p>
                <p>
                  At the end you get a scorecard of six competencies with your own words as
                  evidence, rewrites of your weakest lines, and turn-by-turn notes. Then the
                  client&apos;s profile is revealed. It is practice feedback, not a performance
                  rating.
                </p>
              </>
            ) : (
              <>
                <p>
                  You negotiate for {TOTAL_TURNS} rounds against an AI opponent. A momentum
                  meter tracks who has the upper hand after each exchange.
                </p>
                <p>
                  When the negotiation ends, you get a scorecard of six
                  competencies with your own words as evidence, rewrites of
                  your weakest lines, and turn-by-turn notes. If you chose
                  Random, the opponent&apos;s strategy is revealed.
                </p>
              </>
            )}
            <p>
              Your sessions are saved locally so you can track your progress
              over time.
            </p>
            <Link
              href="/about"
              className="inline-block py-1 text-xs font-mono text-gray-400 hover:text-accent transition-colors tracking-wide uppercase underline decoration-subtle underline-offset-4"
            >
              How it&apos;s built &rarr;
            </Link>
          </div>
        </details>

        {/* Sticky CTA bar: on phones after How this works, pinned to the viewport bottom while the
            page scrolls; from lg in the right column under the form. A grid item sticks within the
            whole grid, so it stays pinned beside the form from the first viewport down. */}
        <div data-testid="setup-bar" className="sticky bottom-0 z-40 -mx-4 px-4 pt-3 bg-surface border-t border-subtle/30 pb-[env(safe-area-inset-bottom)] lg:col-start-2 lg:row-start-4">
          <div className="pb-3 space-y-3">
            <button
              type="button"
              role="switch"
              aria-checked={planFirst}
              onClick={togglePlanFirst}
              className="w-full min-h-[44px] flex items-center gap-3 text-left"
            >
              <span
                className={`relative shrink-0 w-9 h-5 rounded-full border transition-colors ${
                  planFirst ? "bg-accent/80 border-accent" : "bg-surface-raised border-subtle"
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full transition-transform ${
                    planFirst ? "translate-x-4 bg-surface" : "bg-muted"
                  }`}
                />
              </span>
              <span className="text-xs text-gray-400 leading-snug">
                {isClient
                  ? "Plan first: set your fallback and your limit, and the review checks you against them"
                  : "Plan first: set your walk-away and BATNA, and we'll grade you against it"}
              </span>
            </button>
            <button
              onClick={startFromSetup}
              disabled={!scenario.trim()}
              className="btn-primary w-full py-3.5 rounded-lg text-sm tracking-wide"
            >
              {isClient ? "Start conversation" : "Start negotiation"}
            </button>
            {!scenario.trim() && (
              <p className="text-xs text-muted text-center">
                {isClient ? "Pick a client conversation or write your own." : "Write a scenario or pick one above."}
              </p>
            )}
          </div>
        </div>

        {/* Secondary: drills. On phones after the Start bar; from lg under How this works on the
            left (16px under it, the row gap less 16px), its area running beside the Start bar's row. */}
        <button
          data-testid="setup-drills"
          onClick={startDrillPicker}
          className="w-full text-left px-4 py-3 rounded-lg border border-subtle hover:border-muted transition-colors flex items-center justify-between gap-3 lg:col-start-1 lg:row-start-3 lg:row-span-2 lg:self-start lg:!-mt-4"
        >
          <span className="text-sm text-gray-300">
            {isClient ? "Short on time? Practice one moment" : "Short on time? One-move drills"}
          </span>
          <span className="text-muted" aria-hidden="true">&rarr;</span>
        </button>

        {/* Legal footer and the feedback mail link: on phones 32px under the drills link, as
            before; from lg centred under both columns. */}
        <nav
          aria-label="Legal and feedback"
          data-testid="setup-footer"
          className="flex items-center justify-center gap-2 font-mono text-[11px] text-muted lg:col-span-2 lg:row-start-5"
        >
          <Link href="/privacy" className="min-h-[44px] inline-flex items-center px-1 hover:text-accent transition-colors">
            Privacy
          </Link>
          <span aria-hidden="true">·</span>
          <Link href="/terms" className="min-h-[44px] inline-flex items-center px-1 hover:text-accent transition-colors">
            Terms
          </Link>
          <span aria-hidden="true">·</span>
          <FeedbackLink
            testId="footer-feedback-link"
            className="min-h-[44px] inline-flex items-center px-1 hover:text-accent transition-colors"
          />
        </nav>
      </div>
    </div>
  );
}
