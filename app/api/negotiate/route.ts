import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import {
  buildNegotiatorPrompt,
  buildMomentumPrompt,
  buildDebriefPrompt,
  getDrillSystemPrompt,
} from "@/lib/prompts";
import { parseResponse, parseDebriefResponse, parseDrillResponse } from "@/lib/parseResponse";
import { checkRateLimit, checkRequestRateLimit } from "@/lib/rateLimit";
import { takeUsage } from "@/lib/server/sharedRateLimit";
import { validateInput, redactPII } from "@/lib/security";
import { type Difficulty } from "@/lib/difficulty";
import { CURVEBALLS } from "@/lib/curveballs";
import { getServerStrategyById } from "@/lib/server/strategies";
import { getServerDifficultyById } from "@/lib/server/difficulty";
import { getServerCurveballById } from "@/lib/server/curveballs";
import { getServerDrillScenarioById } from "@/lib/server/drillGrading";
import { formatDebriefTranscript, buildDebriefUserMessage } from "@/lib/server/debrief";
import { readModelText } from "@/lib/server/modelText";
import { TOTAL_TURNS } from "@/lib/config";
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

const MAX_BODY_BYTES = 50_000;

type MessageRole = "user" | "assistant";

interface Message {
  role: MessageRole;
  content: string;
}

interface TurnRequest {
  type: "turn";
  scenario: string;
  strategyId: string;
  difficulty: Difficulty;
  turnNumber: number;
  messages: Message[];
  curveballId?: string;
}

interface DebriefRequest {
  type: "debrief";
  scenario: string;
  strategyId: string;
  isCustomScenario: boolean;
  difficulty: Difficulty;
  messages: Message[];
  prepPlan?: {
    batna?: unknown;
    walkAway?: unknown;
    openingStrategy?: unknown;
  };
  curveballLabel?: string;
}

interface DrillRequest {
  type: "drill";
  scenarioId: string;
  userResponse: string;
}

type NegotiateRequest = TurnRequest | DebriefRequest | DrillRequest;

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
 * Validate a conversation: an array of exactly `expectedLength` messages, roles alternating
 * user/assistant starting with user, every content a string that passes validateInput.
 * Returns an error response, or null if valid.
 */
function validateConversation(messages: unknown, expectedLength: number): NextResponse | null {
  if (!Array.isArray(messages) || messages.length !== expectedLength) {
    return NextResponse.json({ error: "Invalid conversation history" }, { status: 400 });
  }
  for (let i = 0; i < messages.length; i++) {
    const m: unknown = messages[i];
    const expectedRole = i % 2 === 0 ? "user" : "assistant";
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

export async function POST(request: NextRequest) {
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

    // Validate scenario input (turn and debrief only — drills validate userResponse instead)
    if (body.type === "turn" || body.type === "debrief") {
      const scenarioCheck = validateInput(body.scenario);
      if (!scenarioCheck.valid) {
        return NextResponse.json(
          { error: scenarioCheck.reason },
          { status: 400 }
        );
      }
    }

    // `return await` so a failed model call is caught below and gets the generic 500
    if (body.type === "turn") {
      return await handleTurn(body, ip);
    } else if (body.type === "debrief") {
      return await handleDebrief(body, ip);
    } else if (body.type === "drill") {
      return await handleDrill(body, ip);
    } else {
      return NextResponse.json({ error: "Invalid request type" }, { status: 400 });
    }
  } catch (err) {
    console.error("API error:", err);
    return NextResponse.json(
      { error: "Something went wrong. Try again." },
      { status: 500 }
    );
  }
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

  // Session rate limit on first turn only (counted once validation passes)
  const isNewSession = turnNumber === 1;
  if (isNewSession) {
    const rateCheck = checkRateLimit(ip);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: rateCheck.reason },
        { status: 429 }
      );
    }
  }

  // Resolve strategy server-side
  const strategy = getServerStrategyById(body.strategyId);
  if (!strategy) {
    return NextResponse.json(
      { error: "Invalid strategy" },
      { status: 400 }
    );
  }

  // Resolve difficulty (default to medium if not found)
  const difficulty = getServerDifficultyById(body.difficulty) ?? getServerDifficultyById("medium")!;

  // Validate the whole conversation: length, role alternation, and every message's content
  const historyError = validateConversation(body.messages, (turnNumber - 1) * 2 + 1);
  if (historyError) return historyError;

  // Resolve curveball server-side by id (unknown ids are dropped)
  const curveball = getServerCurveballById(body.curveballId);
  const validatedCurveballInstruction = curveball?.promptInstruction;

  // Count the request (and the session on turn 1) only after all validation passes
  const usage = await takeUsage(ip, isNewSession);
  if (!usage.allowed) {
    return NextResponse.json({ error: usage.reason }, { status: 429 });
  }

  // Build conversation history with input wrapping
  const wrappedMessages = body.messages.map((m) => ({
    role: m.role as "user" | "assistant",
    content:
      m.role === "user"
        ? `<user_message>${m.content}</user_message>`
        : m.content,
  }));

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
        body.scenario,
        strategy.promptFragment,
        turnNumber,
        TOTAL_TURNS,
        difficulty.promptModifier,
        validatedCurveballInstruction
      ),
      messages: wrappedMessages,
    }, requestOptions),
    client.messages.create({
      model: MODEL_ID,
      max_tokens: MAX_TOKENS.momentum,
      system: buildMomentumPrompt(body.scenario, difficulty.label),
      messages: wrappedMessages,
    }, requestOptions),
  ]);

  // Parse negotiator response. A truncated reply reads as "" and fails validation below.
  const negotiator = readModelText(negotiatorResult);
  if (negotiator.incomplete) console.error("API error: opponent reply incomplete");
  const aiMessage = redactPII(opponentReply(negotiator.text));

  // Parse momentum response; anything that is not a finite number (including a truncated
  // response) falls back to 50
  const momentum = readModelText(momentumResult);
  if (momentum.incomplete) console.error("API error: momentum reply incomplete");
  const momentumText = momentum.text;
  const momentumParsed = parseResponse<{ score: unknown }>(momentumText);
  const rawScore = momentumParsed?.score;
  const numericScore =
    typeof rawScore === "number"
      ? rawScore
      : typeof rawScore === "string" && rawScore.trim() !== ""
        ? Number(rawScore)
        : NaN;
  const score = Number.isFinite(numericScore)
    ? Math.max(0, Math.min(100, numericScore))
    : 50;

  // The reply comes back as an assistant turn on every later request, where it must pass the
  // same validation as user input. A reply that would not (empty, or tripping the injection
  // filter) is not sent, so the client keeps a history it can continue; the user can retry.
  if (!validateInput(aiMessage).valid) {
    console.error("API error: opponent reply failed validation");
    return NextResponse.json(
      { error: "Something went wrong. Try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    message: aiMessage,
    momentum: score,
  });
}

async function handleDebrief(body: DebriefRequest, ip: string) {
  // Per-IP and global request rate limits (checked on every request)
  const requestRateCheck = checkRequestRateLimit(ip);
  if (!requestRateCheck.allowed) {
    return NextResponse.json(
      { error: requestRateCheck.reason },
      { status: 429 }
    );
  }

  // Resolve strategy label and description server-side; the client's copies are ignored
  const strategy = getServerStrategyById(body.strategyId);
  if (!strategy) {
    return NextResponse.json(
      { error: "Invalid strategy" },
      { status: 400 }
    );
  }

  // Resolve difficulty server-side
  const difficulty = getServerDifficultyById(body.difficulty) ?? getServerDifficultyById("medium")!;

  // Validate the whole transcript: exactly 6 exchanges, alternating, every message checked
  const transcriptError = validateConversation(body.messages, TOTAL_TURNS * 2);
  if (transcriptError) return transcriptError;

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

  // Validate curveball label if provided
  let validatedCurveballLabel: string | undefined;
  if (body.curveballLabel) {
    const match = CURVEBALLS.find((c) => c.label === body.curveballLabel);
    validatedCurveballLabel = match ? match.label : undefined;
  }

  // Count the request only after all validation passes
  const usage = await takeUsage(ip, false);
  if (!usage.allowed) {
    return NextResponse.json({ error: usage.reason }, { status: 429 });
  }

  // Determine if prep plan has content
  const hasPrepContent = prepPlan && (prepPlan.batna.trim() || prepPlan.walkAway.trim() || prepPlan.openingStrategy.trim());

  // Build conversation for debrief
  const conversationText = formatDebriefTranscript(body.messages);

  const debriefResult = await client.messages.create({
    model: MODEL_ID,
    max_tokens: MAX_TOKENS.debrief,
    system: buildDebriefPrompt(
      body.scenario,
      strategy.label,
      strategy.description,
      body.isCustomScenario === true,
      difficulty.label,
      hasPrepContent ? prepPlan : undefined,
      validatedCurveballLabel
    ),
    messages: [
      {
        role: "user",
        content: buildDebriefUserMessage(conversationText),
      },
    ],
  }, {
    timeout: MODEL_TIMEOUT_MS.debrief,
    maxRetries: MODEL_MAX_RETRIES,
    signal: AbortSignal.timeout(MODEL_DEADLINE_MS),
  });

  // A truncated debrief reads as "" and takes the parse-failure path
  const debrief = readModelText(debriefResult);
  if (debrief.incomplete) console.error("API error: debrief reply incomplete");
  const debriefParsed = parseDebriefResponse(debrief.text);

  if (!debriefParsed) {
    return NextResponse.json(
      { error: "Failed to analyze negotiation. Try again." },
      { status: 500 }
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

  return NextResponse.json({
    overallScore: Math.max(0, Math.min(100, debriefParsed.overallScore)),
    strategy: strategy.id,
    strategyLabel: strategy.label,
    annotations: redactArray(debriefParsed.annotations),
    keyTakeaway: redactPII(debriefParsed.keyTakeaway),
    tacticsUsed: redactArray(debriefParsed.tacticsUsed),
    missedOpportunities: redactArray(debriefParsed.missedOpportunities),
    languageFlags: debriefParsed.languageFlags.map((f) => ({
      ...f,
      label: redactIfString(f.label),
      detail: redactIfString(f.detail),
    })),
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

  const systemPrompt = getDrillSystemPrompt(
    scenario.type,
    scenario.context,
    scenario.opponentStatement,
    body.userResponse,
    scenario.gradingFocus,
    scenario.batna
  );

  const result = await client.messages.create({
    model: MODEL_ID,
    max_tokens: MAX_TOKENS.drill,
    temperature: 0.3,
    system: systemPrompt,
    messages: [
      {
        role: "user",
        content: "Grade this drill response. Return only the JSON object.",
      },
    ],
  }, {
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
