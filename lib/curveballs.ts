/**
 * Curveballs: ids and labels only. Safe to import from client code.
 * The prompt instructions live in lib/server/curveballs.ts.
 */
export interface Curveball {
  id: string;
  label: string;
}

export const CURVEBALLS: Curveball[] = [
  {
    id: "budget-cut",
    label: "Budget Cut",
  },
  {
    id: "competing-offer",
    label: "Competing Offer",
  },
  {
    id: "deadline-change",
    label: "Deadline Moved Up",
  },
  {
    id: "scope-change",
    label: "Scope Change",
  },
  {
    id: "stakeholder-objection",
    label: "Stakeholder Objection",
  },
  {
    id: "market-shift",
    label: "Market Shift",
  },
];

/**
 * Select a random curveball.
 */
export function getRandomCurveball(): Curveball {
  return CURVEBALLS[Math.floor(Math.random() * CURVEBALLS.length)];
}

/**
 * Randomly pick turn 3 or 4 for the curveball.
 */
export function getCurveballTurn(): number {
  return Math.random() < 0.5 ? 3 : 4;
}
