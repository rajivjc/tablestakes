"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { SCENARIOS, CUSTOM_COUNTERPART_ROLE } from "@/lib/scenarios";
import { STRATEGIES } from "@/lib/strategies";
import { DIFFICULTIES, type Difficulty } from "@/lib/difficulty";
import {
  saveSession,
  type StrategyGuess,
  isStorageAvailable,
  getSessions,
  getDrillResults,
  type SessionResult,
  type LanguageFlag,
  type Annotation,
} from "@/lib/storage";
import { type DrillType } from "@/lib/drillScenarios";
import { buildCardUrl } from "@/lib/shareCard";
import { CURVEBALLS, type Curveball } from "@/lib/curveballs";
import { clearInProgress, loadInProgress, saveInProgress, type InProgressGame } from "@/lib/inProgress";
import MomentumMeter from "@/components/MomentumMeter";
import ChatBubble, { TypingIndicator } from "@/components/ChatBubble";
import ScoreDial, { prefersReducedMotion } from "@/components/ScoreDial";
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

const ANALYZING_MIN_MS = 800;
// The opponent's reply bubble appears no sooner than this after Send
const REPLY_MIN_MS = 600;
const METER_PULSE_MS = 600;
const ANALYZING_LINE_MS = 2500;
const REVEAL_STEP_MS = 400;
const ANALYZING_LINES = [
  "Reviewing your six moves.",
  "Checking what they were playing.",
  "Counting concessions.",
];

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
function AnalyzingOverlay({ question, analyzing }: { question: GuessQuestion | null; analyzing: boolean }) {
  const [line, setLine] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const id = setInterval(() => setLine((i) => (i + 1) % ANALYZING_LINES.length), ANALYZING_LINE_MS);
    return () => clearInterval(id);
  }, []);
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
          {analyzing ? "Analyzing your negotiation." : "Six moves played."}
        </p>
        {analyzing && (
          <p data-testid="analyzing-line" aria-hidden="true" className="text-xs font-mono text-muted">
            {ANALYZING_LINES[line]}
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
const DEFAULT_PRESET = SCENARIOS.find((s) => s.id === "salary") ?? SCENARIOS[0];
const PREFS_KEY = "tablestakes-prefs";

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

interface DebriefData {
  overallScore: number;
  strategy: string;
  strategyLabel: string;
  annotations: string[];
  keyTakeaway: string;
  tacticsUsed: string[];
  missedOpportunities: string[];
  languageFlags: LanguageFlag[];
  planAdherence?: PlanAdherenceData;
  /** The sealed curveball, revealed with the debrief (Hard games). */
  curveball?: { id: string; turn: number };
  /** Random games: the guess as the server scored it against the sealed strategy. */
  guess?: StrategyGuess;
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
  // Staged reveal: 0 = dial counting, 1 = key takeaway shown, 2 = strategy line shown
  const [revealStage, setRevealStage] = useState(0);
  const revealTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  // Failure and limit states
  const [debriefFailed, setDebriefFailed] = useState(false);
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  const [failedTurnText, setFailedTurnText] = useState<string | null>(null);
  const failureCardRef = useRef<HTMLDivElement>(null);

  // Refresh-safe game
  const [resumable, setResumable] = useState<InProgressGame | null>(null);
  const [pendingDebrief, setPendingDebrief] = useState(false);

  // Latest momentum history for the session save (read after async work), and a
  // once-per-game guard so a session is saved exactly once, on debrief success.
  const momentumHistoryRef = useRef<number[]>([50]);

  // Sealed session: the opaque token from turn 1 and one reply MAC per completed turn,
  // sent back on every later request so the server can verify the transcript.
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [replyMacs, setReplyMacs] = useState<string[]>([]);

  // Strategy guess (Random games): undefined = not answered yet, null = skipped, else the
  // guessed strategy id. The analysis waits for the answer (awaitingGuess holds the game).
  const guessRef = useRef<string | null | undefined>(undefined);
  const [guessAnswered, setGuessAnswered] = useState(false);
  const [strategyGuess, setStrategyGuess] = useState<StrategyGuess | null>(null);
  const [awaitingGuess, setAwaitingGuess] = useState<{ finalMessages: Message[]; macs: string[] } | null>(null);
  const sessionSavedRef = useRef(false);

  // Drill state
  const [activeDrillType, setActiveDrillType] = useState<DrillType | null>(null);

  // Prep plan state
  const [prepPlan, setPrepPlan] = useState<PrepPlan | null>(null);

  // Curveball state (Hard difficulty only)
  const [curveball, setCurveball] = useState<Curveball | null>(null);
  const [curveballTurn, setCurveballTurn] = useState<number | null>(null);

  // History state
  const [storageAvailable, setStorageAvailable] = useState(false);
  const [sessionCount, setSessionCount] = useState(0);
  // Return-visit strip on setup: the latest game and the recommended next drill
  const [lastGame, setLastGame] = useState<{ score: number; strategyName: string } | null>(null);
  const [drillRec, setDrillRec] = useState<DrillRecommendation | null>(null);
  const [showToast, setShowToast] = useState(false);

  // Refs
  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scenarioInputRef = useRef<HTMLTextAreaElement>(null);

  // Check localStorage availability on mount
  useEffect(() => {
    trackLandingView();
    const available = isStorageAvailable();
    setStorageAvailable(available);
    // A game in progress from before a reload (sessionStorage, validated on read)
    setResumable(loadInProgress());
    // Setup preference: plan first. Skipped silently if storage is unavailable.
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const prefs = JSON.parse(raw);
        if (prefs && typeof prefs.planFirst === "boolean") setPlanFirst(prefs.planFirst);
      }
    } catch {
      // ignore
    }
  }, []);

  // Re-read history whenever setup is shown, so the History badge and the return strip are
  // current after a Clear or Import in History (no reload needed).
  useEffect(() => {
    if (screen !== "setup" || !storageAvailable) return;
    const sessions = getSessions();
    const drills = getDrillResults();
    setSessionCount(sessions.length);
    setLastGame(sessions[0] ? { score: sessions[0].score, strategyName: sessions[0].strategy.name } : null);
    setDrillRec(sessions.length > 0 || drills.length > 0 ? recommendDrill(sessions, drills) : null);
  }, [screen, storageAvailable]);

  const togglePlanFirst = () => {
    const next = !planFirst;
    setPlanFirst(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ planFirst: next }));
    } catch {
      // ignore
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

  // Mirror the game to sessionStorage after each completed turn (never mid-request)
  useEffect(() => {
    if (screen !== "negotiation" || isLoading || isAnalyzing || !sessionToken) return;
    if (turnNumber < 1 || messages.length !== turnNumber * 2) return;
    if (momentumHistory.length !== turnNumber + 1 || replyMacs.length !== turnNumber) return;
    saveInProgress({
      v: 2,
      savedAt: Date.now(),
      scenario,
      isCustom: isCustomScenario,
      strategyChoice,
      difficulty,
      prepPlan,
      messages,
      momentumHistory,
      turnNumber,
      sessionToken,
      replyMacs,
      curveballId: curveball?.id ?? null,
      curveballTurn: curveball ? curveballTurn : null,
    });
  }, [screen, isLoading, isAnalyzing, sessionToken, replyMacs, turnNumber, messages, momentumHistory, scenario, isCustomScenario, strategyChoice, difficulty, prepPlan, curveball, curveballTurn]);

  // Bring the debrief failure card into view
  useEffect(() => {
    if (debriefFailed && !isAnalyzing) {
      failureCardRef.current?.scrollIntoView({ block: "center" });
    }
  }, [debriefFailed, isAnalyzing]);

  // Preset selection
  const selectPreset = (id: string) => {
    const s = SCENARIOS.find((sc) => sc.id === id);
    if (s) {
      setSelectedPreset(id);
      setScenario(s.briefing);
      setIsCustomScenario(false);
      track("scenario_selected", { kind: "preset" });
    }
  };

  const selectCustom = () => {
    if (!isCustomScenario) track("scenario_selected", { kind: "custom" });
    setSelectedPreset(null);
    setScenario("");
    setIsCustomScenario(true);
    scenarioInputRef.current?.focus();
  };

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
    const match = SCENARIOS.find((s) => s.briefing === value);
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

    // "random" or a named strategy; a Random one is picked and sealed by the server on turn 1
    if (strategyChoice !== "random" && !STRATEGIES.some((s) => s.id === strategyChoice)) return;

    setSessionToken(null);
    setReplyMacs([]);
    setScreen("negotiation");
    setMessages([]);
    setTurnNumber(0);
    setMomentum(50);
    setMomentumHistory([50]);
    setError(null);
    setDebriefFailed(false);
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
  };

  // Save session to localStorage
  const saveCurrentSession = useCallback(
    (debriefData: DebriefData, finalMessages: Message[], momHistory: number[]) => {
      if (!storageAvailable) return;
      const played = STRATEGIES.find((s) => s.id === debriefData.strategy);
      if (!played) return;
      const playedCurveball = debriefData.curveball
        ? CURVEBALLS.find((c) => c.id === debriefData.curveball?.id)
        : undefined;

      const presetMatch = SCENARIOS.find((s) => s.briefing === scenario);
      const scenarioTitle = presetMatch
        ? presetMatch.label
        : "Custom Scenario";
      const scenarioDesc = isCustomScenario
        ? scenario.slice(0, 200)
        : presetMatch?.briefing || scenario.slice(0, 200);

      // Build turn records from messages
      const turns = [];
      for (let i = 0; i < finalMessages.length; i += 2) {
        const userMsg = finalMessages[i];
        const aiMsg = finalMessages[i + 1];
        if (userMsg && aiMsg) {
          const turnIdx = Math.floor(i / 2);
          turns.push({
            turnNumber: turnIdx + 1,
            userMessage: userMsg.content,
            aiResponse: aiMsg.content,
            momentum: momHistory[turnIdx + 1] ?? 50,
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
        scenario: {
          title: scenarioTitle,
          description: scenarioDesc,
          isCustom: isCustomScenario,
        },
        strategy: {
          id: played.id,
          name: played.label,
        },
        difficulty,
        ...(hasPrepContent ? { prepPlan } : {}),
        ...(debriefData.planAdherence ? { planAdherence: debriefData.planAdherence } : {}),
        ...(playedCurveball && debriefData.curveball
          ? { curveballLabel: playedCurveball.label, curveballTurn: debriefData.curveball.turn }
          : {}),
        ...(debriefData.guess ? { strategyGuess: debriefData.guess } : {}),
        score: debriefData.overallScore,
        momentum: momentumValues,
        turns,
        debrief: {
          summary: debriefData.keyTakeaway,
          annotations,
          tacticsUsed: debriefData.tacticsUsed || [],
          missedOpportunities: debriefData.missedOpportunities || [],
          languageFlags: debriefData.languageFlags || [],
          keyTakeaway: debriefData.keyTakeaway,
        },
      };

      saveSession(result);
      setSessionCount((prev) => prev + 1);
      setShowToast(true);
    },
    [storageAvailable, scenario, isCustomScenario, difficulty, prepPlan]
  );

  // Send turn. `retryText` resends a move that failed (its bubble was removed on failure,
  // so the retry adds it back exactly once).
  const sendTurn = async (retryText?: string) => {
    const text = (retryText ?? userInput).trim();
    if (!text || isLoading || limitMessage) return;
    if (turnNumber >= TOTAL_TURNS) return;

    const currentTurn = turnNumber + 1;
    // Turn 1 opens a sealed session; every later turn must carry it
    if (currentTurn > 1 && !sessionToken) return;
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
          currentTurn === 1
            ? { type: "turn", scenario, strategyId: strategyChoice, difficulty, turnNumber: 1, messages: newMessages }
            : { type: "turn", scenario, turnNumber: currentTurn, messages: newMessages, sessionToken, replyMacs }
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
        throw new Error(message);
      }

      const data = await res.json();
      const token: unknown = currentTurn === 1 ? data.sessionToken : sessionToken;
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
      const updatedMacs = [...(currentTurn === 1 ? [] : replyMacs), data.replyMac];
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
    if (strategyChoice === "random" && guessRef.current === undefined) {
      setAwaitingGuess({ finalMessages, macs });
      return;
    }
    requestDebrief(finalMessages, macs, token);
  };

  // Request debrief
  const requestDebrief = async (finalMessages: Message[], macs: string[], token: string | null = sessionToken) => {
    if (!token) return;
    setIsAnalyzing(true);
    setDebriefFailed(false);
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
          scenario,
          isCustomScenario,
          messages: finalMessages,
          sessionToken: token,
          replyMacs: macs,
          ...(strategyChoice === "random" ? { guess: guessRef.current ?? null } : {}),
          ...(prepPlan && (prepPlan.batna.trim() || prepPlan.walkAway.trim() || prepPlan.openingStrategy.trim()) ? { prepPlan } : {}),
        }),
      });

      if (!res.ok) trackApiFailure("debrief", res.status);
      if (!res.ok) throw new Error("Analysis failed");

      const data: DebriefData = await res.json();
      if (!STRATEGIES.some((s) => s.id === data.strategy)) throw new Error("Analysis failed");
      await holdOverlay();
      showDebrief(data, finalMessages);
    } catch {
      track("debrief_failed", {});
      await holdOverlay();
      setDebriefFailed(true);
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Reveal the debrief and save the session (exactly once per game)
  const showDebrief = (data: DebriefData, finalMessages: Message[]) => {
    const guess = data.guess && STRATEGIES.some((s) => s.id === data.guess?.guessedId) ? data.guess : null;
    setStrategyGuess(guess);
    if (guess) track("strategy_guessed", { correct: guess.correct });
    const landed = data.curveball ? CURVEBALLS.find((c) => c.id === data.curveball?.id) : undefined;
    if (landed && data.curveball) {
      setCurveball(landed);
      setCurveballTurn(data.curveball.turn);
    }
    clearRevealTimers();
    setShareError(false);
    setExpandedTurns([]);
    setShowToast(false);
    setRevealStage(0);
    setDebrief(data);
    setScreen("debrief");
    track("debrief_viewed", { score_bucket: scoreBucket(data.overallScore), difficulty });
    clearInProgress();
    setResumable(null);
    if (!sessionSavedRef.current) {
      sessionSavedRef.current = true;
      saveCurrentSession(data, finalMessages, momentumHistoryRef.current);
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

  // Opponent's role on chat bubbles (display only, never sent)
  const counterpartRole =
    SCENARIOS.find((sc) => sc.briefing === scenario)?.counterpartRole ?? CUSTOM_COUNTERPART_ROLE;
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
        curveball: !!curveball && curveballTurn === n,
      });
    }
    return out;
  }, [messages, momentumHistory, curveball, curveballTurn]);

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

  // Resume a game from before a reload
  const resumeGame = () => {
    const g = resumable;
    if (!g) return;
    const preset = SCENARIOS.find((sc) => sc.briefing === g.scenario);
    setScenario(g.scenario);
    setSelectedPreset(preset ? preset.id : null);
    setIsCustomScenario(g.isCustom);
    setStrategyChoice(g.strategyChoice);
    setSessionToken(g.sessionToken);
    setReplyMacs(g.replyMacs);
    setDifficulty(g.difficulty);
    setPrepPlan(g.prepPlan);
    setMessages(g.messages);
    setMomentumHistory(g.momentumHistory);
    momentumHistoryRef.current = g.momentumHistory;
    setMomentum(g.momentumHistory[g.momentumHistory.length - 1]);
    setTurnNumber(g.turnNumber);
    setCurveball(g.curveballId ? CURVEBALLS.find((c) => c.id === g.curveballId) ?? null : null);
    setCurveballTurn(g.curveballId ? g.curveballTurn : null);
    setDebrief(null);
    setError(null);
    setDebriefFailed(false);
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

  const clearRevealTimers = () => {
    revealTimers.current.forEach(clearTimeout);
    revealTimers.current = [];
  };

  // Called by the debrief ScoreDial when its count-up ends (or immediately with reduced motion)
  const handleCountEnd = () => {
    clearRevealTimers();
    if (prefersReducedMotion()) {
      setRevealStage(2);
      return;
    }
    revealTimers.current = [
      setTimeout(() => setRevealStage(1), REVEAL_STEP_MS),
      setTimeout(() => setRevealStage(2), REVEAL_STEP_MS * 2),
    ];
  };

  useEffect(() => {
    const timers = revealTimers;
    return () => timers.current.forEach(clearTimeout);
  }, []);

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
      strategyGuess,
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

  const startDrill = (type: DrillType) => {
    track("drill_started", { type });
    setActiveDrillType(type);
    setScreen("drill-active");
  };

  // Reset
  const resetGame = () => {
    setConfirmNewGame(false);
    setExpandedTurns([]);
    setShowToast(false);
    clearRevealTimers();
    setRevealStage(0);
    setScreen("setup");
    setMessages([]);
    setTurnNumber(0);
    setMomentum(50);
    setMomentumHistory([50]);
    setDebrief(null);
    setSessionToken(null);
    setReplyMacs([]);
    // Setup choices (scenario, strategy, difficulty, Plan first) are kept: only game state resets
    setActiveDrillType(null);
    setPrepPlan(null);
    setCurveball(null);
    setCurveballTurn(null);
    setError(null);
    setUserInput("");
    setDebriefFailed(false);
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

  // Language flag badge colors
  const flagBadgeColor: Record<string, string> = {
    assertive: "bg-emerald-400/15 text-emerald-400",
    specific: "bg-emerald-400/15 text-emerald-400",
    hedging: "bg-amber-400/15 text-amber-400",
    vague: "bg-amber-400/15 text-amber-400",
    emotional: "bg-red-400/15 text-red-400",
  };

  return (
    <main className="min-h-dvh flex flex-col overflow-x-clip max-w-full">
      {/* Header - always visible */}
      <header className="sticky top-0 z-50 bg-surface/80 backdrop-blur-md border-b border-subtle/30">
        <div className="max-w-lg mx-auto px-4 py-3 flex items-center justify-between">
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
                New game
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
            <div className="max-w-lg mx-auto px-4 py-3 space-y-3">
              <p id="confirm-new-game-title" className="text-sm text-gray-200">
                Leave this negotiation? This game won&apos;t be saved.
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
          analyzing={isAnalyzing}
          question={
            awaitingGuess && !guessAnswered
              ? { onPick: (id) => answerGuess(id), onSkip: () => answerGuess(null) }
              : null
          }
        />
      )}

      <div className="flex-1 max-w-lg mx-auto w-full">
        {/* ── SCREEN 1: SETUP ── */}
        {screen === "setup" && (
          <div data-testid="setup-screen" className={`${animateSetup ? "screen-enter " : ""}px-4 py-6 space-y-8`}>
            {/* Resume a game interrupted by a reload */}
            {resumable && (
              <div
                data-testid="resume-banner"
                className="bg-surface-raised border border-accent/30 rounded-lg p-4 space-y-3"
              >
                <p className="text-sm text-gray-200">
                  Resume your game (Move {Math.min(resumable.turnNumber + 1, TOTAL_TURNS)} of {TOTAL_TURNS})
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={resumeGame}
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

            {/* Hero */}
            <div className="text-center space-y-2 pt-4">
              <p className="font-display text-2xl text-gray-100 italic">
                Practice tough negotiations.
              </p>
              <p className="text-sm text-muted">
                Six moves. Then the truth about how you did.
              </p>
            </div>

            {/* Return visit: last game and the recommended drill (hidden on the default rule) */}
            {lastGame && (
              <div
                data-testid="return-strip"
                className="bg-surface-raised border border-subtle rounded-lg px-3 py-2 flex flex-wrap items-center gap-x-3"
              >
                <p className="text-xs text-gray-300">
                  Last time: {lastGame.score} vs {lastGame.strategyName}.
                </p>
                {drillRec && drillRec.rule !== "default" && (
                  <button
                    onClick={() => {
                      track("start", { mode: "drill" });
                      startDrill(drillRec.type);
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
              aria-label="Example debrief"
              className="rounded-lg border border-dashed border-subtle px-4 py-3"
            >
              <figcaption className="text-[11px] font-mono text-muted tracking-wider uppercase">
                Example debrief
              </figcaption>
              <div className="mt-2 flex items-center gap-3">
                <div aria-hidden="true" className="shrink-0">
                  <ScoreDial score={74} compact />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <p className="text-xs text-muted">
                    Your opponent was playing{" "}
                    <span className="font-display text-sm text-accent italic">Hardball</span>
                  </p>
                  <p className="text-xs text-gray-400 leading-snug">
                    <span className="font-mono text-[11px] text-muted mr-1">Turn 2</span>
                    You named a number, then explained it for three sentences. That
                    gave them room to push back.
                  </p>
                </div>
              </div>
            </figure>

            {/* Scenario Selection */}
            <section className="space-y-3">
              <label className="text-xs font-mono text-muted tracking-wider uppercase block">
                Scenario
              </label>
              <div className="space-y-2">
                {SCENARIOS.map((s) => (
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
              <div className="relative">
                <textarea
                  ref={scenarioInputRef}
                  value={scenario}
                  onChange={(e) => handleScenarioChange(e.target.value)}
                  placeholder="Describe your own scenario..."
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
              <p className="text-xs text-muted">
                Don&apos;t use real names or confidential numbers.
              </p>
            </section>

            {/* Opponent Strategy */}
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
                {DIFFICULTIES.find((d) => d.id === difficulty)?.description}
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
                <p>
                  You negotiate for {TOTAL_TURNS} rounds against an AI opponent. A momentum
                  meter tracks who has the upper hand after each exchange.
                </p>
                <p>
                  When the negotiation ends, you get a score, turn-by-turn
                  analysis, and a key takeaway. If you chose Random, the
                  opponent&apos;s strategy is revealed.
                </p>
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
                    Plan first: set your walk-away and BATNA, and we&apos;ll grade you against it
                  </span>
                </button>
                <button
                  onClick={startFromSetup}
                  disabled={!scenario.trim()}
                  className="btn-primary w-full py-3.5 rounded-lg text-sm tracking-wide"
                >
                  Start negotiation
                </button>
                {!scenario.trim() && (
                  <p className="text-xs text-muted text-center">
                    Write a scenario or pick one above.
                  </p>
                )}
              </div>
            </div>

            {/* Secondary: drills */}
            <button
              onClick={startDrillPicker}
              className="w-full text-left px-4 py-3 rounded-lg border border-subtle hover:border-muted transition-colors flex items-center justify-between gap-3"
            >
              <span className="text-sm text-gray-300">Short on time? One-move drills</span>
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
        )}

        {/* ── SCREEN: PREP ── */}
        {screen === "prep" && (
          <PrepScreen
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
              />
            </div>

            {/* Chat area */}
            <div className="flex-1 overflow-y-auto px-4 py-4">
              {messages.length === 0 && !isLoading && (
                <div className="text-center py-12 space-y-2">
                  <p className="text-sm text-muted">You speak first.</p>
                  <p className="text-[11px] font-mono text-muted">
                    You&apos;re negotiating with an AI.
                  </p>
                  <p className="text-xs text-muted">
                    Make your opening move.
                  </p>
                </div>
              )}

              {messages.length > 0 && (
                <p
                  data-testid="ai-disclosure-transcript"
                  className="text-[11px] font-mono text-muted text-center mb-4"
                >
                  You&apos;re negotiating with an AI.
                </p>
              )}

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
                  <span className="normal-case tracking-normal text-muted">· vs {counterpartRole}</span>
                </summary>
                <div className="px-3 pb-3 space-y-2">
                  <p className="text-sm text-gray-300 leading-relaxed">{scenario}</p>
                  {prepHasContent && prepPlan && (
                    <dl className="text-xs space-y-1 border-t border-subtle/60 pt-2">
                      {prepPlan.batna.trim() && (
                        <div className="flex gap-2">
                          <dt className="font-mono text-muted shrink-0">BATNA</dt>
                          <dd className="text-gray-300">{prepPlan.batna}</dd>
                        </div>
                      )}
                      {prepPlan.walkAway.trim() && (
                        <div className="flex gap-2">
                          <dt className="font-mono text-muted shrink-0">Walk-away</dt>
                          <dd className="text-gray-300">{prepPlan.walkAway}</dd>
                        </div>
                      )}
                    </dl>
                  )}
                </div>
              </details>

              {messages.map((msg, i) => (
                <div key={i}>
                  <ChatBubble
                    role={msg.role}
                    content={msg.content}
                    turnLabel={
                      msg.role === "user"
                        ? `You · Turn ${Math.floor(i / 2) + 1}`
                        : "Opponent"
                    }
                    counterpartRole={counterpartRole}
                  />
                  {msg.role === "assistant" && curveball && curveballTurn === Math.floor(i / 2) + 1 && (
                    <div
                      role="note"
                      data-testid="curveball-row"
                      className="my-4 flex items-center gap-3"
                    >
                      <span aria-hidden="true" className="flex-1 h-px bg-red-400/40" />
                      <div className="text-center">
                        <p className="text-[10px] font-mono text-red-400 tracking-widest uppercase">
                          New information
                        </p>
                        <p className="text-xs text-gray-200">{curveball.label}</p>
                      </div>
                      <span aria-hidden="true" className="flex-1 h-px bg-red-400/40" />
                    </div>
                  )}
                </div>
              ))}

              {isLoading && <TypingIndicator label="Considering your offer." />}

              {/* Debrief request failed after the last turn */}
              {!isAnalyzing && debriefFailed && (
                <div
                  ref={failureCardRef}
                  data-testid="debrief-failure"
                  className="mt-4 bg-surface-raised border border-danger/30 rounded-lg p-4 space-y-3"
                >
                  <p role="alert" className="text-sm text-gray-200">
                    The analysis didn&apos;t come back.
                  </p>
                  <p className="text-xs text-muted">
                    Your six moves are kept. Nothing has been saved to history yet.
                  </p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => requestDebrief(messages, replyMacs)}
                      disabled={isAnalyzing}
                      className="btn-primary flex-1 min-h-[44px] rounded-lg text-sm"
                    >
                      Retry analysis
                    </button>
                    <button
                      onClick={requestNewGame}
                      className="flex-1 min-h-[44px] rounded-lg text-sm text-muted border border-subtle hover:border-muted hover:text-gray-200 transition-colors"
                    >
                      Start over
                    </button>
                  </div>
                </div>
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
                    {failedTurnText && (
                      <button
                        onClick={() => sendTurn(failedTurnText)}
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
                      turnNumber === 0
                        ? "Make your opening move..."
                        : "Your response..."
                    }
                    rows={2}
                    disabled={isLoading}
                    className="flex-1 min-w-0 bg-surface-raised border border-subtle rounded-xl px-4 py-3 text-base text-gray-200 placeholder:text-muted focus:outline-none focus:border-accent/50 resize-none disabled:opacity-50"
                  />
                  <button
                    data-testid="send-button"
                    onClick={() => sendTurn()}
                    disabled={!userInput.trim() || isLoading}
                    className="btn-primary px-4 py-3 rounded-xl text-sm shrink-0 disabled:bg-none disabled:bg-subtle disabled:text-gray-300 disabled:!opacity-100"
                  >
                    {turnNumber === TOTAL_TURNS - 1 ? "Final move" : "Send"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── SCREEN 3: DEBRIEF ── */}
        {screen === "debrief" && debrief && (
          <div className="screen-enter px-4 py-6 space-y-8 pb-24">
            {/* Capturable area */}
            <div className="space-y-8">
              {/* Score dial, with the plan score beside it in prep-mode games */}
              <div className="relative pt-4" data-testid="debrief-dial">
                <ScoreDial score={debrief.overallScore} countUp onCountEnd={handleCountEnd} />
                {debrief.planAdherence && (
                  <span
                    data-testid="plan-chip"
                    className={`absolute top-4 right-0 text-[11px] font-mono px-2 py-1 rounded border ${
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
                <p className="text-[11px] font-mono text-muted text-center mt-2">
                  AI assessment. Not professional advice.
                </p>
              </div>

              {/* Key takeaway (fades in first after the count) */}
              <section
                data-testid="key-takeaway"
                className={`bg-surface-raised border border-accent/20 rounded-lg p-4 motion-safe:transition-opacity motion-safe:duration-300 ${revealStage >= 1 ? "opacity-100" : "opacity-0"}`}
              >
                <p className="text-xs font-mono text-accent tracking-wider uppercase mb-2">
                  Key Takeaway
                </p>
                <p className="text-sm text-gray-200 leading-relaxed">
                  {debrief.keyTakeaway}
                </p>
              </section>

              {/* Strategy reveal, with the guess line (fades in after the takeaway) */}
              <div
                data-testid="strategy-reveal"
                className={`text-center space-y-1 motion-safe:transition-opacity motion-safe:duration-300 ${revealStage >= 2 ? "opacity-100" : "opacity-0"}`}
              >
                {strategyChoice === "random" ? (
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
                      <p data-testid="guess-result" className="text-sm text-gray-200 pt-1">
                        {strategyGuess.correct
                          ? "You read it."
                          : `You guessed ${STRATEGIES.find((s) => s.id === strategyGuess.guessedId)?.label ?? strategyGuess.guessedId}. They were playing ${debrief.strategyLabel}.`}
                      </p>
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
                <div className="flex justify-center mt-2 gap-2">
                  <span className={`text-[10px] font-mono px-2 py-0.5 rounded ${
                    difficulty === "easy"
                      ? "bg-emerald-400/15 text-emerald-400"
                      : difficulty === "hard"
                        ? "bg-red-400/15 text-red-400"
                        : "bg-amber-400/15 text-amber-400"
                  }`}>
                    {DIFFICULTIES.find((d) => d.id === difficulty)?.label}
                  </span>
                  {curveball && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-red-400/15 text-red-400">
                      Curveball: {curveball.label}
                    </span>
                  )}
                </div>
              </div>

              {/* What worked / Missed: two columns from sm up */}
              {((debrief.tacticsUsed && debrief.tacticsUsed.length > 0) ||
                (debrief.missedOpportunities && debrief.missedOpportunities.length > 0)) && (
                <div data-testid="worked-missed" className="grid grid-cols-1 sm:grid-cols-2 gap-8 sm:gap-6">
                  {debrief.tacticsUsed && debrief.tacticsUsed.length > 0 && (
                    <section data-testid="worked" className="space-y-3">
                      <h2 className="text-xs font-mono text-muted tracking-wider uppercase">
                        What worked
                      </h2>
                      <div className="space-y-2">
                        {debrief.tacticsUsed.map((tactic, i) => (
                          <div key={i} className="flex items-start gap-2 text-sm text-gray-300">
                            <span className="text-accent mt-0.5 shrink-0">·</span>
                            <span>{tactic}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                  {debrief.missedOpportunities && debrief.missedOpportunities.length > 0 && (
                    <section data-testid="missed" className="space-y-3">
                      <h2 className="text-xs font-mono text-muted tracking-wider uppercase">
                        Missed
                      </h2>
                      <div className="space-y-2">
                        {debrief.missedOpportunities.map((opp, i) => (
                          <div key={i} className="flex items-start gap-2 text-sm text-gray-400">
                            <span className="text-subtle mt-0.5 shrink-0">·</span>
                            <span>{opp}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              )}

              {/* Turn by turn (rows expand to You / Them / momentum delta) */}
              <section className="space-y-3">
                <h2 className="text-xs font-mono text-muted tracking-wider uppercase">
                  Turn-by-Turn Analysis
                </h2>
                <TurnTimeline
                  annotations={debrief.annotations}
                  details={turnDetails}
                  expanded={expandedTurns}
                  onToggle={toggleTurn}
                />
              </section>

              {/* Delivery: lexical tone of the user's own messages, computed here (no API call) */}
              <section className="space-y-3" data-testid="delivery">
                <h2 className="text-xs font-mono text-muted tracking-wider uppercase">
                  Delivery
                </h2>
                <ToneCard profile={toneProfileForDebrief} turns={TOTAL_TURNS} />
              </section>

              {/* Language Flags */}
              {debrief.languageFlags && debrief.languageFlags.length > 0 && (
                <section className="space-y-3">
                  <h2 className="text-xs font-mono text-muted tracking-wider uppercase">
                    Language Analysis
                  </h2>
                  <div className="space-y-2.5">
                    {debrief.languageFlags.map((flag, i) => (
                      <div
                        key={i}
                        className="bg-surface-raised border border-subtle rounded-lg px-3 py-2.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${flagBadgeColor[flag.type] || "bg-subtle/50 text-muted"}`}
                          >
                            {flag.label}
                          </span>
                          {flag.turnNumber >= 1 && flag.turnNumber <= turnDetails.length ? (
                            <button
                              type="button"
                              onClick={() => jumpToTurn(flag.turnNumber)}
                              aria-label={`Show turn ${flag.turnNumber}`}
                              className="-my-3 -mr-2 min-h-[44px] min-w-[44px] px-2 shrink-0 text-[10px] font-mono text-muted hover:text-accent underline decoration-subtle underline-offset-4 transition-colors"
                            >
                              Turn {flag.turnNumber}
                            </button>
                          ) : (
                            <span className="text-[10px] font-mono text-muted shrink-0">
                              Turn {flag.turnNumber}
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-gray-300 leading-relaxed">
                          {flag.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}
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

            {/* Share buttons */}
            <section className="space-y-3">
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
                New Negotiation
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

            {/* Week Pass interest test: nothing is sold; see components/PassOffer.tsx */}
            <PassOffer />
          </div>
        )}

        {/* ── SCREEN: DRILL PICKER ── */}
        {screen === "drill-picker" && (
          <DrillPicker
            onSelect={startDrill}
            onBack={resetGame}
          />
        )}

        {/* ── SCREEN: DRILL ACTIVE ── */}
        {screen === "drill-active" && activeDrillType && (
          <DrillActive
            drillType={activeDrillType}
            onBack={() => setScreen("drill-picker")}
            onBackToDrills={() => setScreen("drill-picker")}
          />
        )}

        {/* ── SCREEN 4: HISTORY ── */}
        {screen === "history" && (
          <HistoryScreen
            onBack={resetGame}
            onNewSession={resetGame}
            onOpenDrills={startDrillPicker}
          />
        )}
      </div>

    </main>
  );
}
