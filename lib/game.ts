// The game's client-side data: setup presets, the debrief as the page uses it, and the session
// record saved after a review. Pure and client-safe (no React, no storage, no network); the hook
// in lib/useGame.ts calls these.
import { SCENARIOS, CUSTOM_COUNTERPART_ROLE } from "@/lib/scenarios";
import { CLIENT_PACKS, packBriefing, packCounterpartLabel, type ClientPack } from "@/lib/packs";
import type { Mode } from "@/lib/modes";
import { STRATEGIES } from "@/lib/strategies";
import type { Difficulty } from "@/lib/difficulty";
import { CURVEBALLS, type Curveball } from "@/lib/curveballs";
import { overallFromLevels } from "@/lib/rubric";
import { verifyScorecard, type Scorecard } from "@/lib/scorecard";
import { SESSION_SCHEMA_VERSION, type Annotation, type SessionResult } from "@/lib/storage";
import { guessSessionFields, readGuessResult } from "@/lib/guess";
import { wireMacs, type Opening } from "@/lib/opening";
import { TOTAL_TURNS } from "@/lib/config";
import type { ReplayOrigin } from "@/lib/replay";

export type Screen = "setup" | "prep" | "negotiation" | "debrief" | "history" | "drill-picker" | "drill-active";

export interface Message {
  role: "user" | "assistant";
  content: string;
}

/** The optional plan written on the prep screen before a conversation. */
export interface PrepPlan {
  batna: string;
  walkAway: string;
  openingStrategy: string;
}

/** One turn of a finished conversation as the review's timeline shows it. */
export interface TurnDetail {
  /** What the player said that turn. */
  user: string;
  /** The opponent's reply. */
  them: string;
  /** Momentum change over the turn (m[N] − m[N−1]), or null if unknown. */
  delta: number | null;
  /** The observer's short reason for this turn's reading; null or absent renders nothing. */
  reason?: string | null;
  /** True when the curveball landed on this turn. */
  curveball?: boolean;
}

/**
 * Why the debrief request failed: "failed" can be retried; "unavailable" (the AI service refused
 * our account) can be retried later; "expired" (a replay past 24 hours) cannot.
 */
export type DebriefFailure = "failed" | "unavailable" | "expired";

/** A scenario button on setup: a Personal preset or a client pack, in one shape. */
export interface SetupPreset {
  id: string;
  label: string;
  stake: string;
  /** The scenario text: shown on setup and pinned in the chat. */
  briefing: string;
  /** How the other side is named on chat bubbles (display only, never sent). */
  counterpartRole: string;
  pack?: ClientPack;
}

export const PERSONAL_PRESETS: SetupPreset[] = SCENARIOS.map((s) => ({
  id: s.id,
  label: s.label,
  stake: s.stake,
  briefing: s.briefing,
  counterpartRole: s.counterpartRole,
}));
export const CLIENT_PRESETS: SetupPreset[] = CLIENT_PACKS.map((p) => ({
  id: p.id,
  label: p.title,
  stake: p.stake,
  briefing: packBriefing(p),
  counterpartRole: packCounterpartLabel(p),
  pack: p,
}));
export const presetsFor = (mode: Mode): SetupPreset[] => (mode === "client" ? CLIENT_PRESETS : PERSONAL_PRESETS);
export const defaultPresetFor = (mode: Mode): SetupPreset =>
  mode === "client" ? CLIENT_PRESETS[0] : PERSONAL_PRESETS.find((s) => s.id === "salary") ?? PERSONAL_PRESETS[0];
/** The preset whose briefing is exactly this text, in this mode's list. */
export const presetByBriefing = (mode: Mode, text: string): SetupPreset | undefined =>
  presetsFor(mode).find((p) => p.briefing === text);
/** Name on the other side's bubbles for a custom scenario. */
export const customCounterpartRole = (mode: Mode) => (mode === "client" ? "Client" : CUSTOM_COUNTERPART_ROLE);
export const DEFAULT_PRESET = defaultPresetFor("client");

/** A plan with something in it is sent with the debrief and saved with the session. */
export const planHasContent = (plan: PrepPlan | null): plan is PrepPlan =>
  !!plan && !!(plan.batna.trim() || plan.walkAway.trim() || plan.openingStrategy.trim());

export interface PlanAdherenceData {
  score: number;
  assessment: string;
  stuckTo: string[];
  deviations: string[];
}

/** The debrief as the page uses it, after the scorecard has been re-checked on arrival. */
export interface DebriefData {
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
export function readDebrief(raw: unknown, finalMessages: Message[], mode: Mode, packId: string | null): DebriefData | null {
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

/** Everything a finished game's saved record is built from. */
export interface SessionRecordInput {
  /** The record's local id and save time (passed in so the builder stays pure). */
  id: string;
  timestamp: string;
  debrief: DebriefData;
  finalMessages: Message[];
  momentumHistory: number[];
  stanceReasons: (string | null)[];
  seal: { token: string; macs: string[] };
  mode: Mode;
  scenario: string;
  isCustomScenario: boolean;
  difficulty: Difficulty;
  prepPlan: PrepPlan | null;
  opening: Opening | null;
  replayOrigin: ReplayOrigin | null;
  sessionStartedAt: number | null;
  strategyChoice: string;
  activePack: ClientPack | null;
}

/**
 * The session saved to history after a review, or null when the other side cannot be named (an
 * unknown strategy in Personal, no client profile in Client conversations).
 */
export function buildSessionRecord(input: SessionRecordInput): SessionResult | null {
  const { debrief: debriefData, finalMessages, mode, scenario, isCustomScenario, prepPlan, opening, replayOrigin, sessionStartedAt } = input;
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
  if (!counterpart) return null;
  const playedCurveball = debriefData.curveball
    ? CURVEBALLS.find((c) => c.id === debriefData.curveball?.id)
    : undefined;

  const presetMatch = presetByBriefing(mode, scenario);
  const scenarioTitle = presetMatch ? presetMatch.label : "Custom Scenario";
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
      const reason = input.stanceReasons[turnIdx];
      turns.push({
        turnNumber: turnIdx + 1,
        userMessage: userMsg.content,
        aiResponse: aiMsg.content,
        momentum: input.momentumHistory[turnIdx + 1] ?? 50,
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
  const momentumValues = input.momentumHistory.slice(1);

  return {
    id: input.id,
    timestamp: input.timestamp,
    mode,
    ...(mode === "client" && debriefData.packId ? { packId: debriefData.packId } : {}),
    ...(mode === "client" && debriefData.packId && opening ? { opening: opening.content } : {}),
    scenario: {
      title: scenarioTitle,
      description: scenarioDesc,
      isCustom: isCustomScenario,
    },
    strategy: counterpart,
    difficulty: input.difficulty,
    ...(planHasContent(prepPlan) ? { prepPlan } : {}),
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
            token: input.seal.token,
            replyMacs: wireMacs(opening, input.seal.macs),
            startedAt: sessionStartedAt,
            strategyChoice: mode === "client" ? "random" : input.strategyChoice,
            ...(input.activePack ? {} : { scenario }),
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
}

/**
 * Debrief turn rows: You / Them / momentum delta from the game's own messages and momentum
 * history (index 0 is the 50 baseline, so turn N's delta is m[N] − m[N−1]).
 */
export function turnDetailsOf(
  messages: Message[],
  momentumHistory: number[],
  stanceReasons: (string | null)[],
  curveball: Curveball | null,
  curveballTurn: number | null
): TurnDetail[] {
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
}
