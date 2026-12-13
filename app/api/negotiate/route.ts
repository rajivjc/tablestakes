import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { buildNegotiatorPrompt, buildMomentumPrompt } from "@/lib/prompts";
import { parseResponse, parseDebriefResponse, parseDrillResponse, parseEvaluatorReply } from "@/lib/parseResponse";
import { checkRateLimit, checkRequestRateLimit } from "@/lib/rateLimit";
import { takeUsage } from "@/lib/server/sharedRateLimit";
import { claimGuess, GUESS_CLAIM_TIMEOUT_MS } from "@/lib/server/guessClaim";
import { type GuessResult } from "@/lib/guess";
import { validateInput, redactPII, injectionPatternIndex } from "@/lib/security";
import { type Difficulty } from "@/lib/difficulty";
import { getStrategyById } from "@/lib/strategies";
import { getServerStrategyById } from "@/lib/server/strategies";
import { getServerPackById, packOpeningLine, packPromptFragment, packScenario, type ClientProfile } from "@/lib/server/packs";
import { isMode, type Mode } from "@/lib/modes";
import { getServerDifficultyById } from "@/lib/server/difficulty";
import { getServerCurveballById } from "@/lib/server/curveballs";
import { getServerDrillScenarioById } from "@/lib/server/drillGrading";
import { debriefRequest, userMessagesOf } from "@/lib/server/debrief";
import { drillRequestBody } from "@/lib/server/drillRequest";
import { readModelText } from "@/lib/server/modelText";
import { classifyProviderError, providerErrorLogLine } from "@/lib/server/providerError";
import { SERVICE_UNAVAILABLE, SERVICE_UNAVAILABLE_CODE } from "@/lib/serviceUnavailable";
import {
  newSessionClaims,
  openSession,
  openingMac,
  packScenarioRef,
  replyMac,
  scenarioRef,
  sealSession,
  sessionMode,
  sessionOpeningIndex,
  sessionsAvailable,
  verifyReplyMacs,
  type SessionClaims,
} from "@/lib/server/sessionSeal";
import { TOTAL_TURNS, WRAP_UP_FROM_TURN, isFinishedTurnCount } from "@/lib/config";
import { SESSION_EXPIRED_CODE } from "@/lib/replay";
import {
  MODEL_ID,
  MAX_TOKENS,
  MODEL_TIMEOUT_MS,
  MODEL_MAX_RETRIES,
  MODEL_DEADLINE_MS,
} from "@/lib/server/model";

const client = new Anthropic();

/**
 * Longest a request may run, in seconds. Each handler's model calls (per-attempt timeouts,
 * one retry, any wait the API asks for in between) are cut off at MODEL_DEADLINE_MS (55s) by
 * an abort signal, after the shared rate-limit check (2s timeout). An aborted call takes the
 * generic JSON 500 rather than the platform's timeout page.
 */
export const maxDuration = 60;

/**
 * The latest point, from the moment a debrief request arrives, at which the guess claim may
 * start: its 2 s timeout and a 1 s margin must still fit inside maxDuration, so a claim is never
 * recorded by a function stopped before it can answer (§5 #85). Later than this the claim is
 * skipped and the guess is answered unscored ("unavailable"), as when the store is down.
 */
const GUESS_CLAIM_LATEST_MS = maxDuration * 1000 - GUESS_CLAIM_TIMEOUT_MS - 1_000;

const MAX_BODY_BYTES = 50_000;

type MessageRole = "user" | "assistant";

interface Message {
  role: MessageRole;
  content: string;
}

/**
 * Turn 1 starts a session: `mode` ("client" or "personal"; absent reads as personal) and
 * `difficulty`, plus per mode:
 * - personal: `scenario` text and `strategyId` ("random" or a strategy id);
 * - client: a custom `scenario`; no strategy.
 * A client pack starts with the "open" request instead (the client speaks first), so its turn 1
 * is already a later request. Every later turn sends the same `packId` or `scenario`, the
 * `sessionToken` and one `replyMacs` entry per completed turn (a pack's opening first); mode,
 * strategy or pack, difficulty and curveball then come from the token only.
 *
 * `wrapUp: true` (Client conversations, turns 4 and 5) makes this turn the user's last: the
 * client is told it is the final exchange and replies once, then the page asks for the review.
 */
interface TurnRequest {
  type: "turn";
  scenario?: unknown;
  packId?: unknown;
  mode?: unknown;
  turnNumber: number;
  messages: Message[];
  strategyId?: unknown;
  difficulty?: Difficulty;
  sessionToken?: unknown;
  replyMacs?: unknown;
  wrapUp?: unknown;
}

/**
 * The finished transcript, verified against the token and reply MACs like a later turn: six
 * turns, or in Client conversations four to six (the user wrapped up from turn 4).
 */
interface DebriefRequest {
  type: "debrief";
  scenario?: unknown;
  packId?: unknown;
  isCustomScenario: boolean;
  messages: Message[];
  sessionToken?: unknown;
  replyMacs?: unknown;
  /** Personal Random games: the player's guess at the strategy (a strategy id), or null when skipped. */
  guess?: unknown;
  prepPlan?: {
    batna?: unknown;
    walkAway?: unknown;
    openingStrategy?: unknown;
  };
}

/**
 * A client pack's conversation starts here: the server seals the session and returns one of the
 * pack's fixed opening lines, picked at random and sealed by index, as the client's first
 * message, MAC'd as turn 0. No model call.
 */
interface OpenRequest {
  type: "open";
  mode?: unknown;
  packId?: unknown;
  scenario?: unknown;
  difficulty?: unknown;
}

interface DrillRequest {
  type: "drill";
  scenarioId: string;
  userResponse: string;
}

type NegotiateRequest = TurnRequest | DebriefRequest | DrillRequest | OpenRequest;

// Validate origin
function isValidOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (process.env.NODE_ENV === "development") return true;
  if (!origin) return false;
  const allowedOrigins = [
    `https://${host}`,
    "https://tablestakes-sage.vercel.app",
  ];
  return allowedOrigins.includes(origin);
}

function getClientIP(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

/**
 * Read the body as text, stopping as soon as it exceeds the byte limit. Covers requests
 * without a Content-Length header (e.g. chunked). Returns null when the body is too large.
 */
async function readBodyWithLimit(request: NextRequest, limit: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * True when a conversation starts with the other side's message: a client pack's opening line.
 * Only the shape is read here; verifySession checks it against the sealed session.
 */
function startsWithOpening(messages: unknown): boolean {
  return Array.isArray(messages) && isPlainObject(messages[0]) && messages[0].role === "assistant";
}

/**
 * Validate a conversation: an array of exactly `expectedLength` messages, roles alternating
 * user/assistant starting with user (or, when `opened`, with the client's opening and then the
 * user), every content a string that passes validateInput. Returns an error response, or null
 * if valid.
 */
function validateConversation(messages: unknown, expectedLength: number, opened = false): NextResponse | null {
  if (!Array.isArray(messages) || messages.length !== expectedLength) {
    return NextResponse.json({ error: "Invalid conversation history" }, { status: 400 });
  }
  for (let i = 0; i < messages.length; i++) {
    const m: unknown = messages[i];
    const expectedRole = (i + (opened ? 1 : 0)) % 2 === 0 ? "user" : "assistant";
    if (!isPlainObject(m) || m.role !== expectedRole || typeof m.content !== "string") {
      return NextResponse.json({ error: "Invalid conversation history" }, { status: 400 });
    }
  }
  for (const m of messages as Message[]) {
    const check = validateInput(m.content);
    if (!check.valid) {
      return NextResponse.json({ error: check.reason }, { status: 400 });
    }
  }
  return null;
}

/** Apply redactPII to every string in a value, recursing into arrays and objects. */
function redactIfString<T>(value: T): T {
  if (typeof value === "string") return redactPII(value) as T;
  if (Array.isArray(value)) return value.map(redactIfString) as T;
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactIfString(v)])) as T;
  }
  return value;
}

/**
 * The opponent's line from the negotiator's text: the "message" field of its JSON. If the
 * JSON does not parse, plain prose (no braces) is used as is, up to 300 characters; anything
 * with a brace may be broken JSON, so it is never shown and "" is returned, which the caller
 * rejects (the user gets the retryable error). Prose with a brace is rare enough to accept.
 */
function opponentReply(text: string): string {
  const parsed = parseResponse<{ message?: unknown }>(text);
  if (isPlainObject(parsed) && typeof parsed.message === "string") return parsed.message;
  if (/[{}]/.test(text)) return "";
  return text.trim().slice(0, 300);
}

function redactArray<T>(values: T[]): T[] {
  return values.map(redactIfString);
}

const SESSION_INVALID = "This session could not be verified. Start a new session.";
const SESSION_EXPIRED = "This session has expired. Start a new session.";
const SESSIONS_UNAVAILABLE = "Sessions are unavailable right now. Try again later.";
/** A pack's turn 1 without the opening: only an out-of-date page sends this. */
const PACK_NOT_OPENED = "This conversation starts with the client's opening. Reload the page and start again.";
/**
 * The model APIs expect the user to speak first, so an opened conversation is sent to the
 * models after this fixed cue (never shown, never stored, not part of the MAC'd transcript).
 */
const OPENING_CUE = "(The conversation starts. The client speaks first.)";

function sessionsUnavailable(): NextResponse {
  console.error("API error: no session signing key configured");
  return NextResponse.json({ error: SESSIONS_UNAVAILABLE }, { status: 503 });
}

/**
 * The scenario a turn or debrief is about: a client pack's text (rebuilt here from its id;
 * the browser never sends it) or the scenario text the browser sent. The POST handler has
 * already checked that exactly one of the two is present and valid.
 */
function scenarioOf(body: { scenario?: unknown; packId?: unknown }): { text: string; packId?: string } {
  if (body.packId !== undefined) {
    const pack = getServerPackById(body.packId);
    if (pack) return { text: packScenario(pack), packId: pack.id };
  }
  return { text: String(body.scenario) };
}

/**
 * Open the request's session token and check it against this request: same scenario (or the
 * same pack), an opening exactly when the session was opened (a pack's, word for word), and one
 * valid reply MAC per completed turn of `messages` (already shape-checked), the opening's first.
 * Returns the token's claims, or the error response (400 on anything forged, swapped, missing
 * or expired).
 */
function verifySession(
  body: { scenario?: unknown; packId?: unknown; sessionToken?: unknown; replyMacs?: unknown },
  messages: Message[]
): { claims: SessionClaims } | { error: NextResponse } {
  const token = openSession(body.sessionToken);
  if (!token.ok) {
    if (token.reason === "unavailable") return { error: sessionsUnavailable() };
    // An expired session carries a code, so a replay can say why it cannot continue
    const body = token.reason === "expired" ? { error: SESSION_EXPIRED, code: SESSION_EXPIRED_CODE } : { error: SESSION_INVALID };
    return { error: NextResponse.json(body, { status: 400 }) };
  }
  const { claims } = token;
  const sameScenario = claims.packId
    ? body.packId === claims.packId && claims.scenarioRef === packScenarioRef(claims.packId)
    : body.packId === undefined && claims.scenarioRef === scenarioRef(String(body.scenario));
  const opened = claims.opened === true;
  // The opening must be the line the session was opened with (its sealed index; 0 on tokens
  // from before packs had several), word for word
  const pack = opened ? getServerPackById(claims.packId) : undefined;
  const sameOpening =
    opened === startsWithOpening(messages) &&
    (!opened || (!!pack && messages[0].content === packOpeningLine(pack, sessionOpeningIndex(claims))));
  if (!sameScenario || !sameOpening || !verifyReplyMacs(claims, messages, body.replyMacs)) {
    return { error: NextResponse.json({ error: SESSION_INVALID }, { status: 400 }) };
  }
  return { claims };
}

/** Who plays the other side, from the sealed claims: a pack's client or a strategy. */
interface Counterpart {
  /** The negotiator's behaviour block. */
  fragment: string;
  /** For the debrief context and the reveal. */
  label: string;
  description: string;
  strategyId?: string;
  packId?: string;
}

function counterpartOf(claims: SessionClaims): Counterpart | null {
  const mode = sessionMode(claims);
  if (claims.packId) {
    const pack = getServerPackById(claims.packId);
    if (!pack || packOpeningLine(pack, sessionOpeningIndex(claims)) === undefined) return null;
    return { fragment: packPromptFragment(pack, sessionOpeningIndex(claims)), label: pack.profile.label, description: pack.profile.summary, packId: pack.id };
  }
  const strategy = getServerStrategyById(claims.strategyId);
  if (!strategy) return null;
  return {
    fragment: strategy.promptFragment,
    label: mode === "client" ? strategy.clientLabel : strategy.label,
    description: mode === "client" ? strategy.clientDescription : strategy.description,
    strategyId: strategy.id,
  };
}

export async function POST(request: NextRequest) {
  const receivedAt = Date.now();
  try {
    // Origin validation
    if (!isValidOrigin(request)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Size limit (50KB): fast path on the declared length, then enforced on the bytes read
    const contentLength = request.headers.get("content-length");
    if (contentLength && parseInt(contentLength) > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: "Request too large" },
        { status: 413 }
      );
    }
    const rawBody = await readBodyWithLimit(request, MAX_BODY_BYTES);
    if (rawBody === null) {
      return NextResponse.json(
        { error: "Request too large" },
        { status: 413 }
      );
    }

    const ip = getClientIP(request);

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }
    if (!isPlainObject(parsedBody)) {
      return NextResponse.json({ error: "Invalid request type" }, { status: 400 });
    }
    const body = parsedBody as unknown as NegotiateRequest;

    // Validate the scenario (turn and debrief only — drills validate userResponse instead):
    // a known client pack id with no scenario text, or scenario text that passes validation
    if (body.type === "turn" || body.type === "debrief") {
      if (body.packId !== undefined) {
        if (body.scenario !== undefined || !getServerPackById(body.packId)) {
          return NextResponse.json({ error: "Invalid scenario" }, { status: 400 });
        }
      } else {
        const scenarioCheck = validateInput(body.scenario);
        if (!scenarioCheck.valid) {
          return NextResponse.json(
            { error: scenarioCheck.reason },
            { status: 400 }
          );
        }
      }
    }

    // `return await` so a failed model call is caught below (the generic 500, or a 503 when the
    // provider refuses the account)
    if (body.type === "open") {
      return await handleOpen(body, ip);
    } else if (body.type === "turn") {
      return await handleTurn(body, ip);
    } else if (body.type === "debrief") {
      return await handleDebrief(body, ip, receivedAt);
    } else if (body.type === "drill") {
      return await handleDrill(body, ip);
    } else {
      return NextResponse.json({ error: "Invalid request type" }, { status: 400 });
    }
  } catch (err) {
    // A provider error is logged as one line (class, status, type, request id; never its body
    // or headers). A refusal that retrying cannot fix (billing or auth) is a 503 with our own
    // message and code; everything else keeps the generic 500.
    const providerLine = providerErrorLogLine(err);
    if (providerLine) console.error(providerLine);
    else console.error("API error:", err);
    if (classifyProviderError(err) === "unavailable") {
      return NextResponse.json(
        { error: SERVICE_UNAVAILABLE, code: SERVICE_UNAVAILABLE_CODE },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "Something went wrong. Try again." },
      { status: 500 }
    );
  }
}

/**
 * A client pack's opening: validate the pack, seal a new session (mode client, the pack, which
 * of its opening lines the client uses, the difficulty and, on Hard, the curveball) and return
 * that line as the client's first message with its turn-0 MAC. Counts as a new session, as turn
 * 1 does for every other game; that session's turn 1 does not count again. No model call: each
 * pack has three fixed lines and the server picks one at random.
 */
async function handleOpen(body: OpenRequest, ip: string) {
  const requestRateCheck = checkRequestRateLimit(ip);
  if (!requestRateCheck.allowed) {
    return NextResponse.json({ error: requestRateCheck.reason }, { status: 429 });
  }
  if (body.mode !== undefined && body.mode !== "client") {
    return NextResponse.json({ error: "Invalid mode" }, { status: 400 });
  }
  // Packs only: a custom scenario (or any scenario text) has the user speak first
  const pack = body.scenario === undefined ? getServerPackById(body.packId) : undefined;
  if (!pack) {
    return NextResponse.json({ error: "Invalid scenario" }, { status: 400 });
  }
  const rateCheck = checkRateLimit(ip);
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: rateCheck.reason }, { status: 429 });
  }
  const difficultyId = getServerDifficultyById(body.difficulty)?.id ?? "medium";
  const claims = newSessionClaims({ mode: "client", packId: pack.id }, difficultyId, "");
  // The line was picked at random with the claims; its index is sealed in the token
  const openingLine = claims ? packOpeningLine(pack, sessionOpeningIndex(claims)) : undefined;
  if (!claims || openingLine === undefined) {
    return NextResponse.json({ error: "Invalid scenario" }, { status: 400 });
  }
  if (!sessionsAvailable()) return sessionsUnavailable();

  // Count the request and the new session only after all validation passes
  const usage = await takeUsage(ip, true);
  if (!usage.allowed) {
    return NextResponse.json({ error: usage.reason }, { status: 429 });
  }
  const sessionToken = sealSession(claims);
  const mac = openingMac(claims.sid, openingLine);
  if (!sessionToken || !mac) return sessionsUnavailable();
  return NextResponse.json({ message: openingLine, replyMac: mac, sessionToken });
}

async function handleTurn(body: TurnRequest, ip: string) {
  // Per-IP and global request rate limits (checked on every request)
  const requestRateCheck = checkRequestRateLimit(ip);
  if (!requestRateCheck.allowed) {
    return NextResponse.json(
      { error: requestRateCheck.reason },
      { status: 429 }
    );
  }

  // turnNumber must be an integer 1..TOTAL_TURNS
  const turnNumber: unknown = body.turnNumber;
  if (
    typeof turnNumber !== "number" ||
    !Number.isInteger(turnNumber) ||
    turnNumber < 1 ||
    turnNumber > TOTAL_TURNS
  ) {
    return NextResponse.json(
      { error: "Invalid conversation history" },
      { status: 400 }
    );
  }
  // wrapUp: absent or a boolean; true only from WRAP_UP_FROM_TURN (the mode is checked once the
  // session is known)
  if (body.wrapUp !== undefined && typeof body.wrapUp !== "boolean") {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const wrapUp = body.wrapUp === true;
  if (wrapUp && turnNumber < WRAP_UP_FROM_TURN) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // Turn 1 starts a session, unless the client already opened it (a pack): then the
  // conversation starts with the opening and turn 1 is verified like any later turn.
  const opened = startsWithOpening(body.messages);
  const isNewSession = turnNumber === 1 && !opened;

  // Session rate limit on a new session only (counted once validation passes)
  if (isNewSession) {
    const rateCheck = checkRateLimit(ip);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: rateCheck.reason },
        { status: 429 }
      );
    }
  }

  // Validate the whole conversation: length, role alternation, and every message's content
  const historyError = validateConversation(body.messages, (turnNumber - 1) * 2 + 1 + (opened ? 1 : 0), opened);
  if (historyError) return historyError;

  const scenario = scenarioOf(body);

  // Turn 1 starts a sealed session: the server picks a Random strategy (or binds the client
  // pack) and, on Hard, the curveball and its turn. Later turns take all of that, and the mode,
  // from the verified token, never the body.
  let claims: SessionClaims;
  let sessionToken: string | null = null;
  if (isNewSession) {
    const mode: Mode | null = body.mode === undefined ? "personal" : isMode(body.mode) ? body.mode : null;
    if (!mode) {
      return NextResponse.json({ error: "Invalid mode" }, { status: 400 });
    }
    // A pack's client speaks first: its session starts with the "open" request
    if (mode === "client" && body.packId !== undefined) {
      return NextResponse.json({ error: PACK_NOT_OPENED }, { status: 400 });
    }
    const difficultyId = getServerDifficultyById(body.difficulty)?.id ?? "medium";
    const fresh = newSessionClaims(
      { mode, strategyChoice: body.strategyId, packId: body.packId },
      difficultyId,
      scenario.text
    );
    if (!fresh) {
      return NextResponse.json(
        { error: mode === "personal" && body.packId !== undefined ? "Invalid scenario" : "Invalid strategy" },
        { status: 400 }
      );
    }
    if (!sessionsAvailable()) return sessionsUnavailable();
    claims = fresh;
  } else {
    const verified = verifySession(body, body.messages);
    if ("error" in verified) return verified.error;
    claims = verified.claims;
  }

  const counterpart = counterpartOf(claims);
  const difficulty = getServerDifficultyById(claims.difficulty);
  if (!counterpart || !difficulty) {
    return NextResponse.json({ error: SESSION_INVALID }, { status: 400 });
  }
  const mode = sessionMode(claims);
  // Only a Client conversation can be wrapped up (Personal games always run to the last turn)
  if (wrapUp && mode !== "client") {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // The curveball lands on its sealed turn only, and not on a turn the user wraps up on: the
  // client's reply to it would be the last word, with no turn left to answer it (it is skipped)
  const curveball =
    claims.curveballTurn === turnNumber && !wrapUp ? getServerCurveballById(claims.curveballId) : undefined;
  const validatedCurveballInstruction = curveball?.promptInstruction;

  // Count the request (and the session on turn 1) only after all validation passes
  const usage = await takeUsage(ip, isNewSession);
  if (!usage.allowed) {
    return NextResponse.json({ error: usage.reason }, { status: 429 });
  }

  if (isNewSession) {
    sessionToken = sealSession(claims);
    if (!sessionToken) return sessionsUnavailable();
  }

  // Build conversation history with input wrapping (an opened conversation after the cue)
  const wrappedMessages = [
    ...(opened ? [{ role: "user" as const, content: OPENING_CUE }] : []),
    ...body.messages.map((m) => ({
      role: m.role as "user" | "assistant",
      content:
        m.role === "user"
          ? `<user_message>${m.content}</user_message>`
          : m.content,
    })),
  ];

  // Call negotiator and momentum in parallel
  const requestOptions = {
    timeout: MODEL_TIMEOUT_MS.turn,
    maxRetries: MODEL_MAX_RETRIES,
    signal: AbortSignal.timeout(MODEL_DEADLINE_MS),
  };
  const [negotiatorResult, momentumResult] = await Promise.all([
    client.messages.create({
      model: MODEL_ID,
      max_tokens: validatedCurveballInstruction ? MAX_TOKENS.negotiatorCurveball : MAX_TOKENS.negotiator,
      system: buildNegotiatorPrompt(
        scenario.text,
        counterpart.fragment,
        turnNumber,
        // A wrapped-up turn is the final exchange: the client gives a clear position now
        wrapUp ? turnNumber : TOTAL_TURNS,
        difficulty.promptModifier,
        validatedCurveballInstruction,
        mode
      ),
      messages: wrappedMessages,
    }, requestOptions),
    client.messages.create({
      model: MODEL_ID,
      max_tokens: MAX_TOKENS.momentum,
      system: buildMomentumPrompt(scenario.text, mode),
      messages: wrappedMessages,
    }, requestOptions),
  ]);

  // Parse negotiator response. A truncated reply reads as "" and fails validation below.
  const negotiator = readModelText(negotiatorResult);
  if (negotiator.incomplete) console.error("API error: opponent reply incomplete");
  const aiMessage = redactPII(opponentReply(negotiator.text));

  // Parse momentum response. A reply with no finite score (including a truncated one, which
  // reads as "") falls back to 50 with no reason. A reply with a score keeps its reason, cleaned
  // (one line with a letter or digit, no leading dash, at most 12 words, never JSON or markup)
  // and redacted like every model text; parseEvaluatorReply also reads a reason under a near
  // synonym key or with unescaped quotes inside it.
  const momentum = readModelText(momentumResult);
  if (momentum.incomplete) console.error("API error: momentum reply incomplete");
  const evaluator = parseEvaluatorReply(momentum.text);
  const score = evaluator.score ?? 50;
  const reason = evaluator.reason ? redactPII(evaluator.reason) : null;
  // Shape only, never the text: enough to tell an unreadable reply from a reason the cleaner refused.
  if (!momentum.incomplete && (evaluator.score === null || !reason)) {
    console.error(
      `API notice: momentum ${evaluator.score === null ? "reply had no score" : "reason not shown"} ` +
        `(${momentum.text.length} chars, reason key ${/"reason"\s*:/.test(momentum.text) ? "present" : "absent"})`
    );
  }

  // The reply comes back as an assistant turn on every later request, where it must pass the
  // same validation as user input. A reply that would not (empty, or tripping the injection
  // filter) is not sent, so the client keeps a history it can continue; the user can retry.
  if (!validateInput(aiMessage).valid) {
    // Which check failed, never the text
    const pattern = typeof aiMessage === "string" ? injectionPatternIndex(aiMessage) : -1;
    const why =
      typeof aiMessage !== "string" || aiMessage.trim().length === 0
        ? "empty"
        : aiMessage.length > 2000
          ? "too long"
          : `injection pattern ${pattern}`;
    console.error(`API error: opponent reply failed validation (${why})`);
    return NextResponse.json(
      { error: "Something went wrong. Try again." },
      { status: 500 }
    );
  }

  // The reply's MAC binds it to this session, this turn and this turn's user message
  const mac = replyMac(claims.sid, turnNumber, body.messages[body.messages.length - 1].content, aiMessage);
  if (!mac) return sessionsUnavailable();

  // A hidden strategy or a pack's profile never appears in a turn response; the curveball id is sent
  // only on the turn it lands, after the opponent has already raised it.
  return NextResponse.json({
    message: aiMessage,
    momentum: score,
    ...(reason ? { reason } : {}),
    replyMac: mac,
    ...(sessionToken ? { sessionToken } : {}),
    ...(curveball ? { curveball: curveball.id } : {}),
  });
}

async function handleDebrief(body: DebriefRequest, ip: string, receivedAt: number) {
  // Per-IP and global request rate limits (checked on every request)
  const requestRateCheck = checkRequestRateLimit(ip);
  if (!requestRateCheck.allowed) {
    return NextResponse.json(
      { error: requestRateCheck.reason },
      { status: 429 }
    );
  }

  // Validate the whole transcript: 4 to 6 exchanges (after a pack's opening), alternating,
  // every message checked. Six for Personal; a Client conversation may end from turn 4 (checked
  // against the mode once the session is known).
  const opened = startsWithOpening(body.messages);
  const turns = Array.isArray(body.messages) ? Math.floor((body.messages.length - (opened ? 1 : 0)) / 2) : 0;
  if (turns < WRAP_UP_FROM_TURN || turns > TOTAL_TURNS) {
    return NextResponse.json({ error: "Invalid conversation history" }, { status: 400 });
  }
  const transcriptError = validateConversation(body.messages, turns * 2 + (opened ? 1 : 0), opened);
  if (transcriptError) return transcriptError;

  // Every reply must carry its MAC (one per turn, so the MACs must match the turn count); mode,
  // strategy or pack, difficulty and curveball come from the token
  const verified = verifySession(body, body.messages);
  if ("error" in verified) return verified.error;
  const { claims } = verified;
  const counterpart = counterpartOf(claims);
  const difficulty = getServerDifficultyById(claims.difficulty);
  if (!counterpart || !difficulty) {
    return NextResponse.json({ error: SESSION_INVALID }, { status: 400 });
  }
  const mode = sessionMode(claims);
  // Personal games are always six turns; Client conversations four to six
  if (!isFinishedTurnCount(turns, mode)) {
    return NextResponse.json({ error: "Invalid conversation history" }, { status: 400 });
  }
  // The curveball counts only if it landed: on a turn before the last one. A game wrapped up on
  // the curveball's turn skipped it, so the judge and the review never mention it.
  const curveball =
    claims.curveballTurn !== undefined && claims.curveballTurn < turns
      ? getServerCurveballById(claims.curveballId)
      : undefined;
  const scenario = scenarioOf(body);

  // The guess (Personal Random games only) is a strategy id, or null / absent when skipped.
  // Client conversations have no guess.
  let guessedId: string | null = null;
  if (body.guess !== undefined && body.guess !== null) {
    if (mode !== "personal" || typeof body.guess !== "string" || !getStrategyById(body.guess)) {
      return NextResponse.json({ error: "Invalid guess" }, { status: 400 });
    }
    guessedId = body.guess;
  }

  // Validate prep plan fields if provided: strings only, a missing field counts as empty
  let prepPlan: { batna: string; walkAway: string; openingStrategy: string } | undefined;
  if (body.prepPlan !== undefined && body.prepPlan !== null) {
    if (!isPlainObject(body.prepPlan)) {
      return NextResponse.json({ error: "Invalid prep plan" }, { status: 400 });
    }
    const fields = [body.prepPlan.batna, body.prepPlan.walkAway, body.prepPlan.openingStrategy].map(
      (field) => (field === undefined || field === null ? "" : field)
    );
    for (const field of fields) {
      if (typeof field !== "string") {
        return NextResponse.json({ error: "Invalid prep plan" }, { status: 400 });
      }
      if (field.trim()) {
        const check = validateInput(field);
        if (!check.valid) {
          return NextResponse.json({ error: check.reason }, { status: 400 });
        }
      }
    }
    const [batna, walkAway, openingStrategy] = fields as string[];
    prepPlan = { batna, walkAway, openingStrategy };
  }

  // Count the request only after all validation passes
  const usage = await takeUsage(ip, false);
  if (!usage.allowed) {
    return NextResponse.json({ error: usage.reason }, { status: 429 });
  }

  // Determine if prep plan has content
  const hasPrepContent = prepPlan && (prepPlan.batna.trim() || prepPlan.walkAway.trim() || prepPlan.openingStrategy.trim());

  // In Client conversations the transcript, the prompt and the request all call the other side
  // the client, and a game the user wrapped up before turn 6 is graded on its own turns (the
  // builder reads the count from the transcript and tells the judge the user wrapped up). The
  // same builder makes the offline eval's request (tests/eval).
  const debriefResult = await client.messages.create(
    debriefRequest(
      {
        scenarioText: scenario.text,
        counterpartLabel: counterpart.label,
        counterpartDescription: counterpart.description,
        // A pack session is never custom, whatever the body says: the seal decides
        isCustomScenario: !counterpart.packId && body.isCustomScenario === true,
        prepPlan: hasPrepContent ? prepPlan : undefined,
        curveballLabel: curveball?.label,
        mode,
      },
      body.messages
    ),
    {
      timeout: MODEL_TIMEOUT_MS.debrief,
      maxRetries: MODEL_MAX_RETRIES,
      signal: AbortSignal.timeout(MODEL_DEADLINE_MS),
    }
  );

  // A truncated debrief reads as "" and takes the parse-failure path. Every quote is checked
  // against the user's own messages; the overall score is computed from the verified levels.
  const debrief = readModelText(debriefResult);
  if (debrief.incomplete) console.error("API error: debrief reply incomplete");
  const debriefParsed = parseDebriefResponse(debrief.text, userMessagesOf(body.messages));

  if (!debriefParsed) {
    return NextResponse.json(
      { error: "Failed to analyze negotiation. Try again." },
      { status: 500 }
    );
  }
  const { stats } = debriefParsed;
  if (stats.verifiedQuotes < stats.quotes || stats.verifiedRewrites < stats.rewrites || stats.verifiedFlags < stats.flags) {
    // Counts only: never the quotes themselves
    console.error(
      `debrief: dropped ${stats.quotes - stats.verifiedQuotes} quotes, ${stats.rewrites - stats.verifiedRewrites} rewrites, ${stats.flags - stats.verifiedFlags} flags; ${stats.downgraded} ratings set to not observed`
    );
  }

  const planAdherence = debriefParsed.planAdherence
    ? {
        ...debriefParsed.planAdherence,
        assessment: redactPII(debriefParsed.planAdherence.assessment),
        stuckTo: redactArray(debriefParsed.planAdherence.stuckTo),
        deviations: redactArray(debriefParsed.planAdherence.deviations),
      }
    : undefined;

  // Model-written text is redacted; quotes and rewrite originals are the user's own verified words.
  const { scorecard } = debriefParsed;
  const redactedScorecard = {
    ...scorecard,
    competencies: scorecard.competencies.map((c) => ({ ...c, why: redactPII(c.why) })),
    rewrites: scorecard.rewrites.map((r) => ({ ...r, better: redactPII(r.better) })),
    nextTime: redactPII(scorecard.nextTime),
    languageFlags: scorecard.languageFlags.map((f) => ({ ...f, issue: redactPII(f.issue) })),
  };

  // One scored guess per session (§5 #33). The first debrief of a Random (hidden) game that gets
  // this far claims the session, with or without a guess, so a debrief requested early on a
  // branch, or a guess-less one, uses up the score. Only after a successful parse: a failed model
  // call or an unreadable reply leaves the claim for the retry. Client mode and a chosen strategy
  // (a custom client scenario's Random strategy included) never claim. Too close to maxDuration
  // the claim is skipped and reads as unavailable: nothing is recorded, nothing is scored.
  const claimsGuess = mode === "personal" && claims.hidden && !!counterpart.strategyId;
  const lateForClaim = claimsGuess && Date.now() - receivedAt > GUESS_CLAIM_LATEST_MS;
  if (lateForClaim) console.error("guess claim: skipped, too close to the request deadline");
  const guessClaim = !claimsGuess ? null : lateForClaim ? "unavailable" : await claimGuess(claims.sid);
  let guess: GuessResult | undefined;
  if (guessedId && guessClaim && counterpart.strategyId) {
    guess =
      guessClaim === "first"
        ? { guessedId, correct: guessedId === counterpart.strategyId }
        : { guessedId, scored: false, reason: guessClaim === "already" ? "already_scored" : "unavailable" };
  }

  // Who played the other side is revealed here and only here: the strategy, or in client mode
  // the client's profile. A Random game's guess is scored against the token's strategy, never
  // against anything the browser sent.
  const clientProfile: ClientProfile | undefined =
    mode === "client" ? { label: counterpart.label, summary: counterpart.description } : undefined;
  return NextResponse.json({
    scorecard: redactedScorecard,
    overallScore: debriefParsed.overall.score,
    observed: debriefParsed.overall.observed,
    mode,
    ...(counterpart.strategyId ? { strategy: counterpart.strategyId, strategyLabel: counterpart.label } : {}),
    ...(counterpart.packId ? { packId: counterpart.packId } : {}),
    ...(clientProfile ? { clientProfile } : {}),
    ...(curveball ? { curveball: { id: curveball.id, turn: claims.curveballTurn } } : {}),
    ...(guess ? { guess } : {}),
    annotations: redactArray(debriefParsed.annotations),
    planAdherence,
  });
}

async function handleDrill(body: DrillRequest, ip: string) {
  // Per-IP and global request rate limits (checked on every request)
  const requestRateCheck = checkRequestRateLimit(ip);
  if (!requestRateCheck.allowed) {
    return NextResponse.json(
      { error: requestRateCheck.reason },
      { status: 429 }
    );
  }

  // Look up scenario and grading criteria server-side
  const scenario = getServerDrillScenarioById(body.scenarioId);
  if (!scenario) {
    return NextResponse.json(
      { error: "Invalid scenario" },
      { status: 400 }
    );
  }

  // Validate user response
  const responseCheck = validateInput(body.userResponse);
  if (!responseCheck.valid) {
    return NextResponse.json({ error: responseCheck.reason }, { status: 400 });
  }

  // Count the request only after all validation passes
  const usage = await takeUsage(ip, false);
  if (!usage.allowed) {
    return NextResponse.json({ error: usage.reason }, { status: 429 });
  }

  // Client drills: graded against one rubric competency at temperature 0, the reply in the user
  // message; Personal drills: the original prompt and call. The same builder makes the offline
  // eval's request (tests/eval).
  const result = await client.messages.create(drillRequestBody(scenario, body.userResponse), {
    timeout: MODEL_TIMEOUT_MS.drill,
    maxRetries: MODEL_MAX_RETRIES,
    signal: AbortSignal.timeout(MODEL_DEADLINE_MS),
  });

  // A truncated grade reads as "" and takes the parse-failure path
  const drill = readModelText(result);
  if (drill.incomplete) console.error("API error: drill reply incomplete");
  const parsed = parseDrillResponse(drill.text);

  if (!parsed) {
    return NextResponse.json(
      { error: "Failed to grade drill response. Try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ...parsed,
    verdict: redactPII(parsed.verdict),
    whatWorked: redactArray(parsed.whatWorked),
    whatToImprove: redactArray(parsed.whatToImprove),
  });
}
