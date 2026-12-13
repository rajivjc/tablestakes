/**
 * Refresh-safe game: the negotiation in progress is mirrored to sessionStorage
 * (never localStorage) after every completed turn, so a reload can resume it.
 * Every access is wrapped in try/catch, and reads are validated; anything that
 * does not look exactly like a game in progress is discarded, including a snapshot
 * older than the server's 24-hour session window and any v1 snapshot. A v2 snapshot (from
 * before modes) is read as a Personal game with no pack; v2 and v3 snapshots (from before
 * stance reasons were kept) read with no reasons. v2 to v4 snapshots are from before a pack's
 * client opened the conversation: they read as not opened, except a v4 client-pack game, which
 * is discarded (the server no longer continues a pack session without its opening).
 *
 * v5: a client pack's game is opened. Its messages start with the client's opening line and
 * its MACs with the opening's (turn 0), exactly as sent to the server, and it is saved as soon
 * as the opening arrives (0 completed turns), so a reload before the first reply resumes it.
 *
 * v6: when the browser received the session token (`startedAt`, so a replay can tell whether
 * the session is still under 24 hours old), and the replay being played, if any (`replay`:
 * where it came from, for its comparison, and the strategy already revealed). v2 to v5 read with
 * no start time and no replay.
 *
 * v7: the turn the user wrapped up on (`wrapUpTurn`, Client conversations only): that turn's
 * reply was the client's last, so a reload after it goes straight to the review. v2 to v6 read
 * as not wrapped up (null).
 *
 * The snapshot holds the sealed session (the opaque token and one reply MAC per
 * completed turn) exactly as the server issued it. It never holds a Random game's
 * strategy or an unplayed curveball: the browser does not know them.
 */
import { STRATEGIES } from "./strategies";
import { DIFFICULTIES, type Difficulty } from "./difficulty";
import { CURVEBALLS } from "./curveballs";
import { TOTAL_TURNS, canWrapUpOn } from "./config";
import { isMode, type Mode } from "./modes";
import { getPackById } from "./packs";
import { cleanStanceReason } from "./momentum";
import { sanitizeReplayOrigin, type ReplayOrigin } from "./replay";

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

/** The shape of a sealed session token (opaque to the browser). Also checked on saved sessions. */
export const TOKEN_PATTERN = /^s1\.[A-Za-z0-9_-]{40,1000}$/;
/** The shape of one reply MAC. */
export const MAC_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** The snapshot version written now. */
export const IN_PROGRESS_VERSION = 7;

export interface InProgressGame {
  v: 7;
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
  /**
   * True for a client pack's game: the client opened the conversation, so `messages` and
   * `replyMacs` start with the opening line and its MAC. False for every other game.
   */
  opened: boolean;
  /** Exactly the conversation already sent to the server (the opening first, when opened). */
  messages: InProgressMessage[];
  momentumHistory: number[];
  /**
   * The observer's short reason for each completed turn's reading, in order (null where it gave
   * none), cleaned with cleanStanceReason. One per completed turn.
   */
  stanceReasons: (string | null)[];
  /** Completed turns, 1..6 (0..6 in an opened game; at most `wrapUpTurn` when wrapped up). */
  turnNumber: number;
  /** The sealed session token from turn 1, or from the opening (opaque to the browser). */
  sessionToken: string;
  /** One reply MAC per completed turn, in order, after the opening's when opened. */
  replyMacs: string[];
  /** A curveball that has already landed (Hard), else null. */
  curveballId: string | null;
  curveballTurn: number | null;
  /**
   * When the browser received the session token (ms since the epoch), or null when unknown (a
   * snapshot from before v6). A snapshot whose session is over 24 hours old is discarded.
   */
  startedAt: number | null;
  /** A replay in progress: where it came from (lib/replay.ts). Null for a game. */
  replay: ReplayOrigin | null;
  /**
   * Client conversations: the turn the user wrapped up on (4 or 5), saved once its reply is in,
   * so it equals `turnNumber`; the game then only waits for its review. Null otherwise.
   */
  wrapUpTurn: number | null;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Validate a snapshot. Only v7 is a valid InProgressGame; loadInProgress also upgrades v2 to v6. */
export function isValidInProgress(v: unknown, now = Date.now()): v is InProgressGame {
  if (!isObj(v) || v.v !== IN_PROGRESS_VERSION) return false;
  if (!isMode(v.mode)) return false;
  if (v.packId !== null) {
    if (v.mode !== "client" || !getPackById(v.packId) || v.isCustom !== false) return false;
  }
  // A pack's game is always opened by the client; no other game is
  if (v.opened !== (v.packId !== null)) return false;
  if (v.mode === "client" && v.strategyChoice !== "random") return false;
  return isValidBody(v, now);
}

/**
 * Older snapshots, upgraded so a reload can still resume them: v2 (before modes) is a Personal
 * game with no pack, v2 and v3 (before stance reasons were kept) have no reasons, v2 to v4
 * (before the client opened a pack's conversation) are not opened, v2 to v5 have no start time
 * and no replay, and v2 to v6 are not wrapped up. A v4 client-pack game is left
 * as it is, which fails validation and is discarded: its session has no opening, so the server
 * would refuse its next turn. A snapshot's reasons are cleaned again; a reasons list that does
 * not match the turns reads as no reasons rather than discarding the game.
 */
export function upgradeInProgress(v: unknown): unknown {
  if (!isObj(v)) return v;
  let game = v;
  if (game.v === 2) {
    if ("mode" in game || "packId" in game) return v;
    game = { ...game, v: 3, mode: "personal", packId: null };
  }
  if (game.v === 3) {
    if ("stanceReasons" in game) return v;
    game = { ...game, v: 4, stanceReasons: [] };
  }
  if (game.v === 4) {
    if ("opened" in game || game.packId !== null) return v;
    game = { ...game, v: 5, opened: false };
  }
  if (game.v === 5) {
    if ("startedAt" in game || "replay" in game) return v;
    game = { ...game, v: 6, startedAt: null, replay: null };
  }
  if (game.v === 6) {
    if ("wrapUpTurn" in game) return v;
    game = { ...game, v: IN_PROGRESS_VERSION, wrapUpTurn: null };
  }
  if (game.v !== IN_PROGRESS_VERSION) return game;
  const turns = typeof game.turnNumber === "number" && Number.isInteger(game.turnNumber) && game.turnNumber > 0 ? game.turnNumber : 0;
  const raw = Array.isArray(game.stanceReasons) && game.stanceReasons.length === turns ? game.stanceReasons : [];
  // A replay is rebuilt from known fields only; anything malformed fails validation (false)
  const replay =
    game.replay === null || !isMode(game.mode) || typeof game.opened !== "boolean"
      ? game.replay
      : sanitizeReplayOrigin(game.replay, game.mode, game.opened) ?? false;
  return { ...game, stanceReasons: Array.from({ length: turns }, (_, i) => cleanStanceReason(raw[i])), replay };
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

  // An opened game is saved from its opening on (0 turns); any other game after its first turn
  const opening = v.opened === true ? 1 : 0;
  const t = v.turnNumber;
  if (typeof t !== "number" || !Number.isInteger(t) || t < 1 - opening || t > TOTAL_TURNS) return false;

  if (!Array.isArray(v.messages) || v.messages.length !== t * 2 + opening) return false;
  for (let i = 0; i < v.messages.length; i++) {
    const m = v.messages[i];
    if (!isObj(m)) return false;
    if (m.role !== ((i + opening) % 2 === 0 ? "user" : "assistant")) return false;
    if (typeof m.content !== "string" || !m.content.trim()) return false;
  }

  if (typeof v.sessionToken !== "string" || !TOKEN_PATTERN.test(v.sessionToken)) return false;
  if (!Array.isArray(v.replyMacs) || v.replyMacs.length !== t + opening) return false;
  if (!v.replyMacs.every((m) => typeof m === "string" && MAC_PATTERN.test(m))) return false;

  if (!Array.isArray(v.stanceReasons) || v.stanceReasons.length !== t) return false;
  if (!v.stanceReasons.every((r) => r === null || (typeof r === "string" && r !== ""))) return false;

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

  // The session's start, when known: not in the future, and under the server's 24 hours
  if (v.startedAt !== null) {
    const at = v.startedAt;
    if (typeof at !== "number" || !Number.isFinite(at)) return false;
    if (at > now + 60_000 || now - at > IN_PROGRESS_MAX_AGE_MS) return false;
  }
  // A replay has at least the turns before the one it replays
  if (v.replay !== null) {
    if (!isMode(v.mode) || typeof v.opened !== "boolean") return false;
    const replay = sanitizeReplayOrigin(v.replay, v.mode, v.opened);
    if (!replay || t < replay.fromTurn - 1) return false;
    if (isObj(v.replay) && v.replay.strategyId === undefined) return false;
  }
  // A wrapped-up game is saved once the wrap-up turn's reply is in: a Client conversation at
  // that turn (4 or 5)
  if (v.wrapUpTurn !== null) {
    if (!isMode(v.mode) || typeof v.wrapUpTurn !== "number" || !canWrapUpOn(v.wrapUpTurn, v.mode) || v.wrapUpTurn !== t) return false;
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
