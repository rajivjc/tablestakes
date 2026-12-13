# TableStakes product plan

Decisions of 13 December 2026 and the build order that follows from them. Build sessions treat this as the brief for the next phase; `CLAUDE.md` and `docs/STATUS.md` remain the source of truth for how the code works today, and every file reference here should be checked against current `main` before it is used.

## Purpose and target user

TableStakes is a client-conversation and negotiation practice app: six client packs with hidden client briefs, a custom scenario and a Personal mode; six turns with a stance reading each turn; then a review that rates six competencies, each backed by a verbatim quote of the user's own words, with rewrites and replay from a turn. It is built for account managers, consultants, salespeople, anyone in a corporate role, or anyone with a hard conversation coming up. The goal for the next phase is individual users coming back, then paying.

## Positioning

First-screen line: **"Practice the conversation. Get feedback you can check."**

What it rests on, all of which exists today:
- Feedback checked against the user's own words: every rating cites what they said, and a quote that cannot be found verbatim is discarded.
- Clients with real limits: a hidden brief the client will not move past unless the user trades something.
- A judge that is tested in public (`/about#judge-testing`).
- No account; history stays on the device.

## Decisions

| Topic | Decision | Reason |
|---|---|---|
| Goal | Individual users coming back, then paying | Enterprise later, if at all |
| Variable length | "Wrap up" from turn 4, Client conversations first; the cap stays at 6 | Deals can be agreed before turn 6; padding hurts the closing evidence |
| Voice | Talking instead of typing (input only) | Users will not type six long replies on a phone; the client speaking aloud is optional and not needed now |
| Learning path | Build after the beta, using the teaching cards below | A next step and a reason to return, with no new model calls |
| Teaching cards | Drafted below; approved | They teach what the judge rewards, so teaching and grading agree |
| Custom domain (B1) | On hold | The site address does not change for now |
| Personal mode | Stays as it is: not hidden, not renamed | Owner decision; only the positioning and layout part of B5 is built |
| Feedback channel (B6) | An email link plus one "Was this feedback fair?" question | No new service, nothing typed is collected |
| Returning-user signal (B7) | Approved | Without it, nobody can tell whether the beta brings anyone back |
| Week Pass data | None yet | The app is not launched |
| Team or manager view | Parked | Needs accounts and server-side data, and would turn practice feedback into a performance rating |
| Enterprise | Parked | No user evidence yet |

## Build plan before the beta

One item per PR, in this order. None adds model calls per game.

| # | Item | Status |
|---|---|---|
| B1 | Custom domain | On hold |
| B2 | Voice input | Built (session log row 74); needs a real iPhone test |
| B3 | Wrap up from turn 4 | Approved; one live packs eval run after the build |
| B4 | Review: headline first | Approved |
| B5 | Setup: positioning line and desktop spacing | Approved; the Personal part is on hold (Personal is unchanged) |
| B6 | Feedback link, fairness question, who made this | Decided: email + fairness question |
| B7 | Returning-user signal | Approved |

- **B1. Custom domain.** Move the address into one constant, keep the old address allowed during the move, redirect it. On hold: do not change the site address anywhere.
- **B2. Voice input.** A push-to-talk mic beside the reply box fills the text box with what was said; the user reads, edits and sends (never auto-send: the judge quotes the user's words verbatim). Browser speech recognition, feature-detected, with a keyboard-mic hint elsewhere; the Permissions-Policy allows the microphone for the site itself; /privacy says the browser's maker does the transcription and TableStakes never receives audio. On the conversation reply, the drill reply and the prep plan fields, plus the line "Two or three sentences is enough." on the conversation screen. Short replies rarely earn Strong, which needs two or three moves together, so talking matters.
- **B3. Wrap up from turn 4.** In Client conversations the user can end from turn 4: their message is the last, the client replies once, the review follows. Everything that assumes exactly six turns must accept 4 to 6. Personal mode unchanged. Never end games automatically.
- **B4. Review: headline first.** The overall score, "What to change next time" and one rewrite with "Try this line" at the top; the AI-assessment line moves to the bottom beside "Practice feedback, not a performance rating."; "Replay from here" on the expanded turn row only, with one suggested replay at the top (the turn where the stance dropped most).
- **B5. Setup: positioning and layout.** The positioning line in the setup hero; fix the empty left column and the blank gap above the footer on desktop.
- **B6. Feedback and who made this.** A "Send feedback" email link on the review and in the footer (prefilled subject, nothing from the game); one optional "Was this feedback fair?" question as an anonymous, enum-only event; a short "who made this" line on /about.
- **B7. Returning-user signal.** An enum property on the existing start event, `history: none | 1-4 | 5+`, counted from this browser's saved games. No id, nothing personal.

## Build plan after the beta

In this order; beta feedback may reorder them. All fit the no-accounts model.

- **A1. Learning path.** A fixed course through the seven moments, placed by one pack game; each step is a teaching card, a drill and a short game; a step is done at Competent in two separate games; every third step revisits an earlier skill. Client-side, carried by export and import.
- **A2. Rehearse my real conversation.** The user describes the real client and meeting, plays a sealed brief built from it two or three times with replay, and leaves with a one-page prep sheet.
- **A3. Hidden-brief variants per pack.** Two or three sealed motives per pack so replays stay fresh; the review reveals which.
- **A4. More packs by role.** New packs, each with a hidden brief, opening lines, profile and eval fixtures.
- **A5. Calendar reminders.** A downloadable .ics made on the device; no accounts, email or push.
- **A6. Problem pages for search.** One static page per real problem with the matching teaching card and a "Practice this" button.
- **A7. Paying without accounts.** A signed licence code stored in the browser and verified on each paid request; accounts wait until people ask to sync devices. Pricing after the beta.

## Teaching cards

Eight cards for the learning path (A1): an intro and one per moment, in path order. Each teaches what the judge rewards at Competent and Strong, so the teaching and the grading agree. Each is under 80 words, in the app's deadpan voice, no emojis. The examples are new, not copied from the rubric.

| Card | Moment (drill type) | Competency graded | Practice pack |
|---|---|---|---|
| 1 | Discovery | Discovery and questioning | Discovery in a quarterly review |
| 2 | Listening | Listening and acknowledging | Service recovery after a missed deadline |
| 3 | Reframing | Value framing | "You're too expensive" |
| 4 | Countering | Handling objections | Renewal with a price rise |
| 5 | Anchoring | Positions and concessions | Discount request at signing |
| 6 | Walking away | Positions and concessions | Scope creep request mid-project |
| 7 | Closing | Closing and next steps | Any pack, wrapping up at agreement |

**Intro: How the path works**
Seven moments, in the order a client conversation usually runs. Each step: read one card, do one drill, then have one short conversation. A step is done when your review rates that skill Competent in two separate conversations. One good game is luck. Two is a habit.

**1. Discovery: Ask before you pitch**
Clients agree to solve their own problem, not to buy your proposal. Ask one open question about their situation. Follow up on the answer before offering anything, then use what you learned later.
- Say: "What has to go right for your team this quarter?"
- Avoid: "Is price the issue?" It's a closed question, and it hands them the objection.

**2. Listening: Show you heard it**
Before you answer, say back what they said, or how it landed for them, in plain words. Then check you got it right. "I hear you" doesn't count; it contains none of their words.
- Say: "So the delay left you explaining it to your board. Is that the part that hurts?"
- Avoid: "I understand, but…" The "but" cancels the first half.

**3. Value framing: Price the outcome, not the effort**
A number needs a reason the client cares about. Tie it to something they told you, or to a figure they can check. Hours worked, features and fairness are your reasons, not theirs.
- Say: "You said each late shipment costs you two days. This removes most of them."
- Avoid: "It's a fair price for the work involved."

**4. Objections: Find the objection under the objection**
"Too expensive" can mean no budget, no proof, or no authority to say yes. Ask which one before you answer. Answer that concern, then check it's settled.
- Say: "When you say expensive, is it the total, or when the payment falls?"
- Avoid: Arguing, or cutting the price in the same breath.

**5. Positions: Name a number and a reason**
State a specific figure first, with one reason. If you move, get something back: "If you…, then we…". Make each move smaller than the last.
- Say: "The fee is $40,000 because it includes the migration. If you commit to two years, it's $37,000."
- Avoid: "Could we do something around 40?", then dropping it when they frown.

**6. Walking away: Know your no before you start**
Decide in advance what you won't accept and what you'll do instead. Say it calmly, and leave the door open on terms you state. A walk-away you wouldn't follow through on is a bluff, and clients can tell.
- Say: "At that price we can't add the extra screens. If the scope stays as signed, we're on."
- Avoid: "That's our final offer", followed by another offer.

**7. Closing: End with a who and a when**
A good conversation that ends in "let's touch base" goes nowhere. Propose one next step with an owner and a date, and get the client to agree to it. Once you have the yes, stop selling.
- Say: "I'll send the revised order form by Thursday. Can you confirm by Friday?"
- Avoid: "Great, let's keep talking."

Build note: these cards are client-safe teaching text and may ship in the client bundle. They must not quote the rubric anchors or the drill grading checks, which `tests/bundle.test.ts` keeps out of `.next/static`.

## Beta plan

A small, guided beta once B2 to B7 are live, judged on whether people come back unprompted in week 2.
- **Ready:** the pre-beta items shipped and checked on a real iPhone.
- **Who:** 10 to 20 account managers, consultants or salespeople.
- **Task:** "Play the renewal pack and one drill this week." One message, one link.
- **Ask** after their first session: Did it feel like a real client? Was the feedback fair? Would you use it before a real meeting?
- **Watch:** the returning-user signal (B7), the `debrief_viewed` and `drill_completed` totals, and the feedback channel (B6). The key number is how many come back in week 2 without a nudge.
- **Decide:** if people return, build A1 and A2; if they don't, read the feedback before building anything else.

The daily rate caps (sessions: 15 per IP, 500 in all; requests: 120 per IP, 4,000 in all; `lib/rateLimit.ts`) are ample for a beta of this size.

## Parked

- **Team or manager view.** Needs accounts, server-side scores and a privacy rewrite, and would turn practice feedback into a performance rating. Unpark when a named buyer wants a pilot and a human-rater study of the judge is done.
- **Full voice (spoken both ways).** A paid speech service, audio through the server, more latency and several times the cost per game; B2 covers the need for now. Unpark when the beta shows people want to speak and hear the client, and spoken delivery is something the product will grade.
- **Enterprise.** No user evidence yet, and the judge needs independent validation first. Unpark when a named enterprise buyer wants a pilot, the human-rater study is done, and the beta shows people return. Until then: keep the server stateless and prompts, packs and rubric as data; make the model provider configurable when `lib/server/model.ts` is next touched; keep Supabase optional; treat the eval harness as product; hold the line on "practice feedback, not a performance rating".

## Rules for build sessions

Every build session follows `CLAUDE.md`, plus these:
- One item per PR, in the order above, each from the latest `main`.
- Read `CLAUDE.md` and `docs/STATUS.md` first; check every file reference here against current `main`.
- Live Anthropic API calls (evals) use the credit shared with production: run the mock evals freely, but get the owner's approval before any live run, and state its call count and estimated cost.
- Do not change a SHA-256 pinned prompt (the Personal debrief prompt, the Personal drill prompt, the requests the evals reuse) without re-pinning and a live re-run approved by the owner.
- Keep the privacy model: no accounts, no server-side game data, enum-only analytics. Anything that would change it is parked work.
- Keep the honest positioning: practice feedback, not a performance rating; no claim the judge has not been tested for.
- Deadpan copy, no emojis, 44px targets, focus ring, reduced motion, 375px first.
- Each PR: lint, `tsc --noEmit`, `npm test`, build, `npm run test:bundle`, the smoke scripts, `npm audit`; then update `docs/STATUS.md` (session log, open issues).
