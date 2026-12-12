/**
 * Server-only: drill grading criteria. Never import from client components.
 *
 * Personal drills (the original 16) are graded on these three questions alone. Client drills
 * are graded against the one rubric competency their type maps to (lib/rubric.ts
 * DRILL_COMPETENCY), with these questions as the situation-specific checks.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import { DRILL_SCENARIOS, type DrillScenario } from "@/lib/drillScenarios";
import { DRILL_COMPETENCY, type CompetencyId } from "@/lib/rubric";

export interface ServerDrillScenario extends DrillScenario {
  gradingFocus: string[];
  /** Client drills only: the rubric competency the reply is graded against. */
  competency?: CompetencyId;
}

const DRILL_GRADING: Record<string, string[]> = {
  "anchoring-1": [
    "Did they anchor with a specific number or range?",
    "Is the anchor confident and justified with reasoning?",
    "Did they anchor first rather than deferring?",
  ],
  "anchoring-2": [
    "Did they anchor with a specific number or range?",
    "Is the anchor justified with scope or value reasoning?",
    "Did they anchor first rather than asking for the client's budget?",
  ],
  "anchoring-3": [
    "Did they anchor with a specific number?",
    "Is the anchor backed by market data or vehicle condition?",
    "Did they set the frame confidently without hedging?",
  ],
  "anchoring-4": [
    "Did they anchor with a specific price point?",
    "Did they justify the anchor with competitive alternatives or volume?",
    "Did they frame the anchor as reasonable rather than aggressive?",
  ],
  "countering-1": [
    "Did they hold firm and not accept the offer?",
    "Did they provide a counter-rationale using data or value?",
    "Did they offer creative alternatives (signing bonus, review timeline)?",
  ],
  "countering-2": [
    "Did they hold firm on pricing or adjust scope proportionally?",
    "Did they explain the value of what's being cut?",
    "Did they offer alternatives rather than simply refusing?",
  ],
  "countering-3": [
    "Did they push back on the stated 'non-negotiable' position?",
    "Did they use market data or alternatives as leverage?",
    "Did they remain professional while standing firm?",
  ],
  "countering-4": [
    "Did they challenge the blanket increase rather than accepting it?",
    "Did they leverage their customer history or volume?",
    "Did they propose a creative middle ground?",
  ],
  "walking-away-1": [
    "Did they recognize the offer is below their BATNA?",
    "Did they clearly walk away or credibly threaten to?",
    "Was the exit professional and clear in reasoning?",
  ],
  "walking-away-2": [
    "Did they recognize the deal terms are worse than their alternatives?",
    "Did they walk away rather than caving to the pressure?",
    "Was the reasoning clear and professional?",
  ],
  "walking-away-3": [
    "Did they identify the unfavorable terms?",
    "Did they walk away or firmly decline the terms as presented?",
    "Was the exit professional and did they explain their reasoning?",
  ],
  "walking-away-4": [
    "Did they recognize the terms are far below their BATNA?",
    "Did they actually walk away or threaten to credibly?",
    "Did they clearly articulate why the deal doesn't work?",
  ],
  "reframing-1": [
    "Did they shift the conversation away from price alone?",
    "How many new value dimensions did they introduce?",
    "Were the reframing points relevant and persuasive?",
  ],
  "reframing-2": [
    "Did they move the conversation beyond base salary?",
    "How many alternative value dimensions did they introduce?",
    "Were the proposed alternatives realistic and relevant?",
  ],
  "reframing-3": [
    "Did they shift from per-seat cost to total value of the deal?",
    "Did they introduce dimensions like implementation, support, or terms?",
    "Were the new dimensions relevant to their actual concerns?",
  ],
  "reframing-4": [
    "Did they redirect the conversation to non-rent terms?",
    "How many new dimensions did they raise (lease term, build-out, signage, etc.)?",
    "Were the reframing points persuasive and well-connected to their needs?",
  ],

  // ── Client drills ──
  "client-discovery-1": [
    "Did they ask about the client's situation before describing a service or a price?",
    "Is at least one question open (what, how, tell me) rather than yes or no?",
    "Did a question go after the impact of the outages, not only the setup?",
  ],
  "client-discovery-2": [
    "Did they ask about the new site (size, timing, needs) before offering to quote?",
    "Is at least one question open rather than yes or no?",
    "Did they explore what \"not sure yet\" means: the client's concern or how they will decide?",
  ],
  "client-discovery-3": [
    "Did they ask what has changed before pitching the renewal?",
    "Is at least one question open rather than yes or no?",
    "Did they hold back discounts and feature pitches until they understood the drop in use?",
  ],
  "client-listening-1": [
    "Did they say back what happened to the client (300 guests, nothing to hand out, the CEO) before anything else?",
    "Did they name the client's feeling or position plainly, without excuses?",
    "Did they respond (apology, what happens now) only after acknowledging it?",
  ],
  "client-listening-2": [
    "Did they reflect both parts: the client cannot see the value, and the board is asking?",
    "Did they name the worry underneath (having to justify the spend) in plain words?",
    "Did they acknowledge before defending the invoice or listing work done?",
  ],
  "client-listening-3": [
    "Did they reflect both reasons (members asking, a competitor's launch) before replying?",
    "Did they acknowledge the pressure the client feels about going live?",
    "Did they avoid a flat yes or no on the feature before showing they heard?",
  ],
  "client-reframing-1": [
    "Did they tie the price to outcomes the client named (manager hours on rotas, overtime) rather than to features?",
    "Did they make the value concrete, for example rough hours or money saved?",
    "Did they avoid cutting the price straight away?",
  ],
  "client-reframing-2": [
    "Did they link the rise to results this client has had (ticket time, no downtime)?",
    "Did they compare against something objective rather than only arguing about inflation?",
    "Did they keep the number rather than dropping it at the first push?",
  ],
  "client-reframing-3": [
    "Did they move from the discount to what the programme is meant to change (time for new reps to reach target)?",
    "Did they tie the price to that outcome rather than to features or \"it's fair\"?",
    "Did they hold the price, or tie any change to scope rather than giving a straight cut?",
  ],
  "client-countering-1": [
    "Did they clarify the objection (the budget, what \"make it work\" means) before answering?",
    "Did they answer the concern underneath rather than restating the price or caving?",
    "Did they check whether their answer resolves the concern?",
  ],
  "client-countering-2": [
    "Did they ask what the other bid includes, or what matters most, before answering?",
    "Did they hold the value or trade scope, rather than matching the price outright?",
    "Did they check whether their answer resolves the concern?",
  ],
  "client-countering-3": [
    "Did they own the two late jobs rather than explain them away?",
    "Did they answer the root concern (reliability) with a concrete change?",
    "Did they check whether that change answers the concern?",
  ],
  "client-anchoring-1": [
    "Did they give a specific number or narrow range?",
    "Did they tie the figure to scope or to what similar projects cost?",
    "Did they state it without hedging or asking for the client's budget first?",
  ],
  "client-anchoring-2": [
    "Did they state the new price plainly?",
    "Did they give the reason for the rise?",
    "Did they avoid apologising for it or offering a discount nobody asked for?",
  ],
  "client-anchoring-3": [
    "Did they put a specific price or time on the change?",
    "Did they justify it with the work involved?",
    "Did they avoid giving it away or hedging?",
  ],
  "client-walking-away-1": [
    "Did they decline $36,000 for all twelve videos?",
    "Did they keep the door open with an alternative (fewer videos for that budget, or the full series at their price)?",
    "Was the no calm and professional, with a reason?",
  ],
  "client-walking-away-2": [
    "Did they decline unlimited revisions and the venue risk clearly?",
    "Did they offer workable terms instead?",
    "Was the reasoning grounded and polite, without empty threats?",
  ],
  "client-walking-away-3": [
    "Did they decline the 25% cut and 90-day terms as offered?",
    "Did they use their limit or alternative credibly, without bluffing?",
    "Did they leave a door open by saying what they could do?",
  ],
  "client-closing-1": [
    "Did they propose a specific next step instead of accepting \"stay in touch\"?",
    "Did they say who does what?",
    "Did they put a date or time on it?",
  ],
  "client-closing-2": [
    "Did they name a concrete follow-up rather than \"see how it goes\"?",
    "Did they give it an owner and a date?",
    "Did they confirm what the client will see change?",
  ],
  "client-closing-3": [
    "Did they find out what finance needs, or offer what would help?",
    "Did they agree a specific next action with an owner and a date?",
    "Did they check when the decision will be made?",
  ],
};

export function getServerDrillScenarioById(id: unknown): ServerDrillScenario | undefined {
  if (typeof id !== "string") return undefined;
  const scenario = DRILL_SCENARIOS.find((s) => s.id === id);
  if (!scenario || !Object.prototype.hasOwnProperty.call(DRILL_GRADING, id)) return undefined;
  return {
    ...scenario,
    gradingFocus: DRILL_GRADING[id],
    ...(scenario.mode === "client" ? { competency: DRILL_COMPETENCY[scenario.type] } : {}),
  };
}
