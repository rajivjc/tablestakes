/**
 * Server-only: the drill grading request, shared by the route and the offline drill eval
 * (tests/eval/drill.eval.ts) so both send exactly the same body. Never import from client
 * components.
 *
 * Client drills are graded against the one rubric competency their type maps to, at temperature
 * 0 like the debrief judge, with the user's reply fenced in the user message. Personal drills keep
 * their original prompt (the reply inside it, pinned by SHA-256 in tests/drillPrompt.test.ts) at
 * temperature 0.3.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import { buildClientDrillPrompt, clientDrillUserMessage, getDrillSystemPrompt } from "@/lib/prompts";
import { DRILL_TYPES } from "@/lib/drillScenarios";
import { MAX_TOKENS, MODEL_ID } from "@/lib/server/model";
import type { ServerDrillScenario } from "@/lib/server/drillGrading";

/** Client drills' sampling temperature: 0, so the same reply gets the same grade. */
export const CLIENT_DRILL_TEMPERATURE = 0;
/** Personal drills' original temperature. */
export const PERSONAL_DRILL_TEMPERATURE = 0.3;

/** The grading request body for one reply to a drill (already validated). */
export function drillRequestBody(scenario: ServerDrillScenario, userResponse: string) {
  const competency = scenario.mode === "client" ? scenario.competency : undefined;
  const system = competency
    ? buildClientDrillPrompt(
        competency,
        DRILL_TYPES.find((d) => d.type === scenario.type)?.moment ?? scenario.type,
        scenario.context,
        scenario.opponentStatement,
        scenario.gradingFocus,
        scenario.batna
      )
    : getDrillSystemPrompt(
        scenario.type,
        scenario.context,
        scenario.opponentStatement,
        userResponse,
        scenario.gradingFocus,
        scenario.batna
      );
  return {
    model: MODEL_ID,
    max_tokens: MAX_TOKENS.drill,
    temperature: competency ? CLIENT_DRILL_TEMPERATURE : PERSONAL_DRILL_TEMPERATURE,
    system,
    messages: [
      {
        role: "user" as const,
        content: competency ? clientDrillUserMessage(userResponse) : "Grade this drill response. Return only the JSON object.",
      },
    ],
  };
}
