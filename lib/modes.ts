/**
 * The two practice modes, and the setup preferences saved in localStorage. Client-safe.
 *
 * - Client conversations (the default): client packs or a custom scenario, the evidence
 *   scorecard, the client's profile revealed after the review. No share card, no Week Pass,
 *   no strategy guess.
 * - Personal: the original presets (salary, vendor pricing, client pushback), a chosen or
 *   Random opponent strategy with the guess, the share card and the Week Pass card.
 */

export type Mode = "client" | "personal";

export const MODES: readonly Mode[] = ["client", "personal"];

export const DEFAULT_MODE: Mode = "client";

export const MODE_LABELS: Record<Mode, string> = {
  client: "Client conversations",
  personal: "Personal",
};

export function isMode(value: unknown): value is Mode {
  return typeof value === "string" && (MODES as readonly string[]).includes(value);
}

/** localStorage key for the setup preferences. */
export const PREFS_KEY = "tablestakes-prefs";

export interface Prefs {
  /** Route the Start button through the prep screen. */
  planFirst: boolean;
  mode: Mode;
}

export const DEFAULT_PREFS: Prefs = { planFirst: false, mode: DEFAULT_MODE };

/**
 * Read stored preferences. Anything missing, mistyped or unparseable falls back to the
 * default for that field, so an older value ({"planFirst": true}) keeps its switch and
 * gets the default mode.
 */
export function parsePrefs(raw: string | null | undefined): Prefs {
  if (!raw) return { ...DEFAULT_PREFS };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_PREFS };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { ...DEFAULT_PREFS };
  const p = parsed as Record<string, unknown>;
  return {
    planFirst: typeof p.planFirst === "boolean" ? p.planFirst : DEFAULT_PREFS.planFirst,
    mode: isMode(p.mode) ? p.mode : DEFAULT_PREFS.mode,
  };
}

export function serializePrefs(prefs: Prefs): string {
  return JSON.stringify({ planFirst: prefs.planFirst, mode: prefs.mode });
}
