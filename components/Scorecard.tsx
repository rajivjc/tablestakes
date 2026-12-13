"use client";

import ScoreDial from "@/components/ScoreDial";
import {
  COMPETENCIES,
  LEVEL_LABELS,
  NOT_ENOUGH_EVIDENCE,
  competencyInfo,
  coverageLabel,
  type CompetencyLevel,
} from "@/lib/rubric";
import type { ClientLanguageFlag, CompetencyRating, Rewrite, Scorecard } from "@/lib/scorecard";

/**
 * The evidence scorecard's parts. The live review composes them itself, headline first (the
 * overall, what to change next time and one rewrite; components/ReviewHeadline.tsx), then the
 * competency strip, the other rewrites and the language flags. History's scorecard view keeps
 * the strip first and the overall last. Every quote shown here was checked against the player's
 * own message for that turn (lib/scorecard.ts).
 */

export const PRACTICE_FEEDBACK_LINE = "Practice feedback, not a performance rating.";

const LEVEL_TEXT: Record<CompetencyLevel, string> = {
  0: "text-muted",
  1: "text-red-400",
  2: "text-accent",
  3: "text-emerald-400",
};

const LEVEL_FILL: Record<CompetencyLevel, string> = {
  0: "bg-subtle",
  1: "bg-red-400",
  2: "bg-accent",
  3: "bg-emerald-400",
};

interface TurnLinkProps {
  turn: number;
  onJump?: (turn: number) => void;
}

/** "Turn N": a 44px button that opens that turn when the page can, plain text otherwise. */
function TurnLink({ turn, onJump }: TurnLinkProps) {
  if (!onJump) {
    return <span className="text-[10px] font-mono text-muted shrink-0">Turn {turn}</span>;
  }
  return (
    <button
      type="button"
      onClick={() => onJump(turn)}
      aria-label={`Show turn ${turn}`}
      className="-my-3 -mr-2 min-h-[44px] min-w-[44px] px-2 shrink-0 text-[10px] font-mono text-muted hover:text-accent underline decoration-subtle underline-offset-4 transition-colors"
    >
      Turn {turn}
    </button>
  );
}

function LevelPips({ level }: { level: CompetencyLevel }) {
  return (
    <span className="flex gap-0.5" aria-hidden="true">
      {[1, 2, 3].map((n) => (
        <span key={n} className={`w-3 h-1.5 rounded-sm ${n <= level ? LEVEL_FILL[level] : "bg-subtle/60"}`} />
      ))}
    </span>
  );
}

function CompetencyRow({ rating, onJump }: { rating: CompetencyRating; onJump?: (turn: number) => void }) {
  const info = competencyInfo(rating.id);
  const label = info?.label ?? rating.id;
  const observed = rating.level > 0;
  const quote = rating.evidence[0];
  return (
    <li
      data-testid={`competency-${rating.id}`}
      data-level={rating.level}
      className={`bg-surface-raised border rounded-lg px-3 py-2.5 space-y-1.5 ${observed ? "border-subtle" : "border-subtle/50"}`}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className={`text-sm ${observed ? "text-gray-100" : "text-muted"}`}>{label}</h3>
        <span className="flex items-center gap-2 shrink-0">
          {observed && <LevelPips level={rating.level} />}
          <span className={`text-[11px] font-mono ${LEVEL_TEXT[rating.level]}`}>{LEVEL_LABELS[rating.level]}</span>
        </span>
      </div>
      {rating.why && (
        <p className={`text-xs leading-relaxed ${observed ? "text-gray-300" : "text-muted"}`}>{rating.why}</p>
      )}
      {quote && (
        <div className="flex items-start justify-between gap-2">
          <blockquote className="text-xs text-gray-400 italic border-l-2 border-subtle pl-2 break-words min-w-0">
            &ldquo;{quote.quote}&rdquo;
          </blockquote>
          <TurnLink turn={quote.turn} onJump={onJump} />
        </div>
      )}
    </li>
  );
}

/** One row per competency: level, why, and the first verified quote. Observed ones first. */
export function CompetencyStrip({
  scorecard,
  onJumpToTurn,
}: {
  scorecard: Pick<Scorecard, "competencies">;
  onJumpToTurn?: (turn: number) => void;
}) {
  const order = (id: string) => COMPETENCIES.findIndex((c) => c.id === id);
  const rows = [...scorecard.competencies].sort(
    (a, b) => Number(b.level > 0) - Number(a.level > 0) || order(a.id) - order(b.id)
  );
  return (
    <ul className="space-y-2" data-testid="competency-strip">
      {rows.map((rating) => (
        <CompetencyRow key={rating.id} rating={rating} onJump={onJumpToTurn} />
      ))}
    </ul>
  );
}

export function NextTime({ text }: { text: string }) {
  if (!text) return null;
  return (
    <section data-testid="next-time" className="bg-surface-raised border border-accent/20 rounded-lg p-4">
      <h2 className="text-xs font-mono text-accent tracking-wider uppercase mb-2">What to change next time</h2>
      <p className="text-sm text-gray-200 leading-relaxed">{text}</p>
    </section>
  );
}

export function Rewrites({
  rewrites,
  onJumpToTurn,
  onTryLine,
  heading = "Say this instead",
  testId = "rewrites",
}: {
  rewrites: Rewrite[];
  /** The section's heading; the live review's later rewrites use "More rewrites". */
  heading?: string;
  testId?: string;
  onJumpToTurn?: (turn: number) => void;
  /** The live review only: replay from the rewrite's turn with the stronger line ready to edit. */
  onTryLine?: (turn: number, line: string) => void;
}) {
  if (rewrites.length === 0) return null;
  return (
    <section data-testid={testId} className="space-y-3">
      <h2 className="text-xs font-mono text-muted tracking-wider uppercase">{heading}</h2>
      <ul className="space-y-2.5">
        {rewrites.map((r, i) => (
          <li key={i} data-testid="rewrite" className="bg-surface-raised border border-subtle rounded-lg px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-subtle/50 text-muted">
                {competencyInfo(r.competency)?.short ?? r.competency}
              </span>
              <TurnLink turn={r.turn} onJump={onJumpToTurn} />
            </div>
            <div className="grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1.5 text-sm">
              <span className="text-[10px] font-mono text-muted uppercase tracking-wider pt-0.5">You said</span>
              <p className="text-gray-400 break-words min-w-0">{r.original}</p>
              <span className="text-[10px] font-mono text-accent uppercase tracking-wider pt-0.5">Stronger</span>
              <p className="text-gray-100 break-words min-w-0">{r.better}</p>
            </div>
            {onTryLine && (
              <div className="flex justify-end -mb-1.5">
                <button
                  type="button"
                  data-testid="try-line"
                  onClick={() => onTryLine(r.turn, r.better)}
                  className="min-h-[44px] px-2 -mr-2 text-[11px] font-mono text-accent hover:text-gray-100 tracking-wider uppercase transition-colors"
                >
                  Try this line
                  <span className="sr-only"> (turn {r.turn})</span>
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ClientFlags({ flags, onJumpToTurn }: { flags: ClientLanguageFlag[]; onJumpToTurn?: (turn: number) => void }) {
  if (flags.length === 0) return null;
  return (
    <section data-testid="client-flags" className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-xs font-mono text-muted tracking-wider uppercase">Language flags</h2>
        <span className="text-[10px] font-mono text-muted">Practice aid. Not scored.</span>
      </div>
      <ul className="space-y-2">
        {flags.map((f, i) => (
          <li key={i} className="bg-surface-raised border border-amber-400/20 rounded-lg px-3 py-2.5 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <blockquote className="text-xs text-gray-300 italic break-words min-w-0">&ldquo;{f.quote}&rdquo;</blockquote>
              <TurnLink turn={f.turn} onJump={onJumpToTurn} />
            </div>
            <p className="text-xs text-amber-400/90 leading-relaxed">{f.issue}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The overall score, secondary to the evidence: a small dial or "not enough evidence", and coverage. */
export function OverallScore({
  score,
  observed,
  total = COMPETENCIES.length,
  difficultyLabel,
  compact = false,
  practiceLine = true,
}: {
  score: number | null;
  observed: number;
  total?: number;
  difficultyLabel?: string;
  compact?: boolean;
  /**
   * "Practice feedback, not a performance rating." under the coverage. The live review shows it
   * at the bottom instead, beside the AI line.
   */
  practiceLine?: boolean;
}) {
  const coverage = coverageLabel({ observed, total });
  return (
    <section data-testid="overall-score" className="space-y-2 text-center">
      <h2 className="text-xs font-mono text-muted tracking-wider uppercase">Overall</h2>
      {score === null ? (
        <p data-testid="no-overall-score" className="text-sm text-gray-300">
          {NOT_ENOUGH_EVIDENCE}.
        </p>
      ) : (
        <div data-testid="debrief-dial">
          <ScoreDial score={score} compact={compact} showLabel={false} />
        </div>
      )}
      <p data-testid="coverage" className="text-[11px] font-mono text-muted">
        {coverage}
        {difficultyLabel ? ` · ${difficultyLabel}` : ""}
      </p>
      {practiceLine && <p className="text-[11px] font-mono text-muted">{PRACTICE_FEEDBACK_LINE}</p>}
    </section>
  );
}

/** The whole scorecard for a stored session (History). The live debrief composes the parts itself. */
export default function ScorecardView({
  scorecard,
  score,
  difficultyLabel,
}: {
  scorecard: Scorecard;
  score: number | null;
  difficultyLabel?: string;
}) {
  const observed = scorecard.competencies.filter((c) => c.level > 0).length;
  return (
    <div className="space-y-4" data-testid="scorecard-view">
      <CompetencyStrip scorecard={scorecard} />
      <NextTime text={scorecard.nextTime} />
      <Rewrites rewrites={scorecard.rewrites} />
      <ClientFlags flags={scorecard.languageFlags} />
      <OverallScore score={score} observed={observed} difficultyLabel={difficultyLabel} compact />
    </div>
  );
}
