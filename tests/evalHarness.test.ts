/**
 * The debrief eval harness (tests/eval/debrief.eval.ts) in its mock mode: the same command CI
 * runs, here with one run per fixture and results written to a temporary directory. No key,
 * no network: the stub client answers every call.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildDebriefPrompt } from "@/lib/prompts";
import { RUBRIC_VERSION } from "@/lib/rubric";

const ROOT = join(__dirname, "..");
const outDirs: string[] = [];

function runHarness(env: Record<string, string>, args: string[] = ["--yes"]) {
  const out = mkdtempSync(join(tmpdir(), "eval-harness-"));
  outDirs.push(out);
  const res = spawnSync(process.execPath, ["--import", "./tests/eval/register.mjs", "tests/eval/debrief.eval.ts", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ANTHROPIC_API_KEY: "", EVAL_MOCK: "1", EVAL_RUNS: "1", EVAL_OUT_DIR: out, ...env },
    timeout: 60_000,
  });
  const json = readdirSync(out).find((f) => f.endsWith(".json"));
  return {
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    summary: json ? JSON.parse(readFileSync(join(out, json), "utf8")) : null,
    markdown: json ? readFileSync(join(out, json.replace(/\.json$/, ".md")), "utf8") : "",
    files: readdirSync(out),
  };
}

const sha = (mode: "personal" | "client") =>
  createHash("sha256").update(buildDebriefPrompt("Scn", "Hardball", "Pushes.", false, undefined, undefined, mode)).digest("hex");

afterAll(() => {
  for (const d of outDirs) rmSync(d, { recursive: true, force: true });
});

describe("eval harness modes (mock)", () => {
  it("defaults to the Personal wording and reports latency for every call", () => {
    const r = runHarness({});
    expect(r.status, r.stderr).toBe(0);
    expect(r.summary.modes).toEqual(["personal"]);
    expect(r.summary.rubricVersion).toBe(RUBRIC_VERSION);
    expect(r.summary.promptSha256).toEqual({ personal: sha("personal") });
    const report = r.summary.reports.personal;
    expect(report.fixtures).toHaveLength(20);
    expect(report.fixtures.filter((f: { pair: unknown }) => f.pair).length).toBe(8);
    expect(report.latencyMs.calls).toBe(20);
    for (const k of ["p50", "p95", "max"]) expect(typeof report.latencyMs[k]).toBe("number");
    expect(report.latencyMs.p50).toBeLessThanOrEqual(report.latencyMs.p95);
    expect(report.latencyMs.p95).toBeLessThanOrEqual(report.latencyMs.max);
    expect(r.summary.modeComparison).toBeNull();
    expect(r.markdown).not.toContain("not a client pack's profile");
    expect(r.stdout).toMatch(/Mode: personal/);
    expect(r.stdout).toMatch(/Latency per call \(stub client: times the stub, not the model\):\*\* p50 \d+ ms, p95 \d+ ms, max \d+ ms over 20 calls/);
  });

  it("EVAL_MODE=client builds the Client wording for the same fixtures", () => {
    const r = runHarness({ EVAL_MODE: "client" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.summary.modes).toEqual(["client"]);
    expect(r.summary.promptSha256).toEqual({ client: sha("client") });
    expect(sha("client")).not.toBe(sha("personal"));
    expect(r.summary.reports.client.fixtures).toHaveLength(20);
    expect(r.summary.reports.personal).toBeUndefined();
    expect(r.files.some((f) => /-mock-client\.json$/.test(f))).toBe(true);
    // The report says in its own header that client mode uses strategy context, not pack profiles
    expect(r.markdown).toContain("not a client pack's profile as the route sends, so the cross-mode comparison checks wording only");
  });

  it("EVAL_MODE=both reports each mode and compares their levels", () => {
    const r = runHarness({ EVAL_MODE: "both" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.summary.modes).toEqual(["personal", "client"]);
    expect(Object.keys(r.summary.reports)).toEqual(["personal", "client"]);
    expect(r.summary.reports.personal.totals.calls).toBe(20);
    expect(r.summary.reports.client.totals.calls).toBe(20);
    expect(r.summary.modeComparison).toMatchObject({ differing: expect.any(Number), compared: expect.any(Number) });
    expect(r.stdout).toMatch(/Mode: personal[\s\S]*Mode: client[\s\S]*Personal vs Client: \d+ of \d+ modal levels differ/);
  });

  it("refuses an unknown mode and spends nothing without --yes", () => {
    const bad = runHarness({ EVAL_MODE: "team" });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('EVAL_MODE must be personal, client or both (got "team")');
    const dry = runHarness({ EVAL_MODE: "both" }, []);
    expect(dry.status).toBe(0);
    expect(dry.stdout).toMatch(/20 fixtures \(12 ranked, 8 minimal pairs\) x 2 modes x 1 runs = 40 calls/);
    expect(dry.files).toEqual([]);
  });
});
