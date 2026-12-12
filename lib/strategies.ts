/**
 * Opponent strategies: ids, labels and display text only. Safe to import from client code.
 * The behavioural prompt fragments live in lib/server/strategies.ts.
 */
export interface Strategy {
  id: string;
  label: string;
  description: string;
}

export const STRATEGIES: Strategy[] = [
  {
    id: "hardball",
    label: "Hardball",
    description: "Extreme opening positions, slow concessions, pressure tactics",
  },
  {
    id: "collaborative",
    label: "Collaborative",
    description: "Seeks win-win outcomes, but has a hidden floor they won't cross",
  },
  {
    id: "evasive",
    label: "Evasive",
    description: "Deflects, changes subject, avoids committing to specifics",
  },
  {
    id: "emotional",
    label: "Emotional",
    description: "Uses guilt, loyalty, and relationship pressure",
  },
];

export function getRandomStrategy(): Strategy {
  const index = Math.floor(Math.random() * STRATEGIES.length);
  return STRATEGIES[index];
}

export function getStrategyById(id: string): Strategy | undefined {
  return STRATEGIES.find((s) => s.id === id);
}
