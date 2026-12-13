/**
 * Shared constants for client and server code. Client-safe: no prompt material and no model
 * settings (those live in a module the build keeps out of client code).
 */
import type { Mode } from "./modes";

/** A negotiation has at most this many turns (always exactly this many in Personal mode). The server enforces it; the client displays it. */
export const TOTAL_TURNS = 6;

/**
 * Client conversations can be wrapped up from this turn: the user's message on it is the last,
 * the client replies once, and the review follows. Personal games always run to TOTAL_TURNS.
 */
export const WRAP_UP_FROM_TURN = 4;

/**
 * True when the user may wrap up on turn `turn` (the turn about to be sent): Client
 * conversations, from WRAP_UP_FROM_TURN up to the turn before the last (the last ends anyway).
 */
export function canWrapUpOn(turn: number, mode: Mode): boolean {
  return mode === "client" && Number.isInteger(turn) && turn >= WRAP_UP_FROM_TURN && turn < TOTAL_TURNS;
}

/**
 * True when a finished game of `turns` turns is complete in this mode: Personal exactly
 * TOTAL_TURNS; Client conversations WRAP_UP_FROM_TURN to TOTAL_TURNS (fewer when wrapped up).
 */
export function isFinishedTurnCount(turns: number, mode: Mode): boolean {
  if (!Number.isInteger(turns)) return false;
  return mode === "client" ? turns >= WRAP_UP_FROM_TURN && turns <= TOTAL_TURNS : turns === TOTAL_TURNS;
}
