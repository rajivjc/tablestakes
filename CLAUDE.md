# TableStakes — CLAUDE.md

What a coding agent needs at session start that it can't see in the code. Each rule says why it exists and what enforces it. The architecture walkthrough and the file-by-file guide moved to [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — read it when you need the map, and remember the code wins where they differ. See the handbook's [guardrails over prompts](https://github.com/rajivjc/engineering-handbook/blob/main/process/guardrails-over-prompts.md) for why this file is short.

## Start and end of every session

- Read [`docs/STATUS.md`](docs/STATUS.md) first: current state, roadmap, open issues and the session log. The product plan and build order are in [`docs/PRODUCT_PLAN.md`](docs/PRODUCT_PLAN.md).
- End every session by updating `docs/STATUS.md`: what changed, build/lint/audit results, and any issue found but not fixed. It's how the next session — and the weekly backlog check — knows where things stand.

## What this is

A multi-turn client-conversation and negotiation simulator with targeted drills. The user talks to an AI counterpart (Claude Haiku) for up to six turns and gets a debrief: an evidence scorecard whose every rating cites the user's own words. Two modes — Client conversations (six client packs or a custom scenario) and Personal (the original presets). No accounts, no database of games; history lives in the browser.

## Verification

Run `scripts/verify.sh` before declaring a change done. It runs what CI runs, in CI's order: lint, typecheck, tests, the mock graders (no API key), build, then the bundle check against the build. Enforced by: CI on every PR, the pre-PR hook, and the Stop hook in cloud sessions. The agent's edit tools are denied on `scripts/verify.sh`, `.claude/settings*.json`, `.claude/hooks/` and `.github/`, and all four are in CODEOWNERS. Without the sandbox a shell command can still change them; CODEOWNERS and review catch that.

Real grader evals (`npm run eval:debrief` / `eval:drill` without `EVAL_MOCK=1`) and the smoke scripts are not part of the gate: the evals cost API money and need `ANTHROPIC_API_KEY`; the smokes need a running app and global Playwright. Commands are in `docs/ARCHITECTURE.md` under "Commands".

## Rules, why they exist, and what enforces them

- **No prompt material reaches the browser.** Strategies, packs, curveballs and drill scenarios are sent as ids and resolved in `lib/server/*`, which imports `server-only`. The whole product depends on the counterpart's brief staying hidden. Enforced by: `npm run test:bundle` against the build, and the `server-only` imports.
- **The model never gives a score.** It returns ratings with quotes; quotes are verified verbatim against the user's own lines, an unverified rating drops to 0, and the overall is computed in code (`overallFromLevels`). A model asked for a number will flatter. Enforced by: `tests/scorecard.test.ts`, `tests/rubric.test.ts`.
- **Graded prompts are pinned.** The Personal debrief prompt and the Personal drill prompt are SHA-256 pinned to the wording the live runs measured, so a "small wording fix" silently changes every score. Change them only deliberately, with a new measurement. Enforced by: `tests/debriefPrompt.test.ts`, `tests/drillPrompt.test.ts`.
- **Sessions are sealed.** The server picks and encrypts the Random strategy and the curveball, and MACs every reply; a forged, edited or swapped turn is a 400 before any model call. A Random game's guess is scored once per session. Enforced by: `tests/sessionSeal.test.ts`, `tests/api-negotiate.test.ts`, `tests/guessClaim.test.ts`.
- **Security posture from commit 1:** origin validation, injection detection and XML-wrapped input, request validation with a 50 KB limit, rate limits that fail closed, PII redaction on outputs, generic errors (no stack traces, provider errors logged as one line). Enforced by: `tests/security.test.ts`, `tests/securityHeaders.test.ts`, `tests/rateLimit.test.ts`.
- **CSP and security headers live in `next.config.ts`:** self-hosted fonts, no third-party hosts, and a `Permissions-Policy` that keeps camera and geolocation off and allows the microphone for this site only (voice input). A new external host or a loosened header is a change to the security posture, not a config tweak. Enforced by: `tests/securityHeaders.test.ts`, CODEOWNERS.
- **Privacy:** no cookies; analytics are enum-only daily totals with no IP, id or text; GPC/DNT send nothing; speech is transcribed by the browser, never sent to us. `/privacy` states this, so a change here is a change to a public promise. Enforced by: `tests/analytics.test.ts`, `tests/privacyPage.test.tsx`, review.
- **`@anthropic-ai/sdk` is held on 0.x deliberately:** 1.x refuses `temperature` on Messages requests, and drill grading depends on it (`docs/STATUS.md` §5 #3). Upgrading changes how drills are graded, so it's an owner decision, never part of an unrelated change.
- **AI outputs stay ≤ 80 words** (enforced in the prompts), and copy is deadpan: honest error messages, no emojis, no sycophancy.

## Design and code preferences

- Dark surface `#0a0a0c`, amber accent `#d4a843`; Instrument Serif / DM Sans / JetBrains Mono, vendored in `app/fonts` (no Google requests). Tailwind inline, `globals.css` for animations only; no separate CSS files.
- Mobile-first, iOS Safari is the primary test target: 44 px tap targets, visible focus ring, reduced motion respected.
- Single-file components where possible.

## What needs a human first

Production deploys (Vercel deploys on push to `main`), real paid eval runs, changes to the Supabase schema or rate limits, and merging a PR. Merging is also blocked by a deny rule.
