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
 * per-pack table.
 *
 * Env:
 *   EVAL_SET           presets (default) | packs. "presets" is the published set in fixtures/
 *                      (the Personal presets played with strategies). "packs" is fixtures-packs/:
 *                      the six client packs, each transcript opening with the pack's own first
 *                      line, graded exactly as the route grades a pack debrief (debriefRequest
 *                      with packDebriefContext). Packs are graded in the client wording only.
 *   EVAL_MODE          personal (default) | client | both, for the presets set. "client" builds
 *                      the Client conversations wording of the judge prompt (context line, wording
 *                      rule, "Client" transcript labels) for the same fixtures, as the route does
 *                      for a client session played with a strategy; "both" runs every fixture in
 *                      each mode. With EVAL_SET=packs it must be client or unset.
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
import { CLIENT_PACKS } from "@/lib/packs";
import { SCENARIOS } from "@/lib/scenarios";
import { validateInput } from "@/lib/security";
import { getServerStrategyById } from "@/lib/server/strategies";
import { getServerDifficultyById } from "@/lib/server/difficulty";
import { getServerPackById } from "@/lib/server/packs";
import { DEBRIEF_TEMPERATURE, MODEL_DEADLINE_MS, MODEL_ID, MODEL_MAX_RETRIES, MODEL_TIMEOUT_MS, MAX_TOKENS } from "@/lib/server/model";
import { readModelText } from "@/lib/server/modelText";
import {
  debriefRequest,
  debriefRequestBody,
  formatDebriefTranscript,
  packDebriefContext,
  userMessagesOf,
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
  /** Packs set: the client pack. Its messages start with the pack's opening line. */
  packId?: string;
  difficulty: string;
  /** Ranked fixtures only (1 = best, unique). Minimal-pair variants have none. */
  expectedRank?: number;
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
  /** Packs set: the client's opening line (never a source of evidence). */
  opening?: string;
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
}

type FixtureSet = "presets" | "packs";

// ---------- config ----------

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = join(HERE, "..", "..");
const RESULTS_DIR = process.env.EVAL_OUT_DIR || join(REPO_ROOT, "eval-results");

const MOCK = process.env.EVAL_MOCK === "1";
const SET_ENV = process.env.EVAL_SET ?? "";
const SET: FixtureSet =
  SET_ENV === "" || SET_ENV === "presets"
    ? "presets"
    : SET_ENV === "packs"
      ? "packs"
      : fail(`EVAL_SET must be presets or packs (got "${SET_ENV}")`);
// EVAL_FIXTURE_DIR (tests only) reads the set from another directory, to check the loader refuses bad
// fixtures. Mock runs only: a live run always grades the set it reports.
if (process.env.EVAL_FIXTURE_DIR && !MOCK) fail("EVAL_FIXTURE_DIR is for mock runs only (EVAL_MOCK=1)");
const FIXTURE_DIR = process.env.EVAL_FIXTURE_DIR || join(HERE, SET === "packs" ? "fixtures-packs" : "fixtures");
const MODE_ENV = process.env.EVAL_MODE ?? "";
const MODES: Mode[] =
  SET === "packs"
    ? MODE_ENV === "" || MODE_ENV === "client"
      ? ["client"]
      : fail(`EVAL_SET=packs grades client packs in the client wording only: EVAL_MODE must be client or unset (got "${MODE_ENV}")`)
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
/** The pack whose judge prompt is hashed into a packs result (the prompt differs per pack). */
const PROMPT_SHA_PACK = CLIENT_PACKS[0].id;

// ---------- fixtures ----------

/** Message index of a user turn: after a pack's opening line, every turn sits one later. */
function userIndex(turn: number, opened: boolean): number {
  return (turn - 1) * 2 + (opened ? 1 : 0);
}

function loadFixtures(): Fixture[] {
  const files = readdirSync(FIXTURE_DIR).filter((f) => f.endsWith(".json")).sort();
  if (files.length === 0) fail(`No fixtures found in ${FIXTURE_DIR}`);
  const opened = SET === "packs";
  const fixtures = files.map((file) => {
    const f = JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8")) as Fixture;
    const where = `fixture ${file}`;
    if (typeof f.id !== "string" || !f.id) fail(`${where}: missing id`);
    if (f.synthetic !== true) fail(`${where}: fixtures must be marked synthetic`);
    if (!["strong", "mediocre", "weak"].includes(f.tier)) fail(`${where}: bad tier`);
    if (f.pair) {
      if (f.expectedRank !== undefined) fail(`${where}: a minimal pair has no expectedRank`);
      if (!isCompetencyId(f.pair.competency)) fail(`${where}: unknown pair competency`);
      if (!["better", "worse"].includes(f.pair.direction)) fail(`${where}: pair direction must be better or worse`);
    } else if (!Number.isInteger(f.expectedRank)) {
      fail(`${where}: expectedRank must be an integer`);
    }
    if (typeof f.rationale !== "string" || !f.rationale.trim()) fail(`${where}: missing rationale`);
    const expectedLength = 12 + (opened ? 1 : 0);
    if (!Array.isArray(f.messages) || f.messages.length !== expectedLength) fail(`${where}: needs ${expectedLength} messages`);
    if (opened) {
      // A pack transcript opens with one of the pack's own opening lines, word for word, as the
      // route requires of a pack debrief (anything else is a 400 there). The fixtures use the
      // first line; any of the pack's lines is accepted.
      const pack = getServerPackById(f.packId);
      if (!pack) fail(`${where}: unknown packId ${String(f.packId)}`);
      if (f.messages[0].role !== "assistant" || !pack.openingLines.includes(f.messages[0].content)) {
        fail(`${where}: the first message must be one of pack ${pack.id}'s opening lines, exactly as lib/server/packs.ts has it`);
      }
      // Graded with no curveball, so a Hard game (which always has one) cannot be represented
      if (f.difficulty !== "easy" && f.difficulty !== "medium") fail(`${where}: pack fixtures are easy or medium (no curveball)`);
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
  const ranked = fixtures.filter((f) => !f.pair);
  const ranks = new Set(ranked.map((f) => f.expectedRank));
  if (ranks.size !== ranked.length) fail("expectedRank values must be unique");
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
 * opens with "Client (Opening): …". tests/api-negotiate.test.ts checks that the route sends this
 * same body for a pack game.
 */
function preparePack(fixture: Fixture): PreparedRequest {
  const pack = getServerPackById(fixture.packId);
  if (!pack) fail(`fixture ${fixture.id}: unknown packId ${fixture.packId}`);
  if (!getServerDifficultyById(fixture.difficulty)) fail(`fixture ${fixture.id}: unknown difficulty`);
  const body = debriefRequest(packDebriefContext(pack), fixture.messages);
  return {
    fixture,
    mode: "client",
    system: body.system,
    conversationText: formatDebriefTranscript(fixture.messages, "client"),
    userMessages: userMessagesOf(fixture.messages),
    body,
    opening: fixture.messages[0].content,
  };
}

function prepare(fixture: Fixture, mode: Mode): PreparedRequest {
  return SET === "packs" ? preparePack(fixture) : preparePreset(fixture, mode);
}

/** The judge prompt a result is labelled with (its SHA-256 names the exact wording measured). */
function referencePrompt(mode: Mode): string {
  if (SET === "packs") return debriefRequest(packDebriefContext(getServerPackById(PROMPT_SHA_PACK)!), []).system;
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
 * flag quoting them, and about 1 in 25 replies is malformed, so every part of the report is
 * exercised. The numbers say nothing about the real grader.
 */
function mockClient(): DebriefClient {
  const centre: Record<Tier, number> = { strong: 2.6, mediocre: 1.8, weak: 1.1 };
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
        annotations: Array.from({ length: 6 }, (_, i) => `Turn ${i + 1}: mock annotation.`),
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
    const ranked = perFixture.filter((f) => f.pair === null && f.packId === pack.id);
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
    openingQuotes: {
      returned: records.reduce((a, r) => a + r.openingQuotes, 0),
      keptAfterVerification: records.reduce((a, r) => a + r.openingQuotesKept, 0),
      alsoInUserLines: records.reduce((a, r) => a + r.openingQuotesShared, 0),
    },
    perPack,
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
  const ranked = perFixture.filter((f) => f.pair === null && f.mean !== null);
  const rho = spearman(
    ranked.map((f) => -(f.expectedRank as number)),
    ranked.map((f) => f.mean as number)
  );

  // Inversions: every (weak run, strong run) pair of ranked fixtures; share where the weak one scored higher.
  const weakScores = perFixture.filter((f) => f.pair === null && f.tier === "weak").flatMap((f) => f.scores);
  const strongScores = perFixture.filter((f) => f.pair === null && f.tier === "strong").flatMap((f) => f.scores);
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
      `| ${f.expectedRank ?? "pair"} | ${f.id} | ${f.tier} | ${fmt(f.mean)} | ${fmt(f.stdev)} | ${fmt(f.min, 0)} | ${fmt(f.max, 0)} | ${f.scored}/${f.runs} | ${f.noOverall} | ${f.parseFailures} | ${f.callErrors} | ${comp} |`
    );
  }
  md.push("");
  md.push(`### Minimal pairs (${r.mode})`);
  md.push("");
  md.push("| Variant | Base | Competency | Expected | Level before → after | Overall before → after | Moved the right way |");
  md.push("|---|---|---|---|---|---|---|");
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
  if (r.packs) {
    md.push(
      `- **Order within each pack (strong > mediocre > weak by mean overall):** ${r.packs.withinPackOrder.inOrder} of ${r.packs.withinPackOrder.judged} packs${r.packs.withinPackOrder.judged < r.packs.withinPackOrder.packs ? ` (${r.packs.withinPackOrder.packs - r.packs.withinPackOrder.judged} without a mean for every tier)` : ""}.`
    );
    md.push(
      `- **Quotes of the client's opening line** (words of the opening and of no user message): ${r.packs.openingQuotes.returned} returned before verification, ${r.packs.openingQuotes.keptAfterVerification} kept after it (verification keeps only the user's words, so anything above 0 is a verification fault). Quotes that are in the opening and also in a user message, where the user echoed the client, count as the user's evidence and are listed apart: ${r.packs.openingQuotes.alsoInUserLines}.`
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

  console.log(`Debrief grader eval — ${MOCK ? "MOCK (stub client, no API calls)" : "LIVE"}`);
  console.log(`  model ${MODEL_ID}, max_tokens ${MAX_TOKENS.debrief}, temperature ${DEBRIEF_TEMPERATURE}, rubric v${RUBRIC_VERSION}`);
  console.log(`  set: ${SET}${SET === "packs" ? " (client packs, opening line first)" : ""}`);
  console.log(`  modes: ${MODES.join(", ")}`);
  console.log(
    `  ${fixtures.length} fixtures (${fixtures.length - pairCount} ranked, ${pairCount} minimal pairs) x ${MODES.length} mode${MODES.length > 1 ? "s" : ""} x ${RUNS} runs = ${totalCalls} calls, concurrency ${CONCURRENCY}`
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
    // SHA-256 of each mode's judge prompt, so a result names the exact wording it measured: for
    // presets, the reference inputs pinned in tests/debriefPrompt.test.ts; for packs, the prompt
    // of one pack (promptSha256Pack), as the route builds it
    promptSha256: Object.fromEntries(MODES.map((mode) => [mode, createHash("sha256").update(referencePrompt(mode)).digest("hex")])),
    ...(SET === "packs" ? { promptSha256Pack: PROMPT_SHA_PACK } : {}),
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
  const suffix = `${MOCK ? "-mock" : ""}${SET === "packs" ? "-packs" : MODES.length === 1 && MODES[0] === "client" ? "-client" : MODES.length > 1 ? "-both" : ""}`;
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
