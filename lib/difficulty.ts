/**
 * Difficulty tiers: ids, labels and display text only. Safe to import from client code.
 * The prompt modifiers live in lib/server/difficulty.ts.
 */
export type Difficulty = "easy" | "medium" | "hard";

export interface DifficultyConfig {
  id: Difficulty;
  label: string;
  /** Personal mode wording. */
  description: string;
  /** Client conversations wording. */
  clientDescription: string;
}

export const DIFFICULTIES: DifficultyConfig[] = [
  {
    id: "easy",
    label: "Easy",
    description: "Opponent is willing to compromise.",
    clientDescription: "The client is open to a reasonable proposal.",
  },
  {
    id: "medium",
    label: "Medium",
    description: "Balanced — the opponent plays their strategy straight.",
    clientDescription: "The client holds their position, as briefed.",
  },
  {
    id: "hard",
    label: "Hard",
    description: "Opponent is aggressive and resistant.",
    clientDescription: "The client is demanding and slow to move.",
  },
];

export function getDifficultyById(id: string): DifficultyConfig | undefined {
  return DIFFICULTIES.find((d) => d.id === id);
}
