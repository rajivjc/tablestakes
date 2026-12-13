/**
 * Server-only: debrief message shaping, shared by the route and the offline eval harness
 * (tests/eval) so both send exactly the same request (debriefRequest, debriefRequestBody). The
 * model id, token ceiling and temperature live in lib/server/model.ts. Never import from client
 * components.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import { buildDebriefPrompt } from "@/lib/prompts";
import { DEBRIEF_TEMPERATURE, MAX_TOKENS, MODEL_ID } from "@/lib/server/model";
import { packScenario, type ServerPack } from "@/lib/server/packs";
import type { Mode } from "@/lib/modes";

export interface DebriefTranscriptMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * Render the transcript as "User (Turn n): ..." / "Opponent (Turn n): ..." blocks. In Client
 * conversations the other side's lines read "Client (Turn n): ...", so the grader's own wording
 * follows the transcript's. A client pack's conversation starts with the client's opening line,
 * before the user's first turn: it reads "Client (Opening): ...", and turns are still numbered
 * by the user's messages. After it, <user_lines> repeats only the user's messages, one per turn,
 * as the one place the grader copies quotes from: the first live rubric v2 runs found it quoting
 * the other side's line of the same turn as the user's.
 */
export function formatDebriefTranscript(messages: DebriefTranscriptMessage[], mode: Mode = "personal"): string {
  const other = mode === "client" ? "Client" : "Opponent";
  let turn = 0;
  const dialogue = messages
    .map((m) => {
      if (m.role === "user") turn++;
      const when = turn === 0 ? "Opening" : `Turn ${turn}`;
      return `${m.role === "user" ? "User" : other} (${when}): ${m.content}`;
    })
    .join("\n\n");
  const userLines = userMessagesOf(messages)
    .map((text, i) => `Turn ${i + 1}: ${text}`)
    .join("\n");
  return `${dialogue}\n\n<user_lines>\n${userLines}\n</user_lines>`;
}

/** The single user message sent to the debrief model. */
export function buildDebriefUserMessage(conversationText: string, mode: Mode = "personal"): string {
  const tag = mode === "client" ? "conversation_transcript" : "negotiation_transcript";
  return `<${tag}>\n${conversationText}\n</${tag}>\n\nProvide your analysis as a JSON object.`;
}

/** The debrief request body (model, ceiling, temperature 0, prompt and transcript). */
export function debriefRequestBody(system: string, conversationText: string, mode: Mode = "personal") {
  return {
    model: MODEL_ID,
    max_tokens: MAX_TOKENS.debrief,
    temperature: DEBRIEF_TEMPERATURE,
    system,
    messages: [{ role: "user" as const, content: buildDebriefUserMessage(conversationText, mode) }],
  };
}

/** The user's messages in turn order (by role, so an opened transcript's client line is never one). */
export function userMessagesOf(messages: DebriefTranscriptMessage[]): string[] {
  return messages.filter((m) => m.role === "user").map((m) => m.content);
}

/** What the judge prompt is built from, besides the transcript. */
export interface DebriefContext {
  /** The scenario paragraph: a preset's briefing, a custom scenario, or a pack's briefing. */
  scenarioText: string;
  /** Who played the other side: a strategy's label and description, or a pack's client profile. */
  counterpartLabel: string;
  counterpartDescription: string;
  isCustomScenario: boolean;
  prepPlan?: DebriefPrepPlan;
  curveballLabel?: string;
  mode: Mode;
}

/**
 * The whole debrief request for a transcript: the judge prompt, the transcript and the body
 * around them. In Client conversations the prompt is built for the turns the user played (one
 * per user message; fewer than six when they wrapped up); a Personal game is always six.
 */
export function debriefRequest(context: DebriefContext, messages: DebriefTranscriptMessage[]) {
  const system = buildDebriefPrompt(
    context.scenarioText,
    context.counterpartLabel,
    context.counterpartDescription,
    context.isCustomScenario,
    context.prepPlan,
    context.curveballLabel,
    context.mode,
    ...(context.mode === "client" ? [userMessagesOf(messages).length] : [])
  );
  return debriefRequestBody(system, formatDebriefTranscript(messages, context.mode), context.mode);
}

/** A prep plan as the debrief prompt takes it (the route passes one only when a field has content). */
export interface DebriefPrepPlan {
  batna: string;
  walkAway: string;
  openingStrategy: string;
}

/**
 * The context of a client pack's debrief, as the route builds it from a pack session's seal: the
 * pack's briefing as the scenario, the client profile as the counterpart, never custom, Client
 * conversations wording. A Hard game adds its curveball's label (`curveballLabel`), and a game
 * played with "Plan first" its plan (`prepPlan`); with neither it is the context of a plain pack
 * game. The packs evals build their requests with it, so they grade what the route sends.
 */
export function packDebriefContext(
  pack: ServerPack,
  extras: { prepPlan?: DebriefPrepPlan; curveballLabel?: string } = {}
): DebriefContext {
  return {
    scenarioText: packScenario(pack),
    counterpartLabel: pack.profile.label,
    counterpartDescription: pack.profile.summary,
    isCustomScenario: false,
    prepPlan: extras.prepPlan,
    curveballLabel: extras.curveballLabel,
    mode: "client",
  };
}
