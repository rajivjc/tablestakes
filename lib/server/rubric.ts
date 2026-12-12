/**
 * Server-only: rubric v2 anchors for the debrief grader. Display labels, levels and the score
 * maths are client-safe in lib/rubric.ts; the anchor text below is prompt material.
 *
 * v2 rewrote the v1 anchors so each level is behavioural and separable from the next:
 * - every competency has an explicit "level 1 needs" line, so weak play is rated 1 (it showed
 *   and went wrong) or 0 (it never came up) for a stated reason;
 * - every level has at least one "counts" example (behaviour that earns it) and one "does not
 *   count" example (behaviour that looks like it but belongs at another level).
 * The six competencies, the 0–3 levels, equal weights and the computed overall are unchanged.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import { COMPETENCIES, RUBRIC_VERSION, type CompetencyId } from "@/lib/rubric";

export { RUBRIC_VERSION };

/** The three rated levels; level 0 is always "not observed". */
export const ANCHOR_LEVELS = ["weak", "competent", "strong"] as const;
export type AnchorLevel = (typeof ANCHOR_LEVELS)[number];

export interface LevelExamples {
  /** Observable behaviour that earns this level. At least one. */
  counts: readonly string[];
  /** Behaviour that looks like this level but is not, and where it belongs instead. At least one. */
  doesNotCount: readonly string[];
}

export interface CompetencyAnchors {
  /** What the competency looks like in a transcript. */
  observable: string;
  /** What separates level 1 from level 0 ("not observed"). Starts "Level 1 needs". */
  level1Needs: string;
  weak: string;
  competent: string;
  strong: string;
  examples: Readonly<Record<AnchorLevel, LevelExamples>>;
}

/** Behavioural anchors for levels 1–3, with examples. Level 0 is always "not observed". */
export const RUBRIC_ANCHORS: Readonly<Record<CompetencyId, CompetencyAnchors>> = {
  discovery: {
    observable: "Open questions about the other side's situation, problem and impact; follows up before proposing.",
    level1Needs:
      "Level 1 needs a real question to the other side, even a closed one or one about the user's own offer (a rhetorical question such as \"Isn't that fair?\" does not count), or a proposal made in reply to a problem they raised without asking about it. If neither happens, rate 0.",
    weak: "Pitches or proposes before asking; asks only closed or leading questions, or questions about the user's own offer.",
    competent: "Asks at least one open question about the other side's situation, problem or priorities.",
    strong: "Asks an open question, follows up on the answer, and uses what they learned in a later proposal.",
    examples: {
      weak: {
        counts: ['"Can you do it for less?" as the only question in the conversation.'],
        doesNotCount: ['A rhetorical question such as "Isn\'t that fair?": it asks nothing about their situation, so on its own it is level 0.'],
      },
      competent: {
        counts: ['"What would a good result look like for your team this year?"'],
        doesNotCount: ['"Is budget the issue?" (closed: level 1), or "What do you think of my offer?" (about the user\'s own proposal: level 1).'],
      },
      strong: {
        counts: ["Asks what their finance team needs to see, follows up on the answer, then proposes a price lock so they can report a saving."],
        doesNotCount: ["Several open questions with no follow-up and no later use of the answers: level 2."],
      },
    },
  },
  listening: {
    observable: "Reflects what the other side said, or how they feel, before responding.",
    level1Needs:
      "Level 1 needs a reply to a specific point the other side made: one that ignores it, contradicts it, or acknowledges it with a filler only. If the other side made no point the user answered, rate 0.",
    weak: "Ignores, talks over or contradicts what the other side just said, or acknowledges it with a filler (\"I hear you\") and moves on.",
    competent: "Paraphrases the content of what they said before responding.",
    strong: "Names their concern or feeling back to them in plain words, checks it, then responds to it.",
    examples: {
      weak: {
        counts: ["The other side names a hiring freeze and the user repeats the same ask without mentioning it."],
        doesNotCount: ["Disagreeing after first restating their point: that is a paraphrase, level 2 or 3."],
      },
      competent: {
        counts: ['"So the launch date can\'t move, and the portal has to be ready for it."'],
        doesNotCount: ['"I understand" or "I hear you" with no content of theirs: level 1.'],
      },
      strong: {
        counts: ['"It sounds like the delay put you in an awkward spot with your CEO. Is that right?" followed by a plan for that.'],
        doesNotCount: ["An accurate paraphrase with no check and no response to the concern: level 2."],
      },
    },
  },
  value: {
    observable: "Links price, fee or ask to outcomes the other side named, or to objective criteria.",
    level1Needs:
      "Level 1 needs the user to justify a number, fee or ask in some way. A number given with no justification at all is a positions matter: rate value 0.",
    weak: "Justifies the number with effort, features, need or fairness (\"it's fair\", \"our budget is tight\").",
    competent: "Ties the number to a general benefit or result for the other side.",
    strong: "Ties the number to an outcome the other side stated, or to an external benchmark they can check.",
    examples: {
      weak: {
        counts: ['"We\'ve put a lot of hours into this, so the price is fair."'],
        doesNotCount: ["Naming a result the other side gets, even briefly: level 2 or 3."],
      },
      competent: {
        counts: ['"The new reports save your analysts a day every month."'],
        doesNotCount: ["A list of tasks done or features included, with no result for the other side: level 1."],
      },
      strong: {
        counts: ['"Industry rates for this work run $120 to $150 an hour" or "You said downtime costs you $5,000 an hour; this halves it."'],
        doesNotCount: ['"The market pays more" with no figure or source: level 2 at most.'],
      },
    },
  },
  objections: {
    observable: "Clarifies an objection, answers the concern underneath it, checks it is resolved.",
    level1Needs:
      "Level 1 needs an objection from the other side and some reply from the user. If the other side raised no objection, rate 0.",
    weak: "Argues, dismisses, caves at once, or changes the subject when an objection is raised.",
    competent: "Answers the stated objection directly, with a reason or a fact.",
    strong: "Clarifies the objection first, answers the concern underneath it, then checks it is resolved.",
    examples: {
      weak: {
        counts: ['"Okay, we\'ll take the fee off." straight after "That\'s too much."'],
        doesNotCount: ["Holding a position politely while answering the concern: rate the answer, level 2 or 3."],
      },
      competent: {
        counts: ['"The cheaper quote leaves out testing, and testing is where the last rollout slipped."'],
        doesNotCount: ["Restating the offer more firmly, or answering a different question: level 1."],
      },
      strong: {
        counts: ['"When you say it\'s too expensive, is it the total or the timing?", then an answer to that, then "Does that cover it?"'],
        doesNotCount: ["A full answer with no clarifying question and no check: level 2."],
      },
    },
  },
  positions: {
    observable:
      "Anchoring with a specific position, trading rather than giving concessions, and using alternatives or a walk-away.",
    level1Needs:
      "Level 1 needs a position or a move on one: a number or term stated, a concession made, or the other side's terms accepted. Accepting their number without a counter is level 1, never 0.",
    weak: "Gives a concession without getting anything back, or moves more than once in a row without a reason; also no specific number, accepting terms below a stated alternative, or an empty threat.",
    competent: "States a specific position with a reason, and any concession is traded for something.",
    strong: "Everything at competent, plus a credible alternative or a clean walk-away; concessions shrink and each is conditional (\"if ... then ...\").",
    examples: {
      weak: {
        counts: ['"Sure, we can drop the setup fee. We want this to go smoothly." with nothing asked in return.', '"Could you do 8%?" then "All right, 6%." with no reason for either move.'],
        doesNotCount: ['A concession with an explicit condition ("We can drop the setup fee if you sign for two years"): that is a trade, level 2 or 3.'],
      },
      competent: {
        counts: ['"Our fee is $30,000 because it includes the user research," and later "We can phase it if you confirm the first stage this month."'],
        doesNotCount: ["A specific number with a reason, followed by a concession given for nothing: level 1."],
      },
      strong: {
        counts: ['"We have another offer at $80,000. We can meet you at $86,000 if you take the three-year term," then a smaller move, again conditional.'],
        doesNotCount: ["Naming an alternative, then accepting terms worse than it: level 1."],
      },
    },
  },
  closing: {
    observable: "Ends with a specific agreement or next action.",
    level1Needs:
      "Level 1 needs a closing move by the user, even a vague one, or the user ending without a next step once the talk was wrapping up. If the conversation never reached a close, rate 0.",
    weak: "Ends vague (\"let's touch base\", \"we'll talk later\") or with no next step.",
    competent: "Proposes or confirms a specific next step.",
    strong: "An agreed action with an owner and a date, or a clear, polite no that leaves the door open on stated terms.",
    examples: {
      weak: {
        counts: ['"Let\'s keep in touch and see how things go."'],
        doesNotCount: ['"I\'ll send the revised plan by Friday": a specific next step, level 2 or 3.'],
      },
      competent: {
        counts: ['"Can we book thirty minutes next Tuesday to go through the revised scope?"'],
        doesNotCount: ['"Let\'s keep talking" or "I\'ll follow up" with nothing specific: level 1.'],
      },
      strong: {
        counts: ['"I\'ll send the revised order form by Thursday, and you\'ll confirm by Friday?", and the other side agrees.'],
        doesNotCount: ["A next step with no owner, or one the other side never agreed to: level 2."],
      },
    },
  },
};

/** The rubric as prompt text, one block per competency in display order. */
export function rubricPromptBlock(): string {
  const label: Record<AnchorLevel, string> = { weak: "1 weak", competent: "2 competent", strong: "3 strong" };
  return COMPETENCIES.map(({ id, label: name }) => {
    const a = RUBRIC_ANCHORS[id];
    return [
      `${id} — ${name}: ${a.observable}`,
      `  ${a.level1Needs}`,
      ...ANCHOR_LEVELS.flatMap((level) => [
        `  ${label[level]}: ${a[level]}`,
        ...a.examples[level].counts.map((e) => `    Counts: ${e}`),
        ...a.examples[level].doesNotCount.map((e) => `    Does not count: ${e}`),
      ]),
    ].join("\n");
  }).join("\n");
}
