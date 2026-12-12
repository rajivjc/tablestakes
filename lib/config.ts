/**
 * Shared constants for client and server code. Client-safe: no prompt material and no model
 * settings (those live in a module the build keeps out of client code).
 */

/** A negotiation is always this many turns. The server enforces it; the client displays it. */
export const TOTAL_TURNS = 6;
