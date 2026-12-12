// ESLint flat config (replaces .eslintrc.json and `next lint`, deprecated in Next 16).
// eslint-config-next 15 ships eslintrc-style presets, so FlatCompat wraps them.
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  { ignores: [".next/", "node_modules/", "eval-results/", "private/", "next-env.d.ts"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
];

export default config;
