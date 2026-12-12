/**
 * Server-only: read the text of a model response without trusting its shape. Shared by the
 * route and the offline eval so both treat responses the same way.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";

/** The fields of a Messages API response this module reads. */
export interface ModelResponseLike {
  content: ReadonlyArray<{ type: string; text?: unknown }>;
  stop_reason?: string | null;
}

/**
 * Stop reasons whose text is not a finished answer: cut off at the token ceiling or the
 * context window, or declined. Their text is never parsed or shown.
 */
const INCOMPLETE_STOP_REASONS: ReadonlySet<string> = new Set([
  "max_tokens",
  "model_context_window_exceeded",
  "refusal",
]);

export interface ModelText {
  /** Text of the first text block, or "" when there is none or the response is incomplete. */
  text: string;
  /** True when the response stopped before a finished answer (see INCOMPLETE_STOP_REASONS). */
  incomplete: boolean;
}

/**
 * The first `type === "text"` block's text (content[0] can be another block type), and
 * whether the response is incomplete. An incomplete response yields "" so every caller takes
 * its parse-failure path: a truncated JSON object is never parsed or shown.
 */
export function readModelText(response: ModelResponseLike | null | undefined): ModelText {
  const stop = response?.stop_reason;
  const incomplete = typeof stop === "string" && INCOMPLETE_STOP_REASONS.has(stop);
  if (incomplete || !response || !Array.isArray(response.content)) {
    return { text: "", incomplete };
  }
  const block = response.content.find((b) => b?.type === "text" && typeof b.text === "string");
  return { text: block ? (block.text as string) : "", incomplete: false };
}
