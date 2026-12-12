# TableStakes — Claude Code Project Context

> **Read `docs/STATUS.md` first** for current state, roadmap, open issues, and the session log.
> **Every session must end by updating `docs/STATUS.md`.**

## What is this
Multi-turn negotiation simulator + targeted drill trainer. User practices negotiations against an AI opponent playing a hidden (or chosen) strategy. 6 fixed turns, momentum tracking, full debrief with score and annotations. Quick Drills offer 1-turn focused exercises on specific skills (anchoring, countering, walking away, reframing).

## Stack
(versions as of the 2026-12-12 refresh — `docs/STATUS.md` §3 has the full before/after table)
- Next.js 15.5.29, React 19.3.1, TypeScript 5.9.3
- `@anthropic-ai/sdk` 0.137.0 — held on 0.x deliberately; see `docs/STATUS.md` §5 item 3
- Anthropic API (Claude Haiku) — 13 calls per full negotiation session, 1 call per drill
- Tailwind CSS 3.4.19 (inline, no separate CSS files beyond globals.css)
- ESLint 9.39.5 + eslint-config-next 15.5.29 (`.eslintrc.json`)
- Vitest 5.1.2 — unit and API-contract tests in `tests/`, config in `vitest.config.ts`; no network, SDK mocked
- Vercel deployment at tablestakes-sage.vercel.app
- No database, no auth, no cookies
- localStorage for session history (negotiations + drills, separate keys)

## Architecture
Single-page app with 7 state-driven screens (Setup → Prep (optional) → Negotiation → Debrief → History, plus Drill Picker → Drill Active). One API route at `/api/negotiate` handles all AI calls via `type` field: `"turn"`, `"debrief"`, `"drill"`. Difficulty tiers (Easy/Medium/Hard) modify opponent behavior independently of strategy. Pre-negotiation prep mode lets users define BATNA, walk-away point, and opening strategy before negotiating; the debrief grades plan adherence if prep was provided.

On Hard difficulty, a curveball (sudden new information) is injected on turn 3 or 4 to test adaptability.

**Per negotiation turn (2 parallel calls):**
1. Negotiator — plays the opponent in character
2. Momentum — independent evaluator, returns score 0-100

**After turn 6 (1 call):**
3. Debrief — scores 0-100, 6 turn annotations, key takeaway, tactics, missed opportunities, language flags

**Per drill (1 call):**
4. Drill grader — scores 0-100, verdict, what worked, what to improve. Scenario content looked up server-side by scenarioId.

## Key files
- `lib/prompts.ts` — all system prompts (negotiator, momentum, debrief, drill)
- `lib/difficulty.ts` — 3 difficulty tiers (Easy/Medium/Hard) with prompt modifiers
- `lib/strategies.ts` — 4 strategy definitions with behavioral prompt fragments
- `lib/scenarios.ts` — 3 preset negotiation scenarios
- `lib/drillScenarios.ts` — 16 drill scenarios (4 types × 4 each), types, random selection helper
- `lib/curveballs.ts` — 6 curveball types for Hard difficulty, random selection helpers
- `lib/analytics.ts` — vendor-free analytics: `track(event, props)` over a typed, enum-only event set, re-validated at runtime; no-op unless `?debug_analytics=1` (then `console.debug`); `send()` is the only vendor hook and does nothing. Never pass typed text, AI text, ids or timestamps
- `lib/compare.ts` — `compareSessions(a, b)`: deltas, shared "both" items and a ≤14-word summary for the History comparison view
- `lib/skills.ts` — `skillProfile(sessions, drills)` for the History skill radar (drill averages blended with debrief keyword evidence via `SKILL_KEYWORDS` from `lib/patterns.ts`), `weakestSkill`, `hasSkillEvidence`
- `lib/tone.ts` — lexical tone and confidence scoring of the user's messages (`toneProfile`, `toneSummary`, `toneForSession`); deterministic, English only, no model call
- `lib/storage.ts` — localStorage helpers for negotiation sessions + drill results (separate keys); every read and every import goes through `sanitizeSession`/`sanitizeDrill` (invalid entries dropped, nested fields repaired); history export/import
- `lib/patterns.ts` — 8 pattern detection checks for negotiation history; `recommendDrill(sessions, drills)` rule-based next-drill pick with a ≤12-word reason (rules documented at the function)
- `lib/parseResponse.ts` — JSON parsers with safe fallbacks (negotiator, debrief, drill)
- `lib/security.ts` — injection detection, PII redaction, input validation
- `lib/rateLimit.ts` — sessions: IP (15/day) + global (500/day); requests: IP (100/day) + global (3,500/day); counted only after validation. Separate bucket for `/card` share images: 60 renders/hour per IP
- `lib/shareCard.ts` — strict `/card` query parsing (`parseCardParams`) and its inverse `buildCardUrl(session)`; ids, integers and flags only, never free text
- `app/card/route.tsx` — `GET /card` share image (1080×1350 PNG, `ShareCard` from `lib/ogCard.tsx`), immutable cache, plain-text 400 on bad input
- `lib/server/*` — server-only prompt data (strategy fragments, difficulty modifiers, curveball instructions, drill grading criteria); never import from client code. Each starts with `import "server-only"` (resolved by Next itself; a client import fails the build; Vitest and the eval hook map it to an empty module)
- `lib/server/debrief.ts` — debrief model id, `max_tokens` and message shaping, shared by the route and the eval
- `tests/eval/` — debrief grader reliability eval (`debrief.eval.ts`, synthetic fixtures, README); not run by `npm test`
- `app/api/negotiate/route.ts` — single POST endpoint (turn, debrief, drill handlers)
- `docs/STATUS.md` — current state, roadmap, dependency versions, open issues, session log
- `app/page.tsx` — main SPA (all 7 screens)
- `app/layout.tsx` — fonts via `next/font/google` (CSS variables `--font-instrument-serif`, `--font-dm-sans`, `--font-jetbrains-mono`, used by Tailwind `fontFamily`), metadata, WebApplication JSON-LD
- `app/manifest.ts` — PWA manifest (`/manifest.webmanifest`); icons from `app/icons/{192,512,maskable-512}/route.tsx`. No service worker by design
- `lib/ogCard.tsx` — shared OG/Twitter card and icon mark for `app/opengraph-image.tsx`, `app/twitter-image.tsx`, `app/icon.tsx`, `app/apple-icon.tsx`, `app/icons/*`; fonts vendored in `lib/og-fonts/` (OFL)
- `components/PrepScreen.tsx` — pre-negotiation prep plan input (BATNA, walk-away, opening strategy)
- `tests/` — Vitest suites: one per lib module (parseResponse, security, rateLimit, patterns, storage, analytics, skills, compare, tone, shareCard), `card-route.test.ts`, `toneCard.test.tsx` and `historyComponents.test.tsx` (server-rendered component test; `*.test.tsx` use the Oxc automatic JSX runtime set in `vitest.config.ts`), `data.test.ts` (scenarios, drills, curveballs, strategies, difficulty), `api-negotiate.test.ts` (route contract, SDK mocked)
- `components/` — ToneCard (presentational, not yet placed), CompareView (+ ComparePicker), SkillRadar, MomentumMeter, ScoreDial, ChatBubble, TurnTimeline, HistoryScreen (tabbed: Negotiations/Drills), ScoreTrend, StatsRow, PatternInsights, SessionCard, DrillPicker, DrillActive, DrillHistory

## Design DNA
- Dark surface (#0a0a0c), amber/gold accent (#d4a843)
- Instrument Serif (display), DM Sans (body), JetBrains Mono (labels), loaded via `next/font` (no Google requests from the browser)
- Mobile-first, iOS PWA test environment
- Noise texture overlay, animated transitions
- Deadpan copy, no emojis, no sycophancy

## Security (applied from commit 1)
- Origin validation on API route
- Regex injection detection on all user inputs
- Input wrapping (XML tags in prompts)
- Rate limiting (IP + global); separate per-IP cap on `/card` share-image renders
- Request size limit (50KB)
- PII redaction on AI outputs
- Error sanitization (no stack traces)
- CSP headers in next.config.ts
- Drill scenarios, strategies, difficulties and curveballs resolved server-side by id (no client-supplied prompt content; prompt material not in the client bundle)

## Commands
```bash
npm run dev    # local development
npm run build  # production build
npm run lint   # linting (next lint — deprecated, removed in Next 16); covers app, components, lib, tests
npm test       # vitest run — unit + API-contract tests, no network, no API key needed
npm audit      # dependency advisories; currently clean
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke.mjs  # 375px UI regression walk, API stubbed (needs dev server + global Playwright)
EVAL_MOCK=1 npm run eval:debrief -- --yes  # debrief grader reliability eval, stub client; without EVAL_MOCK it calls the API (needs ANTHROPIC_API_KEY, prints cost estimate, requires --yes); results in git-ignored eval-results/
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-history-transfer.mjs  # history export/import acceptance at 375px, exits 1 on failure (same prerequisites)
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-analytics.mjs  # analytics events at 375px with ?debug_analytics=1, exits 1 on failure (same prerequisites)
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-radar.mjs  # skill radar at 375 and 1280 with seeded history, exits 1 on failure (same prerequisites)
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-compare.mjs  # session comparison at 375 and 1280 (enter, pick two, view, back), exits 1 on failure (same prerequisites)
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-return.mjs  # return-visit UI at 375 (picker recommendation and Best/Last, one-session trend, card takeaway, insight order, Clear History link), exits 1 on failure (same prerequisites)
```

## Coding preferences
- No separate CSS files — Tailwind inline only, globals.css for animations
- Single-file components where possible
- All AI outputs ≤80 words (enforced in prompts)
- Honest error messages, no sugar-coating
- Test on iOS Safari as primary mobile target
- End every session by updating `docs/STATUS.md`: what changed, build/lint/audit results, and any open issue found but not fixed
