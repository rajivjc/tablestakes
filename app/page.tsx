"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { SCENARIOS, CUSTOM_COUNTERPART_ROLE } from "@/lib/scenarios";
import { CLIENT_PACKS, packBriefing, packCounterpartLabel, type ClientPack } from "@/lib/packs";
import { MODE_LABELS, MODES, PREFS_KEY, parsePrefs, updatePrefs, type Mode } from "@/lib/modes";
import { cleanStanceReason } from "@/lib/momentum";
import { STRATEGIES } from "@/lib/strategies";
import { DIFFICULTIES, type Difficulty } from "@/lib/difficulty";
import {
  saveSession,
  isStorageAvailable,
  getSessions,
  getDrillResults,
  gameSessions,
  type SessionResult,
  type Annotation,
  SESSION_SCHEMA_VERSION,
} from "@/lib/storage";
import { overallFromLevels } from "@/lib/rubric";
import { verifyScorecard, type Scorecard } from "@/lib/scorecard";
import { type DrillType } from "@/lib/drillScenarios";
import { buildCardUrl } from "@/lib/shareCard";
import { CURVEBALLS, type Curveball } from "@/lib/curveballs";
import { IN_PROGRESS_VERSION, clearInProgress, loadInProgress, saveInProgress, type InProgressGame } from "@/lib/inProgress";
import { requestOpening, splitOpening, wireMacs, wireMessages, type Opening } from "@/lib/opening";
import {
  REPLAY_TOO_OLD,
  REPLAY_UNAVAILABLE,
  asksStrategyGuess,
  canReplayFrom,
  firstReplayTurn,
  levelsOf,
  replayExpiredMessage,
  restoreForReplay,
  sessionTooOldToReplay,
  type ReplayOrigin,
} from "@/lib/replay";
import ReplayComparison, { ReplayBanner } from "@/components/ReplayComparison";
import DebriefFailureCard, { type DebriefFailure } from "@/components/DebriefFailureCard";
import MomentumMeter from "@/components/MomentumMeter";
import { TypingIndicator } from "@/components/ChatBubble";
import ChatTranscript from "@/components/ChatTranscript";
import ScoreDial, { prefersReducedMotion } from "@/components/ScoreDial";
import { CompetencyStrip, NextTime, Rewrites, ClientFlags, OverallScore } from "@/components/Scorecard";
import TurnTimeline, { turnRowId, type TurnDetail } from "@/components/TurnTimeline";
import HistoryScreen from "@/components/HistoryScreen";
import DrillPicker from "@/components/DrillPicker";
import DrillActive from "@/components/DrillActive";
import PrepScreen, { type PrepPlan } from "@/components/PrepScreen";
import PassOffer from "@/components/PassOffer";
import ToneCard, { toneForSession } from "@/components/ToneCard";
import { recommendDrill, type DrillRecommendation } from "@/lib/patterns";
import { track, trackLandingView, trackApiFailure, scoreBucket } from "@/lib/analytics";
import { TOTAL_TURNS } from "@/lib/config";
import { serviceUnavailableMessage } from "@/lib/serviceUnavailable";
import { guessSessionFields, isUnscoredGuess, readGuessResult, type GuessResult } from "@/lib/guess";
import GuessResultLine from "@/components/GuessResultLine";

const ANALYZING_MIN_MS = 800;
// The opponent's reply bubble appears no sooner than this after Send
const REPLY_MIN_MS = 600;
const METER_PULSE_MS = 600;
const ANALYZING_LINE_MS = 2500;
const ANALYZING_LINES: Record<Mode, string[]> = {
  personal: ["Reviewing your six moves.", "Checking what they were playing.", "Counting concessions."],
  client: ["Reading your six replies.", "Checking each quote against your words.", "Rating six competencies."],
};

// Full-column overlay while the debrief is requested. Only the main line is announced;
// the rotating line is decorative and hidden from assistive tech.
interface GuessQuestion {
  onPick: (strategyId: string) => void;
  onSkip: () => void;
}

// Full-column overlay after the sixth move. Only the main line is announced; the rotating
// line is decorative and hidden from assistive tech. In Random games it first asks the player
// to name the opponent's strategy: the analysis is requested only once they answer or skip,
// because the debrief response is what reveals the strategy.
function AnalyzingOverlay({ question, analyzing, mode }: { question: GuessQuestion | null; analyzing: boolean; mode: Mode }) {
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
/** A scenario button on setup: a Personal preset or a client pack, in one shape. */
interface SetupPreset {
  id: string;
  label: string;
  stake: string;
  /** The scenario text: shown on setup and pinned in the chat. */
  briefing: string;
  /** How the other side is named on chat bubbles (display only, never sent). */
  counterpartRole: string;
  pack?: ClientPack;
}

const PERSONAL_PRESETS: SetupPreset[] = SCENARIOS.map((s) => ({
  id: s.id,
  label: s.label,
  stake: s.stake,
  briefing: s.briefing,
  counterpartRole: s.counterpartRole,
}));
const CLIENT_PRESETS: SetupPreset[] = CLIENT_PACKS.map((p) => ({
  id: p.id,
  label: p.title,
  stake: p.stake,
  briefing: packBriefing(p),
  counterpartRole: packCounterpartLabel(p),
  pack: p,
}));
const presetsFor = (mode: Mode): SetupPreset[] => (mode === "client" ? CLIENT_PRESETS : PERSONAL_PRESETS);
const defaultPresetFor = (mode: Mode): SetupPreset =>
  mode === "client" ? CLIENT_PRESETS[0] : PERSONAL_PRESETS.find((s) => s.id === "salary") ?? PERSONAL_PRESETS[0];
/** The preset whose briefing is exactly this text, in this mode's list. */
const presetByBriefing = (mode: Mode, text: string): SetupPreset | undefined =>
  presetsFor(mode).find((p) => p.briefing === text);
/** Name on the other side's bubbles for a custom scenario. */
const customCounterpartRole = (mode: Mode) => (mode === "client" ? "Client" : CUSTOM_COUNTERPART_ROLE);
const DEFAULT_PRESET = defaultPresetFor("client");

interface Message {
  role: "user" | "assistant";
  content: string;
}

interface PlanAdherenceData {
  score: number;
  assessment: string;
  stuckTo: string[];
  deviations: string[];
}

/** The debrief as the page uses it, after the scorecard has been re-checked on arrival. */
interface DebriefData {
  scorecard: Scorecard;
  /** Computed from the scorecard's levels; null with fewer than 2 observed. */
  overallScore: number | null;
  observed: number;
  /** The strategy played (Personal, and custom client scenarios); absent for a client pack. */
  strategy?: string;
  strategyLabel: string;
  /** Client conversations: who the client was, revealed after the review. */
  clientProfile?: { label: string; summary: string };
  /** Client conversations: the pack played. */
  packId?: string;
  annotations: string[];
  planAdherence?: PlanAdherenceData;
  /** The sealed curveball, revealed with the debrief (Hard games). */
  curveball?: { id: string; turn: number };
  /**
   * Random games: the guess as the server scored it against the sealed strategy, or unscored
   * (`scored: false` and a reason) when the session's one scored guess was already used or could
   * not be recorded. Read with readGuessResult.
   */
  guess?: unknown;
}

/**
 * Read the debrief response. Personal: the played strategy must be known. Client: the client
 * profile must be present, with this game's pack (or, for a custom scenario, a known strategy).
 * The scorecard must pass the same verification as the server and storage (quotes against this
 * game's own messages), and the overall score is recomputed here from the verified levels.
 * Null on anything else.
 */
function readDebrief(raw: unknown, finalMessages: Message[], mode: Mode, packId: string | null): DebriefData | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const d = raw as Record<string, unknown>;
  const knownStrategy = typeof d.strategy === "string" && STRATEGIES.some((s) => s.id === d.strategy);
  let clientProfile: DebriefData["clientProfile"];
  if (mode === "client") {
    const p = d.clientProfile as Record<string, unknown> | null | undefined;
    if (!p || typeof p !== "object" || typeof p.label !== "string" || !p.label || typeof p.summary !== "string") return null;
    if (packId ? d.packId !== packId : !knownStrategy) return null;
    clientProfile = { label: p.label, summary: p.summary };
  } else if (!knownStrategy) {
    return null;
  }
  const userMessages = finalMessages.filter((m) => m.role === "user").map((m) => m.content);
  const verified = verifyScorecard(d.scorecard, userMessages);
  if (!verified) return null;
  const overall = overallFromLevels(verified.scorecard.competencies);
  return {
    ...(d as unknown as DebriefData),
    clientProfile,
    scorecard: verified.scorecard,
    overallScore: overall.score,
    observed: overall.observed,
    strategyLabel: typeof d.strategyLabel === "string" ? d.strategyLabel : clientProfile?.label ?? "",
    annotations: Array.isArray(d.annotations) ? d.annotations.filter((a): a is string => typeof a === "string") : [],
  };
}

type Screen = "setup" | "prep" | "negotiation" | "debrief" | "history" | "drill-picker" | "drill-active";

export default function Home() {
  // Setup state
  const [scenario, setScenario] = useState(DEFAULT_PRESET.briefing);
  const [selectedPreset, setSelectedPreset] = useState<string | null>(DEFAULT_PRESET.id);
  const [strategyChoice, setStrategyChoice] = useState("random");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [isCustomScenario, setIsCustomScenario] = useState(false);
  const [showStrategies, setShowStrategies] = useState(false);
  const [confirmNewGame, setConfirmNewGame] = useState(false);
  const [planFirst, setPlanFirst] = useState(false);
  // Practice mode (saved with Plan first). A game keeps the mode it started in: the toggle
  // is on setup only, and a resumed game restores its own.
  const [mode, setMode] = useState<Mode>("client");
  const isClient = mode === "client";
  // The client pack in play (Client conversations with a pack selected), else null
  const activePack: ClientPack | null =
    isClient && !isCustomScenario ? CLIENT_PACKS.find((p) => p.id === selectedPreset) ?? null : null;
  // A pack is sent by id (the server rebuilds its text); anything else is sent as text
  const scenarioField = activePack ? { packId: activePack.id } : { scenario };
  // A replay from a turn of a finished game: where it came from (for its comparison and its
  // saved record) and the strategy already revealed. Null in a game.
  const [replayOrigin, setReplayOrigin] = useState<ReplayOrigin | null>(null);
  // The strategy guess is a Personal-mode game with a hidden (Random) opponent, never a replay
  const asksGuess = asksStrategyGuess(mode, strategyChoice, replayOrigin !== null);

  // Game state
  const [screen, setScreen] = useState<Screen>("setup");
  // The setup screen skips its fade on the very first paint (it holds the LCP element);
  // once any screen change has happened, setup animates in like every other screen.
  const [animateSetup, setAnimateSetup] = useState(false);
  const prevScreenRef = useRef<Screen>("setup");
  useEffect(() => {
    if (prevScreenRef.current !== screen) {
      prevScreenRef.current = screen;
      setAnimateSetup(true);
    }
  }, [screen]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [turnNumber, setTurnNumber] = useState(0);
  const [momentum, setMomentum] = useState(50);
  const [momentumHistory, setMomentumHistory] = useState<number[]>([50]);
  // The evaluator's short reason for each completed turn's reading (null where none), kept in
  // the in-progress snapshot and the saved session; the meter shows the latest
  const [stanceReasons, setStanceReasons] = useState<(string | null)[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [userInput, setUserInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Debrief state
  const [debrief, setDebrief] = useState<DebriefData | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  // Negotiation chat: pinned brief open state and the curveball meter pulse
  const [briefOpen, setBriefOpen] = useState(true);
  const [meterPulse, setMeterPulse] = useState(false);

  // Debrief turn rows expanded (1-based turn numbers)
  const [expandedTurns, setExpandedTurns] = useState<number[]>([]);

  // Failure and limit states
  // Why the debrief request failed: "failed" (Retry offered) or "expired" (a replay past 24 hours)
  const [debriefFailed, setDebriefFailed] = useState<DebriefFailure | null>(null);
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  const [failedTurnText, setFailedTurnText] = useState<string | null>(null);
  const failureCardRef = useRef<HTMLDivElement>(null);

  // Refresh-safe game
  const [resumable, setResumable] = useState<InProgressGame | null>(null);
  const [pendingDebrief, setPendingDebrief] = useState(false);

  // Latest momentum history for the session save (read after async work), and a
  // once-per-game guard so a session is saved exactly once, on debrief success.
  const momentumHistoryRef = useRef<number[]>([50]);
  const stanceReasonsRef = useRef<(string | null)[]>([]);

  // Sealed session: the opaque token from turn 1 and one reply MAC per completed turn,
  // sent back on every later request so the server can verify the transcript.
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [replyMacs, setReplyMacs] = useState<string[]>([]);
  // When the token arrived (ms since the epoch; null when unknown), so a replay can tell whether
  // the session is still under the server's 24 hours
  const [sessionStartedAt, setSessionStartedAt] = useState<number | null>(null);
  // The local id of the session saved for this review, which a replay of it names
  const savedSessionIdRef = useRef<string | null>(null);
  // "This session is too old to replay." on the review
  const [replayError, setReplayError] = useState<string | null>(null);
  const replayErrorRef = useRef<HTMLParagraphElement>(null);
  // A client pack's opening line and its MAC (the client speaks first), kept apart from the
  // turns and put back in front of them on every request (wireMessages / wireMacs). Null in
  // every other game. openFailed: the opening did not arrive (Retry asks again). openSeqRef:
  // an opening that arrives after the game was left is dropped; openPendingRef: one is on its way.
  const [opening, setOpening] = useState<Opening | null>(null);
  const [openFailed, setOpenFailed] = useState(false);
  const openSeqRef = useRef(0);
  const openPendingRef = useRef(false);
  // A pack's game cannot take a reply until the client's opening is in (Send stays off)
  const awaitingOpening = !!activePack && !opening;

  // Strategy guess (Random games): undefined = not answered yet, null = skipped, else the
  // guessed strategy id. The analysis waits for the answer (awaitingGuess holds the game).
  const guessRef = useRef<string | null | undefined>(undefined);
  const [guessAnswered, setGuessAnswered] = useState(false);
  const [strategyGuess, setStrategyGuess] = useState<GuessResult | null>(null);
  const [awaitingGuess, setAwaitingGuess] = useState<{ finalMessages: Message[]; macs: string[] } | null>(null);
  const sessionSavedRef = useRef(false);

  // Drill state
  const [activeDrillType, setActiveDrillType] = useState<DrillType | null>(null);
  // A recommended client drill to open first (the return strip or the picker's tagged row)
  const [activeDrillScenarioId, setActiveDrillScenarioId] = useState<string | undefined>(undefined);

  // Prep plan state
  const [prepPlan, setPrepPlan] = useState<PrepPlan | null>(null);

  // Curveball state (Hard difficulty only)
  const [curveball, setCurveball] = useState<Curveball | null>(null);
  const [curveballTurn, setCurveballTurn] = useState<number | null>(null);

  // History state
  const [storageAvailable, setStorageAvailable] = useState(false);
  const [sessionCount, setSessionCount] = useState(0);
  // Return-visit strip on setup: the latest game and the recommended next drill
  const [lastGame, setLastGame] = useState<{ score: number | null; strategyName: string; mode: Mode; title: string } | null>(null);
  const [drillRec, setDrillRec] = useState<DrillRecommendation | null>(null);
  const [showToast, setShowToast] = useState(false);

  // Refs
  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scenarioInputRef = useRef<HTMLTextAreaElement>(null);
  /** "Write your own" was pressed before the textarea existed; focus it once it mounts. */
  const focusScenarioPending = useRef(false);

  // Check localStorage availability on mount
  useEffect(() => {
    trackLandingView();
    const available = isStorageAvailable();
    setStorageAvailable(available);
    // A game in progress from before a reload (sessionStorage, validated on read)
    setResumable(loadInProgress());
    // Setup preferences: Plan first and the mode. Skipped silently if storage is unavailable.
    try {
      const prefs = parsePrefs(localStorage.getItem(PREFS_KEY));
      setPlanFirst(prefs.planFirst);
      if (prefs.mode !== "client") {
        const preset = defaultPresetFor(prefs.mode);
        setMode(prefs.mode);
        setSelectedPreset(preset.id);
        setScenario(preset.briefing);
      }
    } catch {
      // ignore
    }
  }, []);

  // Re-read history whenever setup is shown, so the History badge and the return strip are
  // current after a Clear or Import in History (no reload needed).
  useEffect(() => {
    if (screen !== "setup" || !storageAvailable) return;
    // Games only: a replay is practice and never the "last time", the badge count or a pattern
    const sessions = gameSessions(getSessions());
    const drills = getDrillResults();
    setSessionCount(sessions.length);
    setLastGame(
      sessions[0]
        ? {
            score: sessions[0].score,
            strategyName: sessions[0].strategy.name,
            mode: sessions[0].mode ?? "personal",
            title: sessions[0].scenario.title,
          }
        : null
    );
    setDrillRec(sessions.length > 0 || drills.length > 0 ? recommendDrill(sessions, drills, mode) : null);
  }, [screen, storageAvailable, mode]);

  const togglePlanFirst = () => {
    const next = !planFirst;
    setPlanFirst(next);
    updatePrefs({ planFirst: next });
  };

  // Switch mode on setup: a preset selection moves to the new mode's default; custom text stays.
  const changeMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    // History opens on the new mode again (its own choice applied to the old one)
    updatePrefs({ mode: next, historyMode: null });
    if (!isCustomScenario) {
      const preset = defaultPresetFor(next);
      setSelectedPreset(preset.id);
      setScenario(preset.briefing);
    }
  };

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  // Focus input after AI responds
  useEffect(() => {
    if (!isLoading && screen === "negotiation" && turnNumber < TOTAL_TURNS) {
      inputRef.current?.focus();
    }
  }, [isLoading, screen, turnNumber]);

  useEffect(() => {
    momentumHistoryRef.current = momentumHistory;
  }, [momentumHistory]);

  useEffect(() => {
    stanceReasonsRef.current = stanceReasons;
  }, [stanceReasons]);

  // Mirror the game to sessionStorage after each completed turn, and after a pack's opening
  // (never mid-request)
  useEffect(() => {
    if (screen !== "negotiation" || isLoading || isAnalyzing || !sessionToken) return;
    if (turnNumber < (opening ? 0 : 1) || messages.length !== turnNumber * 2) return;
    if (momentumHistory.length !== turnNumber + 1 || replyMacs.length !== turnNumber) return;
    if (stanceReasons.length !== turnNumber) return;
    saveInProgress({
      v: IN_PROGRESS_VERSION,
      savedAt: Date.now(),
      mode,
      packId: activePack?.id ?? null,
      scenario,
      isCustom: isCustomScenario,
      strategyChoice: mode === "client" ? "random" : strategyChoice,
      difficulty,
      prepPlan,
      opened: !!opening,
      messages: wireMessages(opening, messages),
      momentumHistory,
      stanceReasons,
      turnNumber,
      sessionToken,
      replyMacs: wireMacs(opening, replyMacs),
      curveballId: curveball?.id ?? null,
      curveballTurn: curveball ? curveballTurn : null,
      startedAt: sessionStartedAt,
      replay: replayOrigin,
    });
  }, [screen, isLoading, isAnalyzing, sessionToken, replyMacs, turnNumber, messages, momentumHistory, stanceReasons, scenario, isCustomScenario, strategyChoice, difficulty, prepPlan, curveball, curveballTurn, mode, activePack, opening, sessionStartedAt, replayOrigin]);

  // Bring the debrief failure card into view
  useEffect(() => {
    if (debriefFailed && !isAnalyzing) {
      failureCardRef.current?.scrollIntoView({ block: "center" });
    }
  }, [debriefFailed, isAnalyzing]);

  // Preset (Personal) or pack (Client conversations) selection
  const selectPreset = (id: string) => {
    const s = presetsFor(mode).find((sc) => sc.id === id);
    if (s) {
      setSelectedPreset(id);
      setScenario(s.briefing);
      setIsCustomScenario(false);
      track("scenario_selected", { kind: mode === "client" ? "pack" : "preset" });
    }
  };

  const selectCustom = () => {
    if (!isCustomScenario) track("scenario_selected", { kind: "custom" });
    setSelectedPreset(null);
    setScenario("");
    setIsCustomScenario(true);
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

  // Primary CTA: plan first routes to prep, otherwise straight into the negotiation
  const startFromSetup = () => {
    if (!scenario.trim()) return;
    track("start", { mode: planFirst ? "prep" : "skip" });
    if (planFirst) {
      setScreen("prep");
    } else {
      setPrepPlan(null);
      startNegotiation();
    }
  };

  const handleScenarioChange = (value: string) => {
    setScenario(value);
    // If user edits, check if it still matches a preset
    const match = presetByBriefing(mode, value);
    if (match) {
      setSelectedPreset(match.id);
      setIsCustomScenario(false);
    } else {
      if (!isCustomScenario) track("scenario_selected", { kind: "custom" });
      setSelectedPreset(null);
      setIsCustomScenario(true);
    }
  };

  // Start game
  const startNegotiation = () => {
    if (!scenario.trim()) return;

    // Personal: "random" or a named strategy; a Random one is picked and sealed by the server on
    // turn 1. Client conversations send no strategy (the pack, or the server, decides).
    if (mode === "personal" && strategyChoice !== "random" && !STRATEGIES.some((s) => s.id === strategyChoice)) return;

    setSessionToken(null);
    setReplyMacs([]);
    setSessionStartedAt(null);
    setReplayOrigin(null);
    setReplayError(null);
    savedSessionIdRef.current = null;
    setDebrief(null);
    setOpening(null);
    setOpenFailed(false);
    setScreen("negotiation");
    setMessages([]);
    setTurnNumber(0);
    setMomentum(50);
    setMomentumHistory([50]);
    setStanceReasons([]);
    setError(null);
    setDebriefFailed(null);
    setLimitMessage(null);
    setFailedTurnText(null);
    sessionSavedRef.current = false;
    clearInProgress();
    setResumable(null);
    resetGuess();
    setBriefOpen(true);
    setMeterPulse(false);
    // On Hard the server picks the curveball and its turn; the client learns it when it lands
    setCurveball(null);
    setCurveballTurn(null);
    // A pack's client speaks first: the server opens the session with the pack's line
    if (activePack) openConversation(activePack.id);
  };

  // Ask the server for a pack's opening (a new sealed session). A 429 shows the limit card; any
  // other failure shows the error with Retry. The stance meter stays at 50 with no reason.
  const openConversation = async (packId: string) => {
    // One request at a time: a second Start or Retry while one is on its way is ignored
    if (openPendingRef.current) return;
    const seq = ++openSeqRef.current;
    openPendingRef.current = true;
    setIsLoading(true);
    setError(null);
    setOpenFailed(false);
    const result = await requestOpening(packId, difficulty);
    if (seq !== openSeqRef.current) return;
    openPendingRef.current = false;
    setIsLoading(false);
    if (!result.ok) {
      // Tracked under its own kind (a 429 is rate_limited, as for every request)
      if (result.status) trackApiFailure("open", result.status);
      if (result.status === 429) setLimitMessage(result.error);
      else {
        setError(result.error);
        setOpenFailed(true);
      }
      return;
    }
    setOpening(result.opening);
    setSessionToken(result.sessionToken);
    setSessionStartedAt(Date.now());
  };

  // Save session to localStorage
  const saveCurrentSession = useCallback(
    (debriefData: DebriefData, finalMessages: Message[], momHistory: number[], reasons: (string | null)[], seal: { token: string; macs: string[] }) => {
      if (!storageAvailable) return;
      // Who played the other side: the strategy (Personal), or the client profile, filed under
      // the pack id (or the strategy id for a custom client scenario)
      const played = STRATEGIES.find((s) => s.id === debriefData.strategy);
      let counterpart: { id: string; name: string } | null = null;
      if (mode === "client" && debriefData.clientProfile) {
        const id = debriefData.packId ?? played?.id;
        if (id) counterpart = { id, name: debriefData.clientProfile.label };
      } else if (mode === "personal" && played) {
        counterpart = { id: played.id, name: played.label };
      }
      if (!counterpart) return;
      const playedCurveball = debriefData.curveball
        ? CURVEBALLS.find((c) => c.id === debriefData.curveball?.id)
        : undefined;

      const presetMatch = presetByBriefing(mode, scenario);
      const scenarioTitle = presetMatch
        ? presetMatch.label
        : "Custom Scenario";
      const scenarioDesc = isCustomScenario
        ? scenario.slice(0, 200)
        : presetMatch?.pack?.situation || presetMatch?.briefing || scenario.slice(0, 200);

      // Build turn records from messages
      const turns = [];
      for (let i = 0; i < finalMessages.length; i += 2) {
        const userMsg = finalMessages[i];
        const aiMsg = finalMessages[i + 1];
        if (userMsg && aiMsg) {
          const turnIdx = Math.floor(i / 2);
          const reason = reasons[turnIdx];
          turns.push({
            turnNumber: turnIdx + 1,
            userMessage: userMsg.content,
            aiResponse: aiMsg.content,
            momentum: momHistory[turnIdx + 1] ?? 50,
            ...(reason ? { stanceReason: reason } : {}),
          });
        }
      }

      // Parse annotations from strings to Annotation objects
      const annotations: Annotation[] = debriefData.annotations.map((a, idx) => {
        const match = a.match(/^Turn\s+(\d+):\s*(.*)/);
        return {
          turnNumber: match ? parseInt(match[1]) : idx + 1,
          text: match ? match[2] : a,
        };
      });

      // Momentum values (skip initial 50)
      const momentumValues = momHistory.slice(1);

      // Determine if prep plan has content
      const hasPrepContent = prepPlan && (prepPlan.batna.trim() || prepPlan.walkAway.trim() || prepPlan.openingStrategy.trim());

      const result: SessionResult = {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        mode,
        ...(mode === "client" && debriefData.packId ? { packId: debriefData.packId } : {}),
        ...(mode === "client" && debriefData.packId && opening ? { opening: opening.content } : {}),
        scenario: {
          title: scenarioTitle,
          description: scenarioDesc,
          isCustom: isCustomScenario,
        },
        strategy: counterpart,
        difficulty,
        ...(hasPrepContent ? { prepPlan } : {}),
        ...(debriefData.planAdherence ? { planAdherence: debriefData.planAdherence } : {}),
        ...(playedCurveball && debriefData.curveball
          ? { curveballLabel: playedCurveball.label, curveballTurn: debriefData.curveball.turn }
          : {}),
        // The guess as the server answered it: scored, or unscored (kept apart, never in accuracy)
        ...(mode === "personal" ? guessSessionFields(readGuessResult(debriefData.guess)) : {}),
        // A replay names the turn it replays from and the original game (practice, not averaged)
        ...(replayOrigin
          ? { replayFromTurn: replayOrigin.fromTurn, ...(replayOrigin.of ? { replayOf: replayOrigin.of } : {}) }
          : {}),
        // The sealed session, so History can replay a turn while it is under 24 hours old (a
        // pack is sent by id; any other scenario as its text)
        ...(sessionStartedAt !== null
          ? {
              // Not secret: kept once the sealed session is removed, so History can still tell
              // the session is past its 24 hours
              sessionStartedAt,
              sealedSession: {
                token: seal.token,
                replyMacs: wireMacs(opening, seal.macs),
                startedAt: sessionStartedAt,
                strategyChoice: mode === "client" ? "random" : strategyChoice,
                ...(activePack ? {} : { scenario }),
              },
            }
          : {}),
        schemaVersion: SESSION_SCHEMA_VERSION,
        score: debriefData.overallScore,
        momentum: momentumValues,
        turns,
        scorecard: debriefData.scorecard,
        debrief: {
          summary: debriefData.scorecard.nextTime,
          annotations,
          tacticsUsed: [],
          missedOpportunities: [],
          languageFlags: [],
          keyTakeaway: debriefData.scorecard.nextTime,
        },
      };

      saveSession(result);
      savedSessionIdRef.current = result.id;
      if (!replayOrigin) setSessionCount((prev) => prev + 1);
      setShowToast(true);
    },
    [storageAvailable, scenario, isCustomScenario, difficulty, prepPlan, mode, opening, replayOrigin, sessionStartedAt, strategyChoice, activePack]
  );

  // Send turn. `retryText` resends a move that failed (its bubble was removed on failure,
  // so the retry adds it back exactly once).
  const sendTurn = async (retryText?: string) => {
    const text = (retryText ?? userInput).trim();
    if (!text || isLoading || limitMessage) return;
    if (turnNumber >= TOTAL_TURNS) return;

    const currentTurn = turnNumber + 1;
    // Turn 1 starts a sealed session, unless the client opened it (a pack: the opening must have
    // arrived); every later turn must carry it
    const startsSession = currentTurn === 1 && !opening;
    if (activePack && !opening) return;
    if (!startsSession && !sessionToken) return;
    const newMessages: Message[] = [
      ...messages,
      { role: "user", content: text },
    ];

    setMessages(newMessages);
    if (currentTurn === 1) setBriefOpen(false);
    const sentAt = Date.now();
    if (retryText === undefined) setUserInput("");
    setTurnNumber(currentTurn);
    setIsLoading(true);
    setError(null);
    setFailedTurnText(null);
    track("turn_sent", { n: currentTurn });

    try {
      const res = await fetch("/api/negotiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          startsSession
            ? {
                type: "turn",
                mode,
                ...scenarioField,
                ...(mode === "personal" ? { strategyId: strategyChoice } : {}),
                difficulty,
                turnNumber: 1,
                messages: newMessages,
              }
            : {
                type: "turn",
                ...scenarioField,
                turnNumber: currentTurn,
                messages: wireMessages(opening, newMessages),
                sessionToken,
                replyMacs: wireMacs(opening, replyMacs),
              }
        ),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // 429 is tracked as rate_limited, anything else as api_error
        trackApiFailure("turn", res.status);
        const message = typeof data.error === "string" && data.error ? data.error : "Request failed";
        // Rate limited: the composer is replaced by the limit card for the rest of this game
        if (res.status === 429) {
          setTurnNumber(currentTurn - 1);
          setMessages(messages);
          setLimitMessage(message);
          return;
        }
        // A replay whose session has passed the server's 24 hours cannot continue (no Retry)
        const expired = replayOrigin ? replayExpiredMessage(res.status, data) : null;
        if (expired) {
          setTurnNumber(currentTurn - 1);
          setMessages(messages);
          setUserInput(text);
          setError(expired);
          return;
        }
        // The AI service refused our account (billing or access): our message, Retry kept
        throw new Error(serviceUnavailableMessage(res.status, data) ?? message);
      }

      const data = await res.json();
      const token: unknown = startsSession ? data.sessionToken : sessionToken;
      if (typeof data.message !== "string" || typeof data.replyMac !== "string" || typeof token !== "string") {
        throw new Error("Something went wrong. Try again.");
      }
      // Let "Considering your offer." breathe: the reply never lands sooner than REPLY_MIN_MS after Send
      const wait = REPLY_MIN_MS - (Date.now() - sentAt);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));

      const updatedMessages: Message[] = [
        ...newMessages,
        { role: "assistant", content: data.message },
      ];
      const updatedMacs = [...(startsSession ? [] : replyMacs), data.replyMac];
      if (startsSession) setSessionStartedAt(Date.now());
      setSessionToken(token);
      setReplyMacs(updatedMacs);
      setMessages(updatedMessages);
      // The server names the curveball only on the turn it lands
      const landed = typeof data.curveball === "string" ? CURVEBALLS.find((c) => c.id === data.curveball) : undefined;
      if (landed) {
        setCurveball(landed);
        setCurveballTurn(currentTurn);
        setMeterPulse(true);
        setTimeout(() => setMeterPulse(false), METER_PULSE_MS);
      }
      setMomentum(data.momentum);
      setMomentumHistory((prev) => [...prev, data.momentum]);
      const reason = cleanStanceReason(data.reason);
      setStanceReasons((prev) => [...prev.slice(0, currentTurn - 1), reason]);

      // Check if negotiation is complete
      if (currentTurn >= TOTAL_TURNS) {
        finishGame(updatedMessages, updatedMacs, token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setFailedTurnText(text);
      setTurnNumber(currentTurn - 1);
      // Remove the user message we optimistically added; Retry sends it again
      setMessages(messages);
    } finally {
      setIsLoading(false);
    }
  };

  // After the sixth move: a Random game asks for the guess first (the debrief response reveals
  // the strategy, so it is requested only once the player has answered or skipped).
  const finishGame = (finalMessages: Message[], macs: string[], token: string) => {
    if (asksGuess && guessRef.current === undefined) {
      setAwaitingGuess({ finalMessages, macs });
      return;
    }
    requestDebrief(finalMessages, macs, token);
  };

  // Request debrief
  const requestDebrief = async (finalMessages: Message[], macs: string[], token: string | null = sessionToken) => {
    if (!token) return;
    setIsAnalyzing(true);
    setDebriefFailed(null);
    let failure: DebriefFailure = "failed";
    const analyzingSince = Date.now();
    // Keep the overlay up for at least ANALYZING_MIN_MS so it never just flickers.
    const holdOverlay = () =>
      new Promise((r) => setTimeout(r, Math.max(0, ANALYZING_MIN_MS - (Date.now() - analyzingSince))));

    try {
      const res = await fetch("/api/negotiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "debrief",
          ...scenarioField,
          isCustomScenario,
          messages: wireMessages(opening, finalMessages),
          sessionToken: token,
          replyMacs: wireMacs(opening, macs),
          ...(asksGuess ? { guess: guessRef.current ?? null } : {}),
          ...(prepPlan && (prepPlan.batna.trim() || prepPlan.walkAway.trim() || prepPlan.openingStrategy.trim()) ? { prepPlan } : {}),
        }),
      });

      if (!res.ok) {
        trackApiFailure("debrief", res.status);
        const data: unknown = await res.json().catch(() => ({}));
        // The AI service refused our account: says so, and keeps Retry (it may work later)
        if (serviceUnavailableMessage(res.status, data)) failure = "unavailable";
        // A replay whose session has passed the server's 24 hours: no Retry, it cannot succeed
        else if (replayOrigin && replayExpiredMessage(res.status, data)) failure = "expired";
        throw new Error("Analysis failed");
      }

      const data = readDebrief(await res.json(), finalMessages, mode, activePack?.id ?? null);
      if (!data) throw new Error("Analysis failed");
      await holdOverlay();
      showDebrief(data, finalMessages, { token, macs });
    } catch {
      track("debrief_failed", {});
      await holdOverlay();
      setDebriefFailed(failure);
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Reveal the debrief and save the session (exactly once per game)
  const showDebrief = (data: DebriefData, finalMessages: Message[], seal: { token: string; macs: string[] }) => {
    const guess = readGuessResult(data.guess);
    setStrategyGuess(guess);
    // Only a scored guess is an outcome; an unscored one records nothing
    if (guess && !isUnscoredGuess(guess)) track("strategy_guessed", { correct: guess.correct });
    const landed = data.curveball ? CURVEBALLS.find((c) => c.id === data.curveball?.id) : undefined;
    if (landed && data.curveball) {
      setCurveball(landed);
      setCurveballTurn(data.curveball.turn);
    }
    setShareError(false);
    setExpandedTurns([]);
    setShowToast(false);
    setDebrief(data);
    setScreen("debrief");
    window.scrollTo({ top: 0 });
    track("debrief_viewed", {
      score_bucket: data.overallScore === null ? "none" : scoreBucket(data.overallScore),
      difficulty,
      mode,
    });
    if (replayOrigin) track("replay_completed", { mode, from_turn: replayOrigin.fromTurn });
    setReplayError(null);
    clearInProgress();
    setResumable(null);
    if (!sessionSavedRef.current) {
      sessionSavedRef.current = true;
      saveCurrentSession(data, finalMessages, momentumHistoryRef.current, stanceReasonsRef.current, seal);
    }
  };

  // Answer (or skip, with null) the "What were they playing?" question, then request the
  // analysis. The server scores the guess against the sealed strategy.
  const answerGuess = (guessedId: string | null) => {
    if (guessRef.current !== undefined) return;
    guessRef.current = guessedId;
    setGuessAnswered(true);
    if (awaitingGuess) {
      const pending = awaitingGuess;
      setAwaitingGuess(null);
      requestDebrief(pending.finalMessages, pending.macs);
    }
  };

  const resetGuess = () => {
    guessRef.current = undefined;
    setGuessAnswered(false);
    setStrategyGuess(null);
    setAwaitingGuess(null);
  };

  const toneProfileForDebrief = useMemo(() => toneForSession(messages), [messages]);

  // The other side's role on chat bubbles (display only, never sent)
  const counterpartRole = presetByBriefing(mode, scenario)?.counterpartRole ?? customCounterpartRole(mode);
  const completedTurns = Math.max(0, momentumHistory.length - 1);
  const lastDelta =
    momentumHistory.length >= 2
      ? momentumHistory[momentumHistory.length - 1] - momentumHistory[momentumHistory.length - 2]
      : null;
  const prepHasContent = !!prepPlan && !!(prepPlan.batna.trim() || prepPlan.walkAway.trim());

  // Debrief turn rows: You / Them / momentum delta from the game's own messages and
  // momentum history (index 0 is the 50 baseline, so turn N's delta is m[N] − m[N−1]).
  const turnDetails = useMemo<TurnDetail[]>(() => {
    const out: TurnDetail[] = [];
    for (let n = 1; n <= TOTAL_TURNS; n++) {
      const user = messages[(n - 1) * 2];
      const them = messages[(n - 1) * 2 + 1];
      if (!user || !them) break;
      const prev = momentumHistory[n - 1];
      const cur = momentumHistory[n];
      out.push({
        user: user.content,
        them: them.content,
        delta: typeof prev === "number" && typeof cur === "number" ? cur - prev : null,
        reason: stanceReasons[n - 1] ?? null,
        curveball: !!curveball && curveballTurn === n,
      });
    }
    return out;
  }, [messages, momentumHistory, stanceReasons, curveball, curveballTurn]);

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

  // Replay from turn `fromTurn` of the game just reviewed: restore the conversation before that
  // turn (messages, readings, reasons, the token and the earlier MACs) and let the player write
  // that turn again, optionally starting from a suggested line. Same sealed session, so the
  // server verifies it like any later turn. Turn 1 of a game the user opened is a new session:
  // that row offers Start over instead.
  const startReplay = (fromTurn: number, prefill?: string) => {
    if (screen !== "debrief" || !debrief || !sessionToken) return;
    const opened = !!opening;
    if (!canReplayFrom(fromTurn, opened)) {
      if (fromTurn === 1) startOver(prefill);
      return;
    }
    if (sessionTooOldToReplay(sessionStartedAt)) {
      setReplayError(REPLAY_TOO_OLD);
      requestAnimationFrame(() => replayErrorRef.current?.scrollIntoView({ block: "center" }));
      return;
    }
    const restored = restoreForReplay(
      {
        messages,
        replyMacs,
        momentumHistory,
        stanceReasons,
        curveball: curveball && curveballTurn ? { id: curveball.id, turn: curveballTurn } : null,
      },
      fromTurn,
      opened
    );
    if (!restored) {
      setReplayError(REPLAY_UNAVAILABLE);
      requestAnimationFrame(() => replayErrorRef.current?.scrollIntoView({ block: "center" }));
      return;
    }
    const revealed = mode === "personal" && STRATEGIES.some((s) => s.id === debrief.strategy) ? debrief.strategy ?? null : null;
    setReplayOrigin({
      // A replay of a replay names the same original game
      of: replayOrigin ? replayOrigin.of : savedSessionIdRef.current,
      fromTurn,
      beforeLine: messages[(fromTurn - 1) * 2].content,
      beforeLevels: levelsOf(debrief.scorecard.competencies),
      strategyId: revealed,
    });
    savedSessionIdRef.current = null;
    setMessages(restored.messages);
    setReplyMacs(restored.replyMacs);
    setMomentumHistory(restored.momentumHistory);
    momentumHistoryRef.current = restored.momentumHistory;
    setMomentum(restored.momentumHistory[restored.momentumHistory.length - 1]);
    setStanceReasons(restored.stanceReasons);
    stanceReasonsRef.current = restored.stanceReasons;
    setTurnNumber(restored.turnNumber);
    // A curveball that landed before this turn stays; a later one lands again on its turn
    setCurveball(restored.curveball ? CURVEBALLS.find((c) => c.id === restored.curveball?.id) ?? null : null);
    setCurveballTurn(restored.curveball ? restored.curveball.turn : null);
    setDebrief(null);
    setError(null);
    setDebriefFailed(null);
    setLimitMessage(null);
    setFailedTurnText(null);
    setReplayError(null);
    setUserInput(prefill ?? "");
    setExpandedTurns([]);
    setShowToast(false);
    sessionSavedRef.current = false;
    resetGuess();
    setBriefOpen(false);
    setMeterPulse(false);
    setScreen("negotiation");
    window.scrollTo({ top: 0 });
    track("replay_started", { mode, from_turn: fromTurn });
  };

  // Turn 1 of a game the user opened: the same setup as a new session (a new sealed session, so
  // a Random opponent and a Hard curveball are picked again), optionally with a line ready.
  const startOver = (prefill?: string) => {
    if (!scenario.trim()) return;
    // The plan is kept (and graded again), so a planned game starts over as a planned one
    const startMode = prepPlan ? "prep" : "skip";
    track("start", { mode: startMode });
    setExpandedTurns([]);
    setShowToast(false);
    startNegotiation();
    setUserInput(prefill ?? "");
    window.scrollTo({ top: 0 });
  };

  // Resume a game from before a reload, or a replay started from History (the same snapshot)
  // True when the game was resumed.
  const resumeGame = (g: InProgressGame | null = resumable): boolean => {
    if (!g) return false;
    // An opened game's snapshot holds the conversation as sent: the opening first
    const split = splitOpening(g.opened, g.messages, g.replyMacs);
    if (!split) return false;
    const preset = g.packId
      ? CLIENT_PRESETS.find((p) => p.id === g.packId)
      : g.isCustom
        ? undefined
        : presetByBriefing(g.mode, g.scenario);
    // The game keeps the mode it was started in (and setup shows it afterwards)
    setMode(g.mode);
    updatePrefs(g.mode === mode ? { mode: g.mode } : { mode: g.mode, historyMode: null });
    setScenario(preset ? preset.briefing : g.scenario);
    setSelectedPreset(preset ? preset.id : null);
    setIsCustomScenario(g.isCustom);
    setStrategyChoice(g.strategyChoice);
    setSessionToken(g.sessionToken);
    setSessionStartedAt(g.startedAt);
    // A replay resumes as a replay: no guess, and its review is compared and saved as one
    setReplayOrigin(g.replay);
    setReplayError(null);
    savedSessionIdRef.current = null;
    setOpening(split.opening);
    setOpenFailed(false);
    openSeqRef.current++;
    openPendingRef.current = false;
    setReplyMacs(split.macs);
    setDifficulty(g.difficulty);
    setPrepPlan(g.prepPlan);
    setMessages(split.messages);
    setMomentumHistory(g.momentumHistory);
    momentumHistoryRef.current = g.momentumHistory;
    setMomentum(g.momentumHistory[g.momentumHistory.length - 1]);
    // The meter shows the last turn's reason again (an older snapshot has none)
    setStanceReasons(g.stanceReasons);
    stanceReasonsRef.current = g.stanceReasons;
    setTurnNumber(g.turnNumber);
    setCurveball(g.curveballId ? CURVEBALLS.find((c) => c.id === g.curveballId) ?? null : null);
    setCurveballTurn(g.curveballId ? g.curveballTurn : null);
    setDebrief(null);
    setError(null);
    setDebriefFailed(null);
    setLimitMessage(null);
    setFailedTurnText(null);
    setUserInput("");
    sessionSavedRef.current = false;
    resetGuess();
    setBriefOpen(false);
    setResumable(null);
    setScreen("negotiation");
    // All six moves were played but no debrief came back: go straight to analysing
    if (g.turnNumber >= TOTAL_TURNS) setPendingDebrief(true);
    return true;
  };

  // Replay from a turn of a game opened from History: its saved session, restored before that
  // turn (lib/historyReplay.ts), resumes as a replay in progress. It takes the place of an
  // unfinished game setup offers to resume, so that is confirmed first.
  const replayFromHistory = (game: InProgressGame) => {
    if (!game.replay) return;
    if (resumable && !window.confirm("You have an unfinished game. Replaying this one discards it.")) return;
    const fromTurn = game.replay.fromTurn;
    if (!resumeGame(game)) return;
    setExpandedTurns([]);
    setShowToast(false);
    window.scrollTo({ top: 0 });
    track("replay_started", { mode: game.mode, from_turn: fromTurn });
  };

  const discardResume = () => {
    clearInProgress();
    setResumable(null);
  };

  // Runs after the resumed state has rendered, so requestDebrief sees it. resumeGame sets
  // pendingDebrief and sessionToken in the same batch, so this fires once with both. In a
  // Random game finishGame only opens the guess; no debrief request is made before the
  // answer (smoke G0/G1b pin that order).
  useEffect(() => {
    if (!pendingDebrief || !sessionToken) return;
    setPendingDebrief(false);
    finishGame(messages, replyMacs, sessionToken);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once per resume, with that render's state
  }, [pendingDebrief, sessionToken]);

  // Share
  const [copied, setCopied] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [shareError, setShareError] = useState(false);

  const shareText = debrief
    ? `I negotiated against an AI playing ${debrief.strategyLabel}. Scored ${debrief.overallScore}/100. Think you can do better?\ntablestakes-sage.vercel.app`
    : "";

  const handleShare = async (platform: "linkedin" | "x" | "copy") => {
    track("share_clicked", { platform: platform === "linkedin" ? "li" : platform });
    if (platform === "copy") {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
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

  // Drill navigation
  const startDrillPicker = () => {
    track("start", { mode: "drill" });
    setScreen("drill-picker");
  };

  const startDrill = (type: DrillType, scenarioId?: string) => {
    track("drill_started", { type });
    setActiveDrillType(type);
    setActiveDrillScenarioId(scenarioId);
    setScreen("drill-active");
  };

  // Reset
  const resetGame = () => {
    setConfirmNewGame(false);
    setExpandedTurns([]);
    setShowToast(false);
    setScreen("setup");
    setMessages([]);
    setTurnNumber(0);
    setMomentum(50);
    setMomentumHistory([50]);
    setStanceReasons([]);
    setDebrief(null);
    setSessionToken(null);
    setReplyMacs([]);
    setSessionStartedAt(null);
    setReplayOrigin(null);
    setReplayError(null);
    savedSessionIdRef.current = null;
    setOpening(null);
    setOpenFailed(false);
    // An opening still on its way is dropped when it arrives
    openSeqRef.current++;
    if (openPendingRef.current) {
      openPendingRef.current = false;
      setIsLoading(false);
    }
    // Setup choices (scenario, strategy, difficulty, Plan first) are kept: only game state resets
    setActiveDrillType(null);
    setPrepPlan(null);
    setCurveball(null);
    setCurveballTurn(null);
    setError(null);
    setUserInput("");
    setDebriefFailed(null);
    setLimitMessage(null);
    setFailedTurnText(null);
    sessionSavedRef.current = false;
    clearInProgress();
    setResumable(null);
    resetGuess();
  };

  // Header "New game" / logo: confirm first if a negotiation is under way
  const requestNewGame = () => {
    if (screen === "negotiation" && turnNumber > 0) {
      setConfirmNewGame(true);
    } else {
      resetGame();
    }
  };

  // Keyboard submit
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendTurn();
    }
  };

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
                onClick={() => setScreen("history")}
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
                  onClick={() => setConfirmNewGame(false)}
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
        {screen === "setup" && (
          <div
            data-testid="setup-screen"
            className={`${animateSetup ? "screen-enter " : ""}px-4 py-6 space-y-8 lg:space-y-0 lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-x-12 lg:gap-y-8 lg:items-start`}
          >
            {/* Resume a game interrupted by a reload (full width on desktop) */}
            {resumable && (
              <div
                data-testid="resume-banner"
                className="bg-surface-raised border border-accent/30 rounded-lg p-4 space-y-3 lg:col-span-2"
              >
                <p className="text-sm text-gray-200">
                  {resumable.mode === "client" ? "Resume your conversation" : "Resume your game"} (Move{" "}
                  {Math.min(resumable.turnNumber + 1, TOTAL_TURNS)} of {TOTAL_TURNS})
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

            {/* Left column on desktop (stays in view while the form scrolls): hero, mode, return
                strip, example. On phones the two columns stack in this same order. */}
            <div data-testid="setup-intro" data-setup-column="" className="space-y-8 lg:sticky lg:top-20">
              {/* Hero */}
              <div className="text-center lg:text-left space-y-2 pt-4">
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

            {/* Right column on desktop: what to practise, then start */}
            <div data-testid="setup-form" data-setup-column="" className="space-y-8">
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
                      onClick={() => {
                        setScenario("");
                        setSelectedPreset(null);
                        setIsCustomScenario(false);
                      }}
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
                      onClick={() => setDifficulty(d.id)}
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

              {/* How this works (collapsible) */}
              <details className="group">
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

              {/* Sticky CTA bar */}
              <div className="sticky bottom-0 z-40 -mx-4 px-4 pt-3 bg-surface border-t border-subtle/30 pb-[env(safe-area-inset-bottom)]">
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

              {/* Secondary: drills */}
              <button
                onClick={startDrillPicker}
                className="w-full text-left px-4 py-3 rounded-lg border border-subtle hover:border-muted transition-colors flex items-center justify-between gap-3"
              >
                <span className="text-sm text-gray-300">
                  {isClient ? "Short on time? Practice one moment" : "Short on time? One-move drills"}
                </span>
                <span className="text-muted" aria-hidden="true">&rarr;</span>
              </button>

              {/* Legal footer */}
              <nav
                aria-label="Legal"
                className="-mt-4 flex items-center justify-center gap-2 font-mono text-[11px] text-muted"
              >
                <Link href="/privacy" className="min-h-[44px] inline-flex items-center px-1 hover:text-accent transition-colors">
                  Privacy
                </Link>
                <span aria-hidden="true">·</span>
                <Link href="/terms" className="min-h-[44px] inline-flex items-center px-1 hover:text-accent transition-colors">
                  Terms
                </Link>
              </nav>
            </div>
          </div>
        )}

        {/* ── SCREEN: PREP ── */}
        {screen === "prep" && (
          <PrepScreen
            mode={mode}
            onStart={(plan) => {
              setPrepPlan(plan);
              startNegotiation();
            }}
            onBack={() => setScreen("setup")}
          />
        )}

        {/* ── SCREEN 2: NEGOTIATION ── */}
        {screen === "negotiation" && (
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
                      onClick={() => setScreen("history")}
                      className="flex-1 min-h-[44px] rounded-lg text-sm text-muted border border-subtle hover:border-muted hover:text-gray-200 transition-colors"
                    >
                      See your history
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Input area */}
            {turnNumber < TOTAL_TURNS && !isAnalyzing && !limitMessage && (
              <div className="border-t border-subtle/30 px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
                {error && (
                  <div className="flex items-center gap-3 mb-2">
                    <p role="alert" className="flex-1 text-xs text-red-400">{error}</p>
                    {(failedTurnText || openFailed) && (
                      <button
                        onClick={() => (failedTurnText ? sendTurn(failedTurnText) : activePack && openConversation(activePack.id))}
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
                    className="flex-1 min-w-0 bg-surface-raised border border-subtle rounded-xl px-4 py-3 text-base text-gray-200 placeholder:text-muted focus:outline-none focus:border-accent/50 resize-none disabled:opacity-50"
                  />
                  <button
                    data-testid="send-button"
                    onClick={() => sendTurn()}
                    disabled={!userInput.trim() || isLoading || awaitingOpening}
                    className="btn-primary px-4 py-3 rounded-xl text-sm shrink-0 disabled:bg-none disabled:bg-subtle disabled:text-gray-300 disabled:!opacity-100"
                  >
                    {turnNumber === TOTAL_TURNS - 1 ? (isClient ? "Final reply" : "Final move") : "Send"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── SCREEN 3: DEBRIEF ── */}
        {screen === "debrief" && debrief && (
          <div className="screen-enter px-4 py-6 space-y-8 pb-24">
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <p data-testid="debrief-ai-line" className="text-[11px] font-mono text-muted">
                AI assessment. Not professional advice.
              </p>
              <Link
                href="/about#assessment"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="debrief-how-assessed"
                className="-my-3 min-h-[44px] inline-flex items-center text-[11px] font-mono text-muted hover:text-accent transition-colors underline decoration-subtle underline-offset-4"
              >
                How this is assessed
                {/* A new tab: the live review (share, Week Pass) is not restorable once left */}
                <span className="sr-only"> (opens in a new tab)</span>
              </Link>
            </div>
            {/* Desktop (lg): two columns. Left: the scorecard, next time, rewrites, flags and the
                overall, then share and actions under it. Right: who they were, turn by turn,
                delivery and the plan. Phones stack all of it in that order. */}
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

                {/* 1. Competencies: level, why, and the player's own words as evidence */}
                <section className="space-y-3" aria-labelledby="scorecard-heading">
                  <h2 id="scorecard-heading" className="text-xs font-mono text-muted tracking-wider uppercase">
                    Scorecard
                  </h2>
                  <CompetencyStrip scorecard={debrief.scorecard} onJumpToTurn={jumpToTurn} />
                </section>

                {/* 2. What to change next time */}
                <NextTime text={debrief.scorecard.nextTime} />

                {/* 3. Rewrites: You said / Stronger */}
                <Rewrites
                  rewrites={debrief.scorecard.rewrites}
                  onJumpToTurn={jumpToTurn}
                  onTryLine={sessionToken ? (turn, line) => startReplay(turn, line) : undefined}
                />

                {/* 4. Client-conversation language flags (practice aid, unscored) */}
                <ClientFlags flags={debrief.scorecard.languageFlags} onJumpToTurn={jumpToTurn} />

                {/* 5. Overall score, secondary; the plan score beside it in prep-mode games */}
                <div className="relative">
                  <OverallScore
                    score={debrief.overallScore}
                    observed={debrief.observed}
                    difficultyLabel={DIFFICULTIES.find((d) => d.id === difficulty)?.label}
                  />
                  {debrief.planAdherence && (
                    <span
                      data-testid="plan-chip"
                      className={`absolute top-0 right-0 text-[11px] font-mono px-2 py-1 rounded border ${
                        debrief.planAdherence.score >= 70
                          ? "border-emerald-400/30 text-emerald-400"
                          : debrief.planAdherence.score >= 40
                            ? "border-amber-400/30 text-amber-400"
                            : "border-red-400/30 text-red-400"
                      }`}
                    >
                      Plan {debrief.planAdherence.score}
                    </span>
                  )}
                </div>

              </div>

              <div data-testid="debrief-detail-column" className="space-y-8 lg:col-start-2 lg:row-start-1 lg:row-span-2">
                {/* 6. The rest: who they were, turn by turn, delivery, plan */}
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
                  <ToneCard profile={toneProfileForDebrief} turns={TOTAL_TURNS} />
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
                      onClick={() => setScreen("history")}
                      className="w-full min-h-[44px] py-2.5 rounded-lg text-sm text-muted border border-subtle hover:border-muted hover:text-gray-200 transition-colors"
                    >
                      View History
                    </button>
                  )}
                </div>

                {/* Week Pass interest test (Personal only): nothing is sold; see components/PassOffer.tsx */}
                {!isClient && <PassOffer />}
              </div>
            </div>
          </div>
        )}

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
            onBack={() => setScreen("drill-picker")}
            onBackToDrills={() => setScreen("drill-picker")}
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
