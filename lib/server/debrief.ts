/**
 * Server-only: debrief request settings and message shaping, shared by the route and the
 * offline eval harness (tests/eval) so both send exactly the same request. Never import from
 * client components.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";

/** Model and token ceiling for the debrief call. Changing these changes production behaviour. */
export const DEBRIEF_MODEL = "claude-haiku-4-5-20251001";
export const DEBRIEF_MAX_TOKENS = 1000;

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
