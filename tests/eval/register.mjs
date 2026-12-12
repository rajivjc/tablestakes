// Lets `node` run tests/eval/*.ts directly (Node 22.18+ strips TypeScript types natively).
// The hook maps the "@/" alias to the repo root and resolves extensionless imports to .ts,
// mirroring tsconfig "paths" and the bundler resolution Next uses. No extra dependency.
import { register } from "node:module";

register(new URL("./resolve-hook.mjs", import.meta.url));
