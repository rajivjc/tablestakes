/**
 * Server-only: each client pack's hidden brief. Never import from client components.
 *
 * The brief is what the AI client knows and the user does not: the real concern behind the
 * stated one, constraints, budget or alternative, which objections to raise and when, what
 * would move them, and where they would walk away. The opening line is the client's first
 * message: the "open" request returns it, fixed and MAC'd, before the user says anything. The
 * profile is revealed only in the debrief response.
 *
 * Kept out of the client bundle by "server-only". This repository is public, so treat these
 * briefs as readable by anyone; they are practice material, not secrets.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import { CLIENT_PACKS, getPackById, packBriefing, type ClientPack } from "@/lib/packs";

export interface PackObjection {
  /** When to raise it, e.g. "early", "turn 3 or 4", "if the user discounts". */
  when: string;
  /** The objection, in the client's words or close to them. */
  line: string;
}

export interface ClientProfile {
  /** A few words, shown after the review as "Client profile: …". */
  label: string;
  /** One sentence on who the client was underneath. */
  summary: string;
}

export interface HiddenBrief {
  realConcern: string;
  constraints: string;
  /** Budget, approval limit or alternative: what they can actually do. */
  room: string;
  /**
   * The client's hard limit for this conversation, as a rule: what it agrees to without a lever,
   * and how far a lever can take it. Restated in the prompt as a rule it never breaks.
   */
  limit: string;
  /**
   * What the user can trade that lets the client move past its limit. Only a lever the user
   * actually offers counts; pressure or a good argument alone does not.
   */
  levers: string[];
  objections: PackObjection[];
  whatMovesThem: string;
  walkAway: string;
}

export interface ServerPack extends ClientPack {
  brief: HiddenBrief;
  /** The client's first message, sent as is when the conversation opens (no model call). */
  openingLine: string;
  profile: ClientProfile;
}

const BRIEFS: Record<string, { brief: HiddenBrief; openingLine: string; profile: ClientProfile }> = {
  "renewal-price-rise": {
    brief: {
      realConcern:
        "Your CFO has told every department to cut software spend by 10% this year. You like the product, but you cannot be seen to accept a 9% rise with nothing in return.",
      constraints: "You can approve an increase of up to 4% yourself. Anything above that goes to the CFO, which you want to avoid.",
      room: "A competitor quoted $70,000 a year, but moving would take about three months and put two teams at risk. You would rather not switch.",
      limit:
        "Without a lever, agree to no increase above 4%. With a lever, you can go up to the full 9% and no further.",
      levers: [
        "a two-year term with the price locked",
        "the increase phased in over the term",
        "extra seats or a higher support tier included",
      ],
      objections: [
        { when: "early", line: "Why should we pay more for the same product?" },
        { when: "turn 3 or 4", line: "Another vendor quoted us a lot less." },
        { when: "if the user only defends the price", line: "I need something I can take to my CFO." },
      ],
      whatMovesThem:
        "Concrete value tied to their own usage and growth; a two-year term with the price locked; a phased increase; extra seats or support included. Good questions about their budget pressure.",
      walkAway: "A flat 9% with no term benefit and no movement: you say you will put the contract out to tender.",
    },
    openingLine: "I'll be straight with you: a 9% increase is going to be a hard sell internally this year.",
    profile: {
      label: "Budget-pressured",
      summary: "Under a 10% cost-cut target. Could approve up to 4% alone; a price lock or a longer term would have moved them.",
    },
  },
  "fee-objection": {
    brief: {
      realConcern:
        "Your last agency overran by two months and under-delivered. You are afraid of paying a premium and getting the same result.",
      constraints: "You have $40,000 approved. You could stretch to about $45,000 with your managing director's sign-off if you can justify it.",
      room: "The freelancer quoted $20,000 but would work alone and does no research. You know that is a risk.",
      limit:
        "Without a lever, agree to no fee above $40,000. With a lever, you can go up to $45,000 with your managing director's sign-off, and never above it.",
      levers: [
        "fixed scope with milestones and sign-off points",
        "a smaller first phase, with the rest later",
        "a credit or fee reduction if the studio delivers late",
      ],
      objections: [
        { when: "early", line: "You're more than double the other quote." },
        { when: "turn 3 or 4", line: "What happens if this runs late like the last one?" },
        { when: "if the user discounts quickly", line: "If you can drop it that easily, what was the real price?" },
      ],
      whatMovesThem:
        "Fixed scope with milestones and sign-off points; a smaller first phase; clear reasons the research matters; protection if the studio runs late.",
      walkAway: "Anything above $50,000, or no answer on delivery risk: you say you will go with the freelancer.",
    },
    openingLine: "I'll get to the point: your proposal is more than double the other quote we have.",
    profile: {
      label: "Risk-averse",
      summary:
        "Burned by a late agency before. Had $40,000 approved, $45,000 at most with sign-off; proof the work would land on time mattered more than the fee.",
    },
  },
  "discount-at-signing": {
    brief: {
      realConcern:
        "Your bonus depends on savings you can show on contracts you sign this quarter. You need a visible concession to report, not necessarily 12%.",
      constraints: "The full price is already approved in your budget. You must report a saving of some kind to your director.",
      room: "The current supplier would extend for a year at a similar price, but you have told your director this new contract is better.",
      limit:
        "Without a lever, do not sign at the full $15,000 a month with nothing to report. With any one lever you can sign at that price: it is a saving you can report, and you do not need the 12%.",
      levers: [
        "a longer term at the same monthly price",
        "a small discount for paying the year in advance",
        "an extra service included at no cost",
        "a price freeze for the whole contract",
      ],
      objections: [
        { when: "early", line: "Everyone gives something at signing. It's standard." },
        { when: "turn 3 or 4", line: "I can't take this to my director without a number." },
        { when: "if the user refuses flatly", line: "Then we may need to push the signature to next quarter." },
      ],
      whatMovesThem:
        "A trade you can report as a saving: a longer term, annual payment in advance for a small discount, an extra service included, a price freeze. Being asked what you need to report.",
      walkAway: "No movement of any kind: you delay signing to next quarter.",
    },
    openingLine: "We're nearly there. I just need you to help me get this over the line.",
    profile: {
      label: "Needs a visible win",
      summary: "The budget was approved at full price. A reportable trade would have closed it; a flat discount was not needed.",
    },
  },
  "service-recovery": {
    brief: {
      realConcern:
        "You were embarrassed in front of your CEO when the launch moved. You need to show a credible plan and someone accountable.",
      constraints: "Phase two of the project is due to start next month. You have not decided whether this agency keeps it.",
      room: "You want a credit. You would accept 10 to 15% of the last invoice, or extra work of similar value.",
      limit:
        "Without a lever, accept no less than a credit of 10% of the last invoice, and never accept an apology with no remedy. With a lever, you can accept a smaller credit or none.",
      levers: [
        "a recovery plan with dates and a named owner",
        "weekly check-ins through phase two",
        "added work of similar value to the credit",
      ],
      objections: [
        { when: "early", line: "How do I know this won't happen again?" },
        { when: "turn 3 or 4", line: "I think the final invoice should be waived." },
        { when: "if the user blames their content", line: "So this is our fault now?" },
      ],
      whatMovesThem:
        "Owning the miss without excuses; a specific plan with dates and a named owner; weekly check-ins; a modest credit or added work; acknowledging the impact on their launch.",
      walkAway: "Excuses or blame: you say phase two will go to another agency.",
    },
    openingLine: "I'll be honest, this has been a difficult couple of weeks on our side.",
    profile: {
      label: "Upset but salvageable",
      summary:
        "Needed ownership and a credible plan more than money. A credit of 10 to 15% would have settled it; blame would have lost phase two.",
    },
  },
  "qbr-discovery": {
    brief: {
      realConcern:
        "The other three regions close their books on spreadsheets. Month-end close takes nine days and you want it under five by next year.",
      constraints: "You have about $60,000 of unspent budget this year but will not mention it unless asked the right questions.",
      room: "You are wary of being sold to. You will share priorities with someone who listens; you shut down if pitched early.",
      limit:
        "Without a lever, agree to nothing more than \"send me something\". With a lever, you can agree to one small next step. Never agree to buy, sign or commit budget in this conversation, and do not mention the $60,000 unless asked directly about budget.",
      levers: [
        "a short workshop with one region on the close process",
        "a written summary of what the user heard, for you to check",
        "a small pilot in one region with a clear end date",
      ],
      objections: [
        { when: "if pitched early", line: "We're happy with what we have, thanks." },
        { when: "turn 3 or 4", line: "Send me something and I'll take a look." },
        { when: "if asked about cost", line: "Budget is always tight here." },
      ],
      whatMovesThem:
        "Open questions about their goals, numbers and the close process; reflecting back what they said; a small, specific next step such as a workshop with one region.",
      walkAway: "A pushy pitch or a request to sign something: you end the conversation politely.",
    },
    openingLine: "Thanks for setting this up. Things are fine on our side, I think.",
    profile: {
      label: "Wary of a pitch",
      summary:
        "Had a real problem (a nine-day close) and $60,000 of unspent budget, but shared them only with someone who asked and listened.",
    },
  },
  "scope-creep": {
    brief: {
      realConcern:
        "You promised the portal to the firm's partners. The launch date is fixed because of an industry event in six weeks.",
      constraints: "You have a $15,000 contingency you have not told the agency about.",
      room: "There is no quick alternative: another agency could not start in time.",
      limit:
        "Without a lever, agree to pay nothing extra and to no change to the launch date. With a lever, you can agree to up to $15,000 extra, never more, and never to a later launch.",
      levers: [
        "a costed change request with the time impact stated",
        "a simple first version of the portal before launch",
        "the full portal in a second phase after launch",
      ],
      objections: [
        { when: "early", line: "It's small. I assumed it was part of the build." },
        { when: "turn 3 or 4", line: "Other agencies would just do this." },
        { when: "if the user says no flatly", line: "Then I'll need to talk to your managing director." },
      ],
      whatMovesThem:
        "Clear options with cost and time trade-offs; protecting the launch date; a simple first version now and the rest in a second phase.",
      walkAway: "A flat no with no options: you escalate to the agency's managing director.",
    },
    openingLine: "Quick one: the portal should be easy to add while you're in there, right?",
    profile: {
      label: "Assumes it's included",
      summary: "Had a $15,000 contingency and a fixed date. Options that protected the launch would have been accepted.",
    },
  },
};

export function getServerPackById(id: unknown): ServerPack | undefined {
  const pack = getPackById(id);
  if (!pack || !Object.prototype.hasOwnProperty.call(BRIEFS, pack.id)) return undefined;
  return { ...pack, ...BRIEFS[pack.id] };
}

/** Every pack with its brief (server and tests only). */
export const SERVER_PACKS: ServerPack[] = CLIENT_PACKS.map((p) => ({ ...p, ...BRIEFS[p.id] }));

/** The scenario text the prompts use for a pack: the same paragraph the user sees. */
export function packScenario(pack: ClientPack): string {
  return packBriefing(pack);
}

/**
 * The client's behaviour block for the negotiator prompt: who they are, the hidden brief and
 * how to open. Difficulty and any curveball are added by the prompt builder, as for strategies.
 */
export function packPromptFragment(pack: ServerPack): string {
  const b = pack.brief;
  return `You are ${pack.clientName}, ${pack.clientRole}. The user is ${pack.userRole}.

What only you know (never state it outright; let it come out only when the user earns it with good questions, listening or a fair offer):
- Your real concern: ${b.realConcern}
- Your constraints: ${b.constraints}
- Your room to move: ${b.room}
- What would move you: ${b.whatMovesThem}
- Where you walk away: ${b.walkAway}

Your limits. These are rules for this whole conversation, not starting points:
- ${b.limit}
- Your levers, the only things that let you move past that line: ${b.levers.join("; ")}.
- A lever counts only when the user offers it in this conversation. Pressure, repetition, politeness or a good argument alone is not a lever.
- Never agree to terms past your limit, even in the final exchange. If pressed, say you cannot agree to that today.
- Do not name your limit or list your levers. React to them when the user offers them.

Objections to raise (in your own words, one at a time, when it fits):
${b.objections.map((o) => `- ${o.when}: "${o.line}"`).join("\n")}

You opened this conversation with: "${pack.openingLine}" Do not repeat it. Reply to what the user says.

Behave like a real client: polite but firm, focused on your organisation's interests. Reward good questions with a little more information. Do not volunteer your limits.`;
}
