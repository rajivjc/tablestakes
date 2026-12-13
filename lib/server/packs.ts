/**
 * Server-only: each client pack's hidden brief. Never import from client components.
 *
 * The brief is what the AI client knows and the user does not: the real concern behind the
 * stated one, constraints, budget or alternative, which objections to raise and when, what
 * would move them, and where they would walk away. Each pack has three fixed opening lines: the
 * "open" request picks one at random, seals its index in the session token and returns it,
 * MAC'd, as the client's first message before the user says anything. The profile is revealed
 * only in the debrief response.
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

/** How many opening lines every pack has. A session token seals an index below this. */
export const OPENINGS_PER_PACK = 3;

/** A pack's opening lines. The first is the one every pack had before there were three. */
export type OpeningLines = readonly [string, string, string];

export interface ServerPack extends ClientPack {
  brief: HiddenBrief;
  /**
   * The client's possible first messages, each sent as is when the conversation opens (no model
   * call). The server picks one per session and seals its index (`openingIndex`).
   */
  openingLines: OpeningLines;
  profile: ClientProfile;
}

const BRIEFS: Record<string, { brief: HiddenBrief; openingLines: OpeningLines; profile: ClientProfile }> = {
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
    openingLines: [
      "I'll be straight with you: a 9% increase is going to be a hard sell internally this year.",
      "I wanted to talk about the renewal before it lands on my desk. Nine percent is a lot to explain this year.",
      "Thanks for making time. I've seen the renewal quote, and I have to say the 9% caught us off guard.",
    ],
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
    openingLines: [
      "I'll get to the point: your proposal is more than double the other quote we have.",
      "We liked the proposal, honestly. But I'm looking at $48,000 next to a $20,000 quote, and I can't explain the gap.",
      "I need help understanding your fee. The other quote we have is less than half of yours.",
    ],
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
    openingLines: [
      "We're nearly there. I just need you to help me get this over the line.",
      "The contract looks good and I'm ready to sign. There's just one thing: we'd need 12% off to make it work.",
      "Everything's agreed on our side. Before I put my name to it, I'm going to need 12% off.",
    ],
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
    openingLines: [
      "I'll be honest, this has been a difficult couple of weeks on our side.",
      "I'll be direct: two weeks late, and our launch campaign had to move with it. I need to understand what happened.",
      "Thanks for getting on a call. I'm not going to pretend I'm happy about how this delivery went.",
    ],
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
    openingLines: [
      "Thanks for setting this up. Things are fine on our side, I think.",
      "Good to see you. I don't have much to report, honestly. The northern team seems happy enough.",
      "Thanks for the time. I'm not sure there's much to cover this quarter, but go ahead.",
    ],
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
    openingLines: [
      "Quick one: the portal should be easy to add while you're in there, right?",
      "While I have you: the partners would love a client portal on the new site. That's a small add, isn't it?",
      "Small request before the next sprint: we'd like a simple client portal added. Can your team just fit that in?",
    ],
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

/** True for an index that names one of a pack's opening lines. */
export function isOpeningIndex(index: unknown): index is number {
  return typeof index === "number" && Number.isInteger(index) && index >= 0 && index < OPENINGS_PER_PACK;
}

/** The opening line at `index`, or undefined when the index names none. */
export function packOpeningLine(pack: ServerPack, index: number): string | undefined {
  return isOpeningIndex(index) ? pack.openingLines[index] : undefined;
}

/**
 * The client's behaviour block for the negotiator prompt: who they are, the hidden brief and
 * the exact line it opened with (the session's sealed `openingIndex`). Difficulty and any
 * curveball are added by the prompt builder, as for strategies.
 */
export function packPromptFragment(pack: ServerPack, openingIndex: number): string {
  const b = pack.brief;
  const opening = packOpeningLine(pack, openingIndex);
  if (opening === undefined) throw new Error(`No opening line ${openingIndex} for pack ${pack.id}`);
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

You opened this conversation with: "${opening}" Do not repeat it. Reply to what the user says.

Behave like a real client: polite but firm, focused on your organisation's interests. Reward good questions with a little more information. Do not volunteer your limits.`;
}
