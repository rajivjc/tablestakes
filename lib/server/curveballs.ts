/**
 * Server-only: curveball prompt instructions. Never import from client components.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import { CURVEBALLS, type Curveball } from "@/lib/curveballs";

export interface ServerCurveball extends Curveball {
  promptInstruction: string;
}

const CURVEBALL_PROMPTS: Record<string, string> = {
  "budget-cut":
    "CURVEBALL: In this response, naturally reveal that your budget has just been cut by 20%. This is new information — you just found out. Work it into your response as a real constraint, not an excuse. This changes what you can offer.",
  "competing-offer":
    "CURVEBALL: In this response, naturally mention that you've received a competing offer from another party that's quite attractive. Don't bluff — this is real. Use it as leverage but don't be heavy-handed about it.",
  "deadline-change":
    "CURVEBALL: In this response, naturally reveal that the timeline has been accelerated — a decision is now needed by end of week instead of end of month. This creates genuine urgency. Express this as a real constraint.",
  "scope-change":
    "CURVEBALL: In this response, naturally introduce a change in scope or requirements. Something new has come up — additional deliverables, expanded responsibilities, or changed specifications. Present this matter-of-factly as something that just emerged.",
  "stakeholder-objection":
    "CURVEBALL: In this response, naturally reveal that a key decision-maker (your boss, the board, a partner) has raised concerns about the current direction of this negotiation. You now have less flexibility than before. Present this as a real internal constraint you're navigating.",
  "market-shift":
    "CURVEBALL: In this response, naturally reference a recent market change that affects this negotiation — new data, a competitor's move, an industry shift, or economic news. This changes the context for both parties. Present it as something that just came to your attention.",
};

export function getServerCurveballById(id: unknown): ServerCurveball | undefined {
  if (typeof id !== "string") return undefined;
  const curveball = CURVEBALLS.find((c) => c.id === id);
  if (!curveball || !Object.prototype.hasOwnProperty.call(CURVEBALL_PROMPTS, id)) return undefined;
  return { ...curveball, promptInstruction: CURVEBALL_PROMPTS[id] };
}

/** All curveballs with their instructions (server and tests only). */
export const SERVER_CURVEBALLS: ServerCurveball[] = CURVEBALLS.map((c) => ({
  ...c,
  promptInstruction: CURVEBALL_PROMPTS[c.id],
}));
