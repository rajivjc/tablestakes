#!/usr/bin/env bash
# scripts/verify.sh — the one gate. CI, the pre-PR hook and the Stop hook all run this,
# so they can't drift apart. Mirrors .github/workflows/ci.yml step for step.
# Needs node_modules (npm ci). No network, no API key: the graders run with EVAL_MOCK=1.
set -euo pipefail
cd "$(dirname "$0")/.."

step() { printf '\n== %s\n' "$1"; }

step "Lint";        npm run lint
step "Typecheck";   npx tsc --noEmit
step "Tests";       npm test
step "Debrief eval, presets (mock)";             EVAL_MOCK=1 npm run eval:debrief -- --yes
step "Debrief eval, client packs (mock)";        EVAL_MOCK=1 EVAL_SET=packs npm run eval:debrief -- --yes
step "Debrief eval, packs with context (mock)";  EVAL_MOCK=1 EVAL_SET=packs-context npm run eval:debrief -- --yes
step "Client drill grader eval (mock)";          EVAL_MOCK=1 npm run eval:drill -- --yes
step "Build";       NEXT_TELEMETRY_DISABLED=1 npm run build
step "No prompt material in the client bundle";  REQUIRE_BUILD=1 npm run test:bundle
printf '\nverify: all checks passed\n'
