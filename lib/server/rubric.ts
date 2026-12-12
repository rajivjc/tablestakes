/**
 * Server-only: rubric v1 anchors for the debrief grader. Display labels, levels and the score
 * maths are client-safe in lib/rubric.ts; the anchor text below is prompt material.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import { COMPETENCIES, RUBRIC_VERSION, type CompetencyId } from "@/lib/rubric";

export { RUBRIC_VERSION };

export interface CompetencyAnchors {
  /** What the competency looks like in a transcript. */
  observable: string;
  weak: string;
  competent: string;
  strong: string;
}

/** Behavioural anchors for levels 1–3. Level 0 is always "not observed". */
export const RUBRIC_ANCHORS: Readonly<Record<CompetencyId, CompetencyAnchors>> = {
  discovery: {
    observable: "Open questions about the other side's situation, problem and impact; follows up before proposing.",
    weak: "Pitches before asking; closed or leading questions only.",
    competent: "At least one open question about the other side's situation or problem.",
    strong: "Asks, follows up on the answer, and uses it later in a proposal.",
  },
  listening: {
    observable: "Reflects what the other side said, or how they feel, before responding.",
    weak: "Ignores or contradicts what the other side just said.",
    competent: "Paraphrases the content of what they said.",
    strong: "Names their concern or feeling back to them in plain words, then responds to it.",
  },
  value: {
    observable: "Links price, fee or ask to outcomes the other side named, or to objective criteria.",
    weak: "Defends the number with features or \"it's fair\".",
    competent: "Ties the number to a general benefit.",
    strong: "Ties the number to an outcome the other side stated, or to an external benchmark.",
  },
  objections: {
    observable: "Clarifies an objection, answers the concern underneath it, checks it is resolved.",
    weak: "Argues, caves, or changes the subject.",
    competent: "Answers the stated objection.",
    strong: "Clarifies first, answers the root concern, then confirms it is resolved.",
  },
  positions: {
    observable: "Anchoring with a specific position, trading rather than giving concessions, and using alternatives or a walk-away.",
    weak: "No specific number; concedes unasked or without anything in return; accepts terms below a stated alternative; makes an empty threat.",
    competent: "States a specific position with a reason, or references a real alternative.",
    strong: "A specific, justified anchor; every concession is conditional (\"if ... then ...\"); uses an alternative credibly, or leaves cleanly when terms fall below it.",
  },
  closing: {
    observable: "Ends with a specific agreement or next action.",
    weak: "Ends vague (\"let's touch base\") or with no next step.",
    competent: "Proposes a next step.",
    strong: "An agreed action with an owner and a date, or a clear, polite no.",
  },
};

/** The rubric as prompt text, one block per competency in display order. */
export function rubricPromptBlock(): string {
  return COMPETENCIES.map(({ id, label }) => {
    const a = RUBRIC_ANCHORS[id];
    return [
      `${id} — ${label}: ${a.observable}`,
      `  1 weak: ${a.weak}`,
      `  2 competent: ${a.competent}`,
      `  3 strong: ${a.strong}`,
    ].join("\n");
  }).join("\n");
}
