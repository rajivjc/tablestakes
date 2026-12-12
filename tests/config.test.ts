import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_TOKENS, MODEL_ID, MODEL_MAX_RETRIES, MODEL_TIMEOUT_MS, TOTAL_TURNS } from "@/lib/config";

const ROOT = path.resolve(__dirname, "..");

/** Every .ts/.tsx source file under app/, components/ and lib/. */
function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
    }
  };
  for (const dir of ["app", "components", "lib"]) walk(path.join(ROOT, dir));
  return out;
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join("/");

describe("lib/config", () => {
  it("keeps the production values", () => {
    expect(TOTAL_TURNS).toBe(6);
    expect(MODEL_ID).toBe("claude-haiku-4-5-20251001");
    expect(MAX_TOKENS).toEqual({ negotiator: 100, negotiatorCurveball: 150, momentum: 50, debrief: 1000, drill: 300 });
    expect(MODEL_TIMEOUT_MS).toEqual({ turn: 12_000, debrief: 25_000, drill: 12_000 });
    expect(MODEL_MAX_RETRIES).toBe(1);
  });

  it("is the only source file that names the model id", () => {
    const hits = sourceFiles().filter((f) => fs.readFileSync(f, "utf8").includes(MODEL_ID)).map(rel);
    expect(hits).toEqual(["lib/config.ts"]);
  });

  it("is the only source file that defines a turn count", () => {
    const hits = sourceFiles()
      .filter((f) => /\bTOTAL_TURNS\s*=/.test(fs.readFileSync(f, "utf8")))
      .map(rel);
    expect(hits).toEqual(["lib/config.ts"]);
  });

  it("holds no prompt material and no server-only import, so client code may import it", () => {
    const src = fs.readFileSync(path.join(ROOT, "lib/config.ts"), "utf8");
    expect(src).not.toMatch(/server-only|lib\/server|lib\/prompts/);
  });
});

describe("lib/prompts is server-only", () => {
  it("imports server-only", () => {
    expect(fs.readFileSync(path.join(ROOT, "lib/prompts.ts"), "utf8")).toMatch(/^import "server-only";$/m);
  });

  it("is imported only by the API route and server modules", () => {
    const importers = sourceFiles()
      .filter((f) => /from\s+["'](@\/lib\/prompts|\.{1,2}\/(?:lib\/)?prompts)["']/.test(fs.readFileSync(f, "utf8")))
      .map(rel);
    expect(importers.length).toBeGreaterThan(0);
    for (const file of importers) expect(file, file).toMatch(/^(app\/api\/|lib\/server\/)/);
  });

  it("is not imported by any \"use client\" module", () => {
    for (const file of sourceFiles()) {
      const src = fs.readFileSync(file, "utf8");
      if (!/^["']use client["']/m.test(src)) continue;
      expect(src, rel(file)).not.toMatch(/lib\/prompts|lib\/server\//);
    }
  });
});

describe("request payloads", () => {
  it("the client no longer sends fields the server ignores", () => {
    const page = fs.readFileSync(path.join(ROOT, "app/page.tsx"), "utf8");
    expect(page).not.toMatch(/totalTurns\s*:/);
    expect(page).not.toMatch(/strategyLabel\s*:\s*activeStrategy/);
    expect(page).not.toMatch(/strategyDescription/);
  });
});
