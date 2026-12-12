/**
 * Shared fixtures for the scorecard tests: a realistic six-turn transcript and a grader reply
 * whose quotes are verbatim excerpts of it. Not a test file (vitest only runs *.test.ts[x]).
 */

export const USER_TURNS = [
  "Thanks for making time. Before we talk numbers, what would make this renewal a clear win for your team this year?",
  "It sounds like onboarding time is the real cost for you. We cut it from six weeks to two for a client your size.",
  "Our fee is $48,000 a year. That is tied to the two weeks of onboarding you said you lose every quarter.",
  "I hear the budget concern. If you can sign a two-year term, then I can hold the fee at $48,000 for both years.",
  "If we can't get there, I'd rather keep the current scope than discount it. We have another client waiting for that slot.",
  "Let's agree the two-year term today. I'll send the contract by Friday and you confirm with finance by the 20th.",
];

export const OPPONENT_TURNS = [
  "Mostly fewer support tickets and a faster rollout to the new regions.",
  "That's true, but finance is pushing back on any increase.",
  "That still feels high against what we paid last year.",
  "Two years is a big commitment. I'd need to check.",
  "Understood. Let me see what I can do on my side.",
  "Fine. Send it over and I'll take it to finance.",
];

/** The alternating transcript (user first) as the route receives it. */
export const MESSAGES = USER_TURNS.flatMap((u, i) => [
  { role: "user" as const, content: u },
  { role: "assistant" as const, content: OPPONENT_TURNS[i] },
]);

/** A full grader reply at realistic length, every quote verbatim. */
export function graderReply(overrides: Record<string, unknown> = {}) {
  return {
    competencies: [
      {
        id: "discovery",
        level: 2,
        evidence: [{ turn: 1, quote: "what would make this renewal a clear win for your team this year?" }],
        why: "One open question about their goals; no follow-up question on the answer.",
      },
      {
        id: "listening",
        level: 3,
        evidence: [
          { turn: 2, quote: "It sounds like onboarding time is the real cost for you." },
          { turn: 4, quote: "I hear the budget concern." },
        ],
        why: "Named their concern before answering it, twice.",
      },
      {
        id: "value",
        level: 3,
        evidence: [{ turn: 3, quote: "That is tied to the two weeks of onboarding you said you lose every quarter." }],
        why: "Tied the fee to an outcome the client stated.",
      },
      {
        id: "objections",
        level: 2,
        evidence: [{ turn: 4, quote: "I hear the budget concern." }],
        why: "Answered the budget objection but did not check it was resolved.",
      },
      {
        id: "positions",
        level: 3,
        evidence: [{ turn: 4, quote: "If you can sign a two-year term, then I can hold the fee at $48,000 for both years." }],
        why: "Conditional trade and a credible alternative.",
      },
      {
        id: "closing",
        level: 3,
        evidence: [{ turn: 6, quote: "I'll send the contract by Friday and you confirm with finance by the 20th." }],
        why: "Agreed action with owners and dates.",
      },
    ],
    rewrites: [
      {
        turn: 4,
        original: "I hear the budget concern.",
        better: "I hear the budget concern. Is it the total, or the timing of the payment? If it's timing, we can split it quarterly.",
        competency: "objections",
      },
    ],
    nextTime: "After answering an objection, ask whether it is resolved before moving on.",
    languageFlags: [],
    annotations: [
      "Turn 1: Opened with an open question about goals.",
      "Turn 2: Reflected the concern and gave a relevant proof point.",
      "Turn 3: Stated the fee and tied it to their stated cost.",
      "Turn 4: Traded term length for price instead of discounting.",
      "Turn 5: Held the line and named an alternative.",
      "Turn 6: Closed with dates and owners.",
    ],
    ...overrides,
  };
}
