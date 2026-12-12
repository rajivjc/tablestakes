import { replayComparison, type LevelEntry } from "@/lib/replay";
import { STRATEGIES } from "@/lib/strategies";

interface ReplayComparisonProps {
  /** The turn replayed from. */
  fromTurn: number;
  /** What the player said at that turn before, and in the replay. */
  beforeLine: string;
  replayLine: string;
  /** Levels of the review replayed from, and of the replay's review. */
  beforeLevels: readonly LevelEntry[];
  afterLevels: readonly { id: string; level: number }[];
}

/**
 * The top of a replay's review: the line at the replayed turn before and now, and the
 * competencies whose level changed (at most three, neutral wording). A replay is practice:
 * it is saved under the original and left out of the averages.
 */
export default function ReplayComparison({ fromTurn, beforeLine, replayLine, beforeLevels, afterLevels }: ReplayComparisonProps) {
  const changes = replayComparison(beforeLevels, afterLevels);
  return (
    <section data-testid="replay-comparison" aria-labelledby="replay-comparison-heading" className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="replay-comparison-heading" className="text-xs font-mono text-muted tracking-wider uppercase">
          Replay from turn {fromTurn}
        </h2>
        <span className="text-[10px] font-mono text-muted">Practice. Not averaged.</span>
      </div>
      <div className="bg-surface-raised border border-subtle rounded-lg px-3 py-2.5 grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1.5 text-sm">
        <span className="text-[10px] font-mono text-muted uppercase tracking-wider pt-0.5">Before</span>
        <p data-testid="replay-before-line" className="text-gray-400 break-words min-w-0">{beforeLine}</p>
        <span className="text-[10px] font-mono text-accent uppercase tracking-wider pt-0.5">Replay</span>
        <p data-testid="replay-after-line" className="text-gray-100 break-words min-w-0">{replayLine}</p>
      </div>
      {changes.length > 0 ? (
        <ul data-testid="replay-changes" className="space-y-1">
          {changes.map((c) => (
            <li key={c.id} data-testid="replay-change" className="text-sm text-gray-300">
              {c.text}
            </li>
          ))}
        </ul>
      ) : (
        <p data-testid="replay-no-change" className="text-sm text-gray-400">
          No competency level changed.
        </p>
      )}
      <p className="text-xs text-muted">Levels are for the whole replayed conversation, not this line alone.</p>
    </section>
  );
}

/**
 * The top of a replay's conversation: which turn it restarts from, and (Personal) the strategy
 * already revealed in the review it came from.
 */
export function ReplayBanner({ fromTurn, strategyId }: { fromTurn: number; strategyId: string | null }) {
  return (
    <div data-testid="replay-banner" className="mb-4 bg-surface-raised border border-accent/30 rounded-lg px-3 py-2.5 space-y-1">
      <p className="text-[11px] font-mono text-accent tracking-wider uppercase">Replay from turn {fromTurn}</p>
      <p className="text-xs text-gray-300">
        Earlier turns stay as you played them. Practice only: not counted in your averages.
      </p>
      {strategyId && (
        <p data-testid="replay-strategy" className="text-xs text-gray-300">
          They are playing{" "}
          <span className="text-accent">{STRATEGIES.find((st) => st.id === strategyId)?.label ?? strategyId}</span>.
        </p>
      )}
    </div>
  );
}
