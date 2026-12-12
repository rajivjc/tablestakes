# Debrief grader eval

Measures how consistently the debrief grader scores the same transcript, and whether it orders
transcripts of known quality correctly. It is **not** part of `npm test` and no CI job runs it.

```bash
EVAL_MOCK=1 npm run eval:debrief -- --yes   # stub client: no key, no network, no cost
npm run eval:debrief                        # prints the token/cost estimate and exits
npm run eval:debrief -- --yes               # live run (needs ANTHROPIC_API_KEY)
```

Without a key and without `EVAL_MOCK=1` it exits 1 with `Set ANTHROPIC_API_KEY or EVAL_MOCK=1`.

| Env | Default | |
|---|---|---|
| `EVAL_RUNS` | 20 | runs per fixture |
| `EVAL_CONCURRENCY` | 3 | parallel requests |
| `EVAL_MOCK` | unset | `1` swaps in a seeded stub client |
| `EVAL_SEED` | 1 | stub seed |
| `EVAL_PRICE_INPUT_PER_MTOK` / `EVAL_PRICE_OUTPUT_PER_MTOK` | 1 / 5 | USD per million tokens used for the estimate; check the provider's current list price |

## How it matches production

The runner sends the same request as `handleDebrief` in `app/api/negotiate/route.ts` for a preset
scenario with no prep plan and no curveball: `buildDebriefPrompt` from `lib/prompts.ts`, strategy and
difficulty resolved from `lib/server/*`, transcript formatting from `lib/server/debrief.ts`, model id
and `max_tokens` from `lib/server/model.ts`, text extraction from `lib/server/modelText.ts` (a truncated
reply counts as a parse failure), `parseDebriefResponse`, and the 0–100 clamp; the route uses the same
modules.
Every fixture message is checked with the route's `validateInput`.

## Output

Written to `eval-results/<date>.json` and `.md` (`-mock` suffix for mock runs, `-2`, `-3`… if the
file exists). `eval-results/` is git-ignored; results are not committed.

- per fixture: mean, sample stdev, min, max, scored runs, parse failures, call errors
- Spearman rho between each fixture's mean score and its expected order (+1 = perfect)
- weak-over-strong inversion rate: over every (weak-tier run, strong-tier run) pair, the share
  where the weak transcript scored higher
- parse-failure rate over completed calls

Mock figures exercise the pipeline only; the stub's scores say nothing about the real grader.

## Fixtures

`fixtures/*.json`: 10 **synthetic** 12-message transcripts on the three presets
(3 strong, 4 mediocre, 3 weak). Each has `expectedRank` (1 = best, unique) and a one-line
`rationale`. They were written to be clearly separable, so they test consistency more than
fine-grained judgement.

**Follow-up:** expert labelling. The ranks here are the author's judgement. Before using these
numbers to compare prompt changes, have the fixtures (and ideally real, consented transcripts)
ranked independently by people with negotiation-coaching experience, and replace `expectedRank`
with their consensus.
