/**
 * Consistency and discrimination harness for the client drill grader.
 *
 *   npm run eval:drill -- --yes            # live: calls the API (needs ANTHROPIC_API_KEY)
 *   EVAL_MOCK=1 npm run eval:drill -- --yes  # mock: seeded stub client, no key, no network
 *
 * Without --yes it prints the token/cost estimate and exits without calling anything.
 * Not part of `npm test` (vitest excludes tests/eval).
 *
 * Every reply in drill-fixtures/ is graded with the route's own request for a client drill
 * (drillRequestBody in lib/server/drillRequest.ts: the competency prompt, the reply fenced in the
 * user message, temperature 0, the production model and max_tokens), the route's text extraction
 * (readModelText) and the route's parser (parseDrillResponse). Each of the 21 client drills has
 * three replies: strong (meets the drill's competency at a strong level), weak (tries the moment
 * and lands at that competency's weak level) and off (a sound reply aimed at another competency).
 * Personal drills are out of scope.
 *
 * Reports: how far one reply's score moves between runs (SD, averaged over replies and at its
 * widest), drills where strong outscores weak and
 * where strong outscores off (by mean score, out of 21), the mean score per tier, parse and call
 * failures, latency p50/p95/max, tokens and cost, the SHA-256 of one drill's prompt, and a
 * per-moment table.
 *
 * Env:
 *   EVAL_RUNS          runs per reply (default 5)
 *   EVAL_CONCURRENCY   parallel requests (default 3)
 *   EVAL_MOCK=1        use the seeded stub client
 *   EVAL_SEED          mock seed (default 1)
 *   EVAL_OUT_DIR       where results are written (default eval-results/, git-ignored)
 *   EVAL_PRICE_INPUT_PER_MTOK / EVAL_PRICE_OUTPUT_PER_MTOK  USD per million tokens for the
 *                      estimate (defaults 1 / 5); check the provider's pricing page.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { parseDrillResponse } from "@/lib/parseResponse";
import { CLIENT_DRILL_TYPES, DRILL_TYPES, type DrillType } from "@/lib/drillScenarios";
import { DRILL_COMPETENCY, isCompetencyId, type CompetencyId } from "@/lib/rubric";
import { validateInput } from "@/lib/security";
import { getServerDrillScenarioById, type ServerDrillScenario } from "@/lib/server/drillGrading";
import { drillRequestBody } from "@/lib/server/drillRequest";
import { MAX_TOKENS, MODEL_DEADLINE_MS, MODEL_ID, MODEL_MAX_RETRIES, MODEL_TIMEOUT_MS } from "@/lib/server/model";
import { readModelText } from "@/lib/server/modelText";
import {
  estimateTokens,
  fail,
  fmt,
  hash,
  intEnv,
  latencySummary,
  mean,
  ms,
  numEnv,
  pct,
  prng,
  runPool,
  stdev,
  uniquePath,
} from "./shared";

// ---------- types ----------

const TIERS = ["strong", "weak", "off"] as const;
type Tier = (typeof TIERS)[number];

interface ReplyFixture {
  tier: Tier;
  /** off only: the competency the reply practises instead of the drill's own. */
  practises?: CompetencyId;
  text: string;
  rationale: string;
}

interface DrillFixture {
  drillId: string;
  synthetic: boolean;
  replies: ReplyFixture[];
}

interface PreparedReply {
  drill: ServerDrillScenario;
  competency: CompetencyId;
  reply: ReplyFixture;
  body: ReturnType<typeof drillRequestBody>;
}

interface CallResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

interface DrillClient {
  create(req: PreparedReply, runIndex: number): Promise<CallResult>;
}

interface RunRecord {
  drillId: string;
  tier: Tier;
  run: number;
  latencyMs: number | null;
  score: number | null;
  parseFailure: boolean;
  callError: string | null;
  inputTokens: number;
  outputTokens: number;
}

// ---------- config ----------

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = join(HERE, "..", "..");
const RESULTS_DIR = process.env.EVAL_OUT_DIR || join(REPO_ROOT, "eval-results");

const MOCK = process.env.EVAL_MOCK === "1";
// EVAL_FIXTURE_DIR (tests only) reads fixtures from another directory, to check the loader refuses bad
// ones. Mock runs only: a live run always grades the set it reports.
if (process.env.EVAL_FIXTURE_DIR && !MOCK) fail("EVAL_FIXTURE_DIR is for mock runs only (EVAL_MOCK=1)");
const FIXTURE_DIR = process.env.EVAL_FIXTURE_DIR || join(HERE, "drill-fixtures");
const RUNS = intEnv("EVAL_RUNS", 5);
const CONCURRENCY = intEnv("EVAL_CONCURRENCY", 3);
const SEED = intEnv("EVAL_SEED", 1);
const PRICE_IN = numEnv("EVAL_PRICE_INPUT_PER_MTOK", 1);
const PRICE_OUT = numEnv("EVAL_PRICE_OUTPUT_PER_MTOK", 5);
const CONFIRMED = process.argv.slice(2).includes("--yes");
/** Typical output of one drill grade (score, one-sentence verdict, two short lists). */
const TYPICAL_OUTPUT_TOKENS = 120;
/** The drill whose prompt is hashed into the result. */
const PROMPT_SHA_DRILL = "client-discovery-1";

// ---------- fixtures ----------

function loadFixtures(): DrillFixture[] {
  const files = readdirSync(FIXTURE_DIR).filter((f) => f.endsWith(".json")).sort();
  if (files.length === 0) fail(`No fixtures found in ${FIXTURE_DIR}`);
  const fixtures = files.map((file) => {
    const f = JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8")) as DrillFixture;
    const where = `drill fixture ${file}`;
    const drill = getServerDrillScenarioById(f.drillId);
    if (!drill || drill.mode !== "client" || !drill.competency) fail(`${where}: ${String(f.drillId)} is not a client drill`);
    if (f.synthetic !== true) fail(`${where}: fixtures must be marked synthetic`);
    if (!Array.isArray(f.replies)) fail(`${where}: missing replies`);
    const tiers = f.replies.map((r) => r.tier);
    if (tiers.length !== TIERS.length || TIERS.some((t) => !tiers.includes(t))) {
      fail(`${where}: needs exactly one strong, one weak and one off reply`);
    }
    for (const r of f.replies) {
      if (typeof r.rationale !== "string" || !r.rationale.trim()) fail(`${where}: ${r.tier} reply has no rationale`);
      const check = validateInput(r.text);
      if (!check.valid) fail(`${where}: ${r.tier} reply fails route validation (${check.reason})`);
      if (r.tier === "off") {
        if (!isCompetencyId(r.practises)) fail(`${where}: the off reply names the competency it practises`);
        if (r.practises === drill.competency) fail(`${where}: the off reply practises a different competency than the drill's`);
      } else if (r.practises !== undefined) {
        fail(`${where}: only the off reply names another competency`);
      }
    }
    return f;
  });
  const ids = new Set(fixtures.map((f) => f.drillId));
  if (ids.size !== fixtures.length) fail("one fixture file per drill");
  return fixtures;
}

function prepare(fixtures: DrillFixture[]): PreparedReply[] {
  return fixtures.flatMap((f) => {
    const drill = getServerDrillScenarioById(f.drillId)!;
    return TIERS.map((tier) => {
      const reply = f.replies.find((r) => r.tier === tier)!;
      return { drill, competency: drill.competency!, reply, body: drillRequestBody(drill, reply.text) };
    });
  });
}

// ---------- clients ----------

function realClient(): DrillClient {
  const client = new Anthropic();
  return {
    async create(req) {
      // Same timeout, retries and overall deadline as the route, so latency is what a user would see
      const res = await client.messages.create(req.body, {
        timeout: MODEL_TIMEOUT_MS.drill,
        maxRetries: MODEL_MAX_RETRIES,
        signal: AbortSignal.timeout(MODEL_DEADLINE_MS),
      });
      // Same extraction as the route: first text block; a truncated reply reads as "".
      return { text: readModelText(res).text, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens };
    },
  };
}

/**
 * Stub client: seeded scores around a centre per tier, with run-to-run noise, and about 1 in 25
 * replies malformed, so every part of the report is exercised. The numbers say nothing about the
 * real grader.
 */
function mockClient(): DrillClient {
  const centre: Record<Tier, number> = { strong: 78, weak: 28, off: 36 };
  return {
    async create(req, runIndex) {
      const rand = prng(SEED ^ hash(`${req.drill.id}:${req.reply.tier}#${runIndex}`));
      const inputTokens = estimateTokens(req.body.system) + estimateTokens(req.body.messages[0].content);
      if (rand() < 0.04) return { text: "Score: high. {not json", inputTokens, outputTokens: 8 };
      const score = Math.max(0, Math.min(100, Math.round(centre[req.reply.tier] + (rand() - 0.5) * 24)));
      const body = { score, verdict: "Mock verdict.", whatWorked: ["Mock point"], whatToImprove: ["Mock point"] };
      const text = rand() < 0.3 ? "```json\n" + JSON.stringify(body) + "\n```" : JSON.stringify(body);
      return { text, inputTokens, outputTokens: estimateTokens(text) };
    },
  };
}

// ---------- analysis ----------

function momentOf(type: DrillType): string {
  return DRILL_TYPES.find((d) => d.type === type)?.moment ?? type;
}

function analyse(prepared: PreparedReply[], records: RunRecord[]) {
  const replies = prepared.map((p) => {
    const rs = records.filter((r) => r.drillId === p.drill.id && r.tier === p.reply.tier);
    const scores = rs.filter((r) => r.score !== null).map((r) => r.score as number);
    return {
      drillId: p.drill.id,
      type: p.drill.type,
      competency: p.competency,
      tier: p.reply.tier,
      practises: p.reply.practises ?? null,
      runs: rs.length,
      scored: scores.length,
      parseFailures: rs.filter((r) => r.parseFailure).length,
      callErrors: rs.filter((r) => r.callError !== null).length,
      mean: scores.length ? mean(scores) : null,
      sd: scores.length ? stdev(scores) : null,
      min: scores.length ? Math.min(...scores) : null,
      max: scores.length ? Math.max(...scores) : null,
      scores,
    };
  });

  const drillIds = [...new Set(prepared.map((p) => p.drill.id))];
  const drills = drillIds.map((id) => {
    const of = (tier: Tier) => replies.find((r) => r.drillId === id && r.tier === tier)!;
    const [strong, weak, off] = [of("strong"), of("weak"), of("off")];
    const beats = (a: number | null, b: number | null) => (a === null || b === null ? null : a > b);
    return {
      drillId: id,
      type: strong.type,
      moment: momentOf(strong.type),
      competency: strong.competency,
      strong: strong.mean,
      weak: weak.mean,
      off: off.mean,
      offPractises: off.practises,
      strongOverWeak: beats(strong.mean, weak.mean),
      strongOverOff: beats(strong.mean, off.mean),
    };
  });

  const count = (key: "strongOverWeak" | "strongOverOff") => ({
    yes: drills.filter((d) => d[key] === true).length,
    judged: drills.filter((d) => d[key] !== null).length,
    drills: drills.length,
  });

  const sds = replies.map((r) => r.sd).filter((x): x is number => x !== null);
  const tierMeans = Object.fromEntries(
    TIERS.map((tier) => {
      const scores = replies.filter((r) => r.tier === tier).flatMap((r) => r.scores);
      return [tier, scores.length ? mean(scores) : null];
    })
  ) as Record<Tier, number | null>;

  const perMoment = CLIENT_DRILL_TYPES.map((type) => {
    const ds = drills.filter((d) => d.type === type);
    const avg = (key: "strong" | "weak" | "off") => {
      const xs = ds.map((d) => d[key]).filter((x): x is number => x !== null);
      return xs.length ? mean(xs) : null;
    };
    return {
      type,
      moment: momentOf(type),
      competency: DRILL_COMPETENCY[type],
      drills: ds.length,
      strong: avg("strong"),
      weak: avg("weak"),
      off: avg("off"),
      strongOverWeak: ds.filter((d) => d.strongOverWeak === true).length,
      strongOverOff: ds.filter((d) => d.strongOverOff === true).length,
    };
  });

  const attempted = records.filter((r) => r.callError === null).length;
  const parseFailures = records.filter((r) => r.parseFailure).length;
  const callErrors = records.filter((r) => r.callError !== null).length;
  const usage = records.reduce((a, r) => ({ input: a.input + r.inputTokens, output: a.output + r.outputTokens }), { input: 0, output: 0 });
  const cost = (usage.input * PRICE_IN + usage.output * PRICE_OUT) / 1_000_000;

  return {
    totals: {
      calls: records.length,
      callErrors,
      parseFailures,
      parseFailureRate: attempted ? parseFailures / attempted : null,
      inputTokens: usage.input,
      outputTokens: usage.output,
      costUsd: cost,
      tokenCountsAreEstimates: MOCK,
    },
    latencyMs: latencySummary(records.map((r) => r.latencyMs)),
    scoreSdPerReply: { mean: sds.length ? mean(sds) : null, max: sds.length ? Math.max(...sds) : null },
    strongOverWeak: count("strongOverWeak"),
    strongOverOff: count("strongOverOff"),
    meanScoreByTier: tierMeans,
    perMoment,
    drills,
    replies,
    callErrorSamples: records
      .filter((r) => r.callError)
      .slice(0, 5)
      .map((r) => ({ drillId: r.drillId, tier: r.tier, run: r.run, error: r.callError })),
  };
}

type Report = ReturnType<typeof analyse>;

function markdown(r: Report, startedAt: string, promptSha: string, temperature: number): string[] {
  const md: string[] = [];
  md.push(`# Client drill grader eval — ${startedAt.slice(0, 10)}${MOCK ? " (MOCK)" : ""}`);
  md.push("");
  if (MOCK) {
    md.push("> Mock run: scores and latencies come from a seeded stub, not the model. These figures test the pipeline only.");
    md.push("");
  }
  md.push(
    `Model \`${MODEL_ID}\`, max_tokens ${MAX_TOKENS.drill}, temperature ${temperature}, ${RUNS} runs per reply, concurrency ${CONCURRENCY}. 21 client drills × 3 synthetic replies (strong, weak, off-competency); the tiers are the author's judgement. Prompt SHA-256 (${PROMPT_SHA_DRILL}): \`${promptSha}\`.`
  );
  md.push("");
  md.push("## Per moment");
  md.push("");
  md.push("| Moment | Competency | Drills | Strong mean | Weak mean | Off mean | Strong > weak | Strong > off |");
  md.push("|---|---|---:|---:|---:|---:|---:|---:|");
  for (const m of r.perMoment) {
    md.push(
      `| ${m.moment} | ${m.competency} | ${m.drills} | ${fmt(m.strong)} | ${fmt(m.weak)} | ${fmt(m.off)} | ${m.strongOverWeak} of ${m.drills} | ${m.strongOverOff} of ${m.drills} |`
    );
  }
  md.push("");
  md.push("## Per drill");
  md.push("");
  md.push("| Drill | Competency | Strong mean | Weak mean | Off mean (practises) | Strong > weak | Strong > off |");
  md.push("|---|---|---:|---:|---|---|---|");
  const yn = (b: boolean | null) => (b === null ? "n/a" : b ? "yes" : "no");
  for (const d of r.drills) {
    md.push(
      `| ${d.drillId} | ${d.competency} | ${fmt(d.strong)} | ${fmt(d.weak)} | ${fmt(d.off)} (${d.offPractises}) | ${yn(d.strongOverWeak)} | ${yn(d.strongOverOff)} |`
    );
  }
  md.push("");
  md.push("## Per reply");
  md.push("");
  md.push("| Drill | Tier | Mean | SD | Min | Max | Scored | Parse fail | Call err |");
  md.push("|---|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const x of r.replies) {
    md.push(
      `| ${x.drillId} | ${x.tier} | ${fmt(x.mean)} | ${fmt(x.sd)} | ${fmt(x.min, 0)} | ${fmt(x.max, 0)} | ${x.scored}/${x.runs} | ${x.parseFailures} | ${x.callErrors} |`
    );
  }
  md.push("");
  md.push("## Summary");
  md.push("");
  md.push(`- **Score SD per reply across runs:** mean ${fmt(r.scoreSdPerReply.mean)}, max ${fmt(r.scoreSdPerReply.max)} points.`);
  md.push(`- **Strong outscores weak (mean score):** ${r.strongOverWeak.yes} of ${r.strongOverWeak.drills} drills.`);
  md.push(`- **Strong outscores off-competency (mean score):** ${r.strongOverOff.yes} of ${r.strongOverOff.drills} drills.`);
  md.push(
    `- **Mean score by tier:** strong ${fmt(r.meanScoreByTier.strong)}, weak ${fmt(r.meanScoreByTier.weak)}, off ${fmt(r.meanScoreByTier.off)}.`
  );
  md.push(`- **Parse-failure rate:** ${pct(r.totals.parseFailureRate)} (${r.totals.parseFailures} of ${r.totals.calls - r.totals.callErrors} completed calls).`);
  md.push(`- **Call errors:** ${r.totals.callErrors} of ${r.totals.calls}.`);
  md.push(
    `- **Latency per call${MOCK ? " (stub client: times the stub, not the model)" : ""}:** p50 ${ms(r.latencyMs.p50)}, p95 ${ms(r.latencyMs.p95)}, max ${ms(r.latencyMs.max)} over ${r.latencyMs.calls} calls.`
  );
  md.push(
    `- **Tokens${MOCK ? " (estimated)" : ""}:** ${r.totals.inputTokens.toLocaleString("en-US")} input, ${r.totals.outputTokens.toLocaleString("en-US")} output; about $${r.totals.costUsd.toFixed(2)} at $${PRICE_IN}/$${PRICE_OUT} per MTok${MOCK ? " (a mock run spends nothing)" : ""}.`
  );
  md.push("");
  return md;
}

async function main() {
  if (!MOCK && !process.env.ANTHROPIC_API_KEY) fail("Set ANTHROPIC_API_KEY or EVAL_MOCK=1");

  const fixtures = loadFixtures();
  const prepared = prepare(fixtures);
  // Every client drill is graded at the same temperature (0); the request builder decides it
  const temperature = prepared[0].body.temperature;
  const totalCalls = prepared.length * RUNS;
  const estInput = prepared.reduce((a, p) => a + estimateTokens(p.body.system) + estimateTokens(p.body.messages[0].content), 0) * RUNS;
  const estOutputTypical = TYPICAL_OUTPUT_TOKENS * totalCalls;
  const estOutputMax = MAX_TOKENS.drill * totalCalls;
  const estCostTypical = (estInput * PRICE_IN + estOutputTypical * PRICE_OUT) / 1_000_000;
  const estCostMax = (estInput * PRICE_IN + estOutputMax * PRICE_OUT) / 1_000_000;

  console.log(`Client drill grader eval — ${MOCK ? "MOCK (stub client, no API calls)" : "LIVE"}`);
  console.log(`  model ${MODEL_ID}, max_tokens ${MAX_TOKENS.drill}, temperature ${temperature}`);
  console.log(
    `  ${fixtures.length} client drills x ${TIERS.length} replies (${TIERS.join(", ")}) = ${prepared.length} replies x ${RUNS} runs = ${totalCalls} calls, concurrency ${CONCURRENCY}`
  );
  console.log(`  estimated input tokens  ~${estInput.toLocaleString("en-US")} (chars/4)`);
  console.log(
    `  output tokens: ~${estOutputTypical.toLocaleString("en-US")} typical (${TYPICAL_OUTPUT_TOKENS} a call), ${estOutputMax.toLocaleString("en-US")} upper bound (max_tokens x calls)`
  );
  console.log(
    `  estimated cost ~$${estCostTypical.toFixed(2)} typical, ~$${estCostMax.toFixed(2)} upper bound on output, at $${PRICE_IN}/$${PRICE_OUT} per MTok in/out; input is estimated (chars/4) and may run 10-20% higher` +
      (MOCK ? " (mock run spends nothing)" : "")
  );

  if (!CONFIRMED) {
    console.log("\nRe-run with --yes to proceed (npm run eval:drill -- --yes).");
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
        // Same parser as the route (score clamped to 0–100; null when there is no number)
        const parsed = parseDrillResponse(res.text);
        return {
          drillId: p.drill.id,
          tier: p.reply.tier,
          run,
          latencyMs,
          score: parsed ? parsed.score : null,
          parseFailure: !parsed,
          callError: null,
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          drillId: p.drill.id,
          tier: p.reply.tier,
          run,
          latencyMs: null,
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
  const report = analyse(prepared, records);
  const promptDrill = prepared.find((p) => p.drill.id === PROMPT_SHA_DRILL) ?? prepared[0];
  const promptSha = createHash("sha256").update(promptDrill.body.system).digest("hex");

  const summary = {
    run: MOCK ? "mock" : "live",
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    model: MODEL_ID,
    maxTokens: MAX_TOKENS.drill,
    temperature: temperature,
    promptSha256: promptSha,
    promptSha256Drill: promptDrill.drill.id,
    runsPerReply: RUNS,
    concurrency: CONCURRENCY,
    seed: MOCK ? SEED : undefined,
    report,
  };

  const md = markdown(report, summary.startedAt, promptSha, temperature);
  mkdirSync(RESULTS_DIR, { recursive: true });
  const base = uniquePath(join(RESULTS_DIR, `${summary.startedAt.slice(0, 10)}-drill${MOCK ? "-mock" : ""}`));
  writeFileSync(`${base}.json`, JSON.stringify(summary, null, 2) + "\n");
  writeFileSync(`${base}.md`, md.join("\n"));

  console.log("");
  const at = md.indexOf("## Summary");
  console.log(md.slice(at + 2, md.indexOf("", at + 2)).join("\n"));
  console.log("");
  console.log(`Wrote ${base}.json`);
  console.log(`Wrote ${base}.md`);

  if (records.every((r) => r.callError !== null)) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
