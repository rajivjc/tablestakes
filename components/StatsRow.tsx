import { readAccuracy, scoredSessions, type SessionResult } from "@/lib/storage";

interface StatsRowProps {
  sessions: SessionResult[];
}

export default function StatsRow({ sessions }: StatsRowProps) {
  const count = sessions.length;
  // Average and best over sessions with an overall score only
  const scores = scoredSessions(sessions).map((s) => s.score);
  const avg = scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
  const best = scores.length > 0 ? Math.max(...scores) : 0;
  // Shown once at least 3 sessions carry a strategy guess
  const accuracy = readAccuracy(sessions);

  const stats = [
    { label: "Sessions", value: count.toString() },
    { label: "Avg Score", value: scores.length > 0 ? avg.toString() : "—" },
    { label: "Best Score", value: scores.length > 0 ? best.toString() : "—" },
  ];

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
