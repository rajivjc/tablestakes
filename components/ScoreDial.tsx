"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

interface ScoreDialProps {
  score: number; // 0-100
  /** Smaller dial for inline illustrations. */
  compact?: boolean;
  /** Count the number up from 0 alongside the arc fill (client only, motion allowed). */
  countUp?: boolean;
  /** Called once the count-up has finished, or straight away when it is skipped. */
  onCountEnd?: () => void;
  /** The one-word band under the number ("Solid", "Strong"...). Off on the scorecard. */
  showLabel?: boolean;
}

/** Matches the `.dial-animate` arc fill in globals.css. */
export const DIAL_DURATION_MS = 1200;

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// The dial renders its final state on the server and whenever motion is reduced.
// The arc fill-in is a CSS animation (`.dial-animate`) gated on prefers-reduced-motion;
// with `countUp`, the client also counts the number from 0 with requestAnimationFrame.
export default function ScoreDial({ score, compact = false, countUp = false, onCountEnd, showLabel = true }: ScoreDialProps) {
  const [shown, setShown] = useState(score);
  const onEndRef = useRef(onCountEnd);
  onEndRef.current = onCountEnd;

  // Layout effect so the reset to 0 happens before the first paint (no flash of the final value).
  useIsoLayoutEffect(() => {
    if (!countUp || prefersReducedMotion()) {
      setShown(score);
      onEndRef.current?.();
      return;
    }
    let raf = 0;
    const start = performance.now();
    setShown(0);
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / DIAL_DURATION_MS));
      const eased = 1 - Math.pow(1 - t, 3); // ease-out cubic
      setShown(Math.round(score * eased));
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        onEndRef.current?.();
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [score, countUp]);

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
          {shown}
        </text>

        {/* /100 label */}
        <text
          x="60"
          y="64"
          textAnchor="middle"
          fill="#8b8b98"
          fontSize="9"
          className="font-mono"
        >
          / 100
        </text>
      </svg>

      {showLabel && (
        <span
          className={`${compact ? "text-xs" : "text-sm"} font-medium -mt-1 tracking-wide`}
          style={{ color: scoreColor }}
        >
          {label}
        </span>
      )}
    </div>
  );
}
