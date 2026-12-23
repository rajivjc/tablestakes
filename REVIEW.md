# Review instructions

Read by the fresh-context reviewer on every PR. You did not write this change. Report findings on the PR; don't edit the branch — the author's session applies them. Background: the handbook's [guardrails over prompts](https://github.com/rajivjc/engineering-handbook/blob/main/process/guardrails-over-prompts.md).

## What failure means here

Failure in TableStakes means **a hidden brief, strategy or curveball reaches the browser, a score is shown that the user's own words don't support, or a user's text, IP or identity is kept or sent somewhere `/privacy` says it isn't**. Any finding that could lead there is a **BLOCKER**, however small the diff.

## How to report

- Every claim about behaviour needs a file and line as evidence. "This might break X" without a line is not a finding.
- Classify each finding: **BLOCKER** (must be fixed before merge), **NIT** (worth fixing, doesn't block), **ACCEPTED** (known, deferred, with a reason). At most five NITs; style and naming are always NITs.
- If a bug is one instance of a pattern, say so and list the other places.
- Check the PR against its `docs/STATUS.md` entry or issue: what it said it would change vs. what changed, and anything outside scope.
- Check that new tests would fail without the change. A test that passes on the old code proves nothing.

## Where to look hardest

- When anything under `lib/server/` or a route handler changes, check no prompt text, brief, strategy or curveball can be returned to or imported by client code (`server-only` still first; `test:bundle` still meaningful).
- When the debrief or drill grading changes, check the model still returns no number, quotes are still verified against `<user_lines>` only, and the SHA-256-pinned Personal prompts are unchanged unless the PR says why and carries a new measurement.
- When the session seal, MACs, replay or the guess claim changes, check a forged, edited, swapped or expired turn is still a 400 before any model call, and a Random guess is still scored once per session.
- When request validation, rate limits or error handling change, check limits still fail closed and errors stay generic (no provider body, no stack).
- When analytics, storage or the voice input change, check events stay enum-only with no IP, id or text, and `/privacy` still matches what the code does.

## Skip

- `package-lock.json` and generated files.
- Anything CI already checks: lint, types, formatting, the mock evals, the bundle check.
