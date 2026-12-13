import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TOTAL_TURNS } from "@/lib/config";
import {
  DEBRIEF_TEMPERATURE,
  MAX_TOKENS,
  MODEL_DEADLINE_MS,
  MODEL_ID,
  MODEL_MAX_RETRIES,
  MODEL_TIMEOUT_MS,
} from "@/lib/server/model";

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

/** An import (static or dynamic) of the module at `target`, e.g. "lib/prompts", by alias or any relative path. */
function importsModule(src: string, target: string): boolean {
  const name = target.split("/").pop();
  const re = new RegExp(`(?:from|import)\\s*\\(?\\s*["']([^"']*\\/${name})["']`, "g");
  for (const m of src.matchAll(re)) {
    const spec = m[1];
    if (spec === `@/${target}` || spec.startsWith(".")) return true;
  }
  return false;
}

describe("lib/config and lib/server/model", () => {
  it("keep the production values", () => {
    expect(TOTAL_TURNS).toBe(6);
    expect(MODEL_ID).toBe("claude-haiku-4-5-20251001");
    expect(MAX_TOKENS).toEqual({ negotiator: 160, negotiatorCurveball: 200, momentum: 180, debrief: 3000, drill: 300 });
    expect(DEBRIEF_TEMPERATURE).toBe(0);
    expect(MODEL_TIMEOUT_MS).toEqual({ turn: 12_000, debrief: 25_000, drill: 12_000 });
    expect(MODEL_MAX_RETRIES).toBe(1);
    expect(MODEL_DEADLINE_MS).toBe(55_000);
  });

  it("lib/server/model is the only source file that names the model id", () => {
    const hits = sourceFiles().filter((f) => fs.readFileSync(f, "utf8").includes(MODEL_ID)).map(rel);
    expect(hits).toEqual(["lib/server/model.ts"]);
  });

  it("lib/server/model is imported only by the API route and server modules", () => {
    const importers = sourceFiles()
      .filter((f) => importsModule(fs.readFileSync(f, "utf8"), "lib/server/model"))
      .map(rel);
    expect(importers).toContain("app/api/negotiate/route.ts");
    for (const file of importers) expect(file, file).toMatch(/^(app\/api\/|lib\/server\/)/);
  });

  it("lib/server/model imports server-only", () => {
    expect(fs.readFileSync(path.join(ROOT, "lib/server/model.ts"), "utf8")).toMatch(/^import "server-only";$/m);
  });

  it("is the only source file that defines a turn count", () => {
    const hits = sourceFiles()
      .filter((f) => /\bTOTAL_TURNS\s*=/.test(fs.readFileSync(f, "utf8")))
      .map(rel);
    expect(hits).toEqual(["lib/config.ts"]);
  });

  it("lib/config holds no prompt material, no model settings and no server-only import", () => {
    const src = fs.readFileSync(path.join(ROOT, "lib/config.ts"), "utf8");
    expect(src).not.toMatch(/server-only|lib\/server|lib\/prompts|MODEL_|MAX_TOKENS/);
  });
});

describe("lib/prompts is server-only", () => {
  it("imports server-only", () => {
    expect(fs.readFileSync(path.join(ROOT, "lib/prompts.ts"), "utf8")).toMatch(/^import "server-only";$/m);
  });

  it("is imported only by the API route and server modules", () => {
    const importers = sourceFiles()
      .filter((f) => importsModule(fs.readFileSync(f, "utf8"), "lib/prompts"))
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

describe("rubric anchors are server-only", () => {
  it("lib/server/rubric imports server-only and is imported only by the prompts and the /about server page", () => {
    expect(fs.readFileSync(path.join(ROOT, "lib/server/rubric.ts"), "utf8")).toMatch(/^import "server-only";$/m);
    // Resolve each specifier, since lib/rubric (client-safe) shares the file name
    const target = path.join(ROOT, "lib/server/rubric");
    const importers = sourceFiles()
      .filter((f) =>
        [...fs.readFileSync(f, "utf8").matchAll(/from\s*["']([^"']+)["']/g)].some(([, spec]) =>
          spec.startsWith("@/")
            ? path.join(ROOT, spec.slice(2)) === target
            : spec.startsWith(".") && path.resolve(path.dirname(f), spec) === target
        )
      )
      .map(rel);
    expect(importers.sort()).toEqual(["app/about/page.tsx", "lib/prompts.ts"]);
    // /about publishes the rubric as static HTML: it must stay a server component
    expect(fs.readFileSync(path.join(ROOT, "app/about/page.tsx"), "utf8")).not.toMatch(/^["']use client["']/m);
  });

  it("the client-safe lib/rubric holds labels only, no anchor text", () => {
    const src = fs.readFileSync(path.join(ROOT, "lib/rubric.ts"), "utf8");
    expect(src).not.toMatch(/import\s+["']server-only["']|from\s+["'][^"']*lib\/server|Pitches before asking|RUBRIC_ANCHORS/);
  });
});

describe("import detection", () => {
  it.each([
    'import { x } from "@/lib/prompts";',
    'import { x } from "./prompts";',
    'import { x } from "../prompts";',
    'import { x } from "../lib/prompts";',
    'import { x } from "../../lib/prompts";',
    'import { x } from "../../../lib/prompts";',
    "import { x } from '../../lib/prompts';",
    'const m = await import("../../lib/prompts");',
  ])("finds %s", (src) => {
    expect(importsModule(src, "lib/prompts")).toBe(true);
  });

  it.each(['import { x } from "@/lib/server/prompts-ish";', 'import { x } from "some-pkg/prompts";'])(
    "ignores %s",
    (src) => {
      expect(importsModule(src, "lib/prompts")).toBe(false);
    }
  );
});

describe("request payloads", () => {
  it("the client no longer sends fields the server ignores", () => {
    // The request bodies are built in lib/useGame.ts (moved out of the page)
    const page = ["app/page.tsx", "lib/useGame.ts"].map((f) => fs.readFileSync(path.join(ROOT, f), "utf8")).join("\n");
    expect(page).not.toMatch(/totalTurns\s*:/);
    expect(page).not.toMatch(/strategyLabel\s*:\s*activeStrategy/);
    expect(page).not.toMatch(/strategyDescription/);
  });
});
