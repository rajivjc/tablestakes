/**
 * Server-only: debrief message shaping, shared by the route and the offline eval harness
 * (tests/eval) so both send exactly the same request. The model id and token ceiling live in
 * lib/server/model.ts. Never import from client components.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";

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
