# TableStakes — Project Status

Last updated: 2026-12-12 (security-hardening session: request validation, rate limits, server-only prompt data)

This file is the current-state record for the project. **Every session should end by updating it.**

---

## 1. Current state

### Core game (sessions #1–#8, Apr 2026)
- Next.js App Router SPA, single page, state-driven screens.
- Setup screen: 3 preset scenarios + free-text custom scenario, 4 opponent strategies (or Random), difficulty picker.
- 6-turn negotiation loop against an AI opponent playing a hidden strategy.
- Per turn, 2 parallel Claude calls: negotiator (in character) + momentum evaluator (0–100, independent).
- Debrief after turn 6: 1 Claude call returning score 0–100, 6 turn annotations, key takeaway, tactics used, missed opportunities, language flags.
- Share row (LinkedIn / X / Copy) and a `Download` button that rasterises the debrief to PNG via html2canvas.
- OG + Twitter images generated at the edge (`app/opengraph-image.tsx`, `app/twitter-image.tsx`).

### Phase 1 — history & insight (session #9)
- localStorage session history (`tablestakes_sessions`, cap 50).
- History dashboard: score trend chart, stats row (sessions / avg / best), past-session cards that expand to the full turn-by-turn record, Clear History.
- Pattern detection (`lib/patterns.ts`): 8 checks, needs ≥3 stored sessions and ≥3 sessions within a strategy/difficulty group before anything is surfaced.
- Richer debrief payload (tactics, missed opportunities, language flags).

### Phase 2 — drills, difficulty, prep, curveballs (sessions #10–#16)
- **Quick Drills**: 1-turn focused exercises, 4 types (anchoring, countering, walking away, reframing) × 4 scenarios each = 16. One Claude call per drill returns score, verdict, what worked, what to improve. Results stored separately (`tablestakes-drills`, cap 100) and shown on a second History tab.
- **Difficulty tiers**: Easy / Medium / Hard, applied as prompt modifiers independent of strategy.
- **Prep mode**: optional pre-negotiation plan (BATNA, walk-away point, opening strategy). When filled in, the debrief adds a `planAdherence` block grading how well the user followed their own plan.
- **Curveballs**: on Hard, one of 6 sudden-new-information events is injected on turn 3 or 4, badged in the transcript and named in the debrief. `max_tokens` is raised to 150 on curveball turns to avoid truncation.
- 375px mobile layout pass.

### Security hardening (applied from commit 1 onward; hardened again in session #8)
- Origin validation on `/api/negotiate` (skipped in development).
- Regex injection detection on all user-supplied text (`lib/security.ts`), with patterns narrowed in session #8 so ordinary negotiation phrasing is not rejected.
- User input wrapped in XML tags before it reaches a prompt, including the drill answer (`<user_response>`).
- Rate limiting (`lib/rateLimit.ts`): 15 sessions/day per IP, 500 sessions/day global, 100 requests/day per IP, and a global ceiling of 3,500 requests/day. Counters move only for requests that pass validation, in all three handlers.
- 50KB request size limit, enforced on the bytes actually read (not just the declared length); malformed JSON gets a 400.
- Hardened request validation: the turn number, every message in a turn or debrief conversation (shape, role order, content), and prep plan fields are all checked server-side.
- PII redaction on all AI text returned to the client (negotiator reply, debrief, drill grade), limited to formatted SSN/phone shapes so plain money amounts are untouched.
- Error sanitisation — every failure, including a failed Claude call, returns the route's generic JSON message; never a stack trace.
- CSP and related security headers in `next.config.ts`.
- Strategy, difficulty, drill scenario, curveball, and debrief strategy text are all resolved **server-side** by id. Prompt material (strategy fragments, difficulty modifiers, curveball instructions, drill grading criteria) lives in `lib/server/*` and is not shipped in the client bundle; client modules hold only ids, labels and display text.

### Phase 4 — polish (in progress)
- **`/about` page** (`app/about/page.tsx`): static server component with its own metadata. Explains what the app is, the architecture (one route, 2 parallel Haiku calls per turn, 1 debrief call, 13 per game, 1 per drill), the prompt design choices (strategy as behaviour, difficulty as an independent modifier, curveballs, independent momentum evaluator, JSON with safe fallbacks, word limits, plan adherence, server-side lookup by id), the safety layers and the privacy model. No system prompts or injection patterns are reproduced. Linked from the setup screen's "How this works" section.

- **Fonts, icons, sitemap, social card, JSON-LD (POLISH-1).** Fonts load through `next/font/google` (Instrument Serif 400 normal+italic, DM Sans 300–700 normal+italic, JetBrains Mono 400/500), self-hosted at build time and exposed as CSS variables that the Tailwind `fontFamily` entries use. The old `@import` in `globals.css` never worked: it came after the `@tailwind` directives, and browsers ignore an `@import` that is not at the top of a stylesheet, so the site had been rendering in fallback fonts (Georgia/system-ui) wherever the fonts were not installed locally. The four SVG labels in `ScoreDial`/`ScoreTrend` that named "JetBrains Mono" directly now use the `font-mono` class. CSP no longer allows `fonts.googleapis.com`, `fonts.gstatic.com` or `https://api.anthropic.com` (the browser only calls `/api/negotiate`; the SDK runs server-side). `app/icon.tsx` (32px) and `app/apple-icon.tsx` (180px): italic gold T on the surface colour. `app/sitemap.ts`: `/` and `/about`. `lib/ogCard.tsx` is shared by `/opengraph-image` and `/twitter-image`: wordmark, "Six moves against a hidden strategy. Then your score.", a half-circle score dial reading 74 labelled Example (same geometry and colour band as `ScoreDial`), and a 6-dot momentum row. Image routes use font files vendored in `lib/og-fonts/` (SIL OFL 1.1, licence text included) because next/og bundles only one sans font. A `WebApplication` JSON-LD block (name, url, `EducationalApplication`, description; no offers) is in the root layout. Metadata title and description copy unchanged.

### Not built yet
Phase 3 and the rest of Phase 4 (below). No database, no auth, no cookies. Unit and API-contract tests exist (§4 Tests); UI components are untested.

---

## 2. Roadmap still to do

### Phase 3 — Coaching intelligence
- Tone and confidence scoring.
- Side-by-side session comparison.
- Skill radar chart.
- Personalised drill recommendations derived from weak spots.

### Phase 4 — Polish
- PWA with offline support.
- Accessibility audit.
- Lighthouse 90+.
- ~~`/about` page explaining the architecture and prompt design.~~ Done (PR #19): `app/about/page.tsx`, linked from the setup screen.

---

## 3. Dependency versions, before → after

Refresh session, 2026-12-12. All updates stayed inside the current major version.

| Package | Before | After | Note |
|---|---|---|---|
| `next` | `^15.5.14` (15.5.14) | `^15.5.29` (15.5.29) | latest 15.x; **not** moved to 16 |
| `react` | 19.0.0 | 19.3.1 | |
| `react-dom` | 19.0.0 | 19.3.1 | |
| `@anthropic-ai/sdk` | 0.39.0 | 0.137.0 | latest 0.x — see §6 for why not 1.x |
| `html2canvas` | 1.4.1 | 1.4.1 | already latest |
| `@types/node` | 22.13.14 | 22.20.8 | |
| `@types/react` | 19.0.12 | 19.3.3 | |
| `@types/react-dom` | 19.0.4 | 19.3.0 | |
| `postcss` | 8.5.3 | 8.5.35 | |
| `tailwindcss` | 3.4.17 | 3.4.19 | kept on 3.x |
| `typescript` | 5.8.2 | 5.9.3 | kept on 5.x (7.x exists) |
| `eslint` | — | 9.39.5 | **new** — lint was broken before, see §4 |
| `eslint-config-next` | — | 15.5.29 | **new** |
| `vitest` | — | 5.1.2 | **new** — add-unit-tests session, see §4 Tests |

Two `overrides` were added to `package.json` to clear high-severity advisories in transitive dependencies:

| Override | Effect |
|---|---|
| `"postcss": "$postcss"` | Next pins `postcss` 8.4.31 in its own `node_modules`; this forces it to the root 8.5.35. |
| `"sharp": "^0.35.6"` | Next declares `^0.34.3 \|\| ^0.35.5`; npm had resolved 0.34.5. 0.35.6 is inside Next's own range. |

Also updated via lockfile only (no `package.json` change): `postcss-selector-parser` 6.1.2 → 6.1.6.

Add-unit-tests session, lockfile only (pulled in by `vitest`'s dependency tree): `@jridgewell/sourcemap-codec` 1.5.5 → 1.6.0, `tinyglobby` 0.2.15 → 0.2.17.

No application source file was changed in this session. The only non-dependency edits are the new `.eslintrc.json`, `docs/STATUS.md`, and `CLAUDE.md`.

---

## 4. Results — build, lint, audit, smoke test

### Build
`npm run build` — **passes, 0 errors**, both before and after the updates.

Two ESLint *warnings* surface during the build (left alone deliberately — fixing either would change behaviour):
- `app/page.tsx:67` — `momentumHistory` is assigned but never read directly (it is read through the `setMomentumHistory` updater callback in `requestDebrief`).
- `app/page.tsx:318` — `useCallback` on `sendTurn` is missing `difficulty` and `requestDebrief` in its dependency array.

One build-time notice before POLISH-1: `Using edge runtime on a page currently disables static generation for that page` (the OG/Twitter image routes). Gone since POLISH-1: the image routes run on Node and are prerendered as static (`○ /icon`, `/apple-icon`, `/opengraph-image`, `/twitter-image`, `/sitemap.xml`).

### Lint
**Before:** `npm run lint` did **not** work. `package.json` had a `lint` script (`next lint`) but neither `eslint` nor `eslint-config-next` was installed, so the command dropped into `next lint`'s interactive "How would you like to configure ESLint?" prompt and hung. In CI or a non-TTY it would never complete.

**After:** `eslint@9.39.5` + `eslint-config-next@15.5.29` installed and `.eslintrc.json` added (`next/core-web-vitals` + `next/typescript`). `npm run lint` now runs non-interactively and exits 0 with **0 errors, 2 warnings** (the two listed above).

### Tests
Runner: **Vitest 5.1.2** (`npm test` → `vitest run`), config in `vitest.config.ts` (Node environment, `@/` alias). Deterministic: no network, no API key, `@anthropic-ai/sdk` replaced with `vi.mock`, a hand-written `localStorage` stub, fake timers for rate-limit windows. `npm run lint` now passes `--dir tests --file vitest.config.ts` so the tests are linted too.

**7 test files, 378 tests, all passing** (251 at the end of session #7; session #8 added 127 and rewrote the characterization tests described below).

| File | Tests | Covers |
|---|---|---|
| `tests/parseResponse.test.ts` | 36 | clean / fenced / prose-wrapped / malformed JSON; drill and debrief fallbacks, `languageFlags` filtering, `planAdherence` clamp and omission |
| `tests/security.test.ts` | 94 | every injection pattern plus reworded variants; ordinary negotiation text passes, including former false positives; 2000-char limit; PII redaction (email, formatted SSN, card, formatted phone) and plain amounts left alone |
| `tests/rateLimit.test.ts` | 19 | 15 sessions/IP/day, 500 sessions/day global, 100 requests/IP/day, 3,500 requests/day global, 24h reset |
| `tests/patterns.test.ts` | 26 | the <3-session guard, each of the 8 checks firing and not firing, ordering and the cap of 3 |
| `tests/storage.test.ts` | 28 | save/get/clear for sessions and drills, caps 50/100, corrupted JSON, valid JSON that is not an array, storage missing or throwing |
| `tests/data.test.ts` | 31 | 16 drill scenarios (4 per type, unique ids), 6 curveballs, curveball turn 3 or 4, strategies, difficulties, presets, lookups by id; server-only prompt data resolves every public id and nothing else, and is not imported by client code |
| `tests/api-negotiate.test.ts` | 144 | `/api/negotiate` contract: origin check in production, 50KB limit on declared and actual body size, malformed body handling, request type, strategy, turn number range and type, full conversation and transcript validation, injection, curveball resolution by id and `max_tokens` 150/100, server-side debrief strategy text, prep plan types, drill lookup and `temperature: 0.3`, response shapes, score clamping and momentum fallback, PII redaction on all outputs, route-level rate limits (only valid requests counted; per-IP, per-session and global ceilings), SDK failure → generic JSON 500 |

Session #7 pinned four suspected route bugs as characterization tests (§5 items 10–13). Session #8 fixed them and rewrote those tests to assert the fixed behaviour; none was deleted or skipped.

Session #8 also confirmed that model prompts are unchanged: every system prompt the route builds (all strategies × difficulties × turns, every curveball, debrief variants, all 16 drills) was captured before and after the change and compared byte for byte. The only difference is the drill answer now sitting in `<user_response>` tags instead of quotes. Model id, `max_tokens` and `temperature` are unchanged. After `npm run build`, a search of `.next/static` finds no strategy fragment, difficulty modifier, curveball instruction or drill grading text.

Not tested: UI components and `app/page.tsx`, prompt wording in `lib/prompts.ts` (only checked indirectly through what the route sends), the OG/Twitter image routes, and the quality of any real model output.

### npm audit

**Before:** 7 vulnerabilities — 1 critical, 5 high, 1 moderate.

| Package | Severity | Resolution |
|---|---|---|
| `next` | critical | fixed by 15.5.14 → 15.5.29 |
| `form-data` | high | gone with the SDK update |
| `nanoid` | high | gone with the Next update |
| `postcss` | high | fixed by the root update + the nested override |
| `sharp` | high | fixed by the `^0.35.6` override |
| `source-map-js` | high | gone with the dependency refresh |
| `postcss-selector-parser` | moderate | 6.1.2 → 6.1.6 via lockfile |

**After:** `npm audit` reports **0 vulnerabilities**.

### Smoke test

**No `ANTHROPIC_API_KEY` was available in this environment**, so no real Claude call was made. The `/api/negotiate` route was driven two ways instead:

1. **Live, against the real route** (dev server, no key): request validation was exercised end to end. Invalid `scenarioId` → 400 `{"error":"Invalid scenario"}`. Invalid `strategyId` → 400 `{"error":"Invalid strategy"}`. A fully valid turn request reached `client.messages.create` under SDK 0.137.0 and failed only on `Could not resolve authentication method` — confirming the upgraded SDK loads, constructs, and dispatches correctly. The client received a generic 500 with no stack trace, as designed.
2. **Full UI walkthrough** with `/api/negotiate` stubbed at the network layer by Playwright, 375 × 812 viewport, so every screen and transition was rendered with realistic payloads.

| Checked | Result |
|---|---|
| Setup screen | passes — presets, custom textarea, strategy list, difficulty, history badge |
| History → Negotiations tab | passes — score trend chart, stats row, session cards, card expansion |
| History → Drills tab | passes — drill rows render |
| 6-turn negotiation (Medium) | passes — all 6 turns posted with correct `turnNumber`/history length (1,3,5,7,9,11) |
| Debrief | passes — score dial, 6 turn annotations, key takeaway, tactics, missed opportunities, language flags |
| Download button | passes — fires a download named `tablestakes-result.png` |
| Session persisted to history | passes |
| Prep mode | passes — 3 inputs, `prepPlan` forwarded to the debrief call, `planAdherence` block rendered |
| Hard game with curveball | passes — curveball injected on turn 4, badge rendered in transcript, `curveballLabel` forwarded to the debrief |
| Quick Drill | passes — picker, prompt, submission, graded result, saved to drill history |
| Console errors | 0 across the whole walkthrough |
| **375px horizontal overflow** | **none on any screen** — `scrollWidth === clientWidth === 375` on all 14 states checked, and no element rendered outside the viewport |

Session #8 re-run (dev server, API stubbed in the browser): every step passes, 0 console errors, no 375px overflow; the Hard game sends a curveball id on the curveball turn. Live, without an API key, a valid turn request reaches the SDK and returns the generic JSON 500 (authentication), not a 400.

**POLISH-1 checks** (production build, `next start`, 375 × 812). `/icon`, `/apple-icon`, `/opengraph-image`, `/twitter-image` → 200 `image/png` (32², 180², 1200×630 ×2; the OG and Twitter PNGs are byte-identical). `/sitemap.xml` → `application/xml` with both URLs. HTML has exactly one `<script type="application/ld+json">`, plus `og:image`, `twitter:image`, `icon` and `apple-touch-icon` links. The response CSP contains no Google host and no `api.anthropic.com`. In Chromium, 0 requests to Google font hosts; the h1 computes to Instrument Serif (next/font family + fallback), and `document.fonts` reports Instrument Serif italic, DM Sans 400/500/600 and JetBrains Mono 400 loaded. Before the change, `document.fonts` loaded nothing. In before/after screenshots the display headings change from a generic serif to Instrument Serif. Body and mono text looked similar only because this machine has JetBrains Mono installed and maps DM Sans to Inter. The main smoke walk passes against the production build (0 console errors, so no CSP violations; no overflow).

Not exercised in the smoke test: pattern insights (needs ≥3 sessions within one strategy/difficulty group), rate limiting (requires a deployed IP context), and the quality of any real model output. Pattern detection and rate limiting are now covered by unit tests (see Tests above).

---

## 5. Open issues found but not fixed

Listed, not fixed, because each would change app behaviour, UI, or prompts — out of scope for a maintenance session.

1. **`next lint` is deprecated and is removed in Next.js 16.** It prints a deprecation notice on every run. Migrating means `npx @next/codemod@canary next-lint-to-eslint-cli .` and switching the script to the ESLint CLI with a flat config. Needs doing before any Next 16 move.
2. **Next.js 16 is a hard blocker for some advisories.** Several `next` advisories list a fixed version of 16.3.0+; 15.5.29 is the end of the line for 15.x on those. `npm audit` is currently clean, but a future advisory may only be fixable by moving to 16.
3. **`@anthropic-ai/sdk` is held at 0.137.0, not 1.x.** SDK 1.0.0's breaking change is that it sends `anthropic-version: 2026-10-21`, under which a Messages request carrying `temperature` returns a 400. `app/api/negotiate/route.ts` sends `temperature: 0.3` on the drill-grading call. Removing it would change how drills are graded, so the upgrade was deliberately not taken. Moving to 1.x is a Phase 3+ decision that needs a conscious call on drill grading determinism.
4. ~~**Emojis in the drill picker.**~~ Resolved 2026-12-12 (PR #18): the four emoji icons were replaced with mono numerals `01`–`04` in the accent colour, matching the "no emojis" design rule.
5. **`resetGame` resets difficulty but not scenario or strategy.** `app/page.tsx:422` sets `difficulty` back to `"medium"` while leaving `scenario`, `selectedPreset`, and `strategyChoice` as they were. After "New game" the user keeps their old scenario and opponent but silently loses their difficulty choice. Inconsistent either way; pick one.
6. **`sendTurn`'s `useCallback` dependency array is incomplete** (`app/page.tsx:318`, missing `difficulty` and `requestDebrief`). It happens to work because `difficulty` cannot change mid-negotiation, but it is a stale-closure trap for anyone adding mid-game settings later.
7. **`momentumHistory` is flagged unused** (`app/page.tsx:67`). It is genuinely used, but only inside a `setMomentumHistory` updater; the read path is obscure enough that the linter cannot see it and nor can a reader.
8. ~~**No tests at all.**~~ **Resolved** — Vitest suite added (§4 Tests): all `lib/` logic except prompt wording, plus the `/api/negotiate` contract. Still untested: UI components and `app/page.tsx`.
9. **Dev-only Next warning:** `Cross origin request detected from 127.0.0.1 to /_next/* resource` — Next 16 will require `allowedDevOrigins` in `next.config.ts`. Affects local development only.
10. ~~**Handlers returned without `await` in `POST`.**~~ **Resolved** in session #8: model-call failures now return the route's generic JSON 500 and are logged.
11. ~~**`turnNumber` is not type-checked.**~~ **Resolved** in session #8: hardened request validation; the server uses its own turn count.
12. ~~**Client-supplied text that skips `validateInput`.**~~ **Resolved** in session #8: every message is validated and debrief strategy text is resolved server-side.
13. ~~**Rejected turn-1 requests use up session quota.**~~ **Resolved** in session #8: rate limits count only valid requests, in all handlers.
14. **Rate limits are in memory, per serverless instance.** Counters reset on cold start and are not shared between instances, so the documented limits are per instance rather than global. Making them exact needs a shared store (e.g. Redis/KV), which is an owner decision on cost and infrastructure.
15. **Prior assistant turns come from the client.** The server validates them like user input but cannot prove it wrote them; doing so would need signed or server-stored history.
16. **Global daily ceilings are shared by everyone.** A hard daily cap bounds API spend by design; the trade-off is that heavy valid traffic makes the service report "at capacity" for all users until the window resets.
17. **No build-time guard on `lib/server/*`.** Client code does not import these modules (a unit test checks `app/page.tsx` and `components/`), but nothing in the build would fail if a future client import were added. Adding the `server-only` package would make that a build error.
18. **Model replies that fail input validation are not shown.** Because each reply is sent back as an assistant turn on later requests, a reply that is empty or trips the injection filter is replaced by the generic error and the user retries the turn. This should be rare; worth watching in production logs ("opponent reply failed validation").

---

## 6. Session log

Reconstructed from git history; one line per session.

| # | Date | Commits | What happened |
|---|---|---|---|
| 1 | 2026-04-06 | `f139755`…`5c313fc` (#1–#8) | Project extracted and set up on Next.js; Next 15.2.4 → 15.5.14 for CVE-2025-66478; API hardened (server-side strategy resolution, per-IP limits, history validation); security and UI bug fixes; URLs moved to tablestakes-sage.vercel.app and prompts tightened; a second security pass; debrief download button and OG image; OG metadata lengths tuned. |
| 2 | 2026-04-06 | `b0a87c6` (#9) | Phase 1: session history, visual dashboard, pattern detection, richer debrief. |
| 3 | 2026-04-07 | `f0ee4bd`, `ae04778` (#10–#11) | Drill Mode — 1-turn targeted exercises; then the drill audit fixes (server-side scenario lookup, clean reset, defensive guard). |
| 4 | 2026-04-07 | `aee92dd`, `8d7246a` (#12–#13) | Easy/Medium/Hard difficulty tiers; pre-negotiation prep mode plus difficulty audit fixes. |
| 5 | 2026-04-07 | `e9c2cf8`, `260192b`, `1064ef2` (#14–#16) | Curveball injection on Hard; `max_tokens` bumped to 150 on curveball turns; mobile overflow and layout fixes for 375px. |
| 6 | 2026-12-12 | `1ebce39` (#17, `refresh-dec-2026`) | Maintenance refresh, no behaviour change. Dependencies updated inside their current majors, npm audit taken from 7 vulnerabilities (1 critical) to 0, ESLint installed and `npm run lint` made to work for the first time, full 375px smoke test run with the API stubbed, and this file created. |
| 7 | 2026-12-12 | `add-unit-tests` | Vitest suite added: 7 files, 251 tests, no network or API key, `@anthropic-ai/sdk` mocked. `npm test` added; `npm run lint` widened to `tests/` and `vitest.config.ts`. No application source changed. Four suspected route bugs recorded as §5 items 10–13 and pinned by characterization tests. |
| 8 | 2026-12-12 | this branch (`security-hardening`) | Security hardening of `/api/negotiate` and friends: hardened request validation (turn number, every message, debrief transcript, prep plan types, body size enforced on bytes read, malformed JSON → 400), rate limits count only valid requests plus a 3,500/day global request ceiling, generic JSON 500 for model-call failures, debrief strategy text resolved server-side, prompt material moved to server-only modules and out of the client bundle (client sends a curveball id), drill answer wrapped in tags (the only prompt text change), PII redaction on all outputs and limited to formatted SSN/phone shapes, narrower injection patterns with fewer false positives, more tolerant JSON extraction, storage that ignores non-array values. Tests 251 → 378. Build, lint (0 errors, same 2 warnings), tests and 375px smoke all pass. §5 items 10–13 resolved; residual notes added as items 14–18. |
| next | 2026-12-12 | `polish-1` | POLISH-1: fonts via `next/font/google` as CSS variables (the old `globals.css` `@import` was silently ignored by browsers because it followed `@tailwind`, so fonts had never loaded); CSP drops Google font hosts and `api.anthropic.com`; `app/icon.tsx`, `app/apple-icon.tsx`, `app/sitemap.ts`; shared `lib/ogCard.tsx` for the OG and Twitter images (wordmark, new line, dial at 74 labelled Example, momentum dots) with vendored OFL fonts in `lib/og-fonts/`; `WebApplication` JSON-LD in the layout; `ScoreDial`/`ScoreTrend` SVG labels switched from a literal font name to `font-mono`. Image routes now Node and static (edge notice gone). No viewport export (A11Y-1 owns it). Tests 378, lint 0 errors (same 2 warnings), build passes, audit 0, smoke walk passes on the production build with 0 console errors. |
