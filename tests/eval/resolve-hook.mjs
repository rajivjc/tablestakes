import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = new URL("../../", import.meta.url);

function tryTs(url) {
  for (const suffix of ["", ".ts", "/index.ts"]) {
    const candidate = new URL(url.href + suffix);
    const path = fileURLToPath(candidate);
    if (path.endsWith(".ts") && existsSync(path)) return candidate.href;
  }
  return null;
}

// lib/server/* import "server-only", which Next resolves itself; here it is a no-op.
const SERVER_ONLY_STUB = new URL("node_modules/next/dist/compiled/server-only/empty.js", ROOT).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only") return { url: SERVER_ONLY_STUB, shortCircuit: true, format: "commonjs" };
  let target = null;
  if (specifier.startsWith("@/")) {
    target = new URL(specifier.slice(2), ROOT);
  } else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL) {
    target = new URL(specifier, context.parentURL);
  }
  if (target) {
    const hit = tryTs(target);
    if (hit) return { url: hit, shortCircuit: true, format: "module-typescript" };
    if (specifier.startsWith("@/")) return nextResolve(pathToFileURL(fileURLToPath(target)).href, context);
  }
  const resolved = await nextResolve(specifier, context);
  // Entry point and any other .ts file: tell Node it is ESM TypeScript (avoids a reparse warning).
  if (resolved.url.startsWith("file:") && resolved.url.endsWith(".ts")) {
    return { ...resolved, format: "module-typescript" };
  }
  return resolved;
}
