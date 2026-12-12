/**
 * Server-only: debrief message shaping, shared by the route and the offline eval harness
 * (tests/eval) so both send exactly the same request (debriefRequestBody). The model id, token
 * ceiling and temperature live in lib/server/model.ts. Never import from client components.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import { DEBRIEF_TEMPERATURE, MAX_TOKENS, MODEL_ID } from "@/lib/server/model";

export interface DebriefTranscriptMessage {
  role: "user" | "assistant";
  content: string;
}

/** Render the transcript as "User (Turn n): ..." / "Opponent (Turn n): ..." blocks. */
export function formatDebriefTranscript(messages: DebriefTranscriptMessage[]): string {
  return messages
    .map(
      (m, i) =>
        `${m.role === "user" ? "User" : "Opponent"} (Turn ${Math.floor(i / 2) + 1}): ${m.content}`
    )
    .join("\n\n");
}

/** The single user message sent to the debrief model. */
export function buildDebriefUserMessage(conversationText: string): string {
  return `<negotiation_transcript>\n${conversationText}\n</negotiation_transcript>\n\nProvide your analysis as a JSON object.`;
}

/** The debrief request body (model, ceiling, temperature 0, prompt and transcript). */
export function debriefRequestBody(system: string, conversationText: string) {
  return {
    model: MODEL_ID,
    max_tokens: MAX_TOKENS.debrief,
    temperature: DEBRIEF_TEMPERATURE,
    system,
    messages: [{ role: "user" as const, content: buildDebriefUserMessage(conversationText) }],
  };
}

/** The user's messages in turn order (every even index of an alternating transcript). */
export function userMessagesOf(messages: DebriefTranscriptMessage[]): string[] {
  return messages.filter((m) => m.role === "user").map((m) => m.content);
}
