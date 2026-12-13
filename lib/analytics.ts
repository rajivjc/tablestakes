/**
 * First-party, anonymous analytics event layer.
 *
 * - Events and their props are a closed, typed set. Prop values are enums, small numbers or
 *   booleans only: never user-typed text, scenario text, AI text, IPs, ids or timestamps.
 * - Every call is also checked at runtime against SCHEMA, so an untyped or mistaken call
 *   cannot smuggle free text through. Events that fail the check are dropped.
 * - send() posts {e, p} to our own /api/events, which re-checks it against the same SCHEMA and
 *   adds one to a daily total for that (day, event, props) in Supabase. Nothing identifies the
 *   visitor: no cookie, no storage, no id, and the route does not store the IP.
 * - Browsers that send Global Privacy Control or Do Not Track send nothing.
 * - With ?debug_analytics=1 in the URL every event is also logged to console.debug.
 */

import { TOTAL_TURNS, WRAP_UP_FROM_TURN } from "./config";
import { FAIR_ANSWERS, type FairAnswer } from "./feedback";
import { gameSessions, type SessionResult } from "./storage";

export type ReferralSource = "direct" | "x" | "li" | "copy" | "hn" | "ph" | "reddit" | "native";
export type ScoreBucket = "0-19" | "20-39" | "40-59" | "60-79" | "80-100";
/** A debrief can have no overall score (too little evidence): "none". */
export type DebriefScoreBucket = ScoreBucket | "none";
export type AnalyticsDifficulty = "easy" | "medium" | "hard";
/** The practice mode (lib/modes.ts): client conversations or personal. */
export type AnalyticsMode = "client" | "personal";
export type AnalyticsDrillType =
  | "anchoring"
  | "countering"
  | "walking-away"
  | "reframing"
  | "discovery"
  | "listening"
  | "closing";
/** Which /api/negotiate request failed: a client pack's opening, a turn, the debrief or a drill. */
export type ApiKind = "open" | "turn" | "debrief" | "drill";
export type SharePlatform = "x" | "li" | "copy" | "native" | "download";
/** How many games this browser has saved when a game or drill starts, as a band (never a count). */
export type HistoryBand = "none" | "1-4" | "5+";

type Empty = Record<string, never>;

export interface EventProps {
  landing_view: { src: ReferralSource };
  /** preset: a Personal preset; pack: a client pack; custom: written by the user. */
  scenario_selected: { kind: "preset" | "pack" | "custom" };
  /**
   * A game (with or without a plan) or the drills started. history is this browser's saved
   * games at that moment, as a band (`historyBand`): replays and drills are not counted.
   */
  start: { mode: "prep" | "skip" | "drill"; history: HistoryBand };
  /** n is the turn number, 1–6 */
  turn_sent: { n: number };
  debrief_viewed: { score_bucket: DebriefScoreBucket; difficulty: AnalyticsDifficulty; mode: AnalyticsMode };
  debrief_failed: Empty;
  share_clicked: { platform: SharePlatform };
  history_opened: Empty;
  history_exported: Empty;
  drill_started: { type: AnalyticsDrillType };
  drill_completed: { type: AnalyticsDrillType; score_bucket: ScoreBucket };
  rate_limited: Empty;
  api_error: { kind: ApiKind };
  strategy_guessed: { correct: boolean };
  /** The paid-pass interest test on the debrief: card seen, button pressed. */
  pass_offer_viewed: Empty;
  pass_offer_clicked: Empty;
  /** Replay from a turn of a finished game: started (from the review) and its review shown. */
  replay_started: { mode: AnalyticsMode; from_turn: number };
  replay_completed: { mode: AnalyticsMode; from_turn: number };
  /** The voice input mic was pressed to start listening. Carries nothing: no text, no field. */
  voice_used: Empty;
  /**
   * A Client conversation the user wrapped up: n is the turn it ended on, 4 or 5 (a game that
   * runs to turn 6 sends nothing). Sent once the client's last reply is in.
   */
  wrapped_up: { n: number };
  /** The review's optional "Was this feedback fair?" answer, once per review, and the mode. */
  feedback_fair: { answer: FairAnswer; mode: AnalyticsMode };
}

export type EventName = keyof EventProps;

// ── Runtime schema ──

type Check = (value: unknown) => boolean;

const oneOf =
  (...allowed: readonly string[]): Check =>
  (value) =>
    typeof value === "string" && allowed.includes(value);
const intIn =
  (min: number, max: number): Check =>
  (value) =>
    typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
const bool: Check = (value) => typeof value === "boolean";

const REFERRAL_SOURCES: readonly ReferralSource[] = ["direct", "x", "li", "copy", "hn", "ph", "reddit", "native"];
const SCORE_BUCKETS: readonly ScoreBucket[] = ["0-19", "20-39", "40-59", "60-79", "80-100"];
const DIFFICULTIES: readonly AnalyticsDifficulty[] = ["easy", "medium", "hard"];
const MODES: readonly AnalyticsMode[] = ["client", "personal"];
export const HISTORY_BANDS: readonly HistoryBand[] = ["none", "1-4", "5+"];
const DRILL_TYPES: readonly AnalyticsDrillType[] = [
  "anchoring",
  "countering",
  "walking-away",
  "reframing",
  "discovery",
  "listening",
  "closing",
];

const SCHEMA: { [E in EventName]: { [K in keyof EventProps[E]]-?: Check } } = {
  landing_view: { src: oneOf(...REFERRAL_SOURCES) },
  scenario_selected: { kind: oneOf("preset", "pack", "custom") },
  start: { mode: oneOf("prep", "skip", "drill"), history: oneOf(...HISTORY_BANDS) },
  turn_sent: { n: intIn(1, TOTAL_TURNS) },
  debrief_viewed: { score_bucket: oneOf(...SCORE_BUCKETS, "none"), difficulty: oneOf(...DIFFICULTIES), mode: oneOf(...MODES) },
  debrief_failed: {},
  share_clicked: { platform: oneOf("x", "li", "copy", "native", "download") },
  history_opened: {},
  history_exported: {},
  drill_started: { type: oneOf(...DRILL_TYPES) },
  drill_completed: { type: oneOf(...DRILL_TYPES), score_bucket: oneOf(...SCORE_BUCKETS) },
  rate_limited: {},
  api_error: { kind: oneOf("open", "turn", "debrief", "drill") },
  strategy_guessed: { correct: bool },
  pass_offer_viewed: {},
  pass_offer_clicked: {},
  replay_started: { mode: oneOf(...MODES), from_turn: intIn(1, TOTAL_TURNS) },
  replay_completed: { mode: oneOf(...MODES), from_turn: intIn(1, TOTAL_TURNS) },
  voice_used: {},
  wrapped_up: { n: intIn(WRAP_UP_FROM_TURN, TOTAL_TURNS - 1) },
  feedback_fair: { answer: oneOf(...FAIR_ANSWERS.map((a) => a.id)), mode: oneOf(...MODES) },
};

/** True when props has exactly the schema's keys and every value passes its check. */
export function isValidEvent(event: string, props: unknown): boolean {
  if (!Object.prototype.hasOwnProperty.call(SCHEMA, event)) return false;
  if (typeof props !== "object" || props === null || Array.isArray(props)) return false;
  const checks = SCHEMA[event as EventName] as Record<string, Check>;
  const keys = Object.keys(props);
  const expected = Object.keys(checks);
  if (keys.length !== expected.length) return false;
  return expected.every(
    (key) => Object.prototype.hasOwnProperty.call(props, key) && checks[key]((props as Record<string, unknown>)[key])
  );
}

// ── Helpers ──

/** Bucket a 0–100 score. Out-of-range or non-numeric scores are clamped into the end buckets. */
export function scoreBucket(score: number): ScoreBucket {
  const s = Number.isFinite(score) ? score : 0;
  if (s < 20) return "0-19";
  if (s < 40) return "20-39";
  if (s < 60) return "40-59";
  if (s < 80) return "60-79";
  return "80-100";
}

/**
 * The returning-user band for `start`: this browser's saved games, replays left out (a replay
 * is practice on a game already counted). 0 is "none", 1 to 4 "1-4", 5 or more "5+". Takes the
 * sessions already read (lib/storage.ts `getSessions`); reads no storage itself.
 */
export function historyBand(sessions: readonly Pick<SessionResult, "replayFromTurn">[]): HistoryBand {
  const games = Array.isArray(sessions) ? gameSessions(sessions).length : 0;
  if (games >= 5) return "5+";
  if (games >= 1) return "1-4";
  return "none";
}

/** Map a ?ref= value to an allowlisted source; anything else is "direct". */
export function referralSource(search: string): ReferralSource {
  let ref: string | null = null;
  try {
    ref = new URLSearchParams(search).get("ref");
  } catch {
    return "direct";
  }
  return ref && (REFERRAL_SOURCES as readonly string[]).includes(ref) ? (ref as ReferralSource) : "direct";
}

function currentSearch(): string {
  return typeof window === "undefined" ? "" : window.location.search;
}

function debugEnabled(): boolean {
  try {
    return new URLSearchParams(currentSearch()).get("debug_analytics") === "1";
  } catch {
    return false;
  }
}

export const EVENTS_ENDPOINT = "/api/events";

/** Global Privacy Control or Do Not Track: the visitor asked not to be counted. */
type PrivacySignals = { globalPrivacyControl?: boolean; doNotTrack?: string | null };

export function optedOut(nav: PrivacySignals | undefined): boolean {
  if (!nav) return true;
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1";
}

/**
 * The only network call. The data that reaches it has passed SCHEMA; the body is the event
 * name and its enum props and nothing else. Failures are ignored.
 */
function send<E extends EventName>(event: E, props: EventProps[E]): void {
  if (typeof window === "undefined" || typeof fetch !== "function") return;
  if (optedOut(typeof navigator === "undefined" ? undefined : (navigator as PrivacySignals))) return;
  void fetch(EVENTS_ENDPOINT, {
    method: "POST",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ e: event, p: props }),
  }).catch(() => {});
}

/** Stable key for a props object: keys sorted, so equal props always count in the same row. */
export function propsKey(props: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(props).sort()) sorted[key] = props[key];
  return JSON.stringify(sorted);
}

// ── Public API ──

export function track<E extends EventName>(event: E, props: EventProps[E]): void {
  try {
    if (!isValidEvent(event, props)) {
      if (debugEnabled()) console.debug(`[analytics] dropped invalid event ${String(event)}`);
      return;
    }
    if (debugEnabled()) console.debug(`[analytics] ${event} ${JSON.stringify(props)}`);
    send(event, props);
  } catch {
    // Analytics must never break the app
  }
}

let landingTracked = false;

/** landing_view, at most once per page load (safe under React StrictMode double effects). */
export function trackLandingView(): void {
  if (landingTracked) return;
  landingTracked = true;
  track("landing_view", { src: referralSource(currentSearch()) });
}

/** A failed /api/negotiate response: 429 is rate_limited, anything else api_error. */
export function trackApiFailure(kind: ApiKind, status: number): void {
  if (status === 429) track("rate_limited", {});
  else track("api_error", { kind });
}

/** Test hook: lets unit tests check the once-per-load guard. */
export function resetAnalyticsForTests(): void {
  landingTracked = false;
}
