# TableStakes — Claude Code Project Context

> **Read `docs/STATUS.md` first** for current state, roadmap, open issues, and the session log.
> **Every session must end by updating `docs/STATUS.md`.**

## What is this
Multi-turn client-conversation and negotiation simulator + targeted drill trainer. Two modes: Client conversations (default: six client packs with a hidden client brief, or a custom scenario) and Personal (the original presets, a hidden or chosen strategy, the strategy guess, share card and Week Pass card). The user talks to an AI counterpart (in a client pack the client speaks first, with the pack's fixed opening line): 6 fixed user turns, momentum tracking, then a debrief: an evidence scorecard (six competencies rated 0–3, each citing the user's own words, checked verbatim), up to three rewrites, one thing to change next time, an overall score computed in code from the levels, annotations and a "Delivery" read of their wording. After the review the user can replay from one of their turns in the same sealed session ("Replay from here", or "Try this line" from a rewrite); a replay is saved under its original and kept out of averages, trend and patterns. Drills are 1-turn exercises: in Client conversations 21 client drills, 3 for each of 7 moments (discovery, listening, reframing, countering, anchoring, walking away, closing), each graded against one rubric competency; in Personal the original 16 Quick Drills on 4 skills (anchoring, countering, walking away, reframing). History, insight and sharing all run client-side.

## Stack
(versions as of the 2026-12-12 refresh — `docs/STATUS.md` §3 has the full before/after table)
- Next.js 15.5.29 (App Router), React 19.3.1, TypeScript 5.9.3
- `@anthropic-ai/sdk` 0.137.0 — held on 0.x deliberately; see `docs/STATUS.md` §5 #3
- Anthropic API (Claude Haiku) — 13 calls per full negotiation session (a client pack's opening request makes none), 1 call per drill
- Tailwind CSS 3.4.19 (inline, no separate CSS files beyond globals.css)
- ESLint 9.39.5 + eslint-config-next 15.5.29 (flat config in `eslint.config.mjs` via `FlatCompat`; ESLint CLI, not `next lint`)
- Vitest 5.1.2 — tests in `tests/`, config in `vitest.config.ts`; no network, SDK mocked
- Playwright smoke scripts in `scripts/` (global Playwright, not a project dependency)
- GitHub Actions CI (`.github/workflows/ci.yml`, actions pinned to commit SHAs): on every PR and on push to main, Node 22, `npm ci`, lint, `tsc --noEmit`, `npm test`, the mock debrief eval, build, then `npm run test:bundle` against the build
- Vercel deployment at tablestakes-sage.vercel.app
- No accounts, no auth, no cookies, no database of games. Server-side state is only the daily rate-limit counters in Supabase (hashed IPs, ≤2 days) and anonymous daily event totals (`analytics.daily_events`, ≤13 months). localStorage: `tablestakes_sessions` (cap 50; over it the oldest replays go before any game), `tablestakes-drills` (cap 100), `tablestakes-prefs` (Plan first, the mode, and History's own mode choice when set). sessionStorage: `tablestakes-inprogress` (refresh-safe game, including the opaque session token, reply MACs, each turn's stance reason, when the token arrived and a replay's origin)

## Architecture
`app/page.tsx` is a single-page app with state-driven screens: Setup (mode toggle) → Prep (optional, "Plan first") → Negotiation → Debrief, plus History (Negotiations / Drills tabs) and Drill Picker → Drill. Static `/about`, `/privacy` and `/terms` pages.

One AI route, `POST /api/negotiate`, dispatches on `type`:
- `"open"` — client packs only, no model call: the client speaks first. Validates the pack (a custom scenario, Personal mode or an unknown pack is a 400), seals a new session (mode client, the pack, difficulty, on Hard the curveball; the token carries `opened: true`) and returns the pack's fixed opening line as `message` with a `replyMac` over it as turn 0 (empty user message) and the `sessionToken`. Counts as the new session (per-IP and global session limits); the session's turn 1 does not count again. An opened transcript starts with the opening (assistant), then user and assistant alternate; later requests send it and its MAC first. A pack's turn 1 without an opening is a 400, as is a non-pack session claiming one, a pack token without `opened` (issued before openings), or an opening that is not the pack's exact line with its MAC. The models get an opened transcript after a fixed user-role cue (`OPENING_CUE`); the debrief transcript labels it `Client (Opening)`, and evidence still comes only from user turns.
- `"turn"` — 2 parallel calls: negotiator (the counterpart in character) + momentum evaluator (0–100 and a short reason: asked for ≤ 10 words, shown ≤ 12, nothing shown when it is missing or punctuation only; in Client conversations it reads the client's stance, Resistant to Receptive). The evaluator is not told the difficulty; its reply is read by `parseEvaluatorReply` (strict JSON first, then a lenient read of `score` and `reason` for unescaped quotes or a synonym key; truncated replies are never parsed). A client pack's hidden brief states its limit and levers as rules: the client never agrees past the limit unless the user trades a listed lever. Turn 1 carries `mode`; a client pack is sent as `packId`, never as text, and sealed with the session (by `"open"`). On Hard a curveball (one of 6) is injected on turn 3 or 4. Turn 1 of a Personal game or a custom client scenario starts a sealed session (strategy `"random"` or an id, plus difficulty) and returns a `sessionToken`; a pack's turn 1 is already a later turn of its opened session; every reply comes with a `replyMac`; later turns send the token and one MAC per completed turn (an opened session's opening MAC first).
- `"debrief"` — 1 call after turn 6 (temperature 0): scorecard against rubric v2 (competencies with turn-cited quotes and a short why, up to 3 rewrites, next-time line, client-conversation language flags), 6 annotations, plan adherence when prep was used. The model gives no score: quotes are verified verbatim (whitespace-normalised; curly quotes and dashes folded to ASCII for matching) by `verifyScorecard`, an unverified rating drops to 0, and the overall is `overallFromLevels` (mean observed level / 3 × 100; under 2 observed → no number). Difficulty is not graded in. Stored scorecards name their rubric version (1 or 2, `KNOWN_RUBRIC_VERSIONS`); both are re-verified on read and shown, an unknown version is ignored. In Client conversations the prompt and transcript call the other side "the client" (the Personal prompt is SHA-256 pinned to the wording the 12 December rubric v2 live run measured; the transcript ends with `<user_lines>`, the user's messages alone, as the only quote source; a quote verbatim in exactly one other user message has its turn corrected). Verified like a later turn; the only response that names a Random strategy, and it scores the player's guess.
- `"drill"` — 1 call: score, verdict, what worked, what to improve. Client drills are graded against the one competency their type maps to (`lib/rubric.ts` `DRILL_COMPETENCY`) at temperature 0, the reply in the user message; Personal drills keep their original prompt (SHA-256 pinned) at 0.3.

Strategies, client packs, difficulties, curveballs and drill scenarios are sent as ids and resolved server-side from `lib/server/*`; no prompt material reaches the client bundle. A Random strategy and the Hard curveball are picked by the server and sealed in the session token, so the browser cannot choose them or read them from the token; the stateless seal does not stop a hand-replayed debrief revealing a Random strategy early (`docs/STATUS.md` §5 #33). Difficulty modifies behaviour independently of strategy.

Other routes: `GET /api/keepalive` (daily Vercel cron in `vercel.json`, pings Supabase `public.keepalive()` so the free project does not pause; `CRON_SECRET` locks it to the cron); `POST /api/events` (anonymous daily event totals via Supabase `public.record_event`; 204, own per-IP cap); `GET /card` (1080×1350 share PNG from ids and numbers only, dynamic, own rate bucket); `/opengraph-image`, `/twitter-image`, `/icon`, `/apple-icon`, `/icons/{192,512,maskable-512}` (static `next/og` images); `/manifest.webmanifest`; `/sitemap.xml`. No service worker.

Client-side features (no model calls): history dashboard (split by mode with a switch; legacy "Earlier scoring" never averaged or trended with scorecard numbers), pattern insights, drill recommendation, skill radar, session comparison, lexical tone scoring, export/import, analytics event layer (enum-only events posted to `/api/events`).

## Key files
- `app/page.tsx` — the SPA (all screens, game state, share button, return strip, replay from a turn: `startReplay`/`startOver`)
- `app/api/negotiate/route.ts` — the AI route (turn, debrief, drill handlers, validation, rate limits)
- `app/card/route.tsx` — `GET /card` share image; plain-text 400 on bad input, immutable cache
- `app/layout.tsx` — fonts via `next/font/local` from `app/fonts/` (vendored latin woff2, OFL; CSS variables used by Tailwind `fontFamily`), metadata, viewport, `appleWebApp`, WebApplication JSON-LD
- `app/manifest.ts`, `app/icons/*/route.tsx`, `app/icon.tsx`, `app/apple-icon.tsx`, `app/opengraph-image.tsx`, `app/twitter-image.tsx`, `app/sitemap.ts` — PWA manifest and images
- `app/about/page.tsx` — how the assessment works (`#assessment`: roles, rubric and levels, evidence checking, the seal, what the score is not), how the judge is tested (`#judge-testing`: method; the 2026-12-12 rubric v2 live run per wording, n = 400, with the earlier runs' findings and its weaknesses; the v1 run, n = 280, as history; the client drill grader marked in validation), architecture, prompt design, safety and privacy. A server component; the only importer of `lib/server/rubric` outside the prompts
- `app/privacy/page.tsx`, `app/terms/page.tsx` — legal pages (terms: practice feedback only, not for hiring, promotion or performance decisions); operator name, LinkedIn URL, contact email, governing law and minimum age live in `lib/legal.ts`
- `lib/config.ts` — the one place for `TOTAL_TURNS` (6); client-safe, no model settings
- `lib/prompts.ts` — all system prompts (negotiator, momentum, debrief, drill); imports `server-only`, used only by the API route and the eval
- `lib/server/*` — server-only prompt data: `strategies` (behaviour fragments), `packs` (each client pack's hidden brief with its `limit` and `levers`, the fixed opening line the `"open"` request returns, and the revealed client profile; `packPromptFragment` states the limits as rules and tells the client it already opened with that line), `difficulty` (modifiers), `curveballs` (instructions), `drillGrading` (3 checks per drill; client drills also get their competency), `model` (the one place for the model id, every `max_tokens` ceiling, per-call timeouts, retries and the 55s overall deadline; shared with the eval), `debrief` (transcript, message shaping and the debrief request body, shared with the eval; mode-aware labels), `rubric` (rubric v2 anchors: per competency an observable, a "Level 1 needs" line, weak/competent/strong anchors each with counts and does-not-count examples; used by the debrief prompt, also shown on /about), `modelText` (`readModelText`: first text block; `max_tokens`, context-window and refusal stops marked incomplete and never parsed). Each imports `server-only`: a client import fails the build (Next resolves it; Vitest and the eval hook map it to an empty module)
- `lib/strategies.ts`, `lib/difficulty.ts`, `lib/scenarios.ts`, `lib/curveballs.ts`, `lib/drillScenarios.ts` — client-safe ids, labels and display text (4 strategies with client labels, 3 tiers with client descriptions, 3 Personal presets with stake and counterpart role, 6 curveballs; drills: 7 types with moments, 16 Personal + 21 client scenarios, each with a `mode`)
- `lib/modes.ts` — the two modes (`client` default, `personal`), labels and `tablestakes-prefs` parse/serialise (`readPrefs`, `updatePrefs` merge, `historyModeOf`); `lib/packs.ts` — the six client packs' visible half (title, stake, user role, fictional client name and role, situation, goal) and `packBriefing`
- `lib/security.ts` — injection detection, PII redaction, input validation
- `lib/server/sessionSeal.ts` — sealed sessions: `newSessionClaims` (server picks Random strategy and Hard curveball), `sealSession`/`openSession` (AES-256-GCM token, 24h lifetime), `replyMac`/`verifyReplyMacs` (HMAC per turn over session id, turn, user message, reply). Key: `SESSION_SIGNING_KEY` (32+ chars), else derived from `SUPABASE_SECRET_KEY`, else dev-only random; production with neither → 503
- `lib/rateLimit.ts` — limits and the in-memory fallback: sessions IP 15/day + global 500/day; requests IP 100/day + global 3,500/day, counted only after validation; separate `/card` bucket: 60 renders/hour per IP
- `lib/server/sharedRateLimit.ts` — `takeUsage(ip, newSession)`: with `SUPABASE_URL` + `SUPABASE_SECRET_KEY` set, one call per valid request to the Supabase function `public.take_tokens` (atomic, UTC days, HMAC'd IP, rows kept ≤2 days, service role only); fails closed (429) if the store is unreachable; without the variables it uses the in-memory counters
- `lib/rubric.ts` — client-safe rubric (`RUBRIC_VERSION` 2; `KNOWN_RUBRIC_VERSIONS` [1, 2] and `isKnownRubricVersion` for stored scorecards): competency ids, labels, level labels, equal weights, `overallFromLevels`, `coverageLabel`; `COMPETENCIES[].drill` (the client drill recommended per competency) and `DRILL_COMPETENCY` (the competency each drill type is graded against)
- `lib/scorecard.ts` — scorecard types and `verifyScorecard(raw, userMessages, rubricVersion)` (route, client on receipt, and every stored read), word caps, `lowestObserved`
- `lib/parseResponse.ts` — JSON parsers with safe fallbacks (negotiator, debrief → verified scorecard + computed overall, drill, `parseEvaluatorReply` for the momentum/stance evaluator)
- `lib/storage.ts` — localStorage history; sessions are schema 3 (scorecard; may be a replay: `replayFromTurn`, `replayOf`, read on version 3 only), schema 2 (`scorecard`, `score: number | null`) or legacy; `isReplay`, `gameSessions` (setup's badge and return strip, the drill recommendation and History's stats read games only), `capSessions` (the 50 cap on save and import drops the oldest replays first); every read and import goes through `sanitizeSession`/`sanitizeDrill` (scorecards re-verified, score recomputed); `scoredSessions`; sessions keep `mode` and a known `packId` (and, on a pack session, the client's `opening` line: optional, older sessions read unchanged); drill results carry `mode` and `schemaVersion: 2` (older ones keep their shape and read as Personal: `drillModeOf`, `drillsForMode`); export/import; `readAccuracy`; saved turns keep a cleaned `stanceReason`; `sessionModeOf`/`sessionsForMode`, `scoringMethodOf` ("scorecard" / "earlier"), `currentMethodSessions`; `clearSessions(mode?)`/`clearDrillResults(mode?)` clear one mode
- `lib/history.ts` — what History shows for one mode: `historyForMode`, `historyStats`, `trendSeries`, `historyPatterns` (current method only, replays left out), `groupReplays` (each game with its replays under it)
- `lib/replay.ts` — replay from a turn (client-safe, pure): `restoreForReplay` (the game before turn k: messages, readings, reasons, MACs; a curveball only if it already landed), `canReplayFrom`/`firstReplayTurn` (turn 1 only in a pack, after the signed opening; otherwise turn 1 is Start over), `sessionTooOldToReplay` and `REPLAY_TOO_OLD`, `replayExpiredMessage` (the route's `session_expired` code), `asksStrategyGuess` (never in a replay), `ReplayOrigin`/`sanitizeReplayOrigin`, `replayComparison` (changed competencies only, at most 3)
- `lib/inProgress.ts` — refresh-safe game snapshot in sessionStorage (v6: token, MACs, `savedAt`, `mode`, `packId`, `stanceReasons`, `opened`, `startedAt`, `replay`; an opened pack game's messages and MACs start with the opening, as sent, and it is saved from 0 turns), validated on read; a v2 snapshot reads as Personal, v2 and v3 read with no reasons, v2–v4 read as not opened, v2–v5 with no start time and no replay. Discarded: v1, a v3/v4 client-pack snapshot (no opening, so its session can no longer continue), a snapshot saved over 24 hours ago (`savedAt`), and from v6 one whose session started over 24 hours ago (`startedAt`)
- `lib/opening.ts` — client packs' opening, client-side: `requestOpening` (the `"open"` call, reply read defensively), `wireMessages`/`wireMacs` (the opening put back in front of the turns on every request) and `splitOpening` (a snapshot back into opening and turns); the page keeps the opening apart from the turns
- `lib/momentum.ts` — momentum bands and client-stance bands, labels, `cleanStanceReason`, signed delta format, monograms
- `lib/patterns.ts` — 8 pattern checks; `recommendDrill(sessions, drills, mode)` (ordered rules incl. lowest observed competency, ≤12-word reason; Client mode covers all six competencies and names an unpractised client drill); `SKILL_KEYWORDS`
- `lib/skills.ts` — `skillProfile` for the Personal skill radar (four skills; scorecard levels where present) and `clientSkillProfile` for Client mode (six competencies from client sessions and client drills); `lib/compare.ts` — `compareSessions` for the comparison view (notes the rubric version of each side when they differ)
- `lib/tone.ts` — lexical tone/confidence scoring of the user's messages (`toneProfile`, `toneSummary`, `toneForSession`); deterministic, English only; questions and reflections are not penalised
- `lib/shareCard.ts` — strict `/card` params (`parseCardParams`) and `buildCardUrl(session)`; ids, integers and flags only
- `lib/ogCard.tsx` — OG card, share card, dial, icon mark; fonts vendored in `lib/og-fonts/` (OFL)
- `lib/analytics.ts` — `track(event, props)` over a typed, enum-only event set, re-validated at runtime and posted to `/api/events` (not under GPC/DNT); logs with `?debug_analytics=1`; `debrief_viewed` carries the mode; `replay_started`/`replay_completed` carry the mode and `from_turn` (1–6); never pass typed text, AI text, ids or timestamps
- `app/api/events/route.ts` + `lib/server/analyticsStore.ts` — event endpoint and the `record_event` call; `components/PassOffer.tsx` — Week Pass interest test on the Personal-mode debrief (`PASS_PRICE_USD`), nothing sold
- `components/` — Scorecard (competency strip, next time, rewrites, language flags, overall), PassOffer, PrepScreen, ChatBubble, ChatTranscript (the chat's bubbles: a pack's opening, then each turn and the curveball divider), MomentumMeter, DebriefFailureCard (the analysis failed: Retry, or a replay's expired-session message with none), TurnTimeline (with "Replay from here" / "Start over" in the live review), ReplayComparison (the top of a replay's review; `ReplayBanner` above a replay's conversation), ScoreDial, ToneCard, HistoryScreen, ScoreTrend, StatsRow, PatternInsights, SessionCard, SkillRadar, CompareView (+ ComparePicker), DrillPicker, DrillActive, DrillHistory
- `tests/` — Vitest: one suite per `lib/` module, `api-negotiate.test.ts` (route contract), `card-route.test.ts`, `data.test.ts`, `manifest.test.ts`, `debriefPrompt.test.ts` (prompt content and token budget), `drillPrompt.test.ts` (Personal drill prompt SHA-256 pin, client drill prompts), `bundle.test.ts` (no grading criteria or grader prompt text in `.next/static`; runs only via `npm run test:bundle` after a build), `scorecard.test.ts`, `rubric.test.ts`, `momentumPrompt.test.ts` (no difficulty in the evaluator prompt), `evalHarness.test.ts` (runs the mock eval in each mode), `replay.test.ts` and `replayComponents.test.tsx` (replay from a turn), shared fixtures in `tests/helpers/`, server-render component tests in `*.test.tsx` (Oxc automatic JSX runtime set in `vitest.config.ts`)
- `tests/eval/` — scorecard grader reliability eval (`debrief.eval.ts`: Personal or client wording or both, level agreement, overall SD, Spearman rho, minimal pairs, verbatim-quote rate, parse failures, per-call latency p50/p95/max; 20 synthetic fixtures, 12 ranked and 8 minimal pairs, README); not run by `npm test`
- `scripts/smoke*.mjs` — Playwright walks at 375px (and 1280 where layouts change), API stubbed
- `docs/STATUS.md` — current state, roadmap, dependency versions, issues, session log

## Design DNA
- Dark surface (#0a0a0c), amber/gold accent (#d4a843); `muted` #8b8b98 for secondary text, `subtle` #3a3a44 for borders and decoration only
- Instrument Serif (display), DM Sans (body), JetBrains Mono (labels), vendored in `app/fonts` and loaded via `next/font/local` (no Google requests at build or in the browser)
- Mobile-first, iOS PWA test environment; 44px tap targets, visible focus ring, reduced motion respected. From `lg` the setup and debrief screens widen to a two-column 64rem frame (header follows); every other screen keeps the phone column
- Noise texture overlay, animated transitions
- Deadpan copy, no emojis, no sycophancy

## Security (applied from commit 1, hardened since)
- Origin validation on the API route
- Regex injection detection on all user inputs; input wrapped in XML tags in prompts
- Hardened request validation: turn number, every message, transcript shape, prep plan types; 50KB limit on bytes read
- Rate limiting (IP + global, counted only after validation), shared across instances in Supabase when configured, failing closed; separate per-IP cap on `/card` renders
- PII redaction on AI outputs; error sanitisation (generic JSON errors, no stack traces)
- Model replies read defensively: first text block only; a truncated or refused reply is never parsed or shown (each handler's normal failure path); per-attempt timeouts with one retry; `maxDuration = 60` on `/api/negotiate`
- CSP and security headers in `next.config.ts` (self-hosted fonts, no third-party hosts)
- Strategies, difficulties, curveballs and drill scenarios resolved server-side by id; prompt material only in `lib/server/*`, guarded by `server-only`
- Sealed sessions: the server picks and encrypts the Random strategy and curveball; every reply is MAC'd, a client pack's opening line too (turn 0); a forged, edited or swapped turn or opening, another session's token or MACs, a changed scenario or a token over 24h old is a 400 before any model call (an expired token's 400 carries `code: "session_expired"`). A replay from turn k reuses the session (a re-roll from k, §5 #30)
- Stored history sanitised on every read and import; in-progress game validated on read
- Share image renders ids, integers and flags only; no per-result pages
- Analytics: enum-only events re-validated server-side, stored as anonymous daily totals (no IP, id or text); GPC/DNT send nothing; no cookies

## Commands
```bash
npm run dev    # local development (needs ANTHROPIC_API_KEY in .env.local for real AI calls; SUPABASE_* and SESSION_SIGNING_KEY optional, see .env.example)
npm run build  # production build
npm start      # serve the production build (next start)
npm run lint   # eslint (flat config) over app, components, lib, tests, vitest.config.ts
npm test       # vitest run — unit, route and component tests; no network, no API key
REQUIRE_BUILD=1 npm run test:bundle  # after npm run build: no prompt material in .next/static
npm audit      # dependency advisories; currently clean

# Smoke scripts: start the app first (npx next dev -p 3100, or next start -p 3100). All take
# SMOKE_BASE (default http://127.0.0.1:3100) and optional SMOKE_OUT (screenshot dir); exit 1 on failure.
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke.mjs                   # full 375px walk; SMOKE_REAL_BASE=<next start URL, no API key> plus SMOKE_SIGNING_KEY=<that server's SESSION_SIGNING_KEY> adds a real-route resume and forgery check
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-analytics.mjs         # analytics events with ?debug_analytics=1; SMOKE_REQUESTS_OUT=<file> writes the request list
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-history-transfer.mjs  # history export/import
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-radar.mjs             # skill radar at 375 and 1280
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-compare.mjs           # session comparison at 375 and 1280
SMOKE_BASE=http://127.0.0.1:3100 node scripts/smoke-return.mjs           # return-visit UI (drill recommendation, trend, cards)

# Debrief grader eval (not part of npm test). Prints a token/cost estimate and needs --yes to run.
EVAL_MOCK=1 npm run eval:debrief -- --yes   # stub client, no key; real runs need ANTHROPIC_API_KEY
# Optional: EVAL_MODE (personal | client | both), EVAL_RUNS (20), EVAL_CONCURRENCY (3), EVAL_SEED, EVAL_OUT_DIR; results in git-ignored eval-results/
```

## Coding preferences
- No separate CSS files — Tailwind inline only, globals.css for animations
- Single-file components where possible
- All AI outputs ≤80 words (enforced in prompts)
- Honest error messages, no sugar-coating
- Test on iOS Safari as primary mobile target
- End every session by updating `docs/STATUS.md`: what changed, build/lint/audit results, and any open issue found but not fixed
