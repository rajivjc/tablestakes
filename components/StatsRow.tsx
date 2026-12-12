import { readAccuracy, type SessionResult } from "@/lib/storage";
import { historyStats } from "@/lib/history";

interface StatsRowProps {
  /** One mode's sessions. */
  sessions: SessionResult[];
}

export default function StatsRow({ sessions }: StatsRowProps) {
  // Average and best over scorecard sessions with a number only; Earlier scoring is never averaged in
  const st = historyStats(sessions);
  // Shown once at least 3 sessions carry a strategy guess
  const accuracy = readAccuracy(sessions);

  const stats = [
    { label: "Sessions", value: st.sessions.toString() },
    { label: "Avg Score", value: st.average !== null ? st.average.toString() : "—" },
    { label: "Best Score", value: st.best !== null ? st.best.toString() : "—" },
  ];
  // Say what the average counts when it is not every session
  const note =
    st.scored === st.sessions
      ? null
      : `${st.scored} scored${st.earlier > 0 ? `. ${st.earlier} with earlier scoring, not averaged.` : "."}`;

  return (
    <div className="space-y-2">
    <div className="grid grid-cols-3 gap-2">
      {stats.map((stat) => (
        <div
          key={stat.label}
          className="bg-surface-raised border border-subtle rounded-lg p-3 text-center"
        >
          <p className="text-lg font-display text-gray-100 italic">
            {stat.value}
          </p>
          <p className="text-[10px] font-mono text-muted tracking-wider uppercase mt-0.5">
            {stat.label}
          </p>
        </div>
      ))}
    </div>
    {note && (
      <p data-testid="stats-scored" className="text-xs text-muted">
        {note}
      </p>
    )}
    {accuracy && (
      <p
        data-testid="read-accuracy"
        className="flex items-baseline justify-between bg-surface-raised border border-subtle rounded-lg px-3 py-2 text-[11px] font-mono text-muted tracking-wider uppercase"
      >
        <span>Read accuracy {accuracy.percent}%</span>
        <span className="normal-case tracking-normal">{accuracy.guesses} guesses</span>
      </p>
    )}
    </div>
  );
}
