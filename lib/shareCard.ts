/**
 * Share-card parameters: the only data /card renders, and the only way to build a link to it.
 *
 * Every value is an id, a small integer or a 0/1 flag; there is no field that can carry text, so
 * nothing the user or the model wrote can reach the image. Labels are resolved from ids
 * server-side. Parsing is strict: one canonical spelling per value, no duplicates, short values.
 *
 *   s   score, integer 0–100
 *   st  opponent strategy id (lib/strategies.ts)
 *   d   difficulty id (lib/difficulty.ts)
 *   sc  scenario preset id (lib/scenarios.ts) or "custom"
 *   m   momentum after each of the 6 turns: six integers 0–100, comma-separated
 *   cb  1 if a curveball was thrown, else 0
 *   g   optional: 1 if the user read the opponent's strategy correctly, 0 if not (GUESS-1)
 *
 * Unknown extra parameters are ignored and never rendered.
 */

import { DIFFICULTIES, type Difficulty } from "./difficulty";
import { SCENARIOS } from "./scenarios";
import { STRATEGIES } from "./strategies";
import { TOTAL_TURNS } from "./config";

export interface CardData {
  score: number;
  strategyId: string;
  difficulty: Difficulty;
  /** A preset id from lib/scenarios.ts, or "custom" */
  scenarioId: string;
  momentum: number[];
  curveball: boolean;
  /** undefined when the session had no strategy guess */
  readStrategy?: boolean;
}

export type CardParseResult = { ok: true; data: CardData } | { ok: false };

export const CARD_PATH = "/card";
export const CARD_KEYS = ["s", "st", "d", "sc", "m", "cb", "g"] as const;
const REQUIRED_KEYS = ["s", "st", "d", "sc", "m", "cb"] as const;
/** Longest legitimate value is m = "100,100,100,100,100,100" (23 chars). */
export const CARD_MAX_VALUE_LENGTH = 32;
export const CARD_MOMENTUM_POINTS = TOTAL_TURNS;

const STRATEGY_IDS = STRATEGIES.map((s) => s.id);
const DIFFICULTY_IDS = DIFFICULTIES.map((d) => d.id);
const SCENARIO_IDS = [...SCENARIOS.map((s) => s.id), "custom"];

/** "0"…"100" with no sign, leading zero, decimal point, exponent or whitespace. */
const CANONICAL_INT = /^(?:0|[1-9]\d{0,2})$/;

function parseScore(value: string): number | null {
  if (!CANONICAL_INT.test(value)) return null;
  const n = Number(value);
  return n <= 100 ? n : null;
}

type ParamSource = Pick<URLSearchParams, "getAll">;

export function parseCardParams(params: ParamSource): CardParseResult {
  const fail: CardParseResult = { ok: false };
  const values: Partial<Record<(typeof CARD_KEYS)[number], string>> = {};
  for (const key of CARD_KEYS) {
    const all = params.getAll(key);
    if (all.length > 1) return fail;
    if (all.length === 1) {
      if (all[0].length > CARD_MAX_VALUE_LENGTH) return fail;
      values[key] = all[0];
    }
  }
  for (const key of REQUIRED_KEYS) {
    if (values[key] === undefined) return fail;
  }

  const score = parseScore(values.s as string);
  if (score === null) return fail;
  if (!STRATEGY_IDS.includes(values.st as string)) return fail;
  if (!(DIFFICULTY_IDS as string[]).includes(values.d as string)) return fail;
  if (!SCENARIO_IDS.includes(values.sc as string)) return fail;

  const parts = (values.m as string).split(",");
  if (parts.length !== CARD_MOMENTUM_POINTS) return fail;
  const momentum = parts.map(parseScore);
  if (momentum.some((n) => n === null)) return fail;

  if (values.cb !== "0" && values.cb !== "1") return fail;
  if (values.g !== undefined && values.g !== "0" && values.g !== "1") return fail;

  return {
    ok: true,
    data: {
      score,
      strategyId: values.st as string,
      difficulty: values.d as Difficulty,
      scenarioId: values.sc as string,
      momentum: momentum as number[],
      curveball: values.cb === "1",
      ...(values.g !== undefined ? { readStrategy: values.g === "1" } : {}),
    },
  };
}

/** Shape of a stored session that the card needs (lib/storage.ts SessionResult). */
export interface CardSource {
  score?: unknown;
  strategy?: { id?: unknown } | null;
  difficulty?: unknown;
  /** description is never read; listed so a stored scenario object can be passed as is */
  scenario?: { title?: unknown; isCustom?: unknown; description?: unknown } | null;
  momentum?: unknown;
  curveballLabel?: unknown;
  strategyGuess?: { correct?: unknown } | null;
}

function toCardInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const n = Math.round(value);
  return n >= 0 && n <= 100 ? n : null;
}

/**
 * Build the /card URL (path and query, canonical order) for a stored session, or null if any
 * field cannot be represented, so the client never links to a card the server would reject.
 * - scenario: a preset is matched by its label (sessions store the label as `title`); a custom
 *   scenario, or a title that is not a preset label, becomes "custom". Its text is never used.
 * - momentum: the last 6 values (stored sessions hold exactly 6; older data may lead with the
 *   opening 50), each rounded; fewer than 6, or any value outside 0–100, gives null.
 */
export function buildCardUrl(result: CardSource | null | undefined): string | null {
  if (!result || typeof result !== "object") return null;

  const score = toCardInt(result.score);
  if (score === null) return null;

  const strategyId = result.strategy && typeof result.strategy.id === "string" ? result.strategy.id : null;
  if (!strategyId || !STRATEGY_IDS.includes(strategyId)) return null;

  const difficulty = typeof result.difficulty === "string" ? result.difficulty : null;
  if (!difficulty || !(DIFFICULTY_IDS as string[]).includes(difficulty)) return null;

  const scenario = result.scenario;
  const preset =
    scenario && scenario.isCustom !== true && typeof scenario.title === "string"
      ? SCENARIOS.find((s) => s.label === scenario.title)
      : undefined;
  const scenarioId = preset ? preset.id : "custom";

  if (!Array.isArray(result.momentum) || result.momentum.length < CARD_MOMENTUM_POINTS) return null;
  const momentum = result.momentum.slice(-CARD_MOMENTUM_POINTS).map(toCardInt);
  if (momentum.some((n) => n === null)) return null;

  const params = new URLSearchParams();
  params.set("s", String(score));
  params.set("st", strategyId);
  params.set("d", difficulty);
  params.set("sc", scenarioId);
  params.set("m", momentum.join(","));
  params.set("cb", typeof result.curveballLabel === "string" && result.curveballLabel ? "1" : "0");
  const guess = result.strategyGuess;
  if (guess && typeof guess === "object" && typeof guess.correct === "boolean") {
    params.set("g", guess.correct ? "1" : "0");
  }
  // URLSearchParams encodes "," as %2C; keep the canonical, readable form
  return `${CARD_PATH}?${params.toString().replace(/%2C/g, ",")}`;
}

/** Display labels for a parsed card, resolved from ids. */
export function cardLabels(data: CardData): { strategy: string; difficulty: string; scenario: string } {
  return {
    strategy: STRATEGIES.find((s) => s.id === data.strategyId)?.label ?? "Unknown",
    difficulty: DIFFICULTIES.find((d) => d.id === data.difficulty)?.label ?? "Unknown",
    scenario: data.scenarioId === "custom" ? "Custom scenario" : SCENARIOS.find((s) => s.id === data.scenarioId)?.label ?? "Custom scenario",
  };
}
