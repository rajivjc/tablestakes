/**
 * Server-only: drill grading criteria. Never import from client components.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import { DRILL_SCENARIOS, type DrillScenario } from "@/lib/drillScenarios";

export interface ServerDrillScenario extends DrillScenario {
  gradingFocus: string[];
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
};

export function getServerDrillScenarioById(id: unknown): ServerDrillScenario | undefined {
  if (typeof id !== "string") return undefined;
  const scenario = DRILL_SCENARIOS.find((s) => s.id === id);
  if (!scenario || !Object.prototype.hasOwnProperty.call(DRILL_GRADING, id)) return undefined;
  return { ...scenario, gradingFocus: DRILL_GRADING[id] };
}
