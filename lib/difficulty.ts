/**
 * Difficulty tiers: ids, labels and display text only. Safe to import from client code.
 * The prompt modifiers live in lib/server/difficulty.ts.
 */
export type Difficulty = "easy" | "medium" | "hard";

export interface DifficultyConfig {
  id: Difficulty;
  label: string;
  description: string;
}

export const DIFFICULTIES: DifficultyConfig[] = [
  {
    id: "easy",
    label: "Easy",
    description: "Opponent is willing to compromise.",
  },
  {
    id: "medium",
    label: "Medium",
    description: "Balanced — the opponent plays their strategy straight.",
  },
  {
    id: "hard",
    label: "Hard",
    description: "Opponent is aggressive and resistant.",
  },
];

export function getDifficultyById(id: string): DifficultyConfig | undefined {
  return DIFFICULTIES.find((d) => d.id === id);
}
