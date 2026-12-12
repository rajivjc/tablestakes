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
- Drill recommendation, logic only (RETURN-1, `recommendDrill(sessions, drills)` in `lib/patterns.ts`): picks the next drill type and a reason line (deadpan, ≤12 words) from stored history with fixed, ordered rules, first match wins: (1) latest plan-adherence score < 50 → walking away; (2) a skill named in `missedOpportunities` in 2+ of the last 5 sessions (keyword map per drill type; ties go to the skill least seen in `tacticsUsed`, then drill order) → that skill; (3) 3+ hedging/vague language flags → anchoring, 2+ emotional → reframing; (4) final momentum 15+ below the late-game peak in 2+ sessions → countering; (5) an untried drill type (once any drill exists), else the weakest drill average if below 60; (6) anchoring. Rules 1–4 skip a type whose last two drill scores were both ≥ 80. Deterministic, no API call, malformed entries ignored. Not wired into the UI yet (lane A).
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
- **First-run setup** (SETUP-1): the Salary preset is selected by default, so "Start negotiation" works on first paint. Hero line "Six moves. Then the truth about how you did." plus a static, dashed-border "Example debrief" card (ScoreDial at 74, Hardball, one annotation; pure JSX, `aria-hidden` content). Preset cards show a display-only `stake` line (`lib/scenarios.ts`; the server never reads it), plus a "Write your own" chip that clears and focuses the textarea, with a "Don't use real names or confidential numbers." hint. Random is the default; the 4 named strategies sit behind a "Choose opponent style" disclosure (`aria-expanded`) that stays open while one is selected. Hard adds "Expect one surprise." One primary "Start negotiation" button in a sticky bottom bar, with a "Plan first" switch above it (`role="switch"`, off by default, persisted as `{planFirst}` in `tablestakes-prefs`, skipped if storage is unavailable): on → prep, off → negotiation. With an empty custom scenario the button is disabled with "Write a scenario or pick one above." Quick Drill is now a secondary "Short on time? One-move drills" card under the bar. The History link moved to the header's right slot on the setup screen (44×44 tap target, count badge kept). `html`, `body` and `main` use `overflow-x: clip` instead of `hidden` so both the sticky header and the sticky bar actually stick.
- **Staged debrief reveal** (REVEAL-1): while the debrief is requested, a full-column overlay (`bg-surface/95`, outside the screen containers so `position: fixed` is not trapped by `.screen-enter`'s transform) shows "Analyzing your negotiation." (the only announced line, `role="status"`) and a decorative rotating line every 2.5s; it stays up at least 800ms. The request still starts right after the turn-6 reply. On arrival the debrief ScoreDial (`countUp`) counts 0 → score with requestAnimationFrame, ease-out cubic over 1.2s to match the arc; server render and reduced motion show the final value. The strategy line fades in 400ms after the count and the key takeaway 400ms after that; with reduced motion everything is final at once. The Download capture forces the final state in html2canvas's `onclone` (final number, arc offset, revealed blocks), which also fixes a latent bug where a capture during the arc's first 1.2s caught a half-drawn arc. If the debrief fails, the overlay closes and the existing error message now renders in the transcript (it was previously inside the hidden composer, so it was never visible after turn 6); FAIL-1 will replace it.
- **Accessibility pass** (A11Y-1): `muted` token is now `#8b8b98` (5.88:1 on #0a0a0c, 5.26:1 on #18181c); `subtle` is borders and decorative bullets only, every informational `text-subtle` (turn labels, moves remaining, prep helpers, Them/You axis, placeholders, history dates) is `text-muted`. Selected difficulty pill uses `text-surface`; `&nearr;` replaced with a literal ↗; error text is `text-red-400`; drill "what to improve" uses the debrief `·` marker. Every button/summary is at least 44×44 (negative margins keep header and layout unchanged); clear-scenario keeps its 20px visual inside a 44px hit area; back arrows carry aria-labels. Global `:focus-visible` ring (2px accent, offset against the surface). Inputs and textareas are 16px (no iOS zoom). Composer bottom padding adds `env(safe-area-inset-bottom)`; `viewport` export sets `themeColor` and `viewportFit: "cover"`. All keyframe animations and smooth scrolling sit inside `prefers-reduced-motion: no-preference`; ScoreDial always renders its final state and only the CSS fill-in animates; `.btn-primary` hover lift only under `(hover: hover)`. Header "New game" (and the logo) during a negotiation with turns played opens an inline confirm (Cancel keeps the game, Leave resets). Example debrief card is compact (small dial beside the text, ~160px), so "Scenario" and the first preset sit above the sticky bar at 375×812.
- **AI disclosure lines** (DISC-1): plain 11px mono `text-muted` captions, no links, no storage. Negotiation empty state shows "You're negotiating with an AI." under "You speak first."; once messages exist the same line sits at the top of the transcript. The debrief shows "AI assessment. Not professional advice." directly under the score dial (inside the downloadable area). The drill result shows "Graded by an AI." under the score.

- **Fonts, icons, sitemap, social card, JSON-LD (POLISH-1).** Fonts load through `next/font/google` (Instrument Serif 400 normal+italic, DM Sans 300–700 normal+italic, JetBrains Mono 400/500), self-hosted at build time and exposed as CSS variables that the Tailwind `fontFamily` entries use. The old `@import` in `globals.css` never worked: it came after the `@tailwind` directives, and browsers ignore an `@import` that is not at the top of a stylesheet, so the site had been rendering in fallback fonts (Georgia/system-ui) wherever the fonts were not installed locally. The four SVG labels in `ScoreDial`/`ScoreTrend` that named "JetBrains Mono" directly now use the `font-mono` class. CSP no longer allows `fonts.googleapis.com`, `fonts.gstatic.com` or `https://api.anthropic.com` (the browser only calls `/api/negotiate`; the SDK runs server-side). `app/icon.tsx` (32px) and `app/apple-icon.tsx` (180px): italic gold T on the surface colour. `app/sitemap.ts`: `/` and `/about`. `lib/ogCard.tsx` is shared by `/opengraph-image` and `/twitter-image`: wordmark, "Six moves against a hidden strategy. Then your score.", a half-circle score dial reading 74 labelled Example (same geometry and colour band as `ScoreDial`), and a 6-dot momentum row. Image routes use font files vendored in `lib/og-fonts/` (SIL OFL 1.1, licence text included) because next/og bundles only one sans font. A `WebApplication` JSON-LD block (name, url, `EducationalApplication`, description; no offers) is in the root layout. Metadata title and description copy unchanged.

- **Analytics event layer (ANL-1).** `lib/analytics.ts`: `track(event, props)` over a closed, typed set of 14 events whose props are enums, a 1–6 turn number or a boolean only. Every call is re-checked at runtime against an allowlist schema and dropped if it does not match, so no free text can pass. `track` is a no-op: with `?debug_analytics=1` it logs `[analytics] event {props}` via `console.debug`; otherwise nothing. The unexported `send()` is the single vendor integration point and currently does nothing. No package, network request, cookie, storage key or CSP change. `landing_view` fires once per page load with `?ref=` mapped through an allowlist (`direct` otherwise). Wired: `landing_view`, `scenario_selected` (preset on click; custom from the "Write your own" chip or the first edit that makes the scenario custom; the default Salary preset is pre-selected and logs nothing), `start` (from SETUP-1's single "Start negotiation" CTA with mode `prep` or `skip` per the Plan first switch; `drill` from the drills link card), `turn_sent`, `debrief_viewed` (score bucket + difficulty), `debrief_failed`, `share_clicked` (x/li/copy/download), `history_opened`, `history_exported` (Export link), `drill_started`, `drill_completed`, `rate_limited` and `api_error` (non-OK `/api/negotiate` responses). Defined but not wired yet: `strategy_guessed` (GUESS-1) and the `native` share platform (no native share button exists). There is no import event by design.

### Phase 3 — coaching intelligence (in progress)
- **Skill radar (RADAR-1).** `lib/skills.ts` `skillProfile(sessions, drills)` gives four axes, one per drill type, each 0–100 or null with `{score, n, source: drills | debriefs | both}`. Drill evidence is the last 10 scores of that type. Debrief evidence covers the last 5 sessions, matched with the `SKILL_KEYWORDS` map now exported from `lib/patterns.ts` (shared with `recommendDrill`): a session whose `tacticsUsed` mentions the skill is one positive, one whose `missedOpportunities` mentions it one negative, and debrief score = (positives + 1) / (mentions + 2) × 100. The blend weights each drill result and each mention once. `components/SkillRadar.tsx` is a pure SVG diamond (anchoring up, countering right, walking away down, reframing left): gridlines at 25/50/75/100 in `subtle`, an accent polygon at 15% fill, mono uppercase labels in gray-300, scores in gray-100, and a null axis drawn at 0 with a dashed spoke and "no data" in `muted`. It has `role="img"` with an aria-label listing all four scores and the weakest, a visually hidden table (skill, score, evidence), and the caption "Weakest: walking away (42)". In `HistoryScreen` it sits between the tabs and the tab content, so it shows on both tabs, once there are ≥ 3 sessions or ≥ 4 drill results. `StatsRow` and `SessionCard` are untouched.
- **Session comparison (COMPARE-1).** A quiet "Compare" button (44px) next to "Past Sessions" appears at ≥ 2 sessions. It opens a picker of compact checkbox rows (title, date, strategy, difficulty, score; a third pick is blocked; Compare is enabled only at exactly 2; Cancel exits), then `components/CompareView.tsx`. The view sits in the Negotiations tab, so Back keeps the tab, and the radar is hidden while comparing. Rows: score, opponent (strategy · difficulty), plan adherence (when both have it), final momentum, momentum sparklines on one 0–100 scale (older gray, newer accent), tactics used and missed opportunities, with items found in both sessions tagged "both". Two columns at ≥ 640 px; below that the cells stack, older first. Deltas show as "+12" in accent or "−8" / "±0" in muted, with "(up 12)" for screen readers; colour is never the only signal. Headings run h2 History → h3 Comparison → h4 rows. `lib/compare.ts` `compareSessions(a, b)` orders by timestamp, computes deltas, marks shared items (case, spacing and end punctuation ignored), and writes a summary of ≤ 14 words: "Score up 12." / "Score down 8." / "Same score." plus the first of: a skill missed both times ("You missed the anchor both times.", via `SKILL_KEYWORDS`), "Same miss both times.", or opponent and difficulty ("Same opponent, harder difficulty."). Malformed fields degrade to nulls and empty lists. `SessionCard` and `StatsRow` are untouched.
- **Drill recommendation logic (RETURN-1)**, see Phase 1 above; UI wiring is lane A's.

### Not built yet
The rest of Phase 3 and Phase 4 (below). No database, no auth, no cookies. Unit and API-contract tests exist (§4 Tests); UI components are untested.

---

## 2. Roadmap still to do

### Phase 3 — Coaching intelligence
- Tone and confidence scoring.
- ~~Side-by-side session comparison.~~ Done (COMPARE-1).
- ~~Skill radar chart.~~ Done (RADAR-1).
- Personalised drill recommendations derived from weak spots: logic done (RETURN-1, `recommendDrill`); UI not wired yet.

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
- `app/page.tsx:108` — `momentumHistory` is assigned but never read directly (it is read through the `setMomentumHistory` updater callback in `requestDebrief`).
- `app/page.tsx:407` — `useCallback` on `sendTurn` is missing `difficulty` and `requestDebrief` in its dependency array.

One build-time notice before POLISH-1: `Using edge runtime on a page currently disables static generation for that page` (the OG/Twitter image routes). Gone since POLISH-1: the image routes run on Node and are prerendered as static (`○ /icon`, `/apple-icon`, `/opengraph-image`, `/twitter-image`, `/sitemap.xml`).

### Lint
**Before:** `npm run lint` did **not** work. `package.json` had a `lint` script (`next lint`) but neither `eslint` nor `eslint-config-next` was installed, so the command dropped into `next lint`'s interactive "How would you like to configure ESLint?" prompt and hung. In CI or a non-TTY it would never complete.

**After:** `eslint@9.39.5` + `eslint-config-next@15.5.29` installed and `.eslintrc.json` added (`next/core-web-vitals` + `next/typescript`). `npm run lint` now runs non-interactively and exits 0 with **0 errors, 2 warnings** (the two listed above).

### Tests
Runner: **Vitest 5.1.2** (`npm test` → `vitest run`), config in `vitest.config.ts` (Node environment, `@/` alias). Deterministic: no network, no API key, `@anthropic-ai/sdk` replaced with `vi.mock`, a hand-written `localStorage` stub, fake timers for rate-limit windows. `npm run lint` now passes `--dir tests --file vitest.config.ts` so the tests are linted too.

**10 test files, 570 tests, all passing** (251 at the end of session #7; session #8 added 127 and rewrote the characterization tests described below; EXPORT-1 added 30 storage tests; ANL-1 added `tests/analytics.test.ts` with 69; RETURN-1 added 48 `recommendDrill` tests to `tests/patterns.test.ts`; RADAR-1 added `tests/skills.test.ts` with 23; COMPARE-1 added `tests/compare.test.ts` with 22).

| File | Tests | Covers |
|---|---|---|
| `tests/parseResponse.test.ts` | 36 | clean / fenced / prose-wrapped / malformed JSON; drill and debrief fallbacks, `languageFlags` filtering, `planAdherence` clamp and omission |
| `tests/security.test.ts` | 94 | every injection pattern plus reworded variants; ordinary negotiation text passes, including former false positives; 2000-char limit; PII redaction (email, formatted SSN, card, formatted phone) and plain amounts left alone |
| `tests/rateLimit.test.ts` | 19 | 15 sessions/IP/day, 500 sessions/day global, 100 requests/IP/day, 3,500 requests/day global, 24h reset |
| `tests/patterns.test.ts` | 74 | the <3-session guard, each of the 8 checks firing and not firing, ordering and the cap of 3; `recommendDrill`: empty and malformed input, determinism and no mutation, each rule firing and not firing at its threshold (plan 50, misses per session not per line, 3 hedging, 2 emotional, a 15-point late slide vs an early dip, untried, weakest < 60), the 5-session window, the just-drilled-well skip, tie-breaks, rule precedence, and every reason ≤ 12 words with no emoji |
| `tests/storage.test.ts` | 58 | save/get/clear for sessions and drills, caps 50/100, corrupted JSON, valid JSON that is not an array, storage missing or throwing; history export (payload, filename, download) and import (round trip, re-import skips, not-an-export and size errors, invalid entries dropped, in-file duplicates, existing ids win, newest-first merge, caps, all-or-nothing write on quota failure, nested-field repair, markup kept as plain text) |
| `tests/data.test.ts` | 31 | 16 drill scenarios (4 per type, unique ids), 6 curveballs, curveball turn 3 or 4, strategies, difficulties, presets, lookups by id; server-only prompt data resolves every public id and nothing else, and is not imported by client code |
| `tests/skills.test.ts` | 23 | `skillProfile`: four null axes without evidence, labels and order, malformed input, determinism and no mutation; drill average with the 10-result window and clamping; debrief scoring (one positive 67, one negative 33, both 50, counted once per session, converging toward 100/0), the 5-session window and the shared keyword map; the weighted blend, `source` and `n`, integer 0–100 output; `weakestSkill` lowest, tie by drill order, null without data; `hasSkillEvidence` thresholds |
| `tests/compare.test.ts` | 22 | `delta` text signs (+, U+2212 minus, ±0) and words, nulls, rounding; `compareSessions` ordering by timestamp whichever way round (argument order kept on bad timestamps), plan adherence only when both have it, final momentum and curves, difficulty change, strategy by id, "both" marking ignoring case/spacing/end punctuation; summary branches (up/down/same × opponent/difficulty, skill missed both times in different words, first skill in drill order, generic shared miss, unavailable scores), ≤ 14 words, no emoji; malformed and null input; determinism and no mutation |
| `tests/analytics.test.ts` | 69 | score buckets and edges; `?ref=` allowlist (unknown, empty, wrong case, encoded markup → `direct`); runtime schema accepts one valid example per event and rejects extra/missing keys, free text in enums, out-of-range or fractional turns, raw scores, string booleans, inherited keys; `track` silent without `?debug_analytics=1`, logs `[analytics] event {json}` with it, drops invalid events without logging their props, never throws, never touches fetch/sendBeacon/storage; `landing_view` once per load; 429 → `rate_limited`, other failures → `api_error`; source guards: no network/storage API in `lib/analytics.ts`, and no `track` call site references typed text, AI text, ids or timestamps |
| `tests/api-negotiate.test.ts` | 144 | `/api/negotiate` contract: origin check in production, 50KB limit on declared and actual body size, malformed body handling, request type, strategy, turn number range and type, full conversation and transcript validation, injection, curveball resolution by id and `max_tokens` 150/100, server-side debrief strategy text, prep plan types, drill lookup and `temperature: 0.3`, response shapes, score clamping and momentum fallback, PII redaction on all outputs, route-level rate limits (only valid requests counted; per-IP, per-session and global ceilings), SDK failure → generic JSON 500 |

Session #7 pinned four suspected route bugs as characterization tests (§5 items 10–13). Session #8 fixed them and rewrote those tests to assert the fixed behaviour; none was deleted or skipped.

Session #8 also confirmed that model prompts are unchanged: every system prompt the route builds (all strategies × difficulties × turns, every curveball, debrief variants, all 16 drills) was captured before and after the change and compared byte for byte. The only difference is the drill answer now sitting in `<user_response>` tags instead of quotes. Model id, `max_tokens` and `temperature` are unchanged. After `npm run build`, a search of `.next/static` finds no strategy fragment, difficulty modifier, curveball instruction or drill grading text.

**Debrief grader eval (session #9, not part of `npm test`).** `tests/eval/debrief.eval.ts` measures score reliability of the debrief grader against 10 synthetic 12-message fixtures (`tests/eval/fixtures/`, 3 strong / 4 mediocre / 3 weak on the three presets, each with `expectedRank` and a rationale). It builds the request exactly as the route does (same prompt builder, server-side strategy/difficulty, transcript formatting, parser and clamp; model id and `max_tokens` now come from `lib/server/debrief.ts`, which the route also imports, values unchanged). Defaults: 20 runs per fixture, concurrency 3. It prints a token and cost estimate and does nothing more without `--yes`; with no key and no `EVAL_MOCK=1` it exits 1. Output goes to `eval-results/<date>.json` and `.md` (git-ignored): per-fixture mean/stdev/min/max, Spearman rho against `expectedRank`, the weak-over-strong inversion rate across run pairs, and the parse-failure rate. `EVAL_MOCK=1` uses a seeded stub client, so the pipeline runs without a key; mock numbers say nothing about the real grader. Runs on Node's built-in type stripping via a small resolve hook (`tests/eval/register.mjs`), no new dependency. `vitest.config.ts` excludes `tests/eval/**`. No live run has been made yet. Expert labelling of the fixtures is a follow-up (`tests/eval/README.md`).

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

DISC-1 re-run: `scripts/smoke.mjs` now asserts the four AI disclosure lines (turn-0 line inside the first viewport, transcript line first in the transcript after the first reply in all three games, debrief line in the first viewport below the dial, drill line on the result), `scrollWidth <= 375` on every state and 0 console errors, and exits non-zero on any failure. All assertions pass.

SETUP-1 re-run: a new first-run section (empty localStorage) asserts that the CTA is enabled and inside the 375×812 viewport on first paint, that the sticky bar and header both stick mid-scroll, that the CTA reaches the negotiation with the Salary briefing (checked on the turn payload; the negotiation screen does not display the briefing), that the switch routes to prep and survives a reload, that the disclosure reveals 4 strategies and Evasive sends `strategyId: "evasive"`, that the header History link clears the H1, that custom-empty disables the CTA with the helper visible, that the drills link opens the picker, and that nothing overlaps at 375px or 1280px. Existing flows now use the new CTA, switch and disclosure. All assertions pass, 0 console errors, no overflow.

A11Y-1 re-run: new assertions for contrast ≥ 4.5:1 (setup subtitle, turn label, prep helper, history card date, Them/You axis, all 5.6–5.9), ↗ shown and no literal `&nearr;`, Hard pill `rgb(10, 10, 12)`, a 44×44 audit of every visible button/summary on every checked screen (0 offenders), back-arrow aria-labels, focus ring on the first 5 tab stops, 16px composer and prep textareas, header pinned after a 600px scroll, reduced motion (dial final at once, 0 running animations, no smooth scroll), New game confirm with Cancel keeping the transcript, and the compact example card. All pass, 0 console errors, no overflow.

REVEAL-1 re-run: the debrief stub now waits 1.5s (3s for the overlay check) and can fail on demand. New assertions: overlay covers the 375×812 viewport and its rotating line changes; dial reads 0 < n < 74 about 300ms after render and 74 at 1.4s; strategy line reaches opacity 1 after the count, takeaway after it; reduced motion shows 74 and the full reveal on first render; a download taken mid-reveal matches the final capture pixel for pixel (only rasteriser noise); a failed debrief closes the overlay and shows the error. All pass, 0 console errors (the deliberate 500's browser resource log is excluded during the failure flow only), no overflow.

**History export/import (EXPORT-1)** — `scripts/smoke-history-transfer.mjs`, same setup as the main walk (dev server, 375 × 812, any `/api/` call recorded and failed). 27/27 checks pass on the integrated stack: Export and Import tap targets 44px tall; Export logs `history_exported {}` once; export downloads `tablestakes-history-YYYY-MM-DD.json` with version 1 and 3 sessions + 2 drills; after clearing both histories, Import (reachable from the empty state) restores 3 + 2 and reports "Imported 3 sessions, 2 drills. Skipped 0."; re-import reports "Skipped 5"; a `.txt`, broken JSON and a version-2 file each show "That file isn't a TableStakes export." and leave history unchanged; a `keyTakeaway` of `<img src=x onerror=alert(1)>` renders as literal text, no `img` element, no dialog; a 60-session import leaves 50 stored; a session with non-array annotations, an object `tacticsUsed`, a string `languageFlags` and a non-string title imports repaired and its expanded card renders with no page errors; no API calls, no console errors, no 375px overflow. The main `scripts/smoke.mjs` walk still passes (0 console errors, no overflow).

**POLISH-1 checks** (production build, `next start`, 375 × 812). `/icon`, `/apple-icon`, `/opengraph-image`, `/twitter-image` → 200 `image/png` (32², 180², 1200×630 ×2; the OG and Twitter PNGs are byte-identical). `/sitemap.xml` → `application/xml` with both URLs. HTML has exactly one `<script type="application/ld+json">`, plus `og:image`, `twitter:image`, `icon` and `apple-touch-icon` links. The response CSP contains no Google host and no `api.anthropic.com`. In Chromium, 0 requests to Google font hosts; the h1 computes to Instrument Serif (next/font family + fallback), and `document.fonts` reports Instrument Serif italic, DM Sans 400/500/600 and JetBrains Mono 400 loaded. Before the change, `document.fonts` loaded nothing. In before/after screenshots the display headings change from a generic serif to Instrument Serif. Body and mono text looked similar only because this machine has JetBrains Mono installed and maps DM Sans to Inter. The main smoke walk passes against the production build (0 console errors, so no CSP violations; no overflow).

**ANL-1 checks** — `scripts/smoke-analytics.mjs`, 375 × 812, `/api/negotiate` stubbed; 20/20 pass on the integrated stack (adds a Plan first run: the CTA logs `start {"mode":"prep"}` once). With `/?debug_analytics=1&ref=x` the console shows, in order, `landing_view {"src":"x"}`, `scenario_selected {"kind":"custom"}`, `start {"mode":"skip"}`, `turn_sent` n=1…6, `debrief_viewed {"score_bucket":"60-79","difficulty":"medium"}`, then `history_opened` once. The token `zzqq`, typed into the custom scenario and all six messages (and the drill answer), never appears in an analytics log. `ref=evil` gives `src "direct"`. The drill flow logs `start {drill}`, `drill_started`, `drill_completed`; a stubbed 429 logs `rate_limited`. Without `debug_analytics` there are no `[analytics]` logs. No off-origin requests, exactly 7 API calls, and the request list for the same flow is identical to the base branch (`security-hardening`, run from a separate worktree with the same script). The main smoke walk still passes (0 console errors, no overflow).

**Current state (integrated `platform-stack`: lane A DISC-1 → SETUP-1 → A11Y-1 → REVEAL-1, then EVAL-1 → EXPORT-1 → POLISH-1 → ANL-1), production build via `next start`, 375 × 812:** `scripts/smoke.mjs` all assertions pass (disclosure, first-run setup, accessibility, staged debrief reveal and debrief-error path, the three games, drill; 0 console errors, so no CSP violations with the self-hosted fonts; no overflow; every non-decorative button ≥ 44×44, including the Export/Import links); `scripts/smoke-history-transfer.mjs` 27/27; `scripts/smoke-analytics.mjs` 20/20. The POLISH-1 checks hold on the stack: 0 Google font requests, h1 in Instrument Serif, CSP without Google hosts or `api.anthropic.com`, icons, OG/Twitter images and sitemap 200, one JSON-LD block. `npm test` 8 files / 477 tests; lint 0 errors (the 2 known warnings); build passes; audit 0.

**RADAR-1 checks** — `scripts/smoke-radar.mjs`, production build, history seeded, no API. 22/22 pass. At 375 × 812 and 1280 × 900 the radar is visible, its svg has `role="img"` and the aria-label "Skill radar. Anchoring 76, Countering 50, Walking Away 25, Reframing 67. Weakest: walking away (25).", the hidden table has 4 rows, the caption reads "Weakest: walking away (25)", nothing visible overflows (cells of the clipped `sr-only` table report off-screen boxes and are excluded), no radar text uses the `subtle` colour, the svg renders at 309 px wide at 375 and 360 px at 1280, and there are 0 console errors. With 2 sessions and 2 drills there is no radar; with 0 sessions and 4 drills it shows, and the two empty axes read "no data" with dashed spokes. The existing three smoke scripts pass on the same build.

**COMPARE-1 checks** — `scripts/smoke-compare.mjs`, production build, 3 sessions seeded, no API; 43/43 pass at 375 × 812 and 1280 × 900. Covered: the Compare entry (44px), the picker (3 rows; Compare disabled at 0 and 1 and enabled at 2; a third row blocked even when force-tapped; Cancel returns to the list), and the view. In the view: the summary reads "Score up 12. You missed the anchor both times.", the deltas read "+12 (up 12)", "+25 (up 25)" and "+31 (up 31)", two "both" tags, labels "Earlier · Dec 1" / "Later · Dec 8" (picked newest first, still ordered oldest first), two sparklines, heading levels never skip, no text in `subtle`, stacked at 375 and two columns at 1280, no overflow, and Back returns to the Negotiations list with the radar back. One session shows no Compare entry. `scripts/smoke-radar.mjs` is now 23/23: clearing drill history removes the radar at once (§5 #22).

Not exercised in the smoke test: pattern insights (needs ≥3 sessions within one strategy/difficulty group), rate limiting (requires a deployed IP context), and the quality of any real model output. Pattern detection and rate limiting are now covered by unit tests (see Tests above).

---

## 5. Open issues found but not fixed

Listed, not fixed, because each would change app behaviour, UI, or prompts — out of scope for a maintenance session.

1. **`next lint` is deprecated and is removed in Next.js 16.** It prints a deprecation notice on every run. Migrating means `npx @next/codemod@canary next-lint-to-eslint-cli .` and switching the script to the ESLint CLI with a flat config. Needs doing before any Next 16 move.
2. **Next.js 16 is a hard blocker for some advisories.** Several `next` advisories list a fixed version of 16.3.0+; 15.5.29 is the end of the line for 15.x on those. `npm audit` is currently clean, but a future advisory may only be fixable by moving to 16.
3. **`@anthropic-ai/sdk` is held at 0.137.0, not 1.x.** SDK 1.0.0's breaking change is that it sends `anthropic-version: 2026-10-21`, under which a Messages request carrying `temperature` returns a 400. `app/api/negotiate/route.ts` sends `temperature: 0.3` on the drill-grading call. Removing it would change how drills are graded, so the upgrade was deliberately not taken. Moving to 1.x is a Phase 3+ decision that needs a conscious call on drill grading determinism.
4. ~~**Emojis in the drill picker.**~~ Resolved 2026-12-12 (PR #18): the four emoji icons were replaced with mono numerals `01`–`04` in the accent colour, matching the "no emojis" design rule.
5. **`resetGame` resets difficulty but not scenario or strategy.** `app/page.tsx:578` sets `difficulty` back to `"medium"` while leaving `scenario`, `selectedPreset`, and `strategyChoice` as they were. After "New game" the user keeps their old scenario and opponent but silently loses their difficulty choice. Inconsistent either way; pick one.
6. **`sendTurn`'s `useCallback` dependency array is incomplete** (`app/page.tsx:407`, missing `difficulty` and `requestDebrief`). It happens to work because `difficulty` cannot change mid-negotiation, but it is a stale-closure trap for anyone adding mid-game settings later.
7. **`momentumHistory` is flagged unused** (`app/page.tsx:108`). It is genuinely used, but only inside a `setMomentumHistory` updater; the read path is obscure enough that the linter cannot see it and nor can a reader.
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
19. ~~**Smoke stub's language flags use the wrong field.**~~ **Resolved** (`ui-setup-1`): the stub and seeded sessions now use the real `{type, label, detail, turnNumber}` shape and the flag cards render text. `scripts/smoke.mjs` sends `languageFlags` items with `phrase`/`note`, but the client renders `detail` (and the server parser keeps only items with a string `detail`). The stubbed debrief therefore shows two empty language-flag cards. Test-data only; the app is unaffected.
20. **Setup screen history badge is stale after Clear History or Import.** The count is read once when the page mounts, so after clearing or importing it shows the old number until a reload. This predates EXPORT-1 (Clear History had the same effect); fixing it means refreshing the count in `app/page.tsx` when leaving History.
21. **Only imported entries are validated.** `sanitizeSession`/`sanitizeDrill` rebuild every imported entry from typed fields, but `getSessions()`/`getDrillResults()` still trust whatever is already in localStorage. Hand-edited storage could still crash `SessionCard`. Running the same sanitizers on read would close that, at a small cost per History load.
22. ~~**Skill radar can lag a drill-history clear.**~~ **Resolved** (`compare-1`): `DrillHistory` takes an `onCleared` callback; `HistoryScreen` empties the radar's drill list when it fires, so the radar updates (or hides below the threshold) at once. Checked in `scripts/smoke-radar.mjs`.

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
| 9 | 2026-12-12 | `ui-disc-1` | DISC-1: AI disclosure lines in the negotiation (empty state + top of transcript), debrief (under the dial) and drill result. No API, prompt, token or behaviour change. Smoke script extended with assertions for the four lines, overflow and console errors. Tests 378 pass, lint 0 errors (same 2 warnings), build ok, audit 0, smoke all pass. |
| 10 | 2026-12-12 | `ui-setup-1` (stacked on `ui-disc-1`) | Smoke stub language flags fixed to the real shape (§5 #19 resolved). SETUP-1 first-run setup: default Salary preset, hero line and example debrief card, preset stake lines, strategy disclosure, Hard hint, sticky "Start negotiation" bar with a persisted Plan first switch, drills as a secondary card, History link in the header, custom-scenario hint; `overflow-x: clip` so sticky works. No API payload, storage key, PrepScreen or token change. Tests 378 pass, lint 0 errors (same 2 warnings), build ok, audit 0, smoke all pass at 375px and 1280px. |
| 11 | 2026-12-12 | `ui-a11y-1` (stacked on `ui-setup-1`) | A11Y-1: contrast-safe `muted` token and `text-subtle` remap, spot fixes (pill text, ↗, error colour, drill marker), 44×44 tap targets, aria-labels on back arrows, global focus-visible ring, 16px inputs, safe-area composer and viewport export, reduced-motion handling (CSS-only dial animation), hover-only button lift, inline New game confirm, compact example debrief card. No hue, font, layout-structure, game-logic or API change. Tests 378 pass, lint 0 errors (same 2 warnings), build ok, audit 0, smoke all pass. |
| 12 | 2026-12-12 | `ui-reveal-1` (stacked on `ui-a11y-1`) | REVEAL-1: analysing overlay with rotating line and 800ms minimum, ScoreDial count-up (rAF, ease-out, 1.2s), strategy line and key takeaway fade in 400ms apart, reduced motion shows final values at once, Download always captures the final state (fixes the half-drawn-arc capture), failed debrief closes the overlay and shows the error in the transcript. Debrief request timing, data and session save unchanged. Tests 378 pass, lint 0 errors (same 2 warnings), build ok, audit 0, smoke all pass. |
| 13 | 2026-12-12 | `eval-1-harness` | EVAL-1: score-reliability harness for the debrief grader (`npm run eval:debrief`, mock mode via `EVAL_MOCK=1`), 10 synthetic fixtures, results to git-ignored `eval-results/`. Debrief model id, `max_tokens` and message shaping moved to `lib/server/debrief.ts` and imported by the route; prompt text and request unchanged. Tests 378 (unchanged, eval excluded), lint 0 errors (same 2 warnings), build passes, audit 0. Mock run passes; no live run yet. |
| 14 | 2026-12-12 | `export-1` | EXPORT-1: history export and import (JSON). `exportHistory()` downloads `tablestakes-history-YYYY-MM-DD.json` (`{version:1, exportedAt, sessions, drills}`); `importHistory()` accepts up to 2MB, checks version and arrays, rebuilds each entry from typed fields (required: id, timestamp, 0–100 score, turns array for sessions; id, known type, 0–100 score, numeric timestamp for drills; nested fields the UI renders repaired to safe defaults, unknown keys dropped), merges by id with existing entries winning, sorts newest first, caps 50/100, and writes both keys or neither. Quiet Export · Import links (44px targets) under the Clear buttons on both History tabs and in the empty state; status line reports counts or the error. Storage keys, schema and Clear History unchanged. Tests 378 → 408; new `scripts/smoke-history-transfer.mjs` 26/26 at 375px; existing smoke walk passes; lint 0 errors (same 2 warnings), build passes, audit 0. Open issues 20–21 added. |
| 15 | 2026-12-12 | `polish-1` | POLISH-1: fonts via `next/font/google` as CSS variables (the old `globals.css` `@import` was silently ignored by browsers because it followed `@tailwind`, so fonts had never loaded); CSP drops Google font hosts and `api.anthropic.com`; `app/icon.tsx`, `app/apple-icon.tsx`, `app/sitemap.ts`; shared `lib/ogCard.tsx` for the OG and Twitter images (wordmark, new line, dial at 74 labelled Example, momentum dots) with vendored OFL fonts in `lib/og-fonts/`; `WebApplication` JSON-LD in the layout; `ScoreDial`/`ScoreTrend` SVG labels switched from a literal font name to `font-mono`. Image routes now Node and static (edge notice gone). No viewport export (A11Y-1 owns it). Tests 378, lint 0 errors (same 2 warnings), build passes, audit 0, smoke walk passes on the production build with 0 console errors. |
| 16 | 2026-12-12 | `anl-1` | ANL-1: vendor-free analytics event layer. `lib/analytics.ts` (typed enum-only events, runtime schema check, no-op `track`, `console.debug` only with `?debug_analytics=1`, single unexported `send()` vendor point, `landing_view` once per load with an allowlisted `?ref=`). Call sites: 14 single-line additions plus one import in `app/page.tsx` (nothing else changed there), 3 lines in `DrillActive`, a once-per-mount `history_opened` in `HistoryScreen`. No package, network, cookie, storage or CSP change. Tests 378 → 447; `scripts/smoke-analytics.mjs` 18/18; request list identical to base; main smoke passes; lint 0 errors (same 2 warnings), build passes, audit 0. |
| 17 | 2026-12-12 | `platform-stack` | Integration: lane B items (EVAL-1, EXPORT-1, POLISH-1, ANL-1) cherry-picked as one commit each onto lane A's `ui-a11y-1`, then rebased onto `ui-reveal-1` (REVEAL-1); `debrief_failed` kept on REVEAL-1's debrief-error path (fires before the overlay hold), ScoreDial keeps both `countUp`/`data-final-score` and the `font-mono` labels. Conflicts were docs, the `layout.tsx` import (A11Y-1 viewport + POLISH-1 fonts kept) and `HistoryScreen` imports; styling files and ScoreDial/ScoreTrend merged cleanly with both lanes' changes. ANL-1 `start` re-placed on SETUP-1's CTA (prep/skip from the Plan first switch) and drills link card; `scenario_selected` custom also fires from the "Write your own" chip; `history_exported` wired to Export. `smoke-analytics.mjs` updated for the new CTA (+ Plan first run), `smoke-history-transfer.mjs` asserts `history_exported`. Session log and §5 renumbered. 477 tests; all three smoke scripts pass on a production build; lint 0 errors; build passes; audit 0. |
| next | 2026-12-12 | `return-1-lib` (from `platform-stack-v2`) | RETURN-1, logic only: `recommendDrill(sessions, drills)` in `lib/patterns.ts`, a deterministic rule-based pick of the next drill type plus a ≤12-word reason from stored debrief data (plan adherence, missed opportunities vs tactics used, language flags, late momentum slide) and drill history (untried types, weakest average, skip types just drilled well). No UI change. Tests 477 → 525; lint 0 errors (same 2 warnings); build passes; audit 0. |
| next | 2026-12-12 | `radar-1` (from `return-1-lib`) | RADAR-1: skill radar in History. `lib/skills.ts` `skillProfile` (four axes from the last 10 drill scores per type, blended with debrief keyword evidence from the last 5 sessions; `{score, n, source}`; `weakestSkill`, `hasSkillEvidence`), `SKILL_KEYWORDS` exported from `lib/patterns.ts` and reused. `components/SkillRadar.tsx`: pure SVG, A11Y-safe colours, `role="img"` + aria-label + hidden table, caption naming the weakest axis. One render insertion in `HistoryScreen` (both tabs, ≥ 3 sessions or ≥ 4 drills). Tests 525 → 548; `scripts/smoke-radar.mjs` 22/22 at 375 and 1280; other smoke scripts pass; lint 0 errors (same 2 warnings); build passes; audit 0. §5 #22 added. |
| next | 2026-12-12 | `compare-1` (from `radar-1`) | First commit: radar refreshes after Clear Drill History (`DrillHistory` `onCleared`), §5 #22 resolved. COMPARE-1: side-by-side session comparison. `lib/compare.ts` `compareSessions` (ordering, deltas with text signs, shared "both" items, ≤ 14-word deterministic summary, malformed-safe); `components/CompareView.tsx` (view plus `ComparePicker`); `HistoryScreen` gains the Compare entry and a select → view mode in the Negotiations tab. `SessionCard` and `StatsRow` untouched. Tests 548 → 570; `scripts/smoke-compare.mjs` 43/43 at 375 and 1280; radar 23/23; lint 0 errors (same 2 warnings); build passes; audit 0. |
