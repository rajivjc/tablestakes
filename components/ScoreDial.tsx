"use client";

interface ScoreDialProps {
  score: number; // 0-100
  /** Smaller dial for inline illustrations. */
  compact?: boolean;
}

// The dial always renders its final state. The fill-in is a CSS animation
// (`.dial-animate`) that only runs when the user has not asked for reduced motion.
export default function ScoreDial({ score, compact = false }: ScoreDialProps) {

  // SVG arc calculations
  const radius = 50;
  const circumference = Math.PI * radius; // half circle
  const offset = circumference - (score / 100) * circumference;

  const scoreColor =
    score < 35
      ? "#c44b4b"
      : score < 55
        ? "#d4a843"
        : score < 75
          ? "#4b9c6b"
          : "#3dd68c";

  const label =
    score < 25
      ? "Outmatched"
      : score < 40
        ? "Needs work"
        : score < 55
          ? "Holding ground"
          : score < 70
            ? "Solid"
            : score < 85
              ? "Strong"
              : "Masterful";

  return (
    <div className="flex flex-col items-center">
      <svg
        width={compact ? 112 : 200}
        height={compact ? 67 : 120}
        viewBox="0 0 120 70"
        className="overflow-visible"
      >
        {/* Track */}
        <path
          d="M 10 60 A 50 50 0 0 1 110 60"
          fill="none"
          stroke="#1e1e24"
          strokeWidth="8"
          strokeLinecap="round"
        />

        {/* Score fill */}
        <path
          d="M 10 60 A 50 50 0 0 1 110 60"
          fill="none"
          stroke={scoreColor}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="dial-animate"
          style={{
            filter: `drop-shadow(0 0 8px ${scoreColor}40)`,
          }}
        />

        {/* Score number */}
        <text
          x="60"
          y="52"
          textAnchor="middle"
          className="font-display"
          fill={scoreColor}
          fontSize="28"
          fontWeight="400"
        >
          {score}
        </text>

        {/* /100 label */}
        <text
          x="60"
          y="64"
          textAnchor="middle"
          fill="#8b8b98"
          fontSize="9"
          fontFamily="JetBrains Mono, monospace"
        >
          / 100
        </text>
      </svg>

      <span
        className={`${compact ? "text-xs" : "text-sm"} font-medium -mt-1 tracking-wide`}
        style={{ color: scoreColor }}
      >
        {label}
      </span>
    </div>
  );
}
