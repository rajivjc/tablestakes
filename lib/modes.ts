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
  /**
   * The mode History last showed, chosen with its own switch. null (the default): History
   * opens on the current mode. Changing the mode on setup clears it.
   */
  historyMode: Mode | null;
  /**
   * The voice input note (who turns speech into text) has been shown once in this browser.
   * Present only when true; older values read as not shown.
   */
  voiceNoteSeen?: true;
}

export const DEFAULT_PREFS: Prefs = { planFirst: false, mode: DEFAULT_MODE, historyMode: null };

/**
 * Read stored preferences. Anything missing, mistyped or unparseable falls back to the
 * default for that field, so an older value ({"planFirst": true}) keeps its switch and
 * gets the default mode, and a value from before History had its own switch opens History
 * on the current mode.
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
    historyMode: isMode(p.historyMode) ? p.historyMode : DEFAULT_PREFS.historyMode,
    ...(p.voiceNoteSeen === true ? { voiceNoteSeen: true as const } : {}),
  };
}

/**
 * The known fields only; historyMode is written only when History has its own choice, and
 * voiceNoteSeen only once the note has been shown.
 */
export function serializePrefs(prefs: Prefs): string {
  return JSON.stringify({
    planFirst: prefs.planFirst,
    mode: prefs.mode,
    ...(isMode(prefs.historyMode) ? { historyMode: prefs.historyMode } : {}),
    ...(prefs.voiceNoteSeen === true ? { voiceNoteSeen: true } : {}),
  });
}

/** The mode History opens on: its own last choice, else the current mode (by default the stored one). */
export function historyModeOf(prefs: Prefs, current: Mode = prefs.mode): Mode {
  return prefs.historyMode ?? current;
}

/** Stored preferences, or the defaults when storage is unavailable. Browser only. */
export function readPrefs(): Prefs {
  try {
    return parsePrefs(localStorage.getItem(PREFS_KEY));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/**
 * Merge a change into the stored preferences, keeping the fields it does not name. Fails
 * silently when storage is unavailable. Browser only.
 */
export function updatePrefs(patch: Partial<Prefs>): Prefs {
  const next: Prefs = { ...readPrefs(), ...patch };
  try {
    localStorage.setItem(PREFS_KEY, serializePrefs(next));
  } catch {
    // ignore
  }
  return next;
}
