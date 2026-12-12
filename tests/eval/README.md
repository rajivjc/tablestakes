# Debrief grader eval

Measures how consistently the debrief grader rates the same transcript, whether it orders
transcripts of known quality correctly, and whether a one-line change moves the right
competency. It follows the current rubric (v2) scorecard (six competencies rated 0–3 with quoted
evidence; the overall score is computed from the levels in code). It is **not** part of `npm test`;
CI runs the mock mode only, and `tests/evalHarness.test.ts` runs the mock in each mode with one run
per fixture.

```bash
EVAL_MOCK=1 npm run eval:debrief -- --yes   # stub client: no key, no network, no cost
npm run eval:debrief                        # prints the token/cost estimate and exits
npm run eval:debrief -- --yes               # live run (needs ANTHROPIC_API_KEY)
EVAL_MODE=both npm run eval:debrief -- --yes   # live, Personal and Client wording, twice the calls
```

Without a key and without `EVAL_MOCK=1` it exits 1 with `Set ANTHROPIC_API_KEY or EVAL_MOCK=1`.

| Env | Default | |
|---|---|---|
| `EVAL_MODE` | personal | `personal`, `client` or `both`: which wording of the judge prompt to measure (below) |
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
for those modes, `-2`, `-3`… if the file exists). `eval-results/` is git-ignored; results are not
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
  excluded). In mock runs this times the stub, not the model

Mock figures exercise the pipeline only; the stub's ratings say nothing about the real grader.
The cost line prints a typical estimate (about 1,000 output tokens a call) and an upper bound
(`max_tokens` for every call).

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
