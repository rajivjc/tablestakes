/**
 * Refresh-safe game: the negotiation in progress is mirrored to sessionStorage
 * (never localStorage) after every completed turn, so a reload can resume it.
 * Every access is wrapped in try/catch, and reads are validated; anything that
 * does not look exactly like a game in progress is discarded, including a snapshot
 * older than the server's 24-hour session window and any v1 snapshot. A v2 snapshot (from
 * before modes) is read as a Personal game with no pack.
 *
 * The snapshot holds the sealed session (the opaque token and one reply MAC per
 * completed turn) exactly as the server issued it. It never holds a Random game's
 * strategy or an unplayed curveball: the browser does not know them.
 */
import { STRATEGIES } from "./strategies";
import { DIFFICULTIES, type Difficulty } from "./difficulty";
import { CURVEBALLS } from "./curveballs";
import { TOTAL_TURNS } from "./config";
import { isMode, type Mode } from "./modes";
import { getPackById } from "./packs";

export const IN_PROGRESS_KEY = "tablestakes-inprogress";

export interface InProgressMessage {
  role: "user" | "assistant";
  content: string;
}

export interface InProgressPrepPlan {
  batna: string;
  walkAway: string;
  openingStrategy: string;
}

/** Matches the server's session lifetime: an older snapshot could not be continued. */
export const IN_PROGRESS_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const TOKEN_PATTERN = /^s1\.[A-Za-z0-9_-]{40,1000}$/;
const MAC_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface InProgressGame {
  v: 3;
  /** When the snapshot was written (ms since the epoch). */
  savedAt: number;
  mode: Mode;
  /** Client mode: the pack being played (the server knows its text from the id), else null. */
  packId: string | null;
  /** The scenario text as shown (a pack's briefing, or the text sent to the server). */
  scenario: string;
  isCustom: boolean;
  /** Personal: "random" or a strategy id. Client mode: always "random" (the server picks). */
  strategyChoice: string;
  difficulty: Difficulty;
  prepPlan: InProgressPrepPlan | null;
  /** Exactly the conversation already sent to the server. */
  messages: InProgressMessage[];
  momentumHistory: number[];
  /** Completed turns, 1..6. */
  turnNumber: number;
  /** The sealed session token from turn 1 (opaque to the browser). */
  sessionToken: string;
  /** One reply MAC per completed turn, in order. */
  replyMacs: string[];
  /** A curveball that has already landed (Hard), else null. */
  curveballId: string | null;
  curveballTurn: number | null;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Validate a snapshot. Only v3 is a valid InProgressGame; readInProgress also upgrades v2. */
export function isValidInProgress(v: unknown, now = Date.now()): v is InProgressGame {
  if (!isObj(v) || v.v !== 3) return false;
  if (!isMode(v.mode)) return false;
  if (v.packId !== null) {
    if (v.mode !== "client" || !getPackById(v.packId) || v.isCustom !== false) return false;
  }
  if (v.mode === "client" && v.strategyChoice !== "random") return false;
  return isValidBody(v, now);
}

/** v2 snapshots (before modes) are Personal games: upgrade them so a reload can still resume. */
export function upgradeInProgress(v: unknown): unknown {
  if (!isObj(v) || v.v !== 2) return v;
  if ("mode" in v || "packId" in v) return v;
  return { ...v, v: 3, mode: "personal", packId: null };
}

function isValidBody(v: Record<string, unknown>, now: number): boolean {
  if (typeof v.savedAt !== "number" || !Number.isFinite(v.savedAt)) return false;
  if (v.savedAt > now + 60_000 || now - v.savedAt > IN_PROGRESS_MAX_AGE_MS) return false;
  if (typeof v.scenario !== "string" || !v.scenario.trim()) return false;
  if (typeof v.isCustom !== "boolean") return false;

  if (typeof v.strategyChoice !== "string") return false;
  if (v.strategyChoice !== "random" && !STRATEGIES.some((s) => s.id === v.strategyChoice)) return false;
  if (!DIFFICULTIES.some((d) => d.id === v.difficulty)) return false;

  if (v.prepPlan !== null) {
    if (!isObj(v.prepPlan)) return false;
    const p = v.prepPlan;
    if (typeof p.batna !== "string" || typeof p.walkAway !== "string" || typeof p.openingStrategy !== "string") return false;
  }

  const t = v.turnNumber;
  if (typeof t !== "number" || !Number.isInteger(t) || t < 1 || t > TOTAL_TURNS) return false;

  if (!Array.isArray(v.messages) || v.messages.length !== t * 2) return false;
  for (let i = 0; i < v.messages.length; i++) {
    const m = v.messages[i];
    if (!isObj(m)) return false;
    if (m.role !== (i % 2 === 0 ? "user" : "assistant")) return false;
    if (typeof m.content !== "string" || !m.content.trim()) return false;
  }

  if (typeof v.sessionToken !== "string" || !TOKEN_PATTERN.test(v.sessionToken)) return false;
  if (!Array.isArray(v.replyMacs) || v.replyMacs.length !== t) return false;
  if (!v.replyMacs.every((m) => typeof m === "string" && MAC_PATTERN.test(m))) return false;

  if (!Array.isArray(v.momentumHistory) || v.momentumHistory.length !== t + 1) return false;
  if (!v.momentumHistory.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100)) return false;

  if (v.curveballId === null || v.curveballTurn === null) {
    if (v.curveballId !== null || v.curveballTurn !== null) return false;
  } else {
    if (typeof v.curveballId !== "string" || !CURVEBALLS.some((c) => c.id === v.curveballId)) return false;
    const ct = v.curveballTurn;
    // Only a curveball that has already landed is known to the browser
    if (typeof ct !== "number" || !Number.isInteger(ct) || ct < 1 || ct > t) return false;
  }
  return true;
}

export function saveInProgress(game: InProgressGame): void {
  try {
    sessionStorage.setItem(IN_PROGRESS_KEY, JSON.stringify(game));
  } catch {
    // storage unavailable or full: the game simply isn't refresh-safe
  }
}

/** Returns the saved game, or null. An invalid entry is removed. */
export function loadInProgress(): InProgressGame | null {
  try {
    const raw = sessionStorage.getItem(IN_PROGRESS_KEY);
    if (!raw) return null;
    const parsed: unknown = upgradeInProgress(JSON.parse(raw));
    if (isValidInProgress(parsed)) return parsed;
    sessionStorage.removeItem(IN_PROGRESS_KEY);
    return null;
  } catch {
    try {
      sessionStorage.removeItem(IN_PROGRESS_KEY);
    } catch {
      // ignore
    }
    return null;
  }
}

export function clearInProgress(): void {
  try {
    sessionStorage.removeItem(IN_PROGRESS_KEY);
  } catch {
    // ignore
  }
}
