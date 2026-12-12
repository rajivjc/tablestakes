/**
 * Counterpart strategies (Personal mode, and custom client scenarios): ids, labels and display text only. Safe to import from client code.
 * The behavioural prompt fragments live in lib/server/strategies.ts.
 */
export interface Strategy {
  id: string;
  label: string;
  description: string;
  /**
   * Client conversations mode: how the same behaviour is named when it is revealed as the
   * client's profile after a custom-scenario review (no game wording).
   */
  clientLabel: string;
  clientDescription: string;
}

export const STRATEGIES: Strategy[] = [
  {
    id: "hardball",
    label: "Hardball",
    description: "Extreme opening positions, slow concessions, pressure tactics",
    clientLabel: "Hard-line",
    clientDescription: "Opened far out, conceded slowly and applied time pressure.",
  },
  {
    id: "collaborative",
    label: "Collaborative",
    description: "Seeks win-win outcomes, but has a hidden floor they won't cross",
    clientLabel: "Problem-solver",
    clientDescription: "Looked for a fit that worked for both sides, with a firm limit underneath.",
  },
  {
    id: "evasive",
    label: "Evasive",
    description: "Deflects, changes subject, avoids committing to specifics",
    clientLabel: "Non-committal",
    clientDescription: "Deflected, changed the subject and avoided committing to specifics.",
  },
  {
    id: "emotional",
    label: "Emotional",
    description: "Uses guilt, loyalty, and relationship pressure",
    clientLabel: "Relationship-led",
    clientDescription: "Leaned on loyalty, history and disappointment to move you.",
  },
];

export function getStrategyById(id: string): Strategy | undefined {
  return STRATEGIES.find((s) => s.id === id);
}
