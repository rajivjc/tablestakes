import { toneSummary, type ToneProfile } from "@/lib/tone";
import { TOTAL_TURNS } from "@/lib/config";

// Re-exported so the debrief can build a profile straight from stored messages.
export { toneForSession } from "@/lib/tone";

interface ToneCardProps {
  profile: ToneProfile;
  /** Number of turn cells to show (the game has 6). */
  turns?: number;
}

/** Word for a 0–100 confidence figure, so the meaning never rests on colour alone. */
function band(score: number): string {
  if (score >= 75) return "firm";
  if (score >= 50) return "mixed";
  return "tentative";
}

/**
 * Presentational card for lexical tone: overall confidence, a per-turn strip, a one-line
 * summary and the phrases to cut. No data fetching and no wiring; pass a ToneProfile.
 */
export default function ToneCard({ profile, turns = TOTAL_TURNS }: ToneCardProps) {
  const { line, cut } = toneSummary(profile);
  const overall = profile?.overall?.confidence ?? null;
  const cells = Array.from({ length: turns }, (_, i) => profile?.messages?.[i]?.confidence ?? null);

  return (
    <div className="bg-surface-raised border border-subtle rounded-lg p-4 space-y-3" data-testid="tone-card">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-xs font-mono text-muted tracking-wider uppercase">Tone</p>
        <p className="text-sm text-gray-300" data-testid="tone-confidence">
          Confidence{" "}
          <span className="font-display italic text-2xl text-gray-100">{overall ?? "—"}</span>
          {overall !== null && <span className="text-xs text-muted ml-1.5">({band(overall)})</span>}
        </p>
      </div>

      <ol className="grid grid-cols-6 gap-1" aria-label="Confidence by turn">
        {cells.map((value, i) => (
          <li
            key={i}
            className="rounded bg-surface-overlay/60 border border-subtle/60 py-1.5 text-center"
            aria-label={`Turn ${i + 1}: ${value === null ? "no message" : `${value}, ${band(value)}`}`}
          >
            <span className="block text-[10px] font-mono text-muted" aria-hidden="true">
              T{i + 1}
            </span>
            <span
              className={`block text-sm font-mono ${value === null ? "text-muted" : value >= 75 ? "text-accent" : "text-gray-200"}`}
              aria-hidden="true"
            >
              {value ?? "—"}
            </span>
          </li>
        ))}
      </ol>

      <p className="text-sm text-gray-200" data-testid="tone-summary">
        {line}
      </p>

      {cut.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="tone-cut">
          <span className="text-xs text-muted">Cut:</span>
          {cut.map((phrase) => (
            <span key={phrase} className="text-xs font-mono text-gray-300 border border-muted/50 rounded px-1.5 py-0.5">
              &lsquo;{phrase}&rsquo;
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
