// The game as the page runs it: setup choices, the conversation and its sealed session, the
// debrief, replay and resume, and the screen shown. State lives in one reducer (lib/gameState.ts)
// so a new game, a reset, a replay and a resume each change it in one dispatch. The screens
// (components/SetupScreen, NegotiationScreen, DebriefScreen) render from what this returns.
import { useEffect, useReducer, useRef, useState } from "react";
import { CLIENT_PACKS, type ClientPack } from "@/lib/packs";
import { PREFS_KEY, parsePrefs, updatePrefs, type Mode } from "@/lib/modes";
import { cleanStanceReason } from "@/lib/momentum";
import { STRATEGIES } from "@/lib/strategies";
import type { Difficulty } from "@/lib/difficulty";
import { saveSession, isStorageAvailable, getSessions, getDrillResults, gameSessions } from "@/lib/storage";
import type { DrillType } from "@/lib/drillScenarios";
import { CURVEBALLS } from "@/lib/curveballs";
import { IN_PROGRESS_VERSION, clearInProgress, loadInProgress, saveInProgress, type InProgressGame } from "@/lib/inProgress";
import { requestOpening, splitOpening, wireMacs, wireMessages } from "@/lib/opening";
import {
  REPLAY_TOO_OLD,
  REPLAY_UNAVAILABLE,
  asksStrategyGuess,
  canReplayFrom,
  levelsOf,
  replayExpiredMessage,
  restoreForReplay,
  sessionTooOldToReplay,
} from "@/lib/replay";
import { recommendDrill, type DrillRecommendation } from "@/lib/patterns";
import { track, trackLandingView, trackApiFailure, scoreBucket, historyBand } from "@/lib/analytics";
import { TOTAL_TURNS, canWrapUpOn } from "@/lib/config";
import { serviceUnavailableMessage } from "@/lib/serviceUnavailable";
import { isUnscoredGuess, readGuessResult } from "@/lib/guess";
import {
  CLIENT_PRESETS,
  DEFAULT_PRESET,
  buildSessionRecord,
  customCounterpartRole,
  defaultPresetFor,
  planHasContent,
  presetByBriefing,
  presetsFor,
  readDebrief,
  type DebriefData,
  type DebriefFailure,
  type Message,
  type PrepPlan,
  type Screen,
} from "@/lib/game";
import { gameReducer, initialGameState, lastTurnOf, momentumOf, type GameState } from "@/lib/gameState";

const ANALYZING_MIN_MS = 800;
// The opponent's reply bubble appears no sooner than this after Send
const REPLY_MIN_MS = 600;
const METER_PULSE_MS = 600;

/** Setup's choices. A game keeps the mode it started in: the toggle is on setup only. */
export interface SetupState {
  scenario: string;
  selectedPreset: string | null;
  strategyChoice: string;
  difficulty: Difficulty;
  isCustomScenario: boolean;
  showStrategies: boolean;
  planFirst: boolean;
  mode: Mode;
}

const initialSetup: SetupState = {
  scenario: DEFAULT_PRESET.briefing,
  selectedPreset: DEFAULT_PRESET.id,
  strategyChoice: "random",
  difficulty: "medium",
  isCustomScenario: false,
  showStrategies: false,
  planFirst: false,
  mode: "client",
};

/** Setup's return strip: the latest game. */
export interface LastGame {
  score: number | null;
  strategyName: string;
  mode: Mode;
  title: string;
}

export function useGame() {
  const [setup, setSetup] = useState<SetupState>(initialSetup);
  const updateSetup = (patch: Partial<SetupState>) => setSetup((s) => ({ ...s, ...patch }));
  const { scenario, selectedPreset, strategyChoice, difficulty, isCustomScenario, planFirst, mode } = setup;
  const isClient = mode === "client";
  // The client pack in play (Client conversations with a pack selected), else null
  const activePack: ClientPack | null =
    isClient && !isCustomScenario ? CLIENT_PACKS.find((p) => p.id === selectedPreset) ?? null : null;
  // A pack is sent by id (the server rebuilds its text); anything else is sent as text
  const scenarioField = activePack ? { packId: activePack.id } : { scenario };

  const [state, dispatch] = useReducer(gameReducer, initialGameState);
  const patch = (p: Partial<GameState>) => dispatch({ type: "patch", patch: p });
  const {
    screen,
    messages,
    turnNumber,
    momentumHistory,
    stanceReasons,
    isLoading,
    userInput,
    limitMessage,
    debrief,
    isAnalyzing,
    sessionToken,
    replyMacs,
    sessionStartedAt,
    replayOrigin,
    opening,
    prepPlan,
    curveball,
    curveballTurn,
    awaitingGuess,
    wrapUpArmed,
    wrapUpTurn,
  } = state;
  // The strategy guess is a Personal-mode game with a hidden (Random) opponent, never a replay
  const asksGuess = asksStrategyGuess(mode, strategyChoice, replayOrigin !== null);
  // A pack's game cannot take a reply until the client's opening is in (Send stays off)
  const awaitingOpening = !!activePack && !opening;

  const [confirmNewGame, setConfirmNewGame] = useState(false);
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

  // Refresh-safe game
  const [resumable, setResumable] = useState<InProgressGame | null>(null);
  const [pendingDebrief, setPendingDebrief] = useState(false);

  // Latest momentum history and reasons for the session save (read after async work), and a
  // once-per-game guard so a session is saved exactly once, on debrief success.
  const momentumHistoryRef = useRef<number[]>(initialGameState.momentumHistory);
  const stanceReasonsRef = useRef<(string | null)[]>([]);
  const sessionSavedRef = useRef(false);
  // The local id of the session saved for this review, which a replay of it names
  const savedSessionIdRef = useRef<string | null>(null);
  const replayErrorRef = useRef<HTMLParagraphElement>(null);
  // An opening that arrives after the game was left is dropped (openSeqRef); one is on its way
  // (openPendingRef)
  const openSeqRef = useRef(0);
  const openPendingRef = useRef(false);
  // Strategy guess (Random games): undefined = not answered yet, null = skipped, else the
  // guessed strategy id. The analysis waits for the answer (awaitingGuess holds the game).
  const guessRef = useRef<string | null | undefined>(undefined);

  // Drill state
  const [activeDrillType, setActiveDrillType] = useState<DrillType | null>(null);
  // A recommended client drill to open first (the return strip or the picker's tagged row)
  const [activeDrillScenarioId, setActiveDrillScenarioId] = useState<string | undefined>(undefined);

  // History state
  const [storageAvailable, setStorageAvailable] = useState(false);
  const [sessionCount, setSessionCount] = useState(0);
  // Return-visit strip on setup: the latest game and the recommended next drill
  const [lastGame, setLastGame] = useState<LastGame | null>(null);
  const [drillRec, setDrillRec] = useState<DrillRecommendation | null>(null);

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
      const preset = prefs.mode !== "client" ? defaultPresetFor(prefs.mode) : null;
      updateSetup({
        planFirst: prefs.planFirst,
        ...(preset ? { mode: prefs.mode, selectedPreset: preset.id, scenario: preset.briefing } : {}),
      });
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
    updateSetup({ planFirst: next });
    updatePrefs({ planFirst: next });
  };

  // Switch mode on setup: a preset selection moves to the new mode's default; custom text stays.
  const changeMode = (next: Mode) => {
    if (next === mode) return;
    // History opens on the new mode again (its own choice applied to the old one)
    updatePrefs({ mode: next, historyMode: null });
    const preset = isCustomScenario ? null : defaultPresetFor(next);
    updateSetup({ mode: next, ...(preset ? { selectedPreset: preset.id, scenario: preset.briefing } : {}) });
  };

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
    // A wrap-up turn is saved once its reply is in (it is then the last completed turn)
    if (wrapUpTurn !== null && wrapUpTurn !== turnNumber) return;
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
      wrapUpTurn,
    });
  }, [screen, isLoading, isAnalyzing, sessionToken, replyMacs, turnNumber, messages, momentumHistory, stanceReasons, scenario, isCustomScenario, strategyChoice, difficulty, prepPlan, curveball, curveballTurn, mode, activePack, opening, sessionStartedAt, replayOrigin, wrapUpTurn]);

  // Preset (Personal) or pack (Client conversations) selection
  const selectPreset = (id: string) => {
    const s = presetsFor(mode).find((sc) => sc.id === id);
    if (s) {
      updateSetup({ selectedPreset: id, scenario: s.briefing, isCustomScenario: false });
      track("scenario_selected", { kind: mode === "client" ? "pack" : "preset" });
    }
  };

  // "Write your own": the setup screen moves focus to the textarea
  const selectCustom = () => {
    if (!isCustomScenario) track("scenario_selected", { kind: "custom" });
    updateSetup({ selectedPreset: null, scenario: "", isCustomScenario: true });
  };

  // The scenario field's clear button
  const clearScenario = () => updateSetup({ scenario: "", selectedPreset: null, isCustomScenario: false });

  // The start event, with this browser's saved games as a band (read now, so a game finished
  // a moment ago counts; replays and drills are not counted; no storage reads as none). The read
  // re-sanitises the saved history (at most 50 sessions, scorecards re-verified) on the click and
  // may write it back if a replay seal has expired; cheap at that size, and only on a start.
  const trackStart = (startMode: "prep" | "skip" | "drill") =>
    track("start", { mode: startMode, history: historyBand(gameSessions(getSessions()).length) });

  // Primary CTA: plan first routes to prep, otherwise straight into the negotiation
  const startFromSetup = () => {
    if (!scenario.trim()) return;
    trackStart(planFirst ? "prep" : "skip");
    if (planFirst) {
      patch({ screen: "prep" });
    } else {
      patch({ prepPlan: null });
      startNegotiation();
    }
  };

  // The prep screen's Start: the plan, then the game
  const startWithPlan = (plan: PrepPlan) => {
    patch({ prepPlan: plan });
    startNegotiation();
  };

  const handleScenarioChange = (value: string) => {
    // If user edits, check if it still matches a preset
    const match = presetByBriefing(mode, value);
    if (match) {
      updateSetup({ scenario: value, selectedPreset: match.id, isCustomScenario: false });
    } else {
      if (!isCustomScenario) track("scenario_selected", { kind: "custom" });
      updateSetup({ scenario: value, selectedPreset: null, isCustomScenario: true });
    }
  };

  // Start game
  const startNegotiation = () => {
    if (!scenario.trim()) return;

    // Personal: "random" or a named strategy; a Random one is picked and sealed by the server on
    // turn 1. Client conversations send no strategy (the pack, or the server, decides).
    if (mode === "personal" && strategyChoice !== "random" && !STRATEGIES.some((s) => s.id === strategyChoice)) return;

    savedSessionIdRef.current = null;
    sessionSavedRef.current = false;
    guessRef.current = undefined;
    dispatch({ type: "newGame" });
    clearInProgress();
    setResumable(null);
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
    patch({ isLoading: true, error: null, openFailed: false });
    const result = await requestOpening(packId, difficulty);
    if (seq !== openSeqRef.current) return;
    openPendingRef.current = false;
    if (!result.ok) {
      // Tracked under its own kind (a 429 is rate_limited, as for every request)
      if (result.status) trackApiFailure("open", result.status);
      if (result.status === 429) patch({ isLoading: false, limitMessage: result.error });
      else patch({ isLoading: false, error: result.error, openFailed: true });
      return;
    }
    patch({ isLoading: false, opening: result.opening, sessionToken: result.sessionToken, sessionStartedAt: Date.now() });
  };

  // Save session to localStorage
  const saveCurrentSession = (
    debriefData: DebriefData,
    finalMessages: Message[],
    momHistory: number[],
    reasons: (string | null)[],
    seal: { token: string; macs: string[] }
  ) => {
    if (!storageAvailable) return;
    const result = buildSessionRecord({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      debrief: debriefData,
      finalMessages,
      momentumHistory: momHistory,
      stanceReasons: reasons,
      seal,
      mode,
      scenario,
      isCustomScenario,
      difficulty,
      prepPlan,
      opening,
      replayOrigin,
      sessionStartedAt,
      strategyChoice,
      activePack,
    });
    if (!result) return;
    saveSession(result);
    savedSessionIdRef.current = result.id;
    if (!replayOrigin) setSessionCount((prev) => prev + 1);
    patch({ showToast: true });
  };

  // Send turn. `retryText` resends a move that failed (its bubble was removed on failure,
  // so the retry adds it back exactly once). With "Wrap up" pressed (Client conversations,
  // turns 4 and 5) this reply is the user's last: the client answers once, then the review.
  const sendTurn = async (retryText?: string) => {
    const text = (retryText ?? userInput).trim();
    if (!text || isLoading || limitMessage) return;
    if (turnNumber >= lastTurnOf(state)) return;

    const currentTurn = turnNumber + 1;
    const wrapUp = wrapUpArmed && canWrapUpOn(currentTurn, mode);
    // Turn 1 starts a sealed session, unless the client opened it (a pack: the opening must have
    // arrived); every later turn must carry it
    const startsSession = currentTurn === 1 && !opening;
    if (activePack && !opening) return;
    if (!startsSession && !sessionToken) return;
    const newMessages: Message[] = [...messages, { role: "user", content: text }];

    const sentAt = Date.now();
    patch({
      messages: newMessages,
      ...(currentTurn === 1 ? { briefOpen: false } : {}),
      ...(retryText === undefined ? { userInput: "" } : {}),
      turnNumber: currentTurn,
      // The game now ends on this turn (put back if the send fails)
      ...(wrapUp ? { wrapUpTurn: currentTurn } : {}),
      isLoading: true,
      error: null,
      failedTurnText: null,
    });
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
                ...(wrapUp ? { wrapUp: true } : {}),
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
          patch({ turnNumber: currentTurn - 1, messages, wrapUpTurn: null, limitMessage: message });
          return;
        }
        // A replay whose session has passed the server's 24 hours cannot continue (no Retry)
        const expired = replayOrigin ? replayExpiredMessage(res.status, data) : null;
        if (expired) {
          patch({ turnNumber: currentTurn - 1, messages, wrapUpTurn: null, userInput: text, error: expired });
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

      const updatedMessages: Message[] = [...newMessages, { role: "assistant", content: data.message }];
      const updatedMacs = [...(startsSession ? [] : replyMacs), data.replyMac];
      // The server names the curveball only on the turn it lands
      const landed = typeof data.curveball === "string" ? CURVEBALLS.find((c) => c.id === data.curveball) : undefined;
      dispatch({
        type: "turnReplied",
        turn: currentTurn,
        messages: updatedMessages,
        replyMacs: updatedMacs,
        sessionToken: token,
        ...(startsSession ? { sessionStartedAt: Date.now() } : {}),
        ...(landed ? { curveball: landed } : {}),
        momentum: data.momentum,
        reason: cleanStanceReason(data.reason),
      });
      if (landed) setTimeout(() => patch({ meterPulse: false }), METER_PULSE_MS);

      // Complete after the last turn, or after the turn the user wrapped up on
      if (currentTurn >= TOTAL_TURNS || wrapUp) {
        if (wrapUp) track("wrapped_up", { n: currentTurn });
        finishGame(updatedMessages, updatedMacs, token);
      }
    } catch (err) {
      // Remove the user message we optimistically added; Retry sends it again
      patch({
        error: err instanceof Error ? err.message : "Something went wrong.",
        failedTurnText: text,
        turnNumber: currentTurn - 1,
        // Retry sends it as the last reply again while Wrap up stays pressed
        wrapUpTurn: null,
        messages,
      });
    } finally {
      patch({ isLoading: false });
    }
  };

  // After the last move (the sixth, or the one the user wrapped up on): a Random game asks for the guess first (the debrief response reveals
  // the strategy, so it is requested only once the player has answered or skipped).
  const finishGame = (finalMessages: Message[], macs: string[], token: string) => {
    if (asksGuess && guessRef.current === undefined) {
      patch({ awaitingGuess: { finalMessages, macs } });
      return;
    }
    requestDebrief(finalMessages, macs, token);
  };

  // Request debrief
  const requestDebrief = async (finalMessages: Message[], macs: string[], token: string | null = sessionToken) => {
    if (!token) return;
    patch({ isAnalyzing: true, debriefFailed: null });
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
          ...(planHasContent(prepPlan) ? { prepPlan } : {}),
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
      patch({ debriefFailed: failure });
    } finally {
      patch({ isAnalyzing: false });
    }
  };

  // Reveal the debrief and save the session (exactly once per game)
  const showDebrief = (data: DebriefData, finalMessages: Message[], seal: { token: string; macs: string[] }) => {
    const guess = readGuessResult(data.guess);
    // Only a scored guess is an outcome; an unscored one records nothing
    if (guess && !isUnscoredGuess(guess)) track("strategy_guessed", { correct: guess.correct });
    const landed = data.curveball ? CURVEBALLS.find((c) => c.id === data.curveball?.id) : undefined;
    patch({
      strategyGuess: guess,
      ...(landed && data.curveball ? { curveball: landed, curveballTurn: data.curveball.turn } : {}),
      showToast: false,
      debrief: data,
      screen: "debrief",
      replayError: null,
    });
    window.scrollTo({ top: 0 });
    track("debrief_viewed", {
      score_bucket: data.overallScore === null ? "none" : scoreBucket(data.overallScore),
      difficulty,
      mode,
    });
    if (replayOrigin) track("replay_completed", { mode, from_turn: replayOrigin.fromTurn });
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
    patch({ guessAnswered: true });
    if (awaitingGuess) {
      const pending = awaitingGuess;
      patch({ awaitingGuess: null });
      requestDebrief(pending.finalMessages, pending.macs);
    }
  };

  // Show a replay error on the review and bring it into view
  const showReplayError = (message: string) => {
    patch({ replayError: message });
    requestAnimationFrame(() => replayErrorRef.current?.scrollIntoView({ block: "center" }));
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
      showReplayError(REPLAY_TOO_OLD);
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
      showReplayError(REPLAY_UNAVAILABLE);
      return;
    }
    const revealed = mode === "personal" && STRATEGIES.some((s) => s.id === debrief.strategy) ? debrief.strategy ?? null : null;
    const origin = {
      // A replay of a replay names the same original game
      of: replayOrigin ? replayOrigin.of : savedSessionIdRef.current,
      fromTurn,
      beforeLine: messages[(fromTurn - 1) * 2].content,
      beforeLevels: levelsOf(debrief.scorecard.competencies),
      strategyId: revealed,
    };
    savedSessionIdRef.current = null;
    momentumHistoryRef.current = restored.momentumHistory;
    stanceReasonsRef.current = restored.stanceReasons;
    sessionSavedRef.current = false;
    guessRef.current = undefined;
    dispatch({
      type: "restore",
      conversation: {
        messages: restored.messages,
        replyMacs: restored.replyMacs,
        momentumHistory: restored.momentumHistory,
        stanceReasons: restored.stanceReasons,
        turnNumber: restored.turnNumber,
        // A curveball that landed before this turn stays; a later one lands again on its turn
        curveball: restored.curveball ? CURVEBALLS.find((c) => c.id === restored.curveball?.id) ?? null : null,
        curveballTurn: restored.curveball ? restored.curveball.turn : null,
        replayOrigin: origin,
        userInput: prefill ?? "",
        // A replay may wrap up again or go on to the last turn
        wrapUpTurn: null,
      },
      also: { showToast: false, meterPulse: false },
    });
    window.scrollTo({ top: 0 });
    track("replay_started", { mode, from_turn: fromTurn });
  };

  // Turn 1 of a game the user opened: the same setup as a new session (a new sealed session, so
  // a Random opponent and a Hard curveball are picked again), optionally with a line ready.
  const startOver = (prefill?: string) => {
    if (!scenario.trim()) return;
    // The plan is kept (and graded again), so a planned game starts over as a planned one
    const startMode = prepPlan ? "prep" : "skip";
    trackStart(startMode);
    patch({ showToast: false });
    startNegotiation();
    patch({ userInput: prefill ?? "" });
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
    updatePrefs(g.mode === mode ? { mode: g.mode } : { mode: g.mode, historyMode: null });
    updateSetup({
      mode: g.mode,
      scenario: preset ? preset.briefing : g.scenario,
      selectedPreset: preset ? preset.id : null,
      isCustomScenario: g.isCustom,
      strategyChoice: g.strategyChoice,
      difficulty: g.difficulty,
    });
    savedSessionIdRef.current = null;
    openSeqRef.current++;
    openPendingRef.current = false;
    momentumHistoryRef.current = g.momentumHistory;
    // The meter shows the last turn's reason again (an older snapshot has none)
    stanceReasonsRef.current = g.stanceReasons;
    sessionSavedRef.current = false;
    guessRef.current = undefined;
    dispatch({
      type: "restore",
      conversation: {
        messages: split.messages,
        replyMacs: split.macs,
        momentumHistory: g.momentumHistory,
        stanceReasons: g.stanceReasons,
        turnNumber: g.turnNumber,
        curveball: g.curveballId ? CURVEBALLS.find((c) => c.id === g.curveballId) ?? null : null,
        curveballTurn: g.curveballId ? g.curveballTurn : null,
        // A replay resumes as a replay: no guess, and its review is compared and saved as one
        replayOrigin: g.replay,
        userInput: "",
        wrapUpTurn: g.wrapUpTurn,
      },
      also: {
        sessionToken: g.sessionToken,
        sessionStartedAt: g.startedAt,
        opening: split.opening,
        openFailed: false,
        prepPlan: g.prepPlan,
      },
    });
    setResumable(null);
    // Every move was played (six, or up to the wrap-up) but no debrief came back: go straight to analysing
    if (g.turnNumber >= (g.wrapUpTurn ?? TOTAL_TURNS)) setPendingDebrief(true);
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
    patch({ showToast: false });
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

  // Drill navigation
  const startDrillPicker = () => {
    trackStart("drill");
    patch({ screen: "drill-picker" });
  };

  const startDrill = (type: DrillType, scenarioId?: string) => {
    track("drill_started", { type });
    setActiveDrillType(type);
    setActiveDrillScenarioId(scenarioId);
    patch({ screen: "drill-active" });
  };

  // Reset: setup choices (scenario, strategy, difficulty, Plan first) are kept; only game state resets
  const resetGame = () => {
    setConfirmNewGame(false);
    savedSessionIdRef.current = null;
    // An opening still on its way is dropped when it arrives
    openSeqRef.current++;
    const stopLoading = openPendingRef.current;
    openPendingRef.current = false;
    setActiveDrillType(null);
    sessionSavedRef.current = false;
    guessRef.current = undefined;
    dispatch({ type: "reset", stopLoading });
    clearInProgress();
    setResumable(null);
  };

  // Header "New game" / logo: confirm first if a negotiation is under way
  const requestNewGame = () => {
    if (screen === "negotiation" && turnNumber > 0) {
      setConfirmNewGame(true);
    } else {
      resetGame();
    }
  };

  const goTo = (next: Screen) => patch({ screen: next });

  // The other side's role on chat bubbles (display only, never sent)
  const counterpartRole = presetByBriefing(mode, scenario)?.counterpartRole ?? customCounterpartRole(mode);

  return {
    // Setup
    setup,
    isClient,
    activePack,
    updateSetup,
    togglePlanFirst,
    changeMode,
    selectPreset,
    selectCustom,
    clearScenario,
    handleScenarioChange,
    startFromSetup,
    startWithPlan,
    animateSetup,
    resumable,
    resumeGame,
    discardResume,
    // History summary and drills
    storageAvailable,
    sessionCount,
    lastGame,
    drillRec,
    activeDrillType,
    activeDrillScenarioId,
    startDrillPicker,
    startDrill,
    trackStart,
    replayFromHistory,
    // The game
    state,
    momentum: momentumOf(state),
    counterpartRole,
    awaitingOpening,
    setUserInput: (value: string) => patch({ userInput: value }),
    // "Wrap up" is offered on the turn about to be sent (Client conversations, turns 4 and 5)
    canWrapUpNext: canWrapUpOn(turnNumber + 1, mode),
    lastTurn: lastTurnOf(state),
    setWrapUpArmed: (armed: boolean) => patch({ wrapUpArmed: armed }),
    setBriefOpen: (open: boolean) => patch({ briefOpen: open }),
    sendTurn,
    openConversation,
    requestDebrief,
    answerGuess,
    startReplay,
    startOver,
    replayErrorRef,
    // Navigation
    goTo,
    resetGame,
    requestNewGame,
    confirmNewGame,
    cancelNewGame: () => setConfirmNewGame(false),
  };
}

export type GameController = ReturnType<typeof useGame>;
