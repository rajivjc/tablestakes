# TableStakes

[![CI](https://github.com/rajivjc/tablestakes/actions/workflows/ci.yml/badge.svg)](https://github.com/rajivjc/tablestakes/actions/workflows/ci.yml)
[![Live](https://img.shields.io/badge/live-tablestakes--sage.vercel.app-d4a843)](https://tablestakes-sage.vercel.app)
[![License: MIT](https://img.shields.io/badge/license-MIT-8b8b98)](LICENSE)

**Practice the conversation. Get feedback you can check.**

TableStakes is a practice room for difficult client conversations: renewals with a price rise,
"you're too expensive", a discount asked for at signing, a missed deadline, scope creep. You talk
to an AI client who has a hidden brief, with a budget, a limit and the things that would move
them, for up to six exchanges. Then you get a review that scores six skills. Every rating
quotes your own words, and the app checks each quote against what you actually typed before it
is shown.

There are no accounts and no database of conversations. Your history stays in your browser.

**[tablestakes-sage.vercel.app](https://tablestakes-sage.vercel.app)**

> Practice feedback from an AI, not a performance rating. It is not meant for hiring,
> promotion or performance decisions. How the assessment works, and how the judge is tested, is
> on the [/about](https://tablestakes-sage.vercel.app/about) page.

## Why it is built this way

Most AI feedback on a conversation arrives as a paragraph of plausible praise. You cannot tell
whether it read what you said, and running it again gives a different answer. TableStakes is
built so you can check its feedback:

- **The model rates; the code scores.** The judge gives each skill a level from 0 to 3 and
  must quote the turn that earned it. A quote that does not appear word for word in your
  messages is dropped, and the rating falls with it. The overall score is calculated from the
  levels that survive, in code. The model never chooses the number.
- **The client cannot be talked out of its brief.** Each client pack has a hidden brief with a
  limit and the specific things that would let the client go past it. The brief is written
  as a rule, so flattery or pressure alone does not move the client.
- **The transcript cannot be edited.** The server signs every reply and seals each session's
  hidden facts in an encrypted token. A transcript with an edited or invented reply is refused
  before it is scored.
- **The judge is measured.** An offline harness runs fixed conversations through the real
  judge prompt many times and publishes the results, including where it fails. See
  [How the judge is tested](#how-the-judge-is-tested).

## Screens

These screenshots come from the real app, with the model's replies stubbed by
[`scripts/readme-screens.mjs`](scripts/readme-screens.mjs). The client's lines, the stance
readings and the judge's ratings are written examples. The screens, the quote check, the
overall score and the Delivery read are the app's own output.

### The conversation

<table>
  <tr>
    <td width="50%" align="center"><img width="320" src="docs/images/conversation.jpg" alt="A client conversation on a phone: the client stance meter at the top, the conversation, and the reply box with a microphone button" /></td>
    <td width="50%" align="center"><img width="320" src="docs/images/drill.jpg" alt="A one-turn client drill on a phone, scored 84" /></td>
  </tr>
  <tr>
    <td><sub>A renewal with a 9% price rise, four turns in. The stance meter reads the client from
    Resistant to Receptive after each reply, with a short reason. You can type or speak. From
    turn 4 you can wrap up early.</sub></td>
    <td><sub>Drills: one exchange, one skill. There are 21 client drills, three for each of seven
    moments: discovery, listening, reframing, countering, anchoring, walking away, closing.</sub></td>
  </tr>
</table>

### The review

![The review on desktop: overall 83, what to change next time, a rewrite, a suggested replay, the scorecard with quotes, turn-by-turn analysis and Delivery](docs/images/review.jpg)

The review leads with the overall score and how many skills were observed. Next comes one thing
to change next time, then a rewrite of one of your lines with **Try this line**, which replays
the conversation from that turn. Below that is a suggested replay of the turn where the client
cooled most, and then the scorecard: each skill with its level, a one-line reason and the quote
it rests on. On the right are turn-by-turn notes and Delivery, a deterministic read of how
direct your wording was that does not use the model.

### Setup

![The setup screen on desktop: six client packs, a custom scenario, Plan first and difficulty](docs/images/setup.jpg)

Six client packs, or write your own scenario. **Plan first** asks for your fallback, your
limit and your opening, and the review then checks how closely you kept to them. **Hard**
adds a curveball partway through, such as a budget cut, a competing offer or a stakeholder
objection. A **Personal** mode keeps the original negotiations (a raise, a vendor price rise, a
client withholding payment), with a hidden opponent strategy to guess at the end.

## How it works

1. **Choose a conversation.** Pick a client pack (each one has a visible situation, a goal and a
   hidden brief) or describe your own. Choose a difficulty and, if you like, plan first.
2. **Talk.** In a pack, the client speaks first. You get six turns, or wrap up from turn 4.
   After every reply the stance meter moves.
3. **Read the review.** Six skills are rated against a published rubric: discovery, listening,
   value framing, handling objections, positions and concessions, closing. You also get up to
   three rewrites, one thing to change next time, language flags and plan adherence if you
   planned.
4. **Replay.** Rerun the conversation from any of your turns, in the same sealed session, for
   up to 24 hours. A replay is saved under the original game and kept out of your averages.
5. **Practise one moment.** Drills grade a single reply against the one skill they train.
6. **Track it.** History holds your trend, skill radar, patterns across games, side-by-side
   comparison and a recommended next drill. It is all calculated in the browser, and you can
   export and import it.

## How the judge is tested

The debrief judge (Claude Haiku 4.5, temperature 0) is run offline against fixed, synthetic
conversations ranked by the author: strong, mediocre and weak versions of each scenario, plus
minimal pairs where one line changes. Each conversation is judged 10 times through the same
prompt and code the app uses. The full write-up, including the failures, is on
[/about](https://tablestakes-sage.vercel.app/about#judge-testing).

| Live run (Dec 2026) | Judge calls | Same level on repeat runs | Quotes passed the check | Rank correlation with the author's order | Single-line changes that moved their skill |
|---|---:|---:|---:|---:|---:|
| Presets, Personal wording | 200 | 100% | 1,450 / 1,450 | 0.91 | 4 / 8 |
| Presets, Client wording | 200 | 100% | 1,470 / 1,470 | 0.92 | 3 / 8 |
| Six client packs | 280 | 100% | 1,990 / 2,010 | 0.89 | 4 / 6 |
| Packs with a curveball or a plan | 60 | 100% | 430 / 430 | strong 94, mediocre 47, weak 33 | plan score 95 / 72 / 15 |

In no run did a conversation labelled weak score above one labelled strong. The client drill
grader was run 5 times on each of 63 replies: the score never changed between runs, and in all
21 drills the strong reply scored above both the weak reply and a sound reply aimed at a
different skill (means 78, 20 and 22).

**What this does not show.** The conversations are synthetic, and the author ranked them, not
expert raters. So the results show that the judge is consistent and that it checks its
evidence. They do not show that its ratings match an expert's. Known weaknesses are published
with the numbers:
- Single-line changes to positions and concessions often do not move that skill.
- Mediocre and weak play can score close together. One pack's mediocre and weak conversations
  tied at 42.
- The same conversation, run again on another day, can land a level differently.
- The 20 quotes that failed the check were dropped by the app, so none reached a player.

The harness is in [`tests/eval/`](tests/eval/). Mock runs are part of CI. Live runs need an API
key and print a cost estimate before they start.

## Architecture

```
 Browser (Next.js SPA)                    Vercel                                 Anthropic
┌────────────────────────┐   POST    ┌──────────────────────────────┐        ┌─────────────────┐
│ setup → prep → chat    │ ────────▶ │ /api/negotiate               │ ─────▶ │ Claude Haiku    │
│   → review → replay    │           │  open, turn, debrief, drill  │        │ 4.5             │
│ drills, history, radar │ ◀──────── │  validate, screen, seal, MAC │ ◀───── │ client, stance, │
│                        │  reply +  │  verify quotes, score in code│        │ judge, grader   │
│ localStorage: history  │  MAC      └──────────────┬───────────────┘        └─────────────────┘
│ sessionStorage: game   │                          │ service role only
└────────────────────────┘           ┌──────────────▼───────────────┐
                                     │ Supabase (optional)          │
   /api/events (enum-only) ────────▶ │  daily rate limits (≤2 days) │
   /card (share PNG)                 │  one-guess claims (≤2 days)  │
   /api/keepalive (daily cron)       │  anonymous daily totals      │
                                     └──────────────────────────────┘
```

- **One AI route.** `POST /api/negotiate` handles four kinds of request. `open` returns a
  pack's opening line with no model call. `turn` makes two parallel calls, the client and the
  stance reader. `debrief` and `drill` make one call each. A full game makes 13 calls.
- **No prompt material in the browser.** Strategies, client briefs, curveballs and grading
  criteria live in `lib/server/*`, guarded by `server-only`. The browser sends ids. A build
  test checks that none of that text reaches `.next/static`.
- **Sealed sessions.** The server picks the hidden facts (a Random strategy, a curveball, the
  opening line), encrypts them in an AES-256-GCM token and signs every reply with an HMAC. A
  forged, edited or swapped turn, another session's token, or a token over 24 hours old is a
  400 before any model call.
- **Defensive reading.** Only the first text block is read. A truncated or refused reply is
  never parsed or shown. Calls have per-attempt timeouts with one retry, and a 55-second
  deadline overall.
- **Rate limits** per IP and globally, counted only after validation, and shared across
  instances in Supabase. The limiter fails closed if the store is unreachable.

## Privacy and security

- **No accounts, no cookies, no stored conversations.** History lives in `localStorage`, and
  an in-progress game in `sessionStorage`. Typed text is sent to Anthropic to generate replies
  and is not stored by TableStakes.
- **Analytics are enum-only.** They are daily totals of named events with fixed values: no IP,
  id, timestamp or text. Nothing is sent under Global Privacy Control or Do Not Track.
- **Voice input** uses the browser's own speech recognition. It fills the reply box and sends
  nothing. TableStakes never receives audio.
- **Defences** include origin validation, prompt-injection screening on every input, input
  wrapped in XML tags, PII redaction on outputs, a CSP and security headers, generic error
  messages and a 50 KB request limit.
- **The share image** is drawn from ids and integers only. There are no per-result pages.

The details are in [`/privacy`](https://tablestakes-sage.vercel.app/privacy) and in the safety
section of [/about](https://tablestakes-sage.vercel.app/about).

## Tech stack

- **Next.js 15** (App Router), **React 19**, **TypeScript 5.9**
- **Anthropic API**: Claude Haiku 4.5 through `@anthropic-ai/sdk`
- **Tailwind CSS 3**, with self-hosted fonts (Instrument Serif, DM Sans, JetBrains Mono)
- **Supabase** (optional) for shared rate limits, one-guess claims and anonymous daily totals
- **Vitest** for unit, route and component tests; **Playwright** for browser walks
- **GitHub Actions** CI, with actions pinned to commit SHAs
- **Vercel** for hosting, with a PWA manifest so it can be installed to the home screen

## Repo layout

| Path | What lives there |
|---|---|
| `app/` | The single-page app, `/api/negotiate`, `/api/events`, `/card`, `/about`, `/privacy`, `/terms`, icons and manifest |
| `components/` | One file per screen and widget: setup, conversation, review, scorecard, history, drills, voice input |
| `lib/` | Client-safe logic: game state, scorecard verification, rubric, storage, replay, patterns, tone, analytics |
| `lib/server/` | Server-only prompt material and services: client briefs, strategies, curveballs, rubric anchors, session seal, rate limits |
| `tests/` | Vitest suites: one per `lib/` module, plus the route contract, components and prompt pins |
| `tests/eval/` | The judge and drill-grader evals, with their synthetic fixtures |
| `scripts/` | Playwright smoke walks and the README screenshot capture |
| `docs/` | [`STATUS.md`](docs/STATUS.md) (state, issues, session log), [`PRODUCT_PLAN.md`](docs/PRODUCT_PLAN.md), images |

## Getting started

Requires Node 22 and an [Anthropic API key](https://console.anthropic.com/).

```bash
git clone https://github.com/rajivjc/tablestakes.git
cd tablestakes
npm install
cp .env.example .env.local   # then add your ANTHROPIC_API_KEY
npm run dev                  # http://localhost:3000
```

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | Yes | Model calls for the client, the stance reader, the judge and the drill grader |
| `SESSION_SIGNING_KEY` | In production | 32+ random characters. Encrypts session tokens and signs replies. Without it the key is derived from `SUPABASE_SECRET_KEY`. With neither, production refuses new games and development uses a random key |
| `SUPABASE_URL` | No | With `SUPABASE_SECRET_KEY`: shared rate limits, one-guess claims and analytics totals. Without them the app uses in-memory counters |
| `SUPABASE_SECRET_KEY` | No | Server-side only. Never prefix it with `NEXT_PUBLIC_` |
| `CRON_SECRET` | No | Locks `/api/keepalive` to the Vercel cron |

`.env.local` is not tracked. This repository is public, so no key belongs in a commit.

### Scripts

```bash
npm run dev            # development server
npm run build          # production build
npm start              # serve the production build
npm run lint           # ESLint (flat config)
npm test               # Vitest: no network, no API key
REQUIRE_BUILD=1 npm run test:bundle   # after a build: no prompt material in .next/static

EVAL_MOCK=1 npm run eval:debrief -- --yes   # the judge eval against a stub, no key needed
EVAL_MOCK=1 npm run eval:drill -- --yes     # the drill grader eval against a stub
```

## Testing

- **Unit, route and component tests.** 61 Vitest files and about 2,000 tests, with no network
  or API key; the Anthropic SDK is mocked. They pin the route contract, the scorecard's quote
  check and score, the seal, storage sanitising, replay, analytics validation and the voice
  session. The prompts and requests that the live evals measured are pinned by SHA-256, so any
  change to their wording fails the tests.
- **Bundle test.** After a build, it checks that no grading criteria or prompt text reached
  the client bundle.
- **Browser walks.** Playwright scripts in `scripts/` play the app at 375 px and 1280 px with
  the API stubbed: full games, replays, failures, the rate-limit card, history transfer, the
  skill radar, comparison and analytics events.
- **CI.** Every pull request and every push to `main` runs lint, typecheck, tests, the mock
  evals, a production build and the bundle test.

## Deploying

The app deploys to Vercel as a standard Next.js project. Set `ANTHROPIC_API_KEY` and
`SESSION_SIGNING_KEY` in Production. For limits shared across instances, add `SUPABASE_URL` and
`SUPABASE_SECRET_KEY`. The Supabase functions this needs (`take_tokens`, `claim_guess`,
`record_event`, `keepalive`) are described in [`docs/STATUS.md`](docs/STATUS.md).
`vercel.json` schedules the daily keep-alive cron that stops a free Supabase project from
pausing.

## Status

TableStakes is live and in active development. The current state, open issues and every
session's changes are logged in [`docs/STATUS.md`](docs/STATUS.md). The build order is in
[`docs/PRODUCT_PLAN.md`](docs/PRODUCT_PLAN.md).

## License

[MIT](LICENSE)

## Contact

Feedback: [hello@kitarun.com](mailto:hello@kitarun.com?subject=TableStakes%20feedback), or the
**Send feedback** link in the app.
