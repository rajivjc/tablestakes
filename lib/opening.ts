/**
 * Client packs: the client speaks first. Client-safe.
 *
 * A pack conversation starts with the "open" request: the server seals the session and returns
 * one of the pack's fixed opening lines (it picks which) with its MAC (turn 0). The game keeps the opening apart from the
 * turns (so every turn-indexed view stays as it was) and puts it back in front of the messages
 * and MACs on every request: `wireMessages` and `wireMacs`. Personal games and custom client
 * scenarios have no opening; the user speaks first.
 */
import type { Difficulty } from "./difficulty";

export interface Opening {
  /** The client's opening line, exactly as the server sent it. */
  content: string;
  /** Its MAC (turn 0), opaque to the browser. */
  mac: string;
}

interface WireMessage {
  role: "user" | "assistant";
  content: string;
}

const MAC_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const TOKEN_PATTERN = /^s1\.[A-Za-z0-9_-]{40,1000}$/;

/** The conversation as the server checks it: the opening (if any) first, then the turns. */
export function wireMessages<T extends WireMessage>(opening: Opening | null, messages: readonly T[]): WireMessage[] {
  return opening ? [{ role: "assistant", content: opening.content }, ...messages] : [...messages];
}

/** The reply MACs as the server checks them: the opening's first, then one per turn. */
export function wireMacs(opening: Opening | null, macs: readonly string[]): string[] {
  return opening ? [opening.mac, ...macs] : [...macs];
}

/**
 * Split a conversation as sent (and as saved in a snapshot) back into the opening and the
 * turns. Null when `opened` is set but the conversation does not start with the client.
 */
export function splitOpening<T extends WireMessage>(
  opened: boolean,
  messages: readonly T[],
  macs: readonly string[]
): { opening: Opening | null; messages: T[]; macs: string[] } | null {
  if (!opened) return { opening: null, messages: [...messages], macs: [...macs] };
  const first = messages[0];
  if (!first || first.role !== "assistant" || typeof macs[0] !== "string") return null;
  return { opening: { content: first.content, mac: macs[0] }, messages: messages.slice(1), macs: macs.slice(1) };
}

export type OpeningResult =
  | { ok: true; opening: Opening; sessionToken: string }
  /** `status` is the HTTP status (0 when the request did not complete or the reply was unusable). */
  | { ok: false; status: number; error: string };

const GENERIC_ERROR = "Something went wrong. Try again.";

/**
 * Ask the server to open a pack conversation. Reads the reply defensively: the line, its MAC and
 * the token must all be present and well formed, or the result is a failure the user can retry.
 */
export async function requestOpening(packId: string, difficulty: Difficulty): Promise<OpeningResult> {
  let res: Response;
  try {
    res = await fetch("/api/negotiate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "open", mode: "client", packId, difficulty }),
    });
  } catch {
    return { ok: false, status: 0, error: GENERIC_ERROR };
  }
  const data: unknown = await res.json().catch(() => null);
  const d = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  if (!res.ok) {
    return { ok: false, status: res.status, error: typeof d.error === "string" && d.error ? d.error : GENERIC_ERROR };
  }
  const { message, replyMac, sessionToken } = d;
  if (
    typeof message !== "string" ||
    !message.trim() ||
    typeof replyMac !== "string" ||
    !MAC_PATTERN.test(replyMac) ||
    typeof sessionToken !== "string" ||
    !TOKEN_PATTERN.test(sessionToken)
  ) {
    return { ok: false, status: 0, error: GENERIC_ERROR };
  }
  return { ok: true, opening: { content: message, mac: replyMac }, sessionToken };
}
