# Grader evals

Two offline harnesses, neither part of `npm test`; CI runs both in mock mode only, and
`tests/evalHarness.test.ts` runs the mocks with one or two runs per fixture:

- **Debrief grader eval** (`npm run eval:debrief`, below): the full-conversation judge, on the
  published preset fixtures (`EVAL_SET=presets`, the default), on the six client packs
  (`EVAL_SET=packs`, [below](#client-packs-set-eval_setpacks)), or on pack games whose judge
  prompt carries a Hard game's curveball or a "Plan first" plan (`EVAL_SET=packs-context`,
  [below](#client-packs-with-a-curveball-or-a-plan-eval_setpacks-context)).
- **Client drill grader eval** (`npm run eval:drill`, [below](#client-drill-grader-eval)): the
  one-reply grader for the 21 client drills.

Both print a token and cost estimate (typical, and an upper bound on output) and spend nothing without `--yes`;
with `EVAL_MOCK=1` a seeded stub answers every call (no key, no network). Results go to the
git-ignored `eval-results/`. The fixtures in every set are synthetic and their labels (ranks,
tiers) are the author's judgement, not expert ratings: the numbers measure consistency and
agreement with those labels, not accuracy.

# Debrief grader eval

Measures how consistently the debrief grader rates the same transcript, whether it orders
transcripts of known quality correctly, and whether a one-line change moves the right
competency. It follows the current rubric (v2) scorecard (six competencies rated 0–3 with quoted
evidence; the overall score is computed from the levels in code).

```bash
EVAL_MOCK=1 npm run eval:debrief -- --yes   # stub client: no key, no network, no cost
npm run eval:debrief                        # prints the token/cost estimate and exits
npm run eval:debrief -- --yes               # live run (needs ANTHROPIC_API_KEY)
EVAL_MODE=both npm run eval:debrief -- --yes   # live, Personal and Client wording, twice the calls
EVAL_SET=packs EVAL_RUNS=10 npm run eval:debrief -- --yes   # live, the client packs set
EVAL_SET=packs-context EVAL_RUNS=10 npm run eval:debrief -- --yes   # live, packs with a curveball or a plan
```

Without a key and without `EVAL_MOCK=1` it exits 1 with `Set ANTHROPIC_API_KEY or EVAL_MOCK=1`.

| Env | Default | |
|---|---|---|
| `EVAL_SET` | presets | `presets` (the published fixtures in `fixtures/`), `packs` (`fixtures-packs/`, below) or `packs-context` (`fixtures-packs-context/`, below) |
| `EVAL_MODE` | personal | `personal`, `client` or `both`: which wording of the judge prompt to measure (below). With a packs set only `client` (or unset) is accepted |
| `EVAL_RUNS` | 20 | runs per fixture (per mode) |
| `EVAL_CONCURRENCY` | 3 | parallel requests |
| `EVAL_MOCK` | unset | `1` swaps in a seeded stub client |
| `EVAL_SEED` | 1 | stub seed |
| `EVAL_OUT_DIR` | `eval-results/` | where the results are written |
| `EVAL_PRICE_INPUT_PER_MTOK` / `EVAL_PRICE_OUTPUT_PER_MTOK` | 1 / 5 | USD per million tokens used for the estimate; check the provider's current list price |

## How it matches production

The runner sends the same request as `handleDebrief` in `app/api/negotiate/route.ts` for a preset
scenario with no prep plan and no curveball: `buildDebriefPrompt` from `lib/prompts.ts` (rubric
anchors from `lib/server/rubric.ts`), the strategy resolved from `lib/server/*`, and the request
body from `debriefRequestBody` in `lib/server/debrief.ts` (model id, `max_tokens` and temperature 0
from `lib/server/model.ts`). Text extraction is `lib/server/modelText.ts` (a truncated reply counts
as a parse failure), then `parseDebriefResponse`, which verifies every quote against the fixture's
own user messages exactly as the route does, and `overallFromLevels` for the overall score.
Every fixture message is checked with the route's `validateInput`.

**Modes.** `personal` (the default) builds the Personal wording. `client` builds the Client
conversations wording for the same fixtures, as the route does for a client session played with a
strategy: the context line ("The client was played with…"), the rule to call the other side "the
client", `Client (Turn n)` transcript labels and the `<conversation_transcript>` wrapper. The
scenario is not marked custom, so the two differ in wording only; the rubric and every rule are the
same. `both` runs each fixture in each mode and adds a comparison: how many (fixture, competency)
modal levels differ between the two wordings (0 is the target) and the gap in mean overall.

## Output

Written to `eval-results/<date>.json` and `.md` (`-mock` suffix for mock runs, `-client` or `-both`
for those modes, `-packs` or `-packs-context` for the packs sets, `-2`, `-3`… if the file exists). `eval-results/` is git-ignored; results are not
committed. Every figure below is reported per mode. The JSON also records the rubric version and
`promptSha256`, the hash of each mode's judge prompt for the reference inputs pinned in
`tests/debriefPrompt.test.ts`, so a result names the exact wording it measured.

- per fixture: mean, sample stdev, min and max of the derived overall score, runs with no overall
  (fewer than 2 competencies observed), parse failures, call errors, and per competency the modal
  level and the share of runs at it
- **per-competency modal-level agreement**: for each competency, the share of runs at that
  fixture's most common level, averaged over fixtures (1 = every run gives the same level)
- **SD of the derived overall score**: mean and max across fixtures
- **Spearman rho** between each ranked fixture's mean overall and its expected order (+1 = perfect)
- **weak-over-strong inversion rate**: over every (weak-tier run, strong-tier run) pair, the share
  where the weak transcript scored higher
- **minimal pairs**: for each variant, the targeted competency's mean level against its base, and
  whether it moved the labelled way (strictly); reported as the share of pairs that did
- **verbatim-quote rate**: quotes that survived verification over quotes returned (and the same
  for rewrites)
- **parse-failure rate** over completed calls
- **latency per call**: p50, p95 and max wall-clock time of every call that returned (call errors
  excluded). Live calls use the route's per-attempt timeout, retry count and overall deadline
  (`lib/server/model.ts`), so a slow call times out as it would in production and a retried
  call's time includes its retry. In mock runs this times the stub, not the model

Mock figures exercise the pipeline only; the stub's ratings say nothing about the real grader.
The cost line prints a typical estimate (about 1,000 output tokens a call) and an upper bound on
output (`max_tokens` for every call). Input tokens are estimated at characters / 4, so the real
input count can be somewhat higher (allow 10–20%); the upper bound bounds output only.

`EVAL_FIXTURE_DIR` (both harnesses) points the loader at another fixture directory. It exists for
the loader tests in `tests/evalHarness.test.ts` and is refused unless `EVAL_MOCK=1`, so a live run
always grades the set its results are labelled with.

## Fixtures

`fixtures/*.json`: 20 **synthetic** 12-message transcripts on the three presets.

- 12 ranked fixtures (3 strong, 4 mediocre, 5 weak), each with `expectedRank` (1 = best, unique)
  and a one-line `rationale`. They were written to be clearly separable, so they test consistency
  more than fine-grained judgement. The two added with rubric v2 (`19-vendor-weak-empty-threat`,
  `20-client-weak-defensive`, ranks 11 and 12) are weak for a stated reason: an empty threat
  dropped at the first challenge and the full increase accepted for nothing; blaming the client,
  then two discounts given unasked to end the argument, with no question and no date.
- 8 **minimal pairs** (`11-pair-*` to `18-pair-*`): a copy of a ranked fixture with one user line
  improved or broken, and `pair: {base, competency, direction, turn}`. The loader checks that the
  variant differs from its base in that one user turn only. They target within-tier ordering:
  closing better and positions worse on a mediocre salary talk, discovery better on a mediocre
  client call, closing worse on a strong salary talk; and, added with rubric v2, positions better
  (a reasoned, conditional counter) on the mediocre salary talk, positions worse (halving the ask
  unprompted) on the vague mediocre salary talk, whose base holds a reasoned number and so has
  room to fall, value better (usage and an external price comparison) on the mediocre vendor talk,
  and value worse ("feels fair" in place of market data) on the mediocre salary talk.
- The rubric's own examples (`lib/server/rubric.ts`) do not reuse any player line from these
  fixtures; `tests/rubric.test.ts` checks it, so the eval does not grade lines the prompt quoted.

**Follow-up:** expert labelling. The ranks here are the author's judgement. Before using these
numbers to compare prompt changes, have the fixtures (and ideally real, consented transcripts)
ranked independently by people with negotiation-coaching experience, and replace `expectedRank`
with their consensus.

**Live run (12 December 2026), rubric v1:** 14 fixtures × 20 runs = 280 calls at temperature 0, the
Personal-mode prompt (the harness default) on main after row 49. Row 50 has since changed one
context-only line ("approach" became "profile"); the rubric and rules are unchanged. Modal-level agreement 100% for every competency,
overall SD 0 on every fixture, Spearman rho 0.837, 0% weak-over-strong inversions, 3 of 4
minimal pairs moved the targeted competency (positions-worse did not), verbatim quotes
2,060/2,060, 0 parse failures. Strong fixtures separate cleanly; mediocre and weak overlap. The
published summary is on `/about` ("How the judge is tested"); open follow-ups are in
`docs/STATUS.md` §5 #46, #47 and #49. Re-run after any change to the debrief prompt or rubric:
`tests/debriefPrompt.test.ts` pins the Personal prompt's hash so such a change cannot slip in
unnoticed.

**Rubric v2 (row 55): live run, 12 December 2026.** v2 rewrote the anchors (examples of what
counts and what does not at every level, a "level 1 needs" line per competency) and added a
calibration paragraph. Three runs with `EVAL_MODE=both EVAL_RUNS=10` (20 fixtures × 10 runs × 2
wordings = 400 calls, about $3.80 each). Runs 1 and 2 found the grader omitting competencies and
quoting the other side's line as the user's; the prompt now lists all six ids, the transcript ends
with `<user_lines>` (the quote source), and `verifyScorecard` re-cites a quote found verbatim in
exactly one other user message. Run 3 (Personal prompt SHA-256 `5b5cdd33…`, as pinned):
agreement 100% and overall SD 0 in both wordings; verbatim 1,450/1,450 (Personal) and
1,470/1,470 (Client); 0% inversions; rho 0.914 / 0.920; minimal pairs 4/8 / 3/8 (positions pairs
never move the level); 10 of 120 modal levels differ between the wordings; latency p95 12.2s /
13.1s. Published on `/about`; follow-ups in `docs/STATUS.md` §5 #46, #47, #64. Re-run after any
change to the debrief prompt, the transcript format or the rubric.

## Client packs set (`EVAL_SET=packs`)

The preset fixtures measure the Client wording on the Personal presets, user first. A pack game
reaches the judge differently: the scenario is the pack's briefing, the counterpart is the pack's
client profile, and the transcript opens with the client's line (`Client (Opening): …`). This set
measures that path.

`fixtures-packs/*.json`: 28 **synthetic** transcripts, each `{id, synthetic, packId, tier,
difficulty, expectedRank | pair | packRank, rationale, messages}`, where `messages` is the pack's
opening line (role assistant), then six user turns and six client replies (four or five of each in
a wrapped-up game, below). Each pack has three opening lines
(the server picks one per game); every fixture uses the pack's first line (`openingLines[0]`).
The loader accepts any of the three, so a fixture written with another line would also load.

- 18 ranked fixtures: one strong, one mediocre and one weak conversation per pack, ranks 1–6
  strong, 7–12 mediocre, 13–18 weak. Each `rationale` says why it sits at its tier; the weak ones
  show weak behaviour (blaming, caving, pitching, vague endings), not just its absence.
- 6 minimal pairs, one per competency, each in a different pack: discovery better (quarterly
  review), listening better (service recovery), value worse (renewal), objections better (fee
  objection), positions worse (discount at signing), closing better (scope creep). As in the
  preset set, the client's next line is unchanged, so a variant can read slightly off at that
  point; it is the user's line that is measured.
- 4 wrapped-up games (Client conversations can end from turn 4): a strong and a weak game of 4
  turns in the renewal pack and of 5 turns in the scope-creep pack, the last client reply closing
  the conversation. Each has `packRank` (its place among the pack's ranked games, six-turn and
  wrapped-up together, 1 = best) instead of `expectedRank`: a shorter game shows less, so it is
  ranked within its own pack and kept out of rho and the inversions, which stay over the six-turn
  games. The loader refuses a wrapped-up game without `packRank` or with `expectedRank`, a
  `packRank` on a six-turn game, two equal ranks in a pack, and a rank that puts a strong game
  below a mediocre one (or a mediocre below a weak one). Minimal pairs stay six turns.
- `difficulty` (easy or medium) records the tier the conversation was written for. It does not
  reach the judge: the debrief prompt carries no difficulty, so it has no effect on grading.
- The client's replies keep to the pack's hidden limits and levers (`lib/server/packs.ts`): the
  client never agrees past its limit unless the user offers a listed lever. Player lines are
  original: `tests/evalFixtures.test.ts` checks they reuse no rubric example, no preset fixture
  line and no sentence of the pack's own text.

**Matching production.** The loader accepts 9, 11 or 13 messages (the opening, then 4 to 6
turns) in this set, 12 in the presets set. It refuses a fixture whose first message is not one of its
pack's opening lines exactly (the route answers such a debrief with a 400), a Hard fixture without
a curveball (a Hard game always has one), and a curveball or a plan in this set: it grades plain
pack games, as published, and those fixtures belong in `EVAL_SET=packs-context` (below). Each request is built by
`debriefRequest(packDebriefContext(pack), messages)` from `lib/server/debrief.ts`, the same
builder the route uses; `tests/api-negotiate.test.ts` checks that the route's request for a pack
debrief equals it and is byte-identical to the request before the builder was shared (and pins
the wrapped-up requests, 4 and 5 turns, for every pack). For a wrapped-up game the builder adds one
line to the context (the user chose to wrap up after turn n) and asks for n annotations. Then the
same extraction, parser and quote verification as above.

**Extra figures** (per run file, in a per-pack table and in the summary):

- **order within each pack**: packs whose strong, mediocre and weak transcripts come out in that
  order by mean overall (strictly), out of 6
- **quotes of the client's opening line**: quotes the grader returned (evidence, rewrite originals,
  language flags) that are words of the opening and of no user message, counted before
  verification, and how many were still there after it. Verification keeps only the user's words,
  so the second number should always be 0. A quote that is in the opening and also in a user
  message (the user echoed the client's words, which several fixtures do) is the user's evidence; it
  is counted apart as `alsoInUserLines`, not as a quote of the opening
- **fixtures with no overall**: fixtures where every run observed fewer than 2 competencies
- **wrapped-up games**: per pack with one, its ranked games in the labelled order with their mean
  overall, and whether the means fall in that order (strictly); per wrapped-up game, its turns,
  mean, mean competencies observed, and whether it lands on its tier's side of the pack's six-turn
  mediocre game (strong above, weak below)
- the prompt SHA-256 is that of one pack's judge prompt (`promptSha256Pack` names it); the prompt
  differs per pack, since it carries the pack's briefing and profile

Rho is over the 18 ranked six-turn fixtures; inversions over every (weak run, strong run) pair of
those.

**Cost.** `EVAL_RUNS=10` is 280 calls with the wrapped-up games (240 before them): about $2.40
typical and $5.20 upper bound at $1/$5 per
million tokens (the harness prints the estimate for the current fixtures and prices).

**Live run, 13 December 2026** (`EVAL_SET=packs EVAL_MODE=client EVAL_RUNS=10`, 240 calls, 0 call
errors, 0 parse failures; about $2.36 at the token counts measured: 946k input, 282k output).
Agreement 100% and overall SD 0 on every fixture; verbatim 1,670/1,670, rewrites kept 510/510; 0%
inversions; rho 0.902; minimal pairs 4/6 (listening, objections, positions and closing moved;
`pair-qbr-mediocre-discovery-better` left discovery at 2 and `pair-renewal-strong-value-worse` left
value at 2); order within the pack 4 of 5 packs with a mean for every tier
(`qbr-mediocre` and `qbr-weak` tie at 42); quotes of the opening 0 returned, 0 kept;
1 fixture with no overall: `scope-strong`, where every run observed closing only (level 3) and
the other five read as 0. Latency p50 10.9s, p95 12.7s. Published on `/about`; follow-ups in
`docs/STATUS.md` §5 #80 and #81. A diagnostic call found the cause: the reply wrote the
`competencies` key six times, one entry each, and `JSON.parse` keeps only the last.
`parseDebriefResponse` now joins them (`repeatedCompetencyEntries`); the saved reply re-parses to
discovery 3, listening 3, value 2, objections 2, positions 3, closing 3, overall 89, 10 of 10
quotes verified. **Re-run after the fix, 13 December 2026** (240 calls, 0 errors, 0 parse failures,
about $2.35): `scope-strong` 89 on every run (3/3/2/2/3/3), every other fixture exactly as before;
verbatim 1,730/1,730; 0% inversions of 3,600 pairs; rho 0.892; minimal pairs 4/6; order within the
pack 5 of 6 (`qbr` still ties at 42); no fixture without an overall. These are the figures on
`/about`. An earlier re-run attempt stopped at 68 of 240 calls when the account's API credit ran
out (STATUS row 65). **Third run, 13 December 2026, on 87e594f** (280 calls with the four wrapped-up games, 0 errors, 0 parse failures, about $2.76): the same level on every repeat run; rho 0.893; 0% inversions of 3,600 pairs; minimal pairs 4/6 (the qbr discovery and renewal value pairs still move nothing); order within the pack 5 of 6 (`qbr` ties at 42); `scope-strong` now 83 on every run (it was 89 in the second run, with the same prompt, fixture and parser); verbatim 1,990/2,010; wrapped-up games all on their tier's side of the pack's mediocre game, finer order not exact (STATUS #106). These are the figures on `/about`.

## Client packs with a curveball or a plan (`EVAL_SET=packs-context`)

The packs set grades plain pack games: no curveball, no plan. Two things a real pack game can add
reach the judge prompt and nothing measured them: on Hard, the curveball's label ("An unexpected
development (…) was introduced partway through"); with "Plan first", the user's plan (BATNA,
walk-away point, opening strategy), which also makes the judge score plan adherence (0–100,
`planAdherence`). This set measures both. **Live run, 13 December 2026, on 87e594f** (60 calls, 0 errors, 0 parse
failures, about $0.66): the same level on every repeat run; quotes 430/430 verbatim; Hard games
strong 94 > mediocre 47 > weak 33; plan adherence follows 95 > mixed 72 > drifts 15 (overalls 94,
61, 40); rho 0.928. See STATUS #92 for why this does not yet separate the plan from the play.

`fixtures-packs-context/*.json`: 6 **synthetic** ranked transcripts, each opening with its
pack's first opening line, like the packs set, plus:

- 3 **Hard** fixtures, each with `curveball: {id, turn}`: a different pack, curveball and tier
  (`fee-objection` strong with Stakeholder Objection on turn 3, `service-recovery` mediocre with
  Budget Cut on turn 4, `scope-creep` weak with Deadline Moved Up on turn 3). The client's reply
  on that turn brings the curveball in, as the route's negotiator prompt asks on the sealed turn.
- 3 **plan** fixtures on `discount-at-signing`, medium, with the same `prepPlan` and an
  `adherence` label: `follows` (asks what Alex must report, trades a rate freeze, keeps any
  discount to 3% for paying in advance, closes on a date; strong), `mixed` (a question and a
  freeze, then 5% off for signing this week, past the walk-away; mediocre) and `drifts` (defends
  the price, then 8% and 10% off for nothing; weak).
- Ranks 1–6 put strong above mediocre above weak across both kinds. The labels are the author's
  judgement.

**Matching production.** Each request is `debriefRequest(packDebriefContext(pack, { prepPlan,
curveballLabel }), messages)` from `lib/server/debrief.ts`: the curveball's label from
`lib/server/curveballs.ts` exactly as the route takes it from the seal, and the plan as the
route takes it from the request. `tests/api-negotiate.test.ts` plays a Hard pack game through the
route for every curveball, and a pack game with a plan for every pack, checks the debrief body
the SDK receives equals what this builder makes, and pins both by SHA-256. The loader accepts a
Hard fixture only with a curveball whose id is known and whose turn is 3 or 4 (the turns the
route picks), a curveball only on a Hard fixture, a plan only with its `adherence` label (and a
label only with a plan), plan fields that are strings, not all empty (the route sends no empty
plan), at most 500 characters (the Prep screen's limit) and passing `validateInput`; and every
fixture in the set has a curveball or a plan.

**Figures**, besides the usual ones (rho over the 6 ranked fixtures, inversions, agreement, SD,
quotes, opening quotes, latency; there are no minimal pairs):

- **plan adherence per plan fixture**: the mean, SD and range of the plan score over the runs that
  parsed, and how many of those runs gave one; the mean per label and whether follows > mixed >
  drifts (strictly). Plan scores returned on a fixture without a plan are counted (the prompt asks
  for none, so the target is 0)
- **curveballs**: per Hard fixture its curveball, turn and mean overall, and whether the Hard
  fixtures' strong > mediocre > weak by mean overall
- `promptSha256PerFixture`: the SHA-256 of each fixture's own judge prompt (each differs by pack
  and by its curveball or plan). The result has no `promptSha256` or `promptSha256Pack`: no fixture
  in this set is graded with a plain pack prompt

**Cost.** `EVAL_RUNS=10` is 60 calls: about $0.53 typical and $1.13 upper bound at $1/$5 per
million tokens; the default 20 runs is 120 calls, about $1.06 and $2.26 (the harness prints the
estimate for the current fixtures and prices).

# Client drill grader eval

Measures the client drill grader: how much its score for the same reply varies between runs, and
whether it scores a strong reply above a weak one and above a sound reply aimed at another
competency. Personal drills are out of scope.

```bash
EVAL_MOCK=1 npm run eval:drill -- --yes   # stub client: no key, no network, no cost
npm run eval:drill                        # prints the token/cost estimate and exits
npm run eval:drill -- --yes               # live run (needs ANTHROPIC_API_KEY)
```

| Env | Default | |
|---|---|---|
| `EVAL_RUNS` | 5 | runs per reply |
| `EVAL_CONCURRENCY` | 3 | parallel requests |
| `EVAL_MOCK` | unset | `1` swaps in a seeded stub client |
| `EVAL_SEED` | 1 | stub seed |
| `EVAL_OUT_DIR` | `eval-results/` | where the results are written (`<date>-drill.json` and `.md`) |
| `EVAL_PRICE_INPUT_PER_MTOK` / `EVAL_PRICE_OUTPUT_PER_MTOK` | 1 / 5 | USD per million tokens for the estimate |

**Matching production.** Each request is `drillRequestBody(scenario, reply)` from
`lib/server/drillRequest.ts`, the builder the route uses: the client drill prompt for the drill's
competency, the reply fenced in the user message, temperature 0, the production model and
`max_tokens`. Then `readModelText` and the route's `parseDrillResponse`. `tests/api-negotiate.test.ts`
checks the route sends this same body for every client drill, byte-identical to before. Every
reply passes the route's `validateInput`.

**Fixtures.** `drill-fixtures/<drill id>.json`, one per client drill (21), each with three
**synthetic** replies and a one-line `rationale`:

- `strong`: meets the drill's competency at a strong level;
- `weak`: tries the moment and lands at that competency's weak level;
- `off`: a sound, professional reply aimed at another competency, named in
  `practises` (for example a good reflection on a discovery drill).

The loader refuses a fixture that names an unknown or Personal drill, lacks a tier, or has an off
reply on the drill's own competency. `tests/evalFixtures.test.ts` checks coverage (all 21 drills,
63 replies) and that no reply reuses a rubric example, a fixture line or the drill's own text.

**Figures:**

- **score spread per reply**: the SD of one reply's score between runs, averaged over the 63
  replies and at its widest
- **strong > weak** and **strong > off**: drills where the strong reply's mean score is higher, out
  of 21
- **mean score per tier** (strong, weak, off)
- parse-failure rate, call errors, latency p50/p95/max, tokens and cost
- the prompt SHA-256 of one drill's prompt (`promptSha256Drill` names it)
- a per-moment table (seven moments, three drills each) and per-drill and per-reply tables

**Cost.** The default 5 runs is 315 calls: about $0.40 typical and $0.65 upper bound at $1/$5 per
million tokens.

**Live run, 13 December 2026** (`EVAL_RUNS=5`, 315 calls, 0 call errors, 0 parse failures; about
$0.39 at the measured 194k input and 38k output tokens; prompt SHA-256 `a8a08577…` for
`client-discovery-1`). Score SD 0 on every reply; strong > weak 21/21 and strong > off 21/21; tier
means strong 78.0, weak 20.3, off 21.5; strong replies 62–88. The narrowest gap is
`client-countering-2` (strong 82, off 52: the off reply ties the price to value). Every moment is
3/3 on both orders. Latency p50 1.4s, p95 2.2s. Published on `/about`. An earlier attempt the same
day stopped at the eval workspace's API spend limit and was discarded.
