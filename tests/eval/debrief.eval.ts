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
 * same server-side strategy lookup, same request body (model, max_tokens, temperature 0 from
 * lib/server/debrief.ts debriefRequestBody), same text extraction, and the same parser and
 * quote verification (parseDebriefResponse), with the overall score computed from the levels.
 *
 * Reports, per the rubric v1 scorecard: per-competency modal-level agreement across runs, the
 * spread (SD) of the derived overall score, Spearman rho against the labelled order, weak-over-
 * strong inversions, the verbatim-quote rate, parse failures, and minimal pairs (the same
 * transcript with one user line improved or broken: did the targeted competency move the
 * right way?).
 *
 * Env:
 *   EVAL_RUNS          runs per fixture (default 20)
 *   EVAL_CONCURRENCY   parallel requests (default 3)
 *   EVAL_MOCK=1        use the seeded stub client
 *   EVAL_SEED          mock seed (default 1)
 *   EVAL_PRICE_INPUT_PER_MTOK / EVAL_PRICE_OUTPUT_PER_MTOK  USD per million tokens for the
 *                      estimate; defaults are the public list price for the model at the time
 *                      of writing; check the provider's pricing page and override if stale.
 */
import { mkdirSync, readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { buildDebriefPrompt } from "@/lib/prompts";
import { parseDebriefResponse } from "@/lib/parseResponse";
import { COMPETENCY_IDS, isCompetencyId, type CompetencyId } from "@/lib/rubric";
import { SCENARIOS } from "@/lib/scenarios";
import { validateInput } from "@/lib/security";
import { getServerStrategyById } from "@/lib/server/strategies";
import { getServerDifficultyById } from "@/lib/server/difficulty";
import { DEBRIEF_TEMPERATURE, MODEL_ID, MAX_TOKENS } from "@/lib/server/model";
import { readModelText } from "@/lib/server/modelText";
import {
  debriefRequestBody,
  formatDebriefTranscript,
  userMessagesOf,
  type DebriefTranscriptMessage,
} from "@/lib/server/debrief";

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
  scenarioId: string;
  strategyId: string;
  difficulty: string;
  /** Ranked fixtures only (1 = best, unique). Minimal-pair variants have none. */
  expectedRank?: number;
  rationale: string;
  pair?: PairSpec;
  messages: DebriefTranscriptMessage[];
}

interface PreparedRequest {
  fixture: Fixture;
  system: string;
  conversationText: string;
  userMessages: string[];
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
}

// ---------- config ----------

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = join(HERE, "..", "..");
const FIXTURE_DIR = join(HERE, "fixtures");
const RESULTS_DIR = join(REPO_ROOT, "eval-results");

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) {
    console.error(`${name} must be a positive integer (got "${raw}")`);
    process.exit(1);
  }
  return n;
}

function numEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    console.error(`${name} must be a non-negative number (got "${raw}")`);
    process.exit(1);
  }
  return n;
}

const MOCK = process.env.EVAL_MOCK === "1";
const RUNS = intEnv("EVAL_RUNS", 20);
const CONCURRENCY = intEnv("EVAL_CONCURRENCY", 3);
const SEED = intEnv("EVAL_SEED", 1);
const PRICE_IN = numEnv("EVAL_PRICE_INPUT_PER_MTOK", 1);
const PRICE_OUT = numEnv("EVAL_PRICE_OUTPUT_PER_MTOK", 5);
const CONFIRMED = process.argv.slice(2).includes("--yes");

// ---------- fixtures ----------

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function loadFixtures(): Fixture[] {
  const files = readdirSync(FIXTURE_DIR).filter((f) => f.endsWith(".json")).sort();
  if (files.length === 0) fail(`No fixtures found in ${FIXTURE_DIR}`);
  const fixtures = files.map((file) => {
    const f = JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8")) as Fixture;
    const where = `fixture ${file}`;
    if (!["strong", "mediocre", "weak"].includes(f.tier)) fail(`${where}: bad tier`);
    if (f.pair) {
      if (f.expectedRank !== undefined) fail(`${where}: a minimal pair has no expectedRank`);
      if (!isCompetencyId(f.pair.competency)) fail(`${where}: unknown pair competency`);
      if (!["better", "worse"].includes(f.pair.direction)) fail(`${where}: pair direction must be better or worse`);
    } else if (!Number.isInteger(f.expectedRank)) {
      fail(`${where}: expectedRank must be an integer`);
    }
    if (typeof f.rationale !== "string" || !f.rationale.trim()) fail(`${where}: missing rationale`);
    if (!Array.isArray(f.messages) || f.messages.length !== 12) fail(`${where}: needs 12 messages`);
    f.messages.forEach((m, i) => {
      const expected = i % 2 === 0 ? "user" : "assistant";
      if (m.role !== expected) fail(`${where}: message ${i} should be ${expected}`);
      const check = validateInput(m.content);
      if (!check.valid) fail(`${where}: message ${i} fails route validation (${check.reason})`);
    });
    return f;
  });
  const ranked = fixtures.filter((f) => !f.pair);
  const ranks = new Set(ranked.map((f) => f.expectedRank));
  if (ranks.size !== ranked.length) fail("expectedRank values must be unique");
  // A minimal pair differs from its base in exactly one message: the stated user turn
  for (const f of fixtures.filter((x) => x.pair)) {
    const base = fixtures.find((x) => x.id === f.pair!.base && !x.pair);
    if (!base) fail(`fixture ${f.id}: pair base ${f.pair!.base} not found`);
    const diff = f.messages.map((m, i) => (m.content !== base.messages[i].content ? i : -1)).filter((i) => i >= 0);
    if (diff.length !== 1 || diff[0] !== (f.pair!.turn - 1) * 2) {
      fail(`fixture ${f.id}: must differ from ${base.id} in user turn ${f.pair!.turn} only`);
    }
  }
  return fixtures;
}

/** Mirrors handleDebrief in route.ts for a preset scenario with no prep plan or curveball. */
function prepare(fixture: Fixture): PreparedRequest {
  const scenario = SCENARIOS.find((s) => s.id === fixture.scenarioId);
  if (!scenario) fail(`fixture ${fixture.id}: unknown scenarioId ${fixture.scenarioId}`);
  const strategy = getServerStrategyById(fixture.strategyId);
  if (!strategy) fail(`fixture ${fixture.id}: unknown strategyId ${fixture.strategyId}`);
  // Difficulty is checked as the route checks the token's, but it is not in the grader's prompt
  if (!getServerDifficultyById(fixture.difficulty)) fail(`fixture ${fixture.id}: unknown difficulty`);
  const system = buildDebriefPrompt(scenario.briefing, strategy.label, strategy.description, false, undefined, undefined);
  return {
    fixture,
    system,
    conversationText: formatDebriefTranscript(fixture.messages),
    userMessages: userMessagesOf(fixture.messages),
  };
}

// ---------- clients ----------

/** Rough token estimate: ~4 characters per token. Good enough for a spend warning. */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function realClient(): DebriefClient {
  const client = new Anthropic();
  return {
    async create(req) {
      const res = await client.messages.create(debriefRequestBody(req.system, req.conversationText));
      // Same extraction as the route: first text block; a truncated reply reads as "".
      return {
        text: readModelText(res).text,
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
      };
    },
  };
}

/** mulberry32: small deterministic PRNG. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Stub client: seeded pseudo-random scorecard JSON. Levels drift with the fixture's tier, a
 * minimal pair moves its competency one level the labelled way, about 1 in 10 quotes is
 * paraphrased (so verification drops it), and about 1 in 25 replies is malformed, so every part
 * of the report is exercised. The numbers say nothing about the real grader.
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
        const quote = rand() < 0.1 ? "a paraphrase of what they said" : words.slice(0, Math.min(8, words.length)).join(" ");
        return { id, level, evidence: level ? [{ turn, quote }] : [], why: "Mock rating." };
      });
      const first = req.userMessages[0].split(" ").slice(0, 6).join(" ");
      const body = {
        competencies,
        rewrites: [{ turn: 1, original: first, better: "A mock stronger line.", competency: "positions" }],
        nextTime: "Mock next step.",
        languageFlags: [],
        annotations: Array.from({ length: 6 }, (_, i) => `Turn ${i + 1}: mock annotation.`),
      };
      const text = rand() < 0.3 ? "```json\n" + JSON.stringify(body) + "\n```" : JSON.stringify(body);
      return { text, inputTokens, outputTokens: estimateTokens(text) };
    },
  };
}

// ---------- stats ----------

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Sample standard deviation (n - 1). */
function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Share of values equal to the most common value (1 = every run agrees). */
function modalShare(xs: number[]): { mode: number; share: number } | null {
  if (xs.length === 0) return null;
  const counts = new Map<number, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  let mode = xs[0];
  for (const [v, c] of counts) if (c > (counts.get(mode) ?? 0) || (c === counts.get(mode) && v < mode)) mode = v;
  return { mode, share: (counts.get(mode) as number) / xs.length };
}

/** Ranks with ties averaged (1 = smallest). */
function rankOf(xs: number[]): number[] {
  const order = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x);
  const ranks = new Array<number>(xs.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1].x === order[i].x) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[order[k].i] = avg;
    i = j + 1;
  }
  return ranks;
}

/** Spearman's rho as the Pearson correlation of the ranks (handles ties). */
function spearman(a: number[], b: number[]): number | null {
  if (a.length < 2) return null;
  const ra = rankOf(a);
  const rb = rankOf(b);
  const ma = mean(ra);
  const mb = mean(rb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < ra.length; i++) {
    num += (ra[i] - ma) * (rb[i] - mb);
    da += (ra[i] - ma) ** 2;
    db += (rb[i] - mb) ** 2;
  }
  if (da === 0 || db === 0) return null;
  return num / Math.sqrt(da * db);
}

// ---------- run ----------

async function runPool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await tasks[i]();
      done++;
      if (process.stdout.isTTY) {
        process.stdout.write(`\r  ${done}/${tasks.length} calls`);
      } else if (done % 50 === 0 || done === tasks.length) {
        process.stdout.write(`  ${done}/${tasks.length} calls\n`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  if (process.stdout.isTTY) process.stdout.write("\n");
  return results;
}

function fmt(n: number | null, digits = 1): string {
  return n === null || Number.isNaN(n) ? "n/a" : n.toFixed(digits);
}

function pct(n: number | null): string {
  return n === null || Number.isNaN(n) ? "n/a" : `${(n * 100).toFixed(1)}%`;
}

function uniquePath(base: string): string {
  if (!existsSync(`${base}.json`) && !existsSync(`${base}.md`)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!existsSync(`${candidate}.json`) && !existsSync(`${candidate}.md`)) return candidate;
  }
}

async function main() {
  if (!MOCK && !process.env.ANTHROPIC_API_KEY) {
    fail("Set ANTHROPIC_API_KEY or EVAL_MOCK=1");
  }

  const fixtures = loadFixtures();
  const prepared = fixtures.map(prepare);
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
  console.log(`  model ${MODEL_ID}, max_tokens ${MAX_TOKENS.debrief}, temperature ${DEBRIEF_TEMPERATURE}`);
  console.log(
    `  ${prepared.length} fixtures (${prepared.length - pairCount} ranked, ${pairCount} minimal pairs) x ${RUNS} runs = ${totalCalls} calls, concurrency ${CONCURRENCY}`
  );
  console.log(`  estimated input tokens  ~${estInput.toLocaleString("en-US")} (chars/4)`);
  console.log(`  output tokens: ~${estOutputTypical.toLocaleString("en-US")} typical (1,000 a call), ${estOutputMax.toLocaleString("en-US")} upper bound (max_tokens x calls)`);
  console.log(
    `  estimated cost ~$${estCostTypical.toFixed(2)} typical, ~$${estCostMax.toFixed(2)} upper bound, at $${PRICE_IN}/$${PRICE_OUT} per MTok in/out` +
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
      try {
        const res = await client.create(p, run);
        // Same parser and quote verification as the route; the overall comes from the levels.
        const parsed = parseDebriefResponse(res.text, p.userMessages);
        return {
          fixtureId: p.fixture.id,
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
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          fixtureId: p.fixture.id,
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
        };
      }
    })
  );

  const records = await runPool(tasks, CONCURRENCY);

  // Per-fixture summary
  const perFixture = fixtures.map((f) => {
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
      scenarioId: f.scenarioId,
      strategyId: f.strategyId,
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
    for (const s of strongScores) {
      if (w > s) inversions++;
      else if (w === s) ties++;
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

  const summary = {
    mode: MOCK ? "mock" : "live",
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    model: MODEL_ID,
    maxTokens: MAX_TOKENS.debrief,
    temperature: DEBRIEF_TEMPERATURE,
    rubricVersion: 1,
    runsPerFixture: RUNS,
    concurrency: CONCURRENCY,
    seed: MOCK ? SEED : undefined,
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
    modalLevelAgreement: agreement,
    overallScoreSd: { mean: meanSd, max: maxSd },
    spearmanVsExpectedRank: rho,
    weakOverStrong: {
      pairs: inversionPairs,
      inversions,
      ties,
      inversionRate: inversionPairs ? inversions / inversionPairs : null,
    },
    minimalPairs: { judged: judged.length, accuracy: pairAccuracy, pairs },
    fixtures: perFixture,
    callErrorSamples: records.filter((r) => r.callError).slice(0, 5).map((r) => ({
      fixtureId: r.fixtureId,
      run: r.run,
      error: r.callError,
    })),
  };

  const md: string[] = [];
  md.push(`# Debrief grader eval — ${summary.startedAt.slice(0, 10)}${MOCK ? " (MOCK)" : ""}`);
  md.push("");
  if (MOCK) {
    md.push("> Mock run: ratings come from a seeded stub, not the model. These figures test the pipeline only.");
    md.push("");
  }
  md.push(
    `Model \`${MODEL_ID}\`, max_tokens ${MAX_TOKENS.debrief}, temperature ${DEBRIEF_TEMPERATURE}, rubric v1, ${RUNS} runs per fixture, concurrency ${CONCURRENCY}. Fixtures are synthetic.`
  );
  md.push("");
  md.push("| Rank | Fixture | Tier | Mean overall | SD | Min | Max | Scored | No overall | Parse fail | Call err | " + COMPETENCY_IDS.map((id) => `${id} (mode, agree)`).join(" | ") + " |");
  md.push("|---:|---|---|---:|---:|---:|---:|---:|---:|---:|---:|" + COMPETENCY_IDS.map(() => "---").join("|") + "|");
  for (const f of perFixture) {
    const comp = COMPETENCY_IDS.map((id) => {
      const c = f.competencies[id];
      return c.mode === null ? "n/a" : `${c.mode}, ${pct(c.agreement)}`;
    }).join(" | ");
    md.push(
      `| ${f.expectedRank ?? "pair"} | ${f.id} | ${f.tier} | ${fmt(f.mean)} | ${fmt(f.stdev)} | ${fmt(f.min, 0)} | ${fmt(f.max, 0)} | ${f.scored}/${f.runs} | ${f.noOverall} | ${f.parseFailures} | ${f.callErrors} | ${comp} |`
    );
  }
  md.push("");
  md.push("## Minimal pairs");
  md.push("");
  md.push("| Variant | Base | Competency | Expected | Level before → after | Overall before → after | Moved the right way |");
  md.push("|---|---|---|---|---|---|---|");
  for (const p of pairs) {
    md.push(
      `| ${p.id} | ${p.base} | ${p.competency} | ${p.direction} | ${fmt(p.levelBefore, 2)} → ${fmt(p.levelAfter, 2)} | ${fmt(p.overallBefore)} → ${fmt(p.overallAfter)} | ${p.correct === null ? "n/a" : p.correct ? "yes" : "no"} |`
    );
  }
  md.push("");
  md.push("## Summary");
  md.push("");
  md.push(
    `- **Modal-level agreement per competency** (share of runs at each fixture's most common level, averaged over fixtures): ${COMPETENCY_IDS.map((id) => `${id} ${pct(agreement[id])}`).join(", ")}.`
  );
  md.push(`- **SD of the derived overall score:** mean ${fmt(meanSd)}, max ${fmt(maxSd)} points across fixtures.`);
  md.push(`- **Spearman rho (mean overall vs expected order, ranked fixtures):** ${fmt(rho, 3)} — +1 means the grader orders fixtures exactly as labelled.`);
  md.push(`- **Weak-over-strong inversions:** ${pct(summary.weakOverStrong.inversionRate)} of ${inversionPairs.toLocaleString("en-US")} (weak run, strong run) pairs; ties ${ties}.`);
  md.push(`- **Minimal pairs moved the right way:** ${pct(pairAccuracy)} (${judged.filter((p) => p.correct).length} of ${judged.length}).`);
  md.push(`- **Verbatim quote rate:** ${pct(summary.totals.verbatimQuoteRate)} (${totalVerified} of ${totalQuotes} quotes); rewrites kept ${pct(summary.totals.verbatimRewriteRate)}.`);
  md.push(`- **Parse-failure rate:** ${pct(summary.totals.parseFailureRate)} (${parseFailures} of ${attempted} completed calls).`);
  md.push(`- **Call errors:** ${callErrors} of ${records.length}.`);
  md.push(`- **Tokens${MOCK ? " (estimated)" : ""}:** ${usage.input.toLocaleString("en-US")} input, ${usage.output.toLocaleString("en-US")} output.`);
  md.push("");

  mkdirSync(RESULTS_DIR, { recursive: true });
  const base = uniquePath(join(RESULTS_DIR, `${summary.startedAt.slice(0, 10)}${MOCK ? "-mock" : ""}`));
  writeFileSync(`${base}.json`, JSON.stringify(summary, null, 2) + "\n");
  writeFileSync(`${base}.md`, md.join("\n"));

  console.log("");
  console.log(md.slice(md.indexOf("## Summary") + 2).join("\n"));
  console.log(`Wrote ${base}.json`);
  console.log(`Wrote ${base}.md`);

  if (callErrors === records.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
