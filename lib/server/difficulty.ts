/**
 * Server-only: difficulty prompt modifiers. Never import from client components.
 */
// Build error if a client component imports this module (Next aliases "server-only" itself).
import "server-only";
import { getDifficultyById, type DifficultyConfig } from "@/lib/difficulty";

export interface ServerDifficultyConfig extends DifficultyConfig {
  promptModifier: string;
}

const DIFFICULTY_PROMPTS: Record<string, string> = {
  easy:
    "You are open to compromise. If the user makes a reasonable proposal backed by logic, you're willing to meet them partway. You make small concessions to keep the conversation moving. You don't withhold information — if asked directly, you answer honestly.",
  medium: "",
  hard:
    "You are a tough negotiator. You resist concessions aggressively — never give ground without extracting something of equal or greater value. Deflect direct questions about your constraints or bottom line. Create time pressure: mention deadlines, competing offers, or expiring windows. If the user's argument is weak, exploit it. If their argument is strong, acknowledge it minimally and pivot to a different concern. You are not hostile — you are strategically difficult.",
};

export function getServerDifficultyById(id: unknown): ServerDifficultyConfig | undefined {
  if (typeof id !== "string") return undefined;
  const difficulty = getDifficultyById(id);
  if (!difficulty || !Object.prototype.hasOwnProperty.call(DIFFICULTY_PROMPTS, id)) return undefined;
  return { ...difficulty, promptModifier: DIFFICULTY_PROMPTS[id] };
}
