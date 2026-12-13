"use client";

import { useGame } from "@/lib/useGame";
import AnalyzingOverlay from "@/components/AnalyzingOverlay";
import SetupScreen from "@/components/SetupScreen";
import NegotiationScreen from "@/components/NegotiationScreen";
import DebriefScreen from "@/components/DebriefScreen";
import HistoryScreen from "@/components/HistoryScreen";
import DrillPicker from "@/components/DrillPicker";
import DrillActive from "@/components/DrillActive";
import PrepScreen from "@/components/PrepScreen";

// The single-page app: the header, then one screen at a time. The game's state and its
// transitions live in lib/useGame.ts; each screen renders from what it returns.
export default function Home() {
  const game = useGame();
  const {
    setup: { mode },
    state: { screen, isAnalyzing, awaitingGuess, guessAnswered, debrief },
    isClient,
    storageAvailable,
    sessionCount,
    confirmNewGame,
    requestNewGame,
    cancelNewGame,
    resetGame,
    answerGuess,
    goTo,
    startWithPlan,
    startDrill,
    startDrillPicker,
    activeDrillType,
    activeDrillScenarioId,
    replayFromHistory,
  } = game;

  // Setup and the debrief use the width from lg up (two columns); every other screen keeps the
  // phone-width column. The header follows, so its edges line up with the content.
  const wideScreen = screen === "setup" || screen === "debrief";
  const frameWidth = wideScreen ? "max-w-lg lg:max-w-5xl" : "max-w-lg";

  return (
    <main className="min-h-dvh flex flex-col overflow-x-clip max-w-full">
      {/* Header - always visible */}
      <header className="sticky top-0 z-50 bg-surface/80 backdrop-blur-md border-b border-subtle/30">
        <div className={`${frameWidth} mx-auto px-4 py-3 flex items-center justify-between`}>
          <button
            onClick={requestNewGame}
            className="-my-2 min-h-[44px] flex items-center gap-1.5 hover:opacity-80 transition-opacity"
          >
            <h1 className="font-display text-xl text-accent italic">
              TableStakes
            </h1>
          </button>

          <div className="flex items-center gap-3">
            {screen === "setup" && storageAvailable && (
              <button
                onClick={() => goTo("history")}
                className="-my-2 -mr-2 min-h-[44px] min-w-[44px] px-2 text-xs font-mono text-muted hover:text-accent transition-colors tracking-wide uppercase flex items-center justify-center gap-1.5"
              >
                History
                {sessionCount > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[1.1rem] h-[1.1rem] rounded-full bg-accent/20 text-accent text-[10px] font-mono px-1">
                    {sessionCount}
                  </span>
                )}
              </button>
            )}
            {screen !== "setup" && screen !== "prep" && screen !== "history" && screen !== "drill-picker" && screen !== "drill-active" && (
              <button
                onClick={requestNewGame}
                aria-expanded={confirmNewGame}
                className="-my-2 -mr-2 min-h-[44px] min-w-[44px] px-2 text-xs font-mono text-muted hover:text-accent transition-colors tracking-wide uppercase"
              >
                {isClient ? "New session" : "New game"}
              </button>
            )}
          </div>
        </div>

        {/* Inline confirm for abandoning a negotiation in progress */}
        {confirmNewGame && (
          <div
            role="alertdialog"
            aria-labelledby="confirm-new-game-title"
            className="absolute left-0 right-0 top-full bg-surface-raised border-b border-subtle"
          >
            <div className={`${frameWidth} mx-auto px-4 py-3 space-y-3`}>
              <p id="confirm-new-game-title" className="text-sm text-gray-200">
                {isClient
                  ? "Leave this conversation? It won't be saved."
                  : "Leave this negotiation? This game won't be saved."}
              </p>
              <div className="flex gap-2">
                <button
                  autoFocus
                  onClick={cancelNewGame}
                  className="flex-1 min-h-[44px] rounded-lg text-sm font-medium border border-subtle text-gray-200 hover:border-muted transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={resetGame}
                  className="flex-1 min-h-[44px] rounded-lg text-sm font-medium bg-danger/20 text-red-400 border border-danger/30 hover:bg-danger/30 transition-colors"
                >
                  Leave
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Outside the screen containers: .screen-enter keeps a transform, which would trap position:fixed */}
      {(isAnalyzing || awaitingGuess) && (
        <AnalyzingOverlay
          mode={mode}
          analyzing={isAnalyzing}
          question={
            awaitingGuess && !guessAnswered
              ? { onPick: (id) => answerGuess(id), onSkip: () => answerGuess(null) }
              : null
          }
        />
      )}

      <div className={`flex-1 ${frameWidth} mx-auto w-full`}>
        {/* ── SCREEN 1: SETUP ── */}
        {screen === "setup" && <SetupScreen game={game} />}

        {/* ── SCREEN: PREP ── */}
        {screen === "prep" && (
          <PrepScreen
            mode={mode}
            onStart={startWithPlan}
            onBack={() => goTo("setup")}
          />
        )}

        {/* ── SCREEN 2: NEGOTIATION ── */}
        {screen === "negotiation" && <NegotiationScreen game={game} />}

        {/* ── SCREEN 3: DEBRIEF ── */}
        {screen === "debrief" && debrief && <DebriefScreen game={game} />}

        {/* ── SCREEN: DRILL PICKER ── */}
        {screen === "drill-picker" && (
          <DrillPicker
            onSelect={startDrill}
            onBack={resetGame}
            mode={mode}
          />
        )}

        {/* ── SCREEN: DRILL ACTIVE ── */}
        {screen === "drill-active" && activeDrillType && (
          <DrillActive
            drillType={activeDrillType}
            scenarioId={activeDrillScenarioId}
            onBack={() => goTo("drill-picker")}
            onBackToDrills={() => goTo("drill-picker")}
            mode={mode}
          />
        )}

        {/* ── SCREEN 4: HISTORY ── */}
        {screen === "history" && (
          <HistoryScreen
            onBack={resetGame}
            onNewSession={resetGame}
            onOpenDrills={startDrillPicker}
            mode={mode}
            onReplay={replayFromHistory}
          />
        )}
      </div>

    </main>
  );
}
