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
 * same server-side strategy/difficulty lookup, same transcript formatting, same model and
 * max_tokens (shared constants in lib/server/model.ts), same text extraction, parser and score clamp.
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
import { SCENARIOS } from "@/lib/scenarios";
import { validateInput } from "@/lib/security";
import { getServerStrategyById } from "@/lib/server/strategies";
import { getServerDifficultyById } from "@/lib/server/difficulty";
import { MODEL_ID, MAX_TOKENS } from "@/lib/server/model";
import { readModelText } from "@/lib/server/modelText";
import {
  formatDebriefTranscript,
  buildDebriefUserMessage,
  type DebriefTranscriptMessage,
} from "@/lib/server/debrief";

// ---------- types ----------

type Tier = "strong" | "mediocre" | "weak";

interface Fixture {
  id: string;
  synthetic: boolean;
  tier: Tier;
  scenarioId: string;
  strategyId: string;
  difficulty: string;
  expectedRank: number;
  rationale: string;
  messages: DebriefTranscriptMessage[];
}

interface PreparedRequest {
  fixture: Fixture;
  system: string;
  user: string;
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
  score: number | null; // null = parse failure or call error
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
    if (!Number.isInteger(f.expectedRank)) fail(`${where}: expectedRank must be an integer`);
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
  const ranks = new Set(fixtures.map((f) => f.expectedRank));
  if (ranks.size !== fixtures.length) fail("expectedRank values must be unique");
  return fixtures;
}

/** Mirrors handleDebrief in route.ts for a preset scenario with no prep plan or curveball. */
function prepare(fixture: Fixture): PreparedRequest {
  const scenario = SCENARIOS.find((s) => s.id === fixture.scenarioId);
  if (!scenario) fail(`fixture ${fixture.id}: unknown scenarioId ${fixture.scenarioId}`);
  const strategy = getServerStrategyById(fixture.strategyId);
  if (!strategy) fail(`fixture ${fixture.id}: unknown strategyId ${fixture.strategyId}`);
  const difficulty =
    getServerDifficultyById(fixture.difficulty) ?? getServerDifficultyById("medium")!;
  const system = buildDebriefPrompt(
    scenario.briefing,
    strategy.label,
    strategy.description,
    false,
    difficulty.label,
    undefined,
    undefined
  );
  const user = buildDebriefUserMessage(formatDebriefTranscript(fixture.messages));
  return { fixture, system, user };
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
      const res = await client.messages.create({
        model: MODEL_ID,
        max_tokens: MAX_TOKENS.debrief,
        system: req.system,
        messages: [{ role: "user", content: req.user }],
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
 * Stub client: seeded pseudo-random debrief JSON. Scores drift with expectedRank plus noise,
 * and about 1 in 25 replies is malformed, so every part of the report is exercised. The
 * numbers say nothing about the real grader.
 */
function mockClient(fixtureCount: number): DebriefClient {
  return {
    async create(req, runIndex) {
      const rand = prng(SEED ^ hash(`${req.fixture.id}#${runIndex}`));
      const inputTokens = estimateTokens(req.system) + estimateTokens(req.user);
      if (rand() < 0.04) {
        return { text: "Sorry, here is my analysis: {not valid json", inputTokens, outputTokens: 12 };
      }
      const centre = 90 - ((req.fixture.expectedRank - 1) / Math.max(1, fixtureCount - 1)) * 65;
      const noise = (rand() + rand() + rand() - 1.5) * 24;
      const overallScore = Math.round(centre + noise);
      const body = {
        overallScore,
        annotations: Array.from({ length: 6 }, (_, i) => `Turn ${i + 1}: mock annotation.`),
        keyTakeaway: "Mock takeaway.",
        tacticsUsed: ["mock tactic"],
        missedOpportunities: ["mock missed opportunity"],
        languageFlags: [],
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
    (a, p) => a + estimateTokens(p.system) + estimateTokens(p.user),
    0
  );
  const estInput = inputPerRound * RUNS;
  const estOutputMax = MAX_TOKENS.debrief * totalCalls;
  const estCostMax = (estInput * PRICE_IN + estOutputMax * PRICE_OUT) / 1_000_000;

  console.log(`Debrief grader eval — ${MOCK ? "MOCK (stub client, no API calls)" : "LIVE"}`);
  console.log(`  model ${MODEL_ID}, max_tokens ${MAX_TOKENS.debrief}`);
  console.log(`  ${prepared.length} fixtures x ${RUNS} runs = ${totalCalls} calls, concurrency ${CONCURRENCY}`);
  console.log(`  estimated input tokens  ~${estInput.toLocaleString("en-US")} (chars/4)`);
  console.log(`  output tokens, upper bound ${estOutputMax.toLocaleString("en-US")} (max_tokens x calls)`);
  console.log(
    `  estimated cost, upper bound ~$${estCostMax.toFixed(2)} at $${PRICE_IN}/$${PRICE_OUT} per MTok in/out` +
      (MOCK ? " (mock run spends nothing)" : "")
  );

  if (!CONFIRMED) {
    console.log("\nRe-run with --yes to proceed (npm run eval:debrief -- --yes).");
    return;
  }

  const client = MOCK ? mockClient(prepared.length) : realClient();
  const startedAt = new Date();

  const tasks = prepared.flatMap((p) =>
    Array.from({ length: RUNS }, (_, run) => async (): Promise<RunRecord> => {
      try {
        const res = await client.create(p, run);
        const parsed = parseDebriefResponse(res.text);
        return {
          fixtureId: p.fixture.id,
          run,
          // Same clamp as the route.
          score: parsed ? Math.max(0, Math.min(100, parsed.overallScore)) : null,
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
          score: null,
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
    const scores = rs.filter((r) => r.score !== null).map((r) => r.score as number);
    return {
      id: f.id,
      tier: f.tier,
      scenarioId: f.scenarioId,
      strategyId: f.strategyId,
      difficulty: f.difficulty,
      expectedRank: f.expectedRank,
      runs: rs.length,
      scored: scores.length,
      parseFailures: rs.filter((r) => r.parseFailure).length,
      callErrors: rs.filter((r) => r.callError !== null).length,
      mean: scores.length ? mean(scores) : null,
      stdev: scores.length ? stdev(scores) : null,
      min: scores.length ? Math.min(...scores) : null,
      max: scores.length ? Math.max(...scores) : null,
      scores,
    };
  });

  // Spearman: expected order (rank 1 = best, so negate) vs mean score. +1 = perfect agreement.
  const ranked = perFixture.filter((f) => f.mean !== null);
  const rho = spearman(
    ranked.map((f) => -f.expectedRank),
    ranked.map((f) => f.mean as number)
  );

  // Inversions: every (weak run, strong run) pair; share where the weak one scored higher.
  const weakScores = perFixture.filter((f) => f.tier === "weak").flatMap((f) => f.scores);
  const strongScores = perFixture.filter((f) => f.tier === "strong").flatMap((f) => f.scores);
  let inversions = 0;
  let ties = 0;
  for (const w of weakScores) {
    for (const s of strongScores) {
      if (w > s) inversions++;
      else if (w === s) ties++;
    }
  }
  const pairCount = weakScores.length * strongScores.length;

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
    runsPerFixture: RUNS,
    concurrency: CONCURRENCY,
    seed: MOCK ? SEED : undefined,
    totals: {
      calls: records.length,
      callErrors,
      parseFailures,
      parseFailureRate: attempted ? parseFailures / attempted : null,
      inputTokens: usage.input,
      outputTokens: usage.output,
      tokenCountsAreEstimates: MOCK,
    },
    spearmanVsExpectedRank: rho,
    weakOverStrong: {
      pairs: pairCount,
      inversions,
      ties,
      inversionRate: pairCount ? inversions / pairCount : null,
    },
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
    md.push("> Mock run: scores come from a seeded stub, not the model. These figures test the pipeline only.");
    md.push("");
  }
  md.push(`Model \`${MODEL_ID}\`, max_tokens ${MAX_TOKENS.debrief}, ${RUNS} runs per fixture, concurrency ${CONCURRENCY}. Fixtures are synthetic.`);
  md.push("");
  md.push("| Rank | Fixture | Tier | Scenario | Strategy | Difficulty | Mean | Stdev | Min | Max | Scored | Parse fail | Call err |");
  md.push("|---:|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const f of perFixture) {
    md.push(
      `| ${f.expectedRank} | ${f.id} | ${f.tier} | ${f.scenarioId} | ${f.strategyId} | ${f.difficulty} | ${fmt(f.mean)} | ${fmt(f.stdev)} | ${fmt(f.min, 0)} | ${fmt(f.max, 0)} | ${f.scored}/${f.runs} | ${f.parseFailures} | ${f.callErrors} |`
    );
  }
  md.push("");
  md.push("## Summary");
  md.push("");
  md.push(`- **Spearman rho (mean score vs expected order):** ${fmt(rho, 3)} — +1 means the grader orders fixtures exactly as labelled.`);
  md.push(`- **Weak-over-strong inversions:** ${pct(summary.weakOverStrong.inversionRate)} of ${pairCount.toLocaleString("en-US")} (weak run, strong run) pairs; ties ${ties}.`);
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
