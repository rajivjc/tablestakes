/**
 * Helpers shared by the offline evals (debrief.eval.ts, drill.eval.ts): environment parsing, a
 * seeded PRNG for the stub clients, summary statistics, a small concurrency pool and output
 * formatting. Nothing here calls the API.
 */
import { existsSync } from "node:fs";

export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

export function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) fail(`${name} must be a positive integer (got "${raw}")`);
  return n;
}

export function numEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) fail(`${name} must be a non-negative number (got "${raw}")`);
  return n;
}

/** Rough token estimate: ~4 characters per token. Good enough for a spend warning. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** mulberry32: small deterministic PRNG. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a hash of a string, for seeding. */
export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Sample standard deviation (n - 1). */
export function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Share of values equal to the most common value (1 = every run agrees). */
export function modalShare(xs: number[]): { mode: number; share: number } | null {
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

/** Nearest-rank percentile (p in 0–100) of a non-empty list. */
export function percentile(xs: number[], p: number): number {
  const sorted = [...xs].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}

/** Spearman's rho as the Pearson correlation of the ranks (handles ties). */
export function spearman(a: number[], b: number[]): number | null {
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

/** p50, p95 and max of the latencies of calls that returned. */
export function latencySummary(latencies: (number | null)[]) {
  const xs = latencies.filter((x): x is number => x !== null);
  return xs.length
    ? { calls: xs.length, p50: percentile(xs, 50), p95: percentile(xs, 95), max: Math.max(...xs) }
    : { calls: 0, p50: null, p95: null, max: null };
}

/** Run `tasks` with at most `limit` in flight, printing progress. */
export async function runPool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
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

export function fmt(n: number | null, digits = 1): string {
  return n === null || Number.isNaN(n) ? "n/a" : n.toFixed(digits);
}

export function pct(n: number | null): string {
  return n === null || Number.isNaN(n) ? "n/a" : `${(n * 100).toFixed(1)}%`;
}

/** "1,234 ms" for a latency figure (mock runs time the stub, not the model). */
export function ms(n: number | null): string {
  return n === null ? "n/a" : `${Math.round(n).toLocaleString("en-US")} ms`;
}

/** `base`, or `base-2`, `base-3`… so an earlier result is never overwritten. */
export function uniquePath(base: string): string {
  if (!existsSync(`${base}.json`) && !existsSync(`${base}.md`)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!existsSync(`${candidate}.json`) && !existsSync(`${candidate}.md`)) return candidate;
  }
}
