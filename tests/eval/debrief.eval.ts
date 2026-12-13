/**
 * Score-reliability harness for the debrief grader.
 *
 *   npm run eval:debrief -- --yes            # live: calls the API (needs ANTHROPIC_API_KEY)
 *   EVAL_MOCK=1 npm run eval:debrief -- --yes  # mock: seeded stub client, no key, no network
 *
 * Without --yes it prints the token/cost estimate and exits without calling anything.
 * Not part of `npm test` (vitest only picks up tests/**\/*.test.ts and excludes tests/eval).
 *
 * The request is built exactly as app/api/negotiate/route.ts builds it: same prompt builder,
 * same server-side strategy or pack lookup, same request body (model, max_tokens, temperature 0
 * from lib/server/debrief.ts), same text extraction, and the same parser and quote verification
 * (parseDebriefResponse), with the overall score computed from the levels.
 *
 * Reports, per mode and against the current rubric's scorecard: per-competency modal-level
 * agreement across runs, the spread (SD) of the derived overall score, Spearman rho against the
 * labelled order, weak-over-strong inversions, the verbatim-quote rate, parse failures, minimal
 * pairs (the same transcript with one user line improved or broken: did the targeted
 * competency move the right way?), and per-call latency (p50, p95, max). With both modes, also
 * how many modal levels differ between the Personal and Client wording of the same fixture.
 * The packs set adds the order within each pack, quotes of the client's opening line, and a
 * per-pack table. The packs-context set adds, per fixture, the curveball or the plan the judge
 * was given, the plan-adherence score of each plan fixture, whether "follows" > "mixed" >
 * "drifts" by that score, and the order of the Hard fixtures by mean overall.
 *
 * Env:
 *   EVAL_SET           presets (default) | packs | packs-context. "presets" is the published set
 *                      in fixtures/ (the Personal presets played with strategies). "packs" is
 *                      fixtures-packs/: the six client packs, each transcript opening with the
 *                      pack's own first line, graded exactly as the route grades a pack debrief
 *                      (debriefRequest with packDebriefContext), with no curveball and no plan.
 *                      "packs-context" is fixtures-packs-context/: pack games whose judge prompt
 *                      carries a Hard game's curveball or a "Plan first" plan, built the same way
 *                      with the curveball's label or the plan. Packs are graded in the client
 *                      wording only.
 *   EVAL_MODE          personal (default) | client | both, for the presets set. "client" builds
 *                      the Client conversations wording of the judge prompt (context line, wording
 *                      rule, "Client" transcript labels) for the same fixtures, as the route does
 *                      for a client session played with a strategy; "both" runs every fixture in
 *                      each mode. With a packs set it must be client or unset.
 *   EVAL_RUNS          runs per fixture (default 20)
 *   EVAL_CONCURRENCY   parallel requests (default 3)
 *   EVAL_MOCK=1        use the seeded stub client
 *   EVAL_SEED          mock seed (default 1)
 *   EVAL_OUT_DIR       where results are written (default eval-results/, git-ignored)
 *   EVAL_PRICE_INPUT_PER_MTOK / EVAL_PRICE_OUTPUT_PER_MTOK  USD per million tokens for the
 *                      estimate; defaults are the public list price for the model at the time
 *                      of writing; check the provider's pricing page and override if stale.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { buildDebriefPrompt } from "@/lib/prompts";
import { parseDebriefResponse, parseResponse } from "@/lib/parseResponse";
import { COMPETENCY_IDS, RUBRIC_VERSION, isCompetencyId, type CompetencyId } from "@/lib/rubric";
import { isVerbatim } from "@/lib/scorecard";
import type { Mode } from "@/lib/modes";
import { TOTAL_TURNS, WRAP_UP_FROM_TURN } from "@/lib/config";
import { CLIENT_PACKS } from "@/lib/packs";
import { SCENARIOS } from "@/lib/scenarios";
import { validateInput } from "@/lib/security";
import { getServerStrategyById } from "@/lib/server/strategies";
import { getServerDifficultyById } from "@/lib/server/difficulty";
import { getServerPackById } from "@/lib/server/packs";
import { getServerCurveballById } from "@/lib/server/curveballs";
import { CURVEBALL_TURNS } from "@/lib/server/sessionSeal";
import { DEBRIEF_TEMPERATURE, MODEL_DEADLINE_MS, MODEL_ID, MODEL_MAX_RETRIES, MODEL_TIMEOUT_MS, MAX_TOKENS } from "@/lib/server/model";
import { readModelText } from "@/lib/server/modelText";
import {
  debriefRequest,
  debriefRequestBody,
  formatDebriefTranscript,
  packDebriefContext,
  userMessagesOf,
  type DebriefPrepPlan,
  type DebriefTranscriptMessage,
} from "@/lib/server/debrief";
import {
  estimateTokens,
  fail,
  fmt,
  hash,
  intEnv,
  latencySummary,
  mean,
  modalShare,
  ms,
  numEnv,
  pct,
  prng,
  runPool,
  spearman,
  stdev,
  uniquePath,
} from "./shared";

// ---------- types ----------

type Tier = "strong" | "mediocre" | "weak";
/** How a plan fixture's conversation keeps to its plan, best first. */
type Adherence = "follows" | "mixed" | "drifts";
const ADHERENCE: readonly Adherence[] = ["follows", "mixed", "drifts"];

interface PairSpec {
  /** id of the fixture this one varies */
  base: string;
  competency: CompetencyId;
  /** the changed line should move the competency this way */
  direction: "better" | "worse";
  /** the one user turn that differs from the base */
  turn: number;
}

interface Fixture {
  id: string;
  synthetic: boolean;
  tier: Tier;
  /** Presets set: the preset scenario and the strategy that played the other side. */
  scenarioId?: string;
  strategyId?: string;
  /** Packs sets: the client pack. Its messages start with the pack's opening line. */
  packId?: string;
  difficulty: string;
  /**
   * Packs-context set, Hard fixtures only (and every Hard fixture): the curveball the game was
   * sealed with and the turn whose client reply brings it in (3 or 4, as the route picks). The
   * judge gets its label, as the route sends it.
   */
  curveball?: { id: string; turn: number };
  /** Packs-context set: the plan made with "Plan first", sent to the judge as the route sends it... */
  prepPlan?: DebriefPrepPlan;
  /** ...and how well the conversation follows it, by the author's judgement. */
  adherence?: Adherence;
  /** Ranked six-turn fixtures only (1 = best, unique). Minimal-pair variants and wrapped-up games have none. */
  expectedRank?: number;
  /**
   * Packs sets, a game the user wrapped up (4 or 5 turns) only, and every such game: its place
   * among its pack's ranked fixtures, six-turn and wrapped-up together (1 = best). The pack's
   * six-turn fixtures take the other places in tier order (strong, mediocre, weak).
   */
  packRank?: number;
  rationale: string;
  pair?: PairSpec;
  messages: DebriefTranscriptMessage[];
}

interface PreparedRequest {
  fixture: Fixture;
  mode: Mode;
  system: string;
  conversationText: string;
  userMessages: string[];
  /** The exact request body the route would send for this transcript. */
  body: ReturnType<typeof debriefRequestBody>;
  /** Packs sets: the client's opening line (never a source of evidence). */
  opening?: string;
  /** Packs-context set: the curveball's label as sent to the judge. */
  curveballLabel?: string;
}

interface CallResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

interface DebriefClient {
  create(req: PreparedRequest, runIndex: number): Promise<CallResult>;
}

interface RunRecord {
  fixtureId: string;
  mode: Mode;
  /** Wall-clock time of the call, in ms; null when the call threw. */
  latencyMs: number | null;
  run: number;
  /** false = parse failure or call error */
  parsed: boolean;
  /** derived overall score; null when unparsed or fewer than 2 competencies observed */
  overall: number | null;
  /** level per competency after verification; empty when unparsed */
  levels: Partial<Record<CompetencyId, number>>;
  quotes: number;
  verifiedQuotes: number;
  rewrites: number;
  verifiedRewrites: number;
  parseFailure: boolean;
  callError: string | null;
  inputTokens: number;
  outputTokens: number;
  /**
   * Packs set: quotes returned (evidence, rewrite originals, flags) that are words of the client's
   * opening line and of no user message, i.e. the grader quoting the client...
   */
  openingQuotes: number;
  /** ...and how many of those were still there after verification (expected 0). */
  openingQuotesKept: number;
  /** Quotes in the opening that are also verbatim in a user message (the user echoed the client): valid evidence, counted apart. */
  openingQuotesShared: number;
  /** The plan-adherence score the reply gave (0-100, as the route parses it); null when it gave none or did not parse. */
  planScore: number | null;
}

type FixtureSet = "presets" | "packs" | "packs-context";

// ---------- config ----------

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = join(HERE, "..", "..");
const RESULTS_DIR = process.env.EVAL_OUT_DIR || join(REPO_ROOT, "eval-results");

const MOCK = process.env.EVAL_MOCK === "1";
const SET_ENV = process.env.EVAL_SET ?? "";
const SET: FixtureSet =
  SET_ENV === "" || SET_ENV === "presets"
    ? "presets"
    : SET_ENV === "packs" || SET_ENV === "packs-context"
      ? SET_ENV
      : fail(`EVAL_SET must be presets, packs or packs-context (got "${SET_ENV}")`);
/** Both packs sets: client packs, each transcript opening with the pack's line, client wording only. */
const PACK_SET = SET !== "presets";
const SET_DIRS: Record<FixtureSet, string> = { presets: "fixtures", packs: "fixtures-packs", "packs-context": "fixtures-packs-context" };
// EVAL_FIXTURE_DIR (tests only) reads the set from another directory, to check the loader refuses bad
// fixtures. Mock runs only: a live run always grades the set it reports.
if (process.env.EVAL_FIXTURE_DIR && !MOCK) fail("EVAL_FIXTURE_DIR is for mock runs only (EVAL_MOCK=1)");
const FIXTURE_DIR = process.env.EVAL_FIXTURE_DIR || join(HERE, SET_DIRS[SET]);
const MODE_ENV = process.env.EVAL_MODE ?? "";
const MODES: Mode[] =
  PACK_SET
    ? MODE_ENV === "" || MODE_ENV === "client"
      ? ["client"]
      : fail(`EVAL_SET=${SET} grades client packs in the client wording only: EVAL_MODE must be client or unset (got "${MODE_ENV}")`)
    : MODE_ENV === "" || MODE_ENV === "personal"
      ? ["personal"]
      : MODE_ENV === "client"
        ? ["client"]
        : MODE_ENV === "both"
          ? ["personal", "client"]
          : fail(`EVAL_MODE must be personal, client or both (got "${MODE_ENV}")`);
const RUNS = intEnv("EVAL_RUNS", 20);
const CONCURRENCY = intEnv("EVAL_CONCURRENCY", 3);
const SEED = intEnv("EVAL_SEED", 1);
const PRICE_IN = numEnv("EVAL_PRICE_INPUT_PER_MTOK", 1);
const PRICE_OUT = numEnv("EVAL_PRICE_OUTPUT_PER_MTOK", 5);
const CONFIRMED = process.argv.slice(2).includes("--yes");
/** The pack whose judge prompt is hashed into a packs result (the prompt differs per pack; packs-context hashes each fixture's instead). */
const PROMPT_SHA_PACK = CLIENT_PACKS[0].id;

// ---------- fixtures ----------

/** Message index of a user turn: after a pack's opening line, every turn sits one later. */
function userIndex(turn: number, opened: boolean): number {
  return (turn - 1) * 2 + (opened ? 1 : 0);
}

/** A fixture's turns: its user messages (after a pack's opening line). */
function fixtureTurns(f: Fixture, opened: boolean): number {
  return Math.floor((f.messages.length - (opened ? 1 : 0)) / 2);
}

/** Tier order within a pack: strong first. */
const TIER_ORDER: Record<Tier, number> = { strong: 0, mediocre: 1, weak: 2 };

/**
 * A pack's ranked fixtures, best first: its six-turn ranked fixtures in tier order, with each
 * wrapped-up game put at its packRank. Minimal pairs are not ranked.
 */
function packOrder<T extends { id: string; tier: Tier; packId?: string; pair?: unknown; expectedRank?: number | null; packRank?: number | null }>(
  items: T[],
  packId: string
): T[] {
  const inPack = items.filter((f) => f.packId === packId && !f.pair);
  const six = inPack.filter((f) => f.expectedRank !== undefined && f.expectedRank !== null).sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier]);
  const wrapped = inPack.filter((f) => typeof f.packRank === "number").sort((a, b) => (a.packRank as number) - (b.packRank as number));
  const order = [...six];
  for (const w of wrapped) order.splice((w.packRank as number) - 1, 0, w);
  return order;
}

/**
 * Wrapped-up games' pack ranks: unique within the pack, no larger than the pack's ranked count,
 * and consistent with the tiers (the merged order never puts a lower tier above a higher one).
 */
function checkPackRanks(fixtures: Fixture[], opened: boolean) {
  const wrapped = fixtures.filter((f) => f.packRank !== undefined);
  if (wrapped.length === 0) return;
  if (!opened) fail("only the packs sets have wrapped-up games (packRank)");
  for (const packId of new Set(wrapped.map((f) => f.packId as string))) {
    const inPack = fixtures.filter((f) => f.packId === packId && !f.pair);
    const ranksHere = wrapped.filter((f) => f.packId === packId).map((f) => f.packRank as number);
    if (new Set(ranksHere).size !== ranksHere.length) fail(`pack ${packId}: packRank values must be unique within the pack`);
    if (ranksHere.some((r) => r > inPack.length)) fail(`pack ${packId}: packRank is at most ${inPack.length} (the pack's ranked fixtures)`);
    const order = packOrder(fixtures, packId);
    for (let i = 1; i < order.length; i++) {
      if (TIER_ORDER[order[i].tier] < TIER_ORDER[order[i - 1].tier]) {
        fail(`pack ${packId}: packRank puts ${order[i].id} (${order[i].tier}) below ${order[i - 1].id} (${order[i - 1].tier})`);
      }
    }
  }
}

function loadFixtures(): Fixture[] {
  const files = readdirSync(FIXTURE_DIR).filter((f) => f.endsWith(".json")).sort();
  if (files.length === 0) fail(`No fixtures found in ${FIXTURE_DIR}`);
  const opened = PACK_SET;
  const fixtures = files.map((file) => {
    const f = JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8")) as Fixture;
    const where = `fixture ${file}`;
    if (typeof f.id !== "string" || !f.id) fail(`${where}: missing id`);
    if (f.synthetic !== true) fail(`${where}: fixtures must be marked synthetic`);
    if (!["strong", "mediocre", "weak"].includes(f.tier)) fail(`${where}: bad tier`);
    if (typeof f.rationale !== "string" || !f.rationale.trim()) fail(`${where}: missing rationale`);
    // Six turns; a packs fixture may be a game the user wrapped up (4 or 5 turns), as the route accepts
    if (!Array.isArray(f.messages)) fail(`${where}: missing messages`);
    const turns = fixtureTurns(f, opened);
    const lengths = (opened ? [WRAP_UP_FROM_TURN, TOTAL_TURNS - 1, TOTAL_TURNS] : [TOTAL_TURNS]).map((n) => n * 2 + (opened ? 1 : 0));
    if (!lengths.includes(f.messages.length)) {
      fail(`${where}: needs ${lengths.join(" or ")} messages${opened ? " (the opening, then 4 to 6 turns)" : ""}`);
    }
    if (f.pair) {
      if (f.expectedRank !== undefined) fail(`${where}: a minimal pair has no expectedRank`);
      if (!isCompetencyId(f.pair.competency)) fail(`${where}: unknown pair competency`);
      if (!["better", "worse"].includes(f.pair.direction)) fail(`${where}: pair direction must be better or worse`);
      if (turns !== TOTAL_TURNS) fail(`${where}: a minimal pair is a six-turn game`);
    } else if (turns < TOTAL_TURNS) {
      if (f.expectedRank !== undefined) fail(`${where}: a wrapped-up game is ranked within its pack (packRank), not by expectedRank`);
      if (!Number.isInteger(f.packRank) || (f.packRank as number) < 1) fail(`${where}: a wrapped-up game needs packRank (an integer from 1)`);
    } else if (!Number.isInteger(f.expectedRank)) {
      fail(`${where}: expectedRank must be an integer`);
    }
    if (turns === TOTAL_TURNS && f.packRank !== undefined) fail(`${where}: packRank is for wrapped-up games (4 or 5 turns) only`);
    if (opened) {
      // A pack transcript opens with one of the pack's own opening lines, word for word, as the
      // route requires of a pack debrief (anything else is a 400 there). The fixtures use the
      // first line; any of the pack's lines is accepted.
      const pack = getServerPackById(f.packId);
      if (!pack) fail(`${where}: unknown packId ${String(f.packId)}`);
      if (f.messages[0].role !== "assistant" || !pack.openingLines.includes(f.messages[0].content)) {
        fail(`${where}: the first message must be one of pack ${pack.id}'s opening lines, exactly as lib/server/packs.ts has it`);
      }
      checkPackContext(f, where);
    } else if (f.curveball !== undefined || f.prepPlan !== undefined || f.adherence !== undefined) {
      fail(`${where}: the presets set has no curveball or plan (pack fixtures with them are in EVAL_SET=packs-context)`);
    }
    f.messages.forEach((m, i) => {
      const expected = (i + (opened ? 1 : 0)) % 2 === 0 ? "user" : "assistant";
      if (m.role !== expected) fail(`${where}: message ${i} should be ${expected}`);
      const check = validateInput(m.content);
      if (!check.valid) fail(`${where}: message ${i} fails route validation (${check.reason})`);
    });
    return f;
  });
  const ids = new Set(fixtures.map((f) => f.id));
  if (ids.size !== fixtures.length) fail("fixture ids must be unique");
  const ranked = fixtures.filter((f) => f.expectedRank !== undefined);
  const ranks = new Set(ranked.map((f) => f.expectedRank));
  if (ranks.size !== ranked.length) fail("expectedRank values must be unique");
  checkPackRanks(fixtures, opened);
  // A minimal pair differs from its base in exactly one message: the stated user turn
  for (const f of fixtures.filter((x) => x.pair)) {
    const base = fixtures.find((x) => x.id === f.pair!.base && !x.pair);
    if (!base) fail(`fixture ${f.id}: pair base ${f.pair!.base} not found`);
    if (base.packId !== f.packId) fail(`fixture ${f.id}: a pair and its base share one pack`);
    const diff = f.messages.map((m, i) => (m.content !== base.messages[i].content ? i : -1)).filter((i) => i >= 0);
    if (diff.length !== 1 || diff[0] !== userIndex(f.pair!.turn, opened)) {
      fail(`fixture ${f.id}: must differ from ${base.id} in user turn ${f.pair!.turn} only`);
    }
  }
  return fixtures;
}

/** Longest plan field the Prep screen accepts. */
const PLAN_FIELD_MAX = 500;

/**
 * A pack fixture's difficulty, curveball and plan. A Hard game always has a curveball, so a Hard
 * fixture must name one (a known id, landing on turn 3 or 4 as the route picks), and only a Hard
 * fixture may; a plan has three string fields, at least one with content, each passing the
 * route's validation, and comes with its adherence label. The packs set (as published) has
 * neither; every packs-context fixture has at least one.
 */
function checkPackContext(f: Fixture, where: string) {
  if (!getServerDifficultyById(f.difficulty)) fail(`${where}: unknown difficulty ${String(f.difficulty)}`);
  if (f.difficulty === "hard" && f.curveball === undefined) {
    fail(`${where}: a Hard fixture needs a curveball ({id, turn}): a Hard game always has one`);
  }
  if (f.curveball !== undefined) {
    if (f.difficulty !== "hard") fail(`${where}: only a Hard fixture has a curveball`);
    const c = f.curveball as { id?: unknown; turn?: unknown };
    if (!c || typeof c !== "object" || !getServerCurveballById(c.id)) fail(`${where}: unknown curveball id ${String(c?.id)}`);
    if (!(CURVEBALL_TURNS as readonly unknown[]).includes(c.turn)) fail(`${where}: the curveball lands on turn ${CURVEBALL_TURNS.join(" or ")}`);
  }
  if (f.prepPlan !== undefined) {
    const plan = f.prepPlan as Partial<Record<keyof DebriefPrepPlan, unknown>>;
    const fields = [plan?.batna, plan?.walkAway, plan?.openingStrategy];
    if (!plan || typeof plan !== "object" || fields.some((x) => typeof x !== "string")) {
      fail(`${where}: prepPlan needs batna, walkAway and openingStrategy strings`);
    }
    if (!fields.some((x) => (x as string).trim())) fail(`${where}: an empty plan is not sent to the judge`);
    for (const x of fields as string[]) {
      if (x.length > PLAN_FIELD_MAX) fail(`${where}: a plan field is over ${PLAN_FIELD_MAX} characters`);
      if (x.trim() && !validateInput(x).valid) fail(`${where}: a plan field fails route validation`);
    }
    if (!ADHERENCE.includes(f.adherence as Adherence)) fail(`${where}: a plan fixture needs adherence: ${ADHERENCE.join(", ")}`);
  } else if (f.adherence !== undefined) {
    fail(`${where}: adherence without a prepPlan`);
  }
  if (SET === "packs" && (f.curveball !== undefined || f.prepPlan !== undefined)) {
    fail(`${where}: the packs set grades no curveball and no plan; such fixtures belong in EVAL_SET=packs-context`);
  }
  if (SET === "packs-context" && f.curveball === undefined && f.prepPlan === undefined) {
    fail(`${where}: a packs-context fixture has a curveball or a plan`);
  }
}

/**
 * Mirrors handleDebrief in route.ts for a preset scenario with no prep plan or curveball. In
 * client mode the prompt, the transcript labels and the request wrapper take the Client
 * conversations wording, as for a client session played with a strategy; the scenario is not
 * marked custom, so the two modes differ in wording only.
 */
function preparePreset(fixture: Fixture, mode: Mode): PreparedRequest {
  const scenario = SCENARIOS.find((s) => s.id === fixture.scenarioId);
  if (!scenario) fail(`fixture ${fixture.id}: unknown scenarioId ${fixture.scenarioId}`);
  const strategy = getServerStrategyById(fixture.strategyId);
  if (!strategy) fail(`fixture ${fixture.id}: unknown strategyId ${fixture.strategyId}`);
  // Difficulty is checked as the route checks the token's, but it is not in the grader's prompt
  if (!getServerDifficultyById(fixture.difficulty)) fail(`fixture ${fixture.id}: unknown difficulty`);
  const system = buildDebriefPrompt(scenario.briefing, strategy.label, strategy.description, false, undefined, undefined, mode);
  const conversationText = formatDebriefTranscript(fixture.messages, mode);
  return {
    fixture,
    mode,
    system,
    conversationText,
    userMessages: userMessagesOf(fixture.messages),
    body: debriefRequestBody(system, conversationText, mode),
  };
}

/**
 * A client pack's debrief, built by the route's own helper: the pack's briefing as the scenario,
 * its client profile as the counterpart, never custom, client wording, and a transcript that
 * opens with "Client (Opening): …". A Hard fixture's curveball reaches the judge as its label and
 * a plan fixture's plan as written, as the route sends them from the seal and the request.
 * tests/api-negotiate.test.ts checks that the route sends this same body for a pack game, a Hard
 * pack game with a curveball and a pack game with a plan.
 */
function preparePack(fixture: Fixture): PreparedRequest {
  const pack = getServerPackById(fixture.packId);
  if (!pack) fail(`fixture ${fixture.id}: unknown packId ${fixture.packId}`);
  if (!getServerDifficultyById(fixture.difficulty)) fail(`fixture ${fixture.id}: unknown difficulty`);
  const curveballLabel = fixture.curveball ? getServerCurveballById(fixture.curveball.id)!.label : undefined;
  const body = debriefRequest(packDebriefContext(pack, { prepPlan: fixture.prepPlan, curveballLabel }), fixture.messages);
  return {
    fixture,
    mode: "client",
    system: body.system,
    conversationText: formatDebriefTranscript(fixture.messages, "client"),
    userMessages: userMessagesOf(fixture.messages),
    body,
    opening: fixture.messages[0].content,
    curveballLabel,
  };
}

function prepare(fixture: Fixture, mode: Mode): PreparedRequest {
  return PACK_SET ? preparePack(fixture) : preparePreset(fixture, mode);
}

/** The judge prompt a result is labelled with (its SHA-256 names the exact wording measured). */
function referencePrompt(mode: Mode): string {
  if (PACK_SET) return debriefRequest(packDebriefContext(getServerPackById(PROMPT_SHA_PACK)!), []).system;
  // The reference inputs pinned in tests/debriefPrompt.test.ts
  return buildDebriefPrompt("Scn", "Hardball", "Pushes.", false, undefined, undefined, mode);
}

/**
 * Every string the grader returned as a quote of the user (evidence, rewrite originals,
 * language flags), read leniently from the raw reply before verification.
 */
function rawQuotes(text: string): string[] {
  const raw = parseResponse<Record<string, unknown>>(text);
  if (!raw || typeof raw !== "object") return [];
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
  const out: unknown[] = [];
  for (const c of list(raw.competencies)) for (const e of list(c.evidence)) out.push(e.quote);
  for (const r of list(raw.rewrites)) out.push(r.original);
  for (const f of list(raw.languageFlags)) out.push(f.quote);
  return out.filter((q): q is string => typeof q === "string");
}

// ---------- clients ----------

function realClient(): DebriefClient {
  const client = new Anthropic();
  return {
    async create(req) {
      // Same timeout, retries and overall deadline as the route, so latency is what a user would see
      const res = await client.messages.create(req.body, {
        timeout: MODEL_TIMEOUT_MS.debrief,
        maxRetries: MODEL_MAX_RETRIES,
        signal: AbortSignal.timeout(MODEL_DEADLINE_MS),
      });
      // Same extraction as the route: first text block; a truncated reply reads as "".
      return {
        text: readModelText(res).text,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
      };
    },
  };
}

/**
 * Stub client: seeded pseudo-random scorecard JSON. Levels drift with the fixture's tier, a
 * minimal pair moves its competency one level the labelled way, about 1 in 10 quotes is
 * paraphrased (so verification drops it), in a pack transcript about 1 in 12 quotes is the
 * client's opening line, a pack transcript whose user echoes words of the opening gets a language
 * flag quoting them, a plan fixture gets a plan-adherence score that drifts with its label (left
 * out about 1 in 20 times), and about 1 in 25 replies is malformed, so every part of the report is
 * exercised. The numbers say nothing about the real grader.
 */
function mockClient(): DebriefClient {
  const centre: Record<Tier, number> = { strong: 2.6, mediocre: 1.8, weak: 1.1 };
  const planCentre: Record<Adherence, number> = { follows: 85, mixed: 55, drifts: 25 };
  return {
    async create(req, runIndex) {
      const rand = prng(SEED ^ hash(`${req.fixture.pair?.base ?? req.fixture.id}#${runIndex}`));
      const inputTokens = estimateTokens(req.system) + estimateTokens(req.conversationText);
      if (rand() < 0.04) {
        return { text: "Sorry, here is my analysis: {not valid json", inputTokens, outputTokens: 12 };
      }
      const competencies = COMPETENCY_IDS.map((id, i) => {
        let level = Math.round(centre[req.fixture.tier] + (rand() - 0.5) * 1.2);
        if (rand() < 0.15) level = 0;
        const pair = req.fixture.pair;
        if (pair && pair.competency === id) level += pair.direction === "better" ? 1 : -1;
        level = Math.max(0, Math.min(3, level));
        const turn = (i % req.userMessages.length) + 1;
        const words = req.userMessages[turn - 1].split(" ");
        let quote = rand() < 0.1 ? "a paraphrase of what they said" : words.slice(0, Math.min(8, words.length)).join(" ");
        // Packs: now and then quote the client's opening as the user's, so verification is seen to drop it
        if (req.opening && rand() < 0.08) quote = req.opening.split(" ").slice(0, 6).join(" ");
        return { id, level, evidence: level ? [{ turn, quote }] : [], why: "Mock rating." };
      });
      const first = req.userMessages[0].split(" ").slice(0, 6).join(" ");
      const echo = req.opening ? echoedPhrase(req.opening, req.userMessages) : null;
      const body = {
        competencies,
        rewrites: [{ turn: 1, original: first, better: "A mock stronger line.", competency: "positions" }],
        nextTime: "Mock next step.",
        languageFlags: echo ? [{ turn: echo.turn, quote: echo.quote, issue: "Mock flag." }] : [],
        annotations: Array.from({ length: req.userMessages.length }, (_, i) => `Turn ${i + 1}: mock annotation.`),
        // Plan fixtures only (so the other sets draw the same numbers as before)
        ...(req.fixture.adherence && rand() >= 0.05
          ? {
              planAdherence: {
                score: Math.max(0, Math.min(100, Math.round(planCentre[req.fixture.adherence] + (rand() - 0.5) * 30))),
                assessment: "Mock adherence.",
                stuckTo: [],
                deviations: [],
              },
            }
          : {}),
      };
      const text = rand() < 0.3 ? "```json\n" + JSON.stringify(body) + "\n```" : JSON.stringify(body);
      return { text, inputTokens, outputTokens: estimateTokens(text) };
    },
  };
}

/** Mock only: the longest run of 2 to 6 words of a user message that is also verbatim in the opening. */
function echoedPhrase(opening: string, userMessages: string[]): { turn: number; quote: string } | null {
  for (let len = 6; len >= 2; len--) {
    for (let t = 0; t < userMessages.length; t++) {
      const words = userMessages[t].split(/\s+/).filter(Boolean);
      for (let i = 0; i + len <= words.length; i++) {
        const quote = words.slice(i, i + len).join(" ").replace(/^[^\w]+|[^\w]+$/g, "");
        if (isVerbatim(quote, opening) && isVerbatim(quote, userMessages[t])) return { turn: t + 1, quote };
      }
    }
  }
  return null;
}

// ---------- analysis ----------

type FixtureSummary = ReturnType<typeof summariseFixtures>[number];

/** Per-fixture summary of one mode's records. */
function summariseFixtures(fixtures: Fixture[], records: RunRecord[]) {
  return fixtures.map((f) => {
    const rs = records.filter((r) => r.fixtureId === f.id);
    const parsedRuns = rs.filter((r) => r.parsed);
    const scores = parsedRuns.filter((r) => r.overall !== null).map((r) => r.overall as number);
    const competencies = Object.fromEntries(
      COMPETENCY_IDS.map((id) => {
        const levels = parsedRuns.map((r) => r.levels[id] ?? 0);
        const modal = modalShare(levels);
        return [id, { mean: levels.length ? mean(levels) : null, mode: modal?.mode ?? null, agreement: modal?.share ?? null }];
      })
    ) as Record<CompetencyId, { mean: number | null; mode: number | null; agreement: number | null }>;
    return {
      id: f.id,
      tier: f.tier,
      // Presets name a scenario and strategy, packs a pack (an undefined field is left out of the JSON)
      scenarioId: f.scenarioId,
      strategyId: f.strategyId,
      packId: f.packId,
      difficulty: f.difficulty,
      expectedRank: f.expectedRank ?? null,
      packRank: f.packRank ?? null,
      turns: fixtureTurns(f, PACK_SET),
      pair: f.pair ?? null,
      runs: rs.length,
      parsedRuns: parsedRuns.length,
      scored: scores.length,
      noOverall: parsedRuns.length - scores.length,
      parseFailures: rs.filter((r) => r.parseFailure).length,
      callErrors: rs.filter((r) => r.callError !== null).length,
      mean: scores.length ? mean(scores) : null,
      stdev: scores.length ? stdev(scores) : null,
      min: scores.length ? Math.min(...scores) : null,
      max: scores.length ? Math.max(...scores) : null,
      // Competencies observed (level 1 or more) per parsed run, on average
      observedMean: parsedRuns.length ? mean(parsedRuns.map((r) => COMPETENCY_IDS.filter((id) => (r.levels[id] ?? 0) > 0).length)) : null,
      competencies,
      scores,
    };
  });
}

type PairResult = { id: string; base: string; competency: CompetencyId; direction: "better" | "worse"; correct: boolean | null };

/**
 * Packs set only: per pack, the mean overall of its strong, mediocre and weak transcripts and
 * whether they come out in that order (strictly); its minimal pairs; and, over every call, how
 * often a quote was the client's opening line and whether any such quote survived verification.
 */
function packAnalysis(perFixture: FixtureSummary[], pairs: PairResult[], records: RunRecord[]) {
  const perPack = CLIENT_PACKS.map((pack) => {
    // The pack's six-turn ranked fixtures (wrapped-up games are judged apart, below)
    const ranked = perFixture.filter((f) => f.expectedRank !== null && f.packId === pack.id);
    const tierMean = (tier: Tier) => ranked.find((f) => f.tier === tier)?.mean ?? null;
    const [strong, mediocre, weak] = [tierMean("strong"), tierMean("mediocre"), tierMean("weak")];
    const complete = strong !== null && mediocre !== null && weak !== null;
    return {
      packId: pack.id,
      strong,
      mediocre,
      weak,
      inOrder: complete ? strong > mediocre && mediocre > weak : null,
      pairs: pairs.filter((p) => perFixture.find((f) => f.id === p.id)?.packId === pack.id),
    };
  });
  const judged = perPack.filter((p) => p.inOrder !== null);
  return {
    withinPackOrder: { inOrder: judged.filter((p) => p.inOrder).length, judged: judged.length, packs: CLIENT_PACKS.length },
    openingQuotes: openingQuoteTotals(records),
    perPack,
    wrappedUp: wrappedUpAnalysis(perFixture),
  };
}

/**
 * Packs set: games the user wrapped up (4 or 5 turns). Per pack that has one, its ranked
 * fixtures in the labelled order (six-turn and wrapped-up together, packOrder) with their mean
 * overall, and whether the means fall in that order (strictly); per wrapped-up game, its turns,
 * place and mean, how many competencies its runs observed on average, and whether it lands on
 * its side of the pack's six-turn mediocre game (a strong one above it, a weak one below; a
 * mediocre one is not judged).
 */
function wrappedUpAnalysis(perFixture: FixtureSummary[]) {
  const games = perFixture.filter((f) => f.packRank !== null);
  const packs = [...new Set(games.map((f) => f.packId as string))];
  const perPack = packs.map((packId) => {
    const order = packOrder(perFixture, packId);
    const means = order.map((f) => f.mean);
    const complete = means.every((m) => m !== null);
    return {
      packId,
      order: order.map((f) => ({ id: f.id, tier: f.tier, turns: f.turns, mean: f.mean })),
      inOrder: complete ? means.every((m, i) => i === 0 || (means[i - 1] as number) > (m as number)) : null,
    };
  });
  const judged = perPack.filter((p) => p.inOrder !== null);
  const sixTurnMediocre = (packId?: string) =>
    perFixture.find((f) => f.packId === packId && f.expectedRank !== null && f.tier === "mediocre")?.mean ?? null;
  const rows = games.map((f) => {
    const mediocre = sixTurnMediocre(f.packId);
    const sideOfMediocre =
      f.tier === "mediocre" || f.mean === null || mediocre === null ? null : f.tier === "strong" ? f.mean > mediocre : f.mean < mediocre;
    return {
      id: f.id,
      packId: f.packId,
      turns: f.turns,
      tier: f.tier,
      packRank: f.packRank,
      mean: f.mean,
      observedMean: f.observedMean,
      sixTurnMediocreMean: mediocre,
      sideOfMediocre,
    };
  });
  const sided = rows.filter((g) => g.sideOfMediocre !== null);
  return {
    games: rows,
    perPack,
    inOrder: judged.filter((p) => p.inOrder).length,
    judged: judged.length,
    sideOfMediocre: { holds: sided.filter((g) => g.sideOfMediocre).length, judged: sided.length },
  };
}

/** Both packs sets: quotes of the client's opening line over every call, before and after verification. */
function openingQuoteTotals(records: RunRecord[]) {
  return {
    returned: records.reduce((a, r) => a + r.openingQuotes, 0),
    keptAfterVerification: records.reduce((a, r) => a + r.openingQuotesKept, 0),
    alsoInUserLines: records.reduce((a, r) => a + r.openingQuotesShared, 0),
  };
}

/** Strictly in order, best first; null when a value is missing. */
function strictlyDescending(values: (number | null)[]): boolean | null {
  if (values.some((v) => v === null)) return null;
  return values.every((v, i) => i === 0 || (values[i - 1] as number) > (v as number));
}

/**
 * Packs-context set only. Per plan fixture, the plan-adherence score over the runs that parsed
 * (mean, SD, range, and how many runs gave one); the mean per adherence label and whether
 * "follows" > "mixed" > "drifts" (strictly); plan scores returned on fixtures without a plan
 * (the prompt asks for none). Per Hard fixture, its curveball, the turn it lands on and its mean
 * overall, and whether the Hard fixtures' strong > mediocre > weak by mean overall.
 */
function contextAnalysis(fixtures: Fixture[], perFixture: FixtureSummary[], records: RunRecord[]) {
  const overallOf = (id: string) => perFixture.find((f) => f.id === id)?.mean ?? null;
  const plan = fixtures
    .filter((f) => f.prepPlan)
    .map((f) => {
      const parsedRuns = records.filter((r) => r.fixtureId === f.id && r.parsed);
      const scores = parsedRuns.map((r) => r.planScore).filter((x): x is number => x !== null);
      return {
        id: f.id,
        packId: f.packId,
        adherence: f.adherence as Adherence,
        tier: f.tier,
        parsedRuns: parsedRuns.length,
        withScore: scores.length,
        mean: scores.length ? mean(scores) : null,
        stdev: scores.length ? stdev(scores) : null,
        min: scores.length ? Math.min(...scores) : null,
        max: scores.length ? Math.max(...scores) : null,
        overall: overallOf(f.id),
        scores,
      };
    });
  const byAdherence = Object.fromEntries(
    ADHERENCE.map((a) => {
      const scores = plan.filter((p) => p.adherence === a).flatMap((p) => p.scores);
      return [a, scores.length ? mean(scores) : null];
    })
  ) as Record<Adherence, number | null>;
  const planFixtureIds = new Set(plan.map((p) => p.id));
  const curveballs = fixtures
    .filter((f) => f.curveball)
    .map((f) => ({
      id: f.id,
      packId: f.packId,
      tier: f.tier,
      curveballId: f.curveball!.id,
      label: getServerCurveballById(f.curveball!.id)!.label,
      turn: f.curveball!.turn,
      hasPlan: !!f.prepPlan,
      overall: overallOf(f.id),
    }));
  const hardTierMean = (tier: Tier) => {
    const means = curveballs.filter((c) => c.tier === tier).map((c) => c.overall).filter((x): x is number => x !== null);
    return means.length ? mean(means) : null;
  };
  const hardTiers = { strong: hardTierMean("strong"), mediocre: hardTierMean("mediocre"), weak: hardTierMean("weak") };
  return {
    openingQuotes: openingQuoteTotals(records),
    plan: {
      fixtures: plan,
      meanByAdherence: byAdherence,
      followsOverMixedOverDrifts: strictlyDescending(ADHERENCE.map((a) => byAdherence[a])),
      runsWithoutScore: plan.reduce((a, p) => a + p.parsedRuns - p.withScore, 0),
      parsedRuns: plan.reduce((a, p) => a + p.parsedRuns, 0),
      scoresWithoutPlan: records.filter((r) => !planFixtureIds.has(r.fixtureId) && r.planScore !== null).length,
    },
    curveballs: {
      fixtures: curveballs,
      meanByTier: hardTiers,
      strongOverMediocreOverWeak: strictlyDescending([hardTiers.strong, hardTiers.mediocre, hardTiers.weak]),
    },
  };
}

/** Every reported figure for one mode's records. */
function analyseMode(mode: Mode, fixtures: Fixture[], records: RunRecord[]) {
  const perFixture = summariseFixtures(fixtures, records);

  // Per-competency modal-level agreement: mean over fixtures of the share of runs at the modal level
  const agreement = Object.fromEntries(
    COMPETENCY_IDS.map((id) => {
      const shares = perFixture.map((f) => f.competencies[id].agreement).filter((x): x is number => x !== null);
      return [id, shares.length ? mean(shares) : null];
    })
  ) as Record<CompetencyId, number | null>;
  const sds = perFixture.map((f) => f.stdev).filter((x): x is number => x !== null);
  const meanSd = sds.length ? mean(sds) : null;
  const maxSd = sds.length ? Math.max(...sds) : null;

  // Spearman: expected order (rank 1 = best, so negate) vs mean overall, ranked fixtures only
  // The six-turn ranked fixtures (a wrapped-up game is ranked within its pack only)
  const ranked = perFixture.filter((f) => f.expectedRank !== null && f.mean !== null);
  const rho = spearman(
    ranked.map((f) => -(f.expectedRank as number)),
    ranked.map((f) => f.mean as number)
  );

  // Inversions: every (weak run, strong run) pair of ranked fixtures; share where the weak one scored higher.
  const weakScores = perFixture.filter((f) => f.expectedRank !== null && f.tier === "weak").flatMap((f) => f.scores);
  const strongScores = perFixture.filter((f) => f.expectedRank !== null && f.tier === "strong").flatMap((f) => f.scores);
  let inversions = 0;
  let ties = 0;
  for (const w of weakScores) {
    for (const st of strongScores) {
      if (w > st) inversions++;
      else if (w === st) ties++;
    }
  }
  const inversionPairs = weakScores.length * strongScores.length;

  // Minimal pairs: did the targeted competency's mean level move the labelled way (strictly)?
  const pairs = perFixture
    .filter((f) => f.pair !== null)
    .map((f) => {
      const pair = f.pair as PairSpec;
      const base = perFixture.find((b) => b.id === pair.base)!;
      const before = base.competencies[pair.competency].mean;
      const after = f.competencies[pair.competency].mean;
      const moved = before === null || after === null ? null : after - before;
      const correct = moved === null ? null : pair.direction === "better" ? moved > 0 : moved < 0;
      return {
        id: f.id,
        base: base.id,
        competency: pair.competency,
        direction: pair.direction,
        levelBefore: before,
        levelAfter: after,
        overallBefore: base.mean,
        overallAfter: f.mean,
        correct,
      };
    });
  const judged = pairs.filter((p) => p.correct !== null);
  const pairAccuracy = judged.length ? judged.filter((p) => p.correct).length / judged.length : null;

  const totalQuotes = records.reduce((a, r) => a + r.quotes, 0);
  const totalVerified = records.reduce((a, r) => a + r.verifiedQuotes, 0);
  const totalRewrites = records.reduce((a, r) => a + r.rewrites, 0);
  const totalVerifiedRewrites = records.reduce((a, r) => a + r.verifiedRewrites, 0);

  const attempted = records.filter((r) => r.callError === null).length;
  const parseFailures = records.filter((r) => r.parseFailure).length;
  const callErrors = records.filter((r) => r.callError !== null).length;
  const usage = records.reduce(
    (a, r) => ({ input: a.input + r.inputTokens, output: a.output + r.outputTokens }),
    { input: 0, output: 0 }
  );

  // Latency of every call that returned (parse failures included, call errors not)
  const latency = latencySummary(records.map((r) => r.latencyMs));

  // Fixtures that never got an overall (fewer than 2 competencies observed in every parsed run)
  const noOverallFixtures = perFixture.filter((f) => f.parsedRuns > 0 && f.scored === 0).map((f) => f.id);

  return {
    mode,
    totals: {
      calls: records.length,
      callErrors,
      parseFailures,
      parseFailureRate: attempted ? parseFailures / attempted : null,
      quotes: totalQuotes,
      verifiedQuotes: totalVerified,
      verbatimQuoteRate: totalQuotes ? totalVerified / totalQuotes : null,
      rewrites: totalRewrites,
      verifiedRewrites: totalVerifiedRewrites,
      verbatimRewriteRate: totalRewrites ? totalVerifiedRewrites / totalRewrites : null,
      inputTokens: usage.input,
      outputTokens: usage.output,
      tokenCountsAreEstimates: MOCK,
    },
    latencyMs: latency,
    modalLevelAgreement: agreement,
    overallScoreSd: { mean: meanSd, max: maxSd },
    spearmanVsExpectedRank: rho,
    weakOverStrong: {
      pairs: inversionPairs,
      inversions,
      ties,
      inversionRate: inversionPairs ? inversions / inversionPairs : null,
    },
    minimalPairs: { judged: judged.length, correct: judged.filter((p) => p.correct).length, accuracy: pairAccuracy, pairs },
    noOverall: { fixtures: noOverallFixtures, runs: perFixture.reduce((a, f) => a + f.noOverall, 0) },
    packs: SET === "packs" ? packAnalysis(perFixture, pairs, records) : null,
    context: SET === "packs-context" ? contextAnalysis(fixtures, perFixture, records) : null,
    fixtures: perFixture,
    callErrorSamples: records
      .filter((r) => r.callError)
      .slice(0, 5)
      .map((r) => ({ fixtureId: r.fixtureId, run: r.run, error: r.callError })),
  };
}

type ModeReport = ReturnType<typeof analyseMode>;


/** The markdown section for one mode. */
function modeMarkdown(r: ModeReport): string[] {
  const md: string[] = [];
  md.push(`## Mode: ${r.mode}`);
  md.push("");
  md.push("| Rank | Fixture | Tier | Mean overall | SD | Min | Max | Scored | No overall | Parse fail | Call err | " + COMPETENCY_IDS.map((id) => `${id} (mode, agree)`).join(" | ") + " |");
  md.push("|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---:|" + COMPETENCY_IDS.map(() => "---").join("|") + "|");
  for (const f of r.fixtures) {
    const comp = COMPETENCY_IDS.map((id) => {
      const c = f.competencies[id];
      return c.mode === null ? "n/a" : `${c.mode}, ${pct(c.agreement)}`;
    }).join(" | ");
    md.push(
      `| ${f.expectedRank ?? (f.packRank !== null ? `pack ${f.packRank} (${f.turns} turns)` : "pair")} | ${f.id} | ${f.tier} | ${fmt(f.mean)} | ${fmt(f.stdev)} | ${fmt(f.min, 0)} | ${fmt(f.max, 0)} | ${f.scored}/${f.runs} | ${f.noOverall} | ${f.parseFailures} | ${f.callErrors} | ${comp} |`
    );
  }
  md.push("");
  md.push(`### Minimal pairs (${r.mode})`);
  md.push("");
  if (r.minimalPairs.pairs.length === 0) md.push("None in this set.");
  else {
    md.push("| Variant | Base | Competency | Expected | Level before → after | Overall before → after | Moved the right way |");
    md.push("|---|---|---|---|---|---|---|");
  }
  for (const p of r.minimalPairs.pairs) {
    md.push(
      `| ${p.id} | ${p.base} | ${p.competency} | ${p.direction} | ${fmt(p.levelBefore, 2)} → ${fmt(p.levelAfter, 2)} | ${fmt(p.overallBefore)} → ${fmt(p.overallAfter)} | ${p.correct === null ? "n/a" : p.correct ? "yes" : "no"} |`
    );
  }
  md.push("");
  if (r.packs) {
    md.push(`### Per pack (${r.mode})`);
    md.push("");
    md.push("| Pack | Strong mean | Mediocre mean | Weak mean | Strong > mediocre > weak | Minimal pairs (competency: moved the right way) |");
    md.push("|---|---:|---:|---:|---|---|");
    for (const p of r.packs.perPack) {
      const pairs = p.pairs.map((x) => `${x.competency} ${x.direction}: ${x.correct === null ? "n/a" : x.correct ? "yes" : "no"}`).join("; ") || "none";
      md.push(`| ${p.packId} | ${fmt(p.strong)} | ${fmt(p.mediocre)} | ${fmt(p.weak)} | ${p.inOrder === null ? "n/a" : p.inOrder ? "yes" : "no"} | ${pairs} |`);
    }
    md.push("");
    const w = r.packs.wrappedUp;
    if (w.games.length > 0) {
      md.push(`### Wrapped-up games (${r.mode})`);
      md.push("");
      md.push("Games the user ended at turn 4 or 5, ranked within their pack with its six-turn fixtures (labelled order, best first).");
      md.push("");
      md.push("| Pack | Labelled order (tier, turns: mean overall) | In order |");
      md.push("|---|---|---|");
      for (const p of w.perPack) {
        const order = p.order.map((o) => `${o.id} (${o.tier}, ${o.turns}: ${fmt(o.mean)})`).join(" > ");
        md.push(`| ${p.packId} | ${order} | ${p.inOrder === null ? "n/a" : p.inOrder ? "yes" : "no"} |`);
      }
      md.push("");
      md.push("| Game | Pack | Turns | Tier | Pack rank | Mean overall | Competencies observed (mean) | Six-turn mediocre mean | On its tier's side |");
      md.push("|---|---|---:|---|---:|---:|---:|---:|---|");
      for (const g of w.games) {
        md.push(
          `| ${g.id} | ${g.packId} | ${g.turns} | ${g.tier} | ${g.packRank} | ${fmt(g.mean)} | ${fmt(g.observedMean, 2)} | ${fmt(g.sixTurnMediocreMean)} | ${g.sideOfMediocre === null ? "n/a" : g.sideOfMediocre ? "yes" : "no"} |`
        );
      }
      md.push("");
    }
  }
  if (r.context) {
    md.push(`### Curveballs (${r.mode})`);
    md.push("");
    md.push("| Fixture | Pack | Tier | Curveball | Turn | Mean overall |");
    md.push("|---|---|---|---|---:|---:|");
    for (const c of r.context.curveballs.fixtures) {
      md.push(`| ${c.id} | ${c.packId} | ${c.tier} | ${c.label} (${c.curveballId}) | ${c.turn} | ${fmt(c.overall)} |`);
    }
    md.push("");
    md.push(`### Plan adherence (${r.mode})`);
    md.push("");
    md.push("| Fixture | Pack | Adherence | Tier | Plan score mean | SD | Min | Max | Runs with a score | Mean overall |");
    md.push("|---|---|---|---|---:|---:|---:|---:|---:|---:|");
    for (const p of r.context.plan.fixtures) {
      md.push(
        `| ${p.id} | ${p.packId} | ${p.adherence} | ${p.tier} | ${fmt(p.mean)} | ${fmt(p.stdev)} | ${fmt(p.min, 0)} | ${fmt(p.max, 0)} | ${p.withScore}/${p.parsedRuns} | ${fmt(p.overall)} |`
      );
    }
    md.push("");
  }
  md.push(`### Summary (${r.mode})`);
  md.push("");
  md.push(
    `- **Modal-level agreement per competency** (share of runs at each fixture's most common level, averaged over fixtures): ${COMPETENCY_IDS.map((id) => `${id} ${pct(r.modalLevelAgreement[id])}`).join(", ")}.`
  );
  md.push(`- **SD of the derived overall score:** mean ${fmt(r.overallScoreSd.mean)}, max ${fmt(r.overallScoreSd.max)} points across fixtures.`);
  md.push(`- **Spearman rho (mean overall vs expected order, ranked fixtures):** ${fmt(r.spearmanVsExpectedRank, 3)} — +1 means the grader orders fixtures exactly as labelled.`);
  md.push(`- **Weak-over-strong inversions:** ${pct(r.weakOverStrong.inversionRate)} of ${r.weakOverStrong.pairs.toLocaleString("en-US")} (weak run, strong run) pairs; ties ${r.weakOverStrong.ties}.`);
  md.push(`- **Minimal pairs moved the right way:** ${pct(r.minimalPairs.accuracy)} (${r.minimalPairs.correct} of ${r.minimalPairs.judged}).`);
  if (r.context) {
    const c = r.context;
    const yn = (v: boolean | null) => (v === null ? "n/a" : v ? "yes" : "no");
    md.push(
      `- **Plan adherence** (mean plan score per label): follows ${fmt(c.plan.meanByAdherence.follows)}, mixed ${fmt(c.plan.meanByAdherence.mixed)}, drifts ${fmt(c.plan.meanByAdherence.drifts)}; follows > mixed > drifts: ${yn(c.plan.followsOverMixedOverDrifts)}. Parsed runs on plan fixtures with no plan score: ${c.plan.runsWithoutScore} of ${c.plan.parsedRuns}; plan scores on fixtures without a plan: ${c.plan.scoresWithoutPlan}.`
    );
    md.push(
      `- **Hard fixtures by mean overall** (each with its curveball's label in the judge prompt): strong ${fmt(c.curveballs.meanByTier.strong)}, mediocre ${fmt(c.curveballs.meanByTier.mediocre)}, weak ${fmt(c.curveballs.meanByTier.weak)}; strong > mediocre > weak: ${yn(c.curveballs.strongOverMediocreOverWeak)}.`
    );
  }
  const opening = r.packs?.openingQuotes ?? r.context?.openingQuotes;
  if (r.packs) {
    md.push(
      `- **Order within each pack (strong > mediocre > weak by mean overall):** ${r.packs.withinPackOrder.inOrder} of ${r.packs.withinPackOrder.judged} packs${r.packs.withinPackOrder.judged < r.packs.withinPackOrder.packs ? ` (${r.packs.withinPackOrder.packs - r.packs.withinPackOrder.judged} without a mean for every tier)` : ""}.`
    );
    if (r.packs.wrappedUp.games.length > 0) {
      md.push(
        `- **Wrapped-up games** (4 or 5 turns): in their pack's labelled order with its six-turn fixtures (strictly by mean overall) in ${r.packs.wrappedUp.inOrder} of ${r.packs.wrappedUp.judged} packs; on their tier's side of the pack's six-turn mediocre game (strong above, weak below) ${r.packs.wrappedUp.sideOfMediocre.holds} of ${r.packs.wrappedUp.sideOfMediocre.judged}.`
      );
    }
  }
  if (opening) {
    md.push(
      `- **Quotes of the client's opening line** (words of the opening and of no user message): ${opening.returned} returned before verification, ${opening.keptAfterVerification} kept after it (verification keeps only the user's words, so anything above 0 is a verification fault). Quotes that are in the opening and also in a user message, where the user echoed the client, count as the user's evidence and are listed apart: ${opening.alsoInUserLines}.`
    );
  }
  md.push(
    `- **Fixtures with no overall** (fewer than 2 competencies observed in every run): ${r.noOverall.fixtures.length}${r.noOverall.fixtures.length ? ` (${r.noOverall.fixtures.join(", ")})` : ""}; runs with no overall ${r.noOverall.runs}.`
  );
  md.push(`- **Verbatim quote rate:** ${pct(r.totals.verbatimQuoteRate)} (${r.totals.verifiedQuotes} of ${r.totals.quotes} quotes); rewrites kept ${pct(r.totals.verbatimRewriteRate)}.`);
  md.push(`- **Parse-failure rate:** ${pct(r.totals.parseFailureRate)} (${r.totals.parseFailures} of ${r.totals.calls - r.totals.callErrors} completed calls).`);
  md.push(`- **Call errors:** ${r.totals.callErrors} of ${r.totals.calls}.`);
  md.push(
    `- **Latency per call${MOCK ? " (stub client: times the stub, not the model)" : ""}:** p50 ${ms(r.latencyMs.p50)}, p95 ${ms(r.latencyMs.p95)}, max ${ms(r.latencyMs.max)} over ${r.latencyMs.calls} calls.`
  );
  md.push(`- **Tokens${MOCK ? " (estimated)" : ""}:** ${r.totals.inputTokens.toLocaleString("en-US")} input, ${r.totals.outputTokens.toLocaleString("en-US")} output.`);
  md.push("");
  return md;
}

/**
 * Personal vs Client wording on the same fixtures: how many (fixture, competency) modal levels
 * differ. The rubric is identical in both, so a perfect result is 0.
 */
function crossMode(personal: FixtureSummary[], client: FixtureSummary[]) {
  const differences: { fixture: string; competency: CompetencyId; personal: number | null; client: number | null }[] = [];
  let compared = 0;
  for (const p of personal) {
    const c = client.find((x) => x.id === p.id);
    if (!c) continue;
    for (const id of COMPETENCY_IDS) {
      const a = p.competencies[id].mode;
      const b = c.competencies[id].mode;
      if (a === null || b === null) continue;
      compared++;
      if (a !== b) differences.push({ fixture: p.id, competency: id, personal: a, client: b });
    }
  }
  const overallGaps = personal
    .map((p) => {
      const c = client.find((x) => x.id === p.id);
      return c && p.mean !== null && c.mean !== null ? Math.abs(p.mean - c.mean) : null;
    })
    .filter((x): x is number => x !== null);
  return {
    compared,
    differing: differences.length,
    differences,
    meanAbsOverallGap: overallGaps.length ? mean(overallGaps) : null,
    maxAbsOverallGap: overallGaps.length ? Math.max(...overallGaps) : null,
  };
}

async function main() {
  if (!MOCK && !process.env.ANTHROPIC_API_KEY) {
    fail("Set ANTHROPIC_API_KEY or EVAL_MOCK=1");
  }

  const fixtures = loadFixtures();
  const prepared = MODES.flatMap((mode) => fixtures.map((f) => prepare(f, mode)));
  const totalCalls = prepared.length * RUNS;
  const inputPerRound = prepared.reduce(
    (a, p) => a + estimateTokens(p.system) + estimateTokens(p.conversationText),
    0
  );
  const estInput = inputPerRound * RUNS;
  const estOutputTypical = 1_000 * totalCalls;
  const estOutputMax = MAX_TOKENS.debrief * totalCalls;
  const estCostTypical = (estInput * PRICE_IN + estOutputTypical * PRICE_OUT) / 1_000_000;
  const estCostMax = (estInput * PRICE_IN + estOutputMax * PRICE_OUT) / 1_000_000;
  const pairCount = fixtures.filter((f) => f.pair).length;
  const wrappedCount = fixtures.filter((f) => f.packRank !== undefined).length;

  console.log(`Debrief grader eval — ${MOCK ? "MOCK (stub client, no API calls)" : "LIVE"}`);
  console.log(`  model ${MODEL_ID}, max_tokens ${MAX_TOKENS.debrief}, temperature ${DEBRIEF_TEMPERATURE}, rubric v${RUBRIC_VERSION}`);
  console.log(
    `  set: ${SET}${SET === "packs" ? " (client packs, opening line first)" : SET === "packs-context" ? " (client packs, opening line first, with a curveball or a plan)" : ""}`
  );
  console.log(`  modes: ${MODES.join(", ")}`);
  console.log(
    `  ${fixtures.length} fixtures (${fixtures.length - pairCount - wrappedCount} ranked, ${pairCount} minimal pairs${wrappedCount ? `, ${wrappedCount} wrapped up` : ""}) x ${MODES.length} mode${MODES.length > 1 ? "s" : ""} x ${RUNS} runs = ${totalCalls} calls, concurrency ${CONCURRENCY}`
  );
  console.log(`  estimated input tokens  ~${estInput.toLocaleString("en-US")} (chars/4)`);
  console.log(`  output tokens: ~${estOutputTypical.toLocaleString("en-US")} typical (1,000 a call), ${estOutputMax.toLocaleString("en-US")} upper bound (max_tokens x calls)`);
  console.log(
    `  estimated cost ~$${estCostTypical.toFixed(2)} typical, ~$${estCostMax.toFixed(2)} upper bound on output, at $${PRICE_IN}/$${PRICE_OUT} per MTok in/out; input is estimated (chars/4) and may run 10-20% higher` +
      (MOCK ? " (mock run spends nothing)" : "")
  );

  if (!CONFIRMED) {
    console.log("\nRe-run with --yes to proceed (npm run eval:debrief -- --yes).");
    return;
  }

  const client = MOCK ? mockClient() : realClient();
  const startedAt = new Date();

  const tasks = prepared.flatMap((p) =>
    Array.from({ length: RUNS }, (_, run) => async (): Promise<RunRecord> => {
      const t0 = performance.now();
      try {
        const res = await client.create(p, run);
        const latencyMs = performance.now() - t0;
        // Same parser and quote verification as the route; the overall comes from the levels.
        const parsed = parseDebriefResponse(res.text, p.userMessages);
        // Packs: quotes that are words of the client's opening, before and after verification.
        // A quote also verbatim in a user message (the user echoed the client) is the user's
        // evidence, so it is counted apart, not as a quote of the opening.
        const opening = p.opening;
        const inOpening = (q: string) => !!opening && isVerbatim(q, opening);
        const inUserLine = (q: string) => p.userMessages.some((m) => isVerbatim(q, m));
        const ofOpening = (quotes: string[]) => quotes.filter((q) => inOpening(q) && !inUserLine(q)).length;
        const shared = (quotes: string[]) => quotes.filter((q) => inOpening(q) && inUserLine(q)).length;
        const kept = parsed
          ? [
              ...parsed.scorecard.competencies.flatMap((c) => c.evidence.map((e) => e.quote)),
              ...parsed.scorecard.rewrites.map((x) => x.original),
              ...parsed.scorecard.languageFlags.map((x) => x.quote),
            ]
          : [];
        return {
          fixtureId: p.fixture.id,
          mode: p.mode,
          latencyMs,
          run,
          parsed: !!parsed,
          overall: parsed ? parsed.overall.score : null,
          levels: parsed ? Object.fromEntries(parsed.scorecard.competencies.map((c) => [c.id, c.level])) : {},
          quotes: parsed ? parsed.stats.quotes : 0,
          verifiedQuotes: parsed ? parsed.stats.verifiedQuotes : 0,
          rewrites: parsed ? parsed.stats.rewrites : 0,
          verifiedRewrites: parsed ? parsed.stats.verifiedRewrites : 0,
          parseFailure: !parsed,
          callError: null,
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
          openingQuotes: ofOpening(rawQuotes(res.text)),
          openingQuotesKept: ofOpening(kept),
          openingQuotesShared: shared(rawQuotes(res.text)),
          planScore: parsed?.planAdherence?.score ?? null,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          fixtureId: p.fixture.id,
          mode: p.mode,
          latencyMs: null,
          run,
          parsed: false,
          overall: null,
          levels: {},
          quotes: 0,
          verifiedQuotes: 0,
          rewrites: 0,
          verifiedRewrites: 0,
          parseFailure: false,
          callError: message.slice(0, 200),
          inputTokens: 0,
          outputTokens: 0,
          openingQuotes: 0,
          openingQuotesKept: 0,
          openingQuotesShared: 0,
          planScore: null,
        };
      }
    })
  );

  const records = await runPool(tasks, CONCURRENCY);
  const reports = MODES.map((mode) => analyseMode(mode, fixtures, records.filter((r) => r.mode === mode)));
  const personalReport = reports.find((r) => r.mode === "personal");
  const clientReport = reports.find((r) => r.mode === "client");
  const modeComparison = personalReport && clientReport ? crossMode(personalReport.fixtures, clientReport.fixtures) : null;

  const summary = {
    run: MOCK ? "mock" : "live",
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    model: MODEL_ID,
    maxTokens: MAX_TOKENS.debrief,
    temperature: DEBRIEF_TEMPERATURE,
    rubricVersion: RUBRIC_VERSION,
    set: SET,
    modes: MODES,
    // SHA-256 of the judge prompt, so a result names the exact wording it measured: for presets,
    // each mode's prompt for the reference inputs pinned in tests/debriefPrompt.test.ts; for packs,
    // the prompt of one pack (promptSha256Pack), as the route builds it. Packs-context grades no
    // plain pack prompt, so it carries only each fixture's own (its pack, and its curveball or plan)
    ...(SET === "packs-context"
      ? { promptSha256PerFixture: Object.fromEntries(prepared.map((p) => [p.fixture.id, createHash("sha256").update(p.system).digest("hex")])) }
      : {
          promptSha256: Object.fromEntries(MODES.map((mode) => [mode, createHash("sha256").update(referencePrompt(mode)).digest("hex")])),
          ...(PACK_SET ? { promptSha256Pack: PROMPT_SHA_PACK } : {}),
        }),
    runsPerFixture: RUNS,
    concurrency: CONCURRENCY,
    seed: MOCK ? SEED : undefined,
    reports: Object.fromEntries(reports.map((r) => [r.mode, r])),
    modeComparison,
  };

  const md: string[] = [];
  md.push(`# Debrief grader eval — ${summary.startedAt.slice(0, 10)}${MOCK ? " (MOCK)" : ""}`);
  md.push("");
  if (MOCK) {
    md.push("> Mock run: ratings and latencies come from a seeded stub, not the model. These figures test the pipeline only.");
    md.push("");
  }
  md.push(
    `Model \`${MODEL_ID}\`, max_tokens ${MAX_TOKENS.debrief}, temperature ${DEBRIEF_TEMPERATURE}, rubric v${RUBRIC_VERSION}, modes ${MODES.join(" and ")}, ${RUNS} runs per fixture, concurrency ${CONCURRENCY}. Fixtures are synthetic.`
  );
  md.push("");
  if (SET === "packs") {
    md.push(
      "> Packs set: the six client packs, each transcript opening with one of the pack's opening lines (`Client (Opening)`; the fixtures use the first of its three), graded as the route grades a pack debrief: the pack's briefing as the scenario, its client profile as the counterpart, client wording, no prep plan and no curveball. The order labels are the author's judgement."
    );
    md.push("");
  } else if (SET === "packs-context") {
    md.push(
      "> Packs-context set: client pack games whose judge prompt carries what a plain pack game's does not. Hard fixtures: the curveball's label (\"An unexpected development … was introduced partway through\"), with the client's reply on the fixture's curveball turn bringing it in. Plan fixtures: the plan made with \"Plan first\" (BATNA, walk-away, opening strategy), so the judge also scores plan adherence. Built as the route builds them; each transcript opens with the pack's first opening line. The order and adherence labels are the author's judgement."
    );
    md.push("");
  } else if (MODES.includes("client")) {
    md.push(
      "> Client mode grades the same Personal fixtures with the Client wording (context line, wording rule, transcript labels). Its context line carries the fixture's strategy label and description, not a client pack's profile as the route sends, so the cross-mode comparison checks wording only."
    );
    md.push("");
  }
  for (const r of reports) md.push(...modeMarkdown(r));
  if (modeComparison) {
    md.push("## Personal vs Client wording");
    md.push("");
    md.push(
      `- **Modal levels that differ between modes:** ${modeComparison.differing} of ${modeComparison.compared} (fixture, competency) pairs; the rubric is the same in both, so 0 is the target.`
    );
    md.push(`- **Mean overall gap:** mean ${fmt(modeComparison.meanAbsOverallGap)}, max ${fmt(modeComparison.maxAbsOverallGap)} points.`);
    for (const d of modeComparison.differences.slice(0, 20)) {
      md.push(`  - ${d.fixture} ${d.competency}: personal ${d.personal}, client ${d.client}`);
    }
    md.push("");
  }

  mkdirSync(RESULTS_DIR, { recursive: true });
  const suffix = `${MOCK ? "-mock" : ""}${PACK_SET ? `-${SET}` : MODES.length === 1 && MODES[0] === "client" ? "-client" : MODES.length > 1 ? "-both" : ""}`;
  const base = uniquePath(join(RESULTS_DIR, `${summary.startedAt.slice(0, 10)}${suffix}`));
  writeFileSync(`${base}.json`, JSON.stringify(summary, null, 2) + "\n");
  writeFileSync(`${base}.md`, md.join("\n"));

  console.log("");
  for (const r of reports) {
    const at = md.indexOf(`### Summary (${r.mode})`);
    console.log(`Mode: ${r.mode}`);
    console.log(md.slice(at + 2, md.indexOf("", at + 2)).join("\n"));
    console.log("");
  }
  if (modeComparison) {
    console.log(`Personal vs Client: ${modeComparison.differing} of ${modeComparison.compared} modal levels differ; mean overall gap ${fmt(modeComparison.meanAbsOverallGap)}.`);
    console.log("");
  }
  console.log(`Wrote ${base}.json`);
  console.log(`Wrote ${base}.md`);

  if (records.every((r) => r.callError !== null)) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
