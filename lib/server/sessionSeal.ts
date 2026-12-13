/**
 * Server-only: sealed negotiation sessions. The server, not the browser, owns what is scored.
 *
 * Turn 1 picks the strategy (when the player chose Random, or wrote a custom client scenario),
 * or, for a client pack, the "open" request binds the pack, and on Hard the curveball and its
 * turn, then hands the browser an opaque session token: the session's claims encrypted
 * with AES-256-GCM, so the browser can neither read the hidden strategy or curveball nor
 * change them (any edit fails the GCM tag). Every opponent reply is returned with a reply
 * MAC, an HMAC over the session id, the turn number, that turn's user message and the reply.
 * A pack session is opened by the client: the server picks one of the pack's fixed opening
 * lines, seals its index in the token, and MACs the line as turn 0 (with an empty user message);
 * the token records that the session was opened. Every later request
 * sends the token and one MAC per completed turn (and the opening); a forged, swapped or
 * edited turn, a MAC from another session, a changed scenario or a token older than 24 hours
 * is rejected before any model call.
 *
 * Keys, in order: SESSION_SIGNING_KEY (32+ characters); else a key derived from
 * SUPABASE_SECRET_KEY with HMAC-SHA256 and a fixed label; else, outside production only, a
 * random per-process key. In production with neither, no session can be opened or verified
 * (the route answers 503: fail closed).
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { DIFFICULTIES, type Difficulty } from "@/lib/difficulty";
import { STRATEGIES } from "@/lib/strategies";
import { CURVEBALLS } from "@/lib/curveballs";
import { TOTAL_TURNS } from "@/lib/config";
import { isMode, type Mode } from "@/lib/modes";
import { getPackById } from "@/lib/packs";
import { OPENINGS_PER_PACK, isOpeningIndex } from "@/lib/server/packs";

/** Label for the key derived from SUPABASE_SECRET_KEY; also the token's associated data. */
export const SESSION_KEY_LABEL = "tablestakes-session-v1";
/** Shortest SESSION_SIGNING_KEY accepted. A shorter one is a misconfiguration: fail closed. */
export const MIN_SIGNING_KEY_LENGTH = 32;
/** A session token is accepted for this long after it is issued (turn 1, or a pack's opening). */
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
/** Clock skew tolerated on a token's issue time (multiple instances). */
const FUTURE_SKEW_MS = 5 * 60 * 1000;
/** Tokens are short (well under 1KB); anything longer is not ours. */
const MAX_TOKEN_LENGTH = 1024;
const TOKEN_PREFIX = "s1.";
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** The turn on which a Hard game's curveball lands: 3 or 4. */
export const CURVEBALL_TURNS = [3, 4] as const;
/**
 * A 32-byte MAC in canonical unpadded base64url. The 43rd character carries 4 data bits
 * and 2 padding bits, which must be zero; Node's decoder ignores them, so without this
 * check four different strings would decode to the same MAC. Only the canonical one is
 * accepted, so a MAC string identifies one MAC (safe to compare or store as text).
 */
const MAC_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

/** What the token carries. Only the server can read it. */
export interface SessionClaims {
  v: 1;
  /** Random session id (128 bits, base64url). Binds every reply MAC to this session. */
  sid: string;
  /**
   * "personal" or "client". Absent in tokens issued before modes existed, which read as
   * personal (such a token is at most 24 hours old).
   */
  mode?: Mode;
  /** The opponent strategy. Absent in a client-pack session, whose client is the pack's. */
  strategyId?: string;
  /** Client conversations: the pack whose client brief plays the other side. */
  packId?: string;
  /**
   * True on every pack session: the client spoke first, with the pack's opening line at the
   * sealed `openingIndex`, MAC'd as turn 0. Absent on every other session. A pack token without it (issued before openings)
   * no longer opens.
   */
  opened?: true;
  /**
   * Pack sessions: which of the pack's opening lines the client opened with (0 to
   * OPENINGS_PER_PACK - 1), picked by the server. Absent on every other session, and on pack
   * tokens issued before packs had several openings, which read as 0 (`sessionOpeningIndex`).
   */
  openingIndex?: number;
  /**
   * True when the server picked who the other side is (Random strategy, a custom client
   * scenario, or a pack's hidden profile): it is revealed only in the debrief.
   */
  hidden: boolean;
  difficulty: Difficulty;
  /** SHA-256 of the scenario text (or of the pack id), so the scenario cannot change mid-session. */
  scenarioRef: string;
  curveballId?: string;
  curveballTurn?: number;
  /** Issue time, milliseconds since the epoch. */
  iat: number;
}

interface SealKeys {
  enc: Buffer;
  mac: Buffer;
}

// The development key lives on globalThis so it survives dev-server module reloads and a
// game in progress keeps verifying locally.
const devKeyHolder = globalThis as typeof globalThis & { __tablestakesEphemeralSessionKey?: Buffer };

let warnedShortKey = false;

function masterKey(): Buffer | null {
  const explicit = process.env.SESSION_SIGNING_KEY;
  if (explicit) {
    if (explicit.length >= MIN_SIGNING_KEY_LENGTH) return Buffer.from(explicit, "utf8");
    if (!warnedShortKey) {
      warnedShortKey = true;
      console.error(`Session seal: SESSION_SIGNING_KEY is shorter than ${MIN_SIGNING_KEY_LENGTH} characters; sessions are refused`);
    }
    return null;
  }
  const supabaseSecret = process.env.SUPABASE_SECRET_KEY;
  if (supabaseSecret) return createHmac("sha256", supabaseSecret).update(SESSION_KEY_LABEL).digest();
  if (process.env.NODE_ENV !== "production") {
    devKeyHolder.__tablestakesEphemeralSessionKey ??= randomBytes(32);
    return devKeyHolder.__tablestakesEphemeralSessionKey;
  }
  return null;
}

/** The encryption and MAC keys (separate subkeys of one master key), or null when unconfigured. */
function sealKeys(): SealKeys | null {
  const master = masterKey();
  if (!master) return null;
  return {
    enc: createHmac("sha256", master).update("seal-encryption:v1").digest(),
    mac: createHmac("sha256", master).update("reply-mac:v1").digest(),
  };
}

/** False in production with no usable key: the route refuses sessions instead of guessing. */
export function sessionsAvailable(): boolean {
  return sealKeys() !== null;
}

/** The scenario binding stored in the token. */
export function scenarioRef(scenario: string): string {
  return createHash("sha256").update(scenario, "utf8").digest("base64url");
}

/** What turn 1 asked for: the mode and, per mode, a strategy choice or a pack. */
export interface SessionStart {
  mode: Mode;
  /** Personal mode: "random" or a strategy id. Must be absent in client mode. */
  strategyChoice?: unknown;
  /** Client mode: a pack id, or absent for a custom scenario. Must be absent in personal mode. */
  packId?: unknown;
}

/** The scenario binding for a pack session: the pack id, not the text (the server owns it). */
export function packScenarioRef(packId: string): string {
  return scenarioRef(`pack:${packId}`);
}

/**
 * Claims for a new session; null when the start is not valid for its mode.
 *
 * - Personal: `strategyChoice` is "random" (the server picks, hidden) or a strategy id (visible).
 * - Client, with a pack: the pack's hidden client plays the other side (revealed in the debrief),
 *   and the session is opened with one of the pack's opening lines, picked here at random (the
 *   line is turn 0; its index is sealed).
 * - Client, custom scenario: the server picks a strategy, hidden, revealed as a client profile.
 *
 * Hard picks a curveball and its turn here, in every mode. `scenario` is the scenario text for
 * a text session; a pack session binds the pack id instead.
 */
export function newSessionClaims(
  start: SessionStart,
  difficulty: Difficulty,
  scenario: string,
  now = Date.now()
): SessionClaims | null {
  let strategyId: string | undefined;
  let packId: string | undefined;
  let hidden: boolean;
  if (start.mode === "personal") {
    if (start.packId !== undefined) return null;
    if (start.strategyChoice === "random") {
      strategyId = STRATEGIES[randomInt(STRATEGIES.length)].id;
      hidden = true;
    } else if (typeof start.strategyChoice === "string" && STRATEGIES.some((s) => s.id === start.strategyChoice)) {
      strategyId = start.strategyChoice;
      hidden = false;
    } else {
      return null;
    }
  } else if (start.mode === "client") {
    if (start.strategyChoice !== undefined) return null;
    if (start.packId !== undefined) {
      const pack = getPackById(start.packId);
      if (!pack) return null;
      packId = pack.id;
    } else {
      strategyId = STRATEGIES[randomInt(STRATEGIES.length)].id;
    }
    hidden = true;
  } else {
    return null;
  }
  const claims: SessionClaims = {
    v: 1,
    sid: randomBytes(16).toString("base64url"),
    mode: start.mode,
    ...(strategyId ? { strategyId } : {}),
    ...(packId ? { packId, opened: true as const, openingIndex: randomInt(OPENINGS_PER_PACK) } : {}),
    hidden,
    difficulty,
    scenarioRef: packId ? packScenarioRef(packId) : scenarioRef(scenario),
    iat: now,
  };
  if (difficulty === "hard") {
    claims.curveballId = CURVEBALLS[randomInt(CURVEBALLS.length)].id;
    claims.curveballTurn = CURVEBALL_TURNS[randomInt(CURVEBALL_TURNS.length)];
  }
  return claims;
}

/** The session's mode: tokens from before modes read as personal. */
export function sessionMode(claims: SessionClaims): Mode {
  return claims.mode ?? "personal";
}

/** A pack session's opening line index: tokens from before several openings read as 0. */
export function sessionOpeningIndex(claims: SessionClaims): number {
  return claims.openingIndex ?? 0;
}

/** Encrypt the claims into an opaque token. Null when no key is configured. */
export function sealSession(claims: SessionClaims): string | null {
  const keys = sealKeys();
  if (!keys) return null;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keys.enc, iv);
  cipher.setAAD(Buffer.from(SESSION_KEY_LABEL, "utf8"));
  const body = Buffer.concat([cipher.update(JSON.stringify(claims), "utf8"), cipher.final()]);
  return TOKEN_PREFIX + Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url");
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function isClaims(v: unknown): v is SessionClaims {
  if (!isObj(v) || v.v !== 1) return false;
  if (typeof v.sid !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(v.sid)) return false;
  if (v.mode !== undefined && !isMode(v.mode)) return false;
  if (v.packId !== undefined) {
    // A pack session: client mode, the pack's client, no strategy
    if (v.mode !== "client" || typeof v.packId !== "string" || !getPackById(v.packId)) return false;
    if (v.strategyId !== undefined || v.hidden !== true || v.opened !== true) return false;
    if (v.openingIndex !== undefined && !isOpeningIndex(v.openingIndex)) return false;
  } else if (v.openingIndex !== undefined) {
    // Only a pack session has an opening line
    return false;
  } else if (typeof v.strategyId !== "string" || !STRATEGIES.some((s) => s.id === v.strategyId)) {
    return false;
  } else if (v.opened !== undefined) {
    // Only a pack's client opens the conversation
    return false;
  }
  if (typeof v.hidden !== "boolean") return false;
  if (v.mode === "client" && v.hidden !== true) return false;
  if (!DIFFICULTIES.some((d) => d.id === v.difficulty)) return false;
  if (typeof v.scenarioRef !== "string" || !v.scenarioRef) return false;
  if (typeof v.iat !== "number" || !Number.isFinite(v.iat)) return false;
  if (v.curveballId === undefined && v.curveballTurn === undefined) return true;
  if (typeof v.curveballId !== "string" || !CURVEBALLS.some((c) => c.id === v.curveballId)) return false;
  const t = v.curveballTurn;
  return typeof t === "number" && Number.isInteger(t) && t >= 1 && t <= TOTAL_TURNS;
}

export type OpenResult =
  | { ok: true; claims: SessionClaims }
  | { ok: false; reason: "unavailable" | "invalid" | "expired" };

/** Decrypt and check a token: authentic, well formed, and issued within the last 24 hours. */
export function openSession(token: unknown, now = Date.now()): OpenResult {
  const keys = sealKeys();
  if (!keys) return { ok: false, reason: "unavailable" };
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH || !token.startsWith(TOKEN_PREFIX)) {
    return { ok: false, reason: "invalid" };
  }
  const encoded = token.slice(TOKEN_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return { ok: false, reason: "invalid" };
  const raw = Buffer.from(encoded, "base64url");
  if (raw.length <= IV_BYTES + TAG_BYTES) return { ok: false, reason: "invalid" };
  let claims: unknown;
  try {
    const decipher = createDecipheriv("aes-256-gcm", keys.enc, raw.subarray(0, IV_BYTES));
    decipher.setAAD(Buffer.from(SESSION_KEY_LABEL, "utf8"));
    decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
    const plain = Buffer.concat([decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)), decipher.final()]);
    claims = JSON.parse(plain.toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (!isClaims(claims)) return { ok: false, reason: "invalid" };
  if (claims.iat > now + FUTURE_SKEW_MS || now - claims.iat > SESSION_TTL_MS) return { ok: false, reason: "expired" };
  return { ok: true, claims };
}

function macBytes(keys: SealKeys, sid: string, turn: number, userMessage: string, reply: string): Buffer {
  return createHmac("sha256", keys.mac).update(JSON.stringify(["reply", sid, turn, userMessage, reply])).digest();
}

/** The MAC returned with turn `turn`'s reply. Null when no key is configured. */
export function replyMac(sid: string, turn: number, userMessage: string, reply: string): string | null {
  const keys = sealKeys();
  if (!keys) return null;
  return macBytes(keys, sid, turn, userMessage, reply).toString("base64url");
}

/** The MAC of a pack's opening line: turn 0, with no user message. Null when no key is configured. */
export function openingMac(sid: string, openingLine: string): string | null {
  return replyMac(sid, 0, "", openingLine);
}

/**
 * True when `macs` holds exactly one valid MAC per completed turn of `messages`, in order, for
 * this session. An opened session's transcript starts with the client's opening (MAC'd as turn
 * 0, the first entry of `macs`), then user and assistant alternate; any other session's starts
 * with the user. The caller has already checked the shape of `messages`, and for an opened
 * session that its first message is the pack's opening line at the sealed index.
 */
export function verifyReplyMacs(
  claims: SessionClaims,
  messages: readonly { content: string }[],
  macs: unknown
): boolean {
  const keys = sealKeys();
  if (!keys) return false;
  const opening = claims.opened === true ? 1 : 0;
  if (messages.length < opening) return false;
  const completed = Math.floor((messages.length - opening) / 2);
  if (!Array.isArray(macs) || macs.length !== completed + opening) return false;
  const expected: Buffer[] = [];
  if (opening) expected.push(macBytes(keys, claims.sid, 0, "", messages[0].content));
  for (let i = 0; i < completed; i++) {
    const u = opening + i * 2;
    expected.push(macBytes(keys, claims.sid, i + 1, messages[u].content, messages[u + 1].content));
  }
  let ok = true;
  for (let i = 0; i < expected.length; i++) {
    const mac: unknown = macs[i];
    if (typeof mac !== "string" || !MAC_PATTERN.test(mac)) return false;
    // Check every turn (no early exit on a mismatch), in constant time per comparison
    ok = timingSafeEqual(expected[i], Buffer.from(mac, "base64url")) && ok;
  }
  return ok;
}
