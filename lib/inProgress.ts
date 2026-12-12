/**
 * Refresh-safe game: the negotiation in progress is mirrored to sessionStorage
 * (never localStorage) after every completed turn, so a reload can resume it.
 * Every access is wrapped in try/catch, and reads are validated; anything that
 * does not look exactly like a game in progress is discarded.
 */
import { STRATEGIES } from "./strategies";
import { DIFFICULTIES, type Difficulty } from "./difficulty";
import { CURVEBALLS } from "./curveballs";
import { TOTAL_TURNS } from "./config";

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

export interface InProgressGame {
  v: 1;
  scenario: string;
  isCustom: boolean;
  /** What the player picked on setup: "random" or a strategy id. */
  strategyChoice: string;
  /** The strategy actually being played. */
  strategyId: string;
  difficulty: Difficulty;
  prepPlan: InProgressPrepPlan | null;
  /** Exactly the conversation already sent to the server. */
  messages: InProgressMessage[];
  momentumHistory: number[];
  /** Completed turns, 1..6. */
  turnNumber: number;
  curveballId: string | null;
  curveballTurn: number | null;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function isValidInProgress(v: unknown): v is InProgressGame {
  if (!isObj(v) || v.v !== 1) return false;
  if (typeof v.scenario !== "string" || !v.scenario.trim()) return false;
  if (typeof v.isCustom !== "boolean") return false;

  if (typeof v.strategyId !== "string" || !STRATEGIES.some((s) => s.id === v.strategyId)) return false;
  if (typeof v.strategyChoice !== "string") return false;
  if (v.strategyChoice !== "random" && v.strategyChoice !== v.strategyId) return false;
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

  if (!Array.isArray(v.momentumHistory) || v.momentumHistory.length !== t + 1) return false;
  if (!v.momentumHistory.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100)) return false;

  if (v.curveballId === null || v.curveballTurn === null) {
    if (v.curveballId !== null || v.curveballTurn !== null) return false;
  } else {
    if (typeof v.curveballId !== "string" || !CURVEBALLS.some((c) => c.id === v.curveballId)) return false;
    const ct = v.curveballTurn;
    if (typeof ct !== "number" || !Number.isInteger(ct) || ct < 1 || ct > TOTAL_TURNS) return false;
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
    const parsed: unknown = JSON.parse(raw);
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
