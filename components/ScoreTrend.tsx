"use client";

import { useEffect, useState } from "react";
import type { SessionResult } from "@/lib/storage";
import { trendSeries, type TrendPoint } from "@/lib/history";

interface ScoreTrendProps {
  /** One mode's sessions, newest first. */
  sessions: SessionResult[];
}

/**
 * The score trend. The line and the average read scorecard sessions only (the current method).
 * Legacy sessions are a separate faint series labelled "Earlier scoring": hollow points on the
 * same time axis, never joined to the line and never averaged in.
 */
export default function ScoreTrend({ sessions: all }: ScoreTrendProps) {
  const [animated, setAnimated] = useState(false);
  // Sessions without an overall score (too little evidence) are not plotted
  const series = trendSeries(all);

  useEffect(() => {
    const timer = setTimeout(() => setAnimated(true), 100);
    return () => clearTimeout(timer);
  }, []);

  if (series.total === 0) {
    return (
      <div className="bg-surface-raised border border-subtle rounded-lg p-6 text-center">
        <p className="text-sm text-muted">
          Complete more sessions to see your trend.
        </p>
      </div>
    );
  }
  // One current-method session: plot the single point, skip the average line, and say when the trend starts
  const single = series.current.length === 1;
  const hasEarlier = series.earlier.length > 0;

  // Chart dimensions
  const width = 320;
  const height = 160;
  const padX = 32;
  const padTop = 16;
  const padBottom = 28;
  const chartW = width - padX * 2;
  const chartH = height - padTop - padBottom;

  // Scale
  const minY = 0;
  const maxY = 100;
  const place = (p: TrendPoint) => ({
    x: padX + (series.total === 1 ? chartW / 2 : (p.index / (series.total - 1)) * chartW),
    y: padTop + chartH - ((p.score - minY) / (maxY - minY)) * chartH,
  });
  const points = series.current.map(place);
  const earlierPoints = series.earlier.map(place);
  const allPoints = [...series.current, ...series.earlier].map((p) => ({ ...place(p), index: p.index }));

  const polyline = points.map((p) => `${p.x},${p.y}`).join(" ");
  const earlierPolyline = earlierPoints.map((p) => `${p.x},${p.y}`).join(" ");
  const avg = series.average;
  const avgY = avg === null ? 0 : padTop + chartH - ((avg - minY) / (maxY - minY)) * chartH;

  // Total length for animation
  let totalLength = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    totalLength += Math.sqrt(dx * dx + dy * dy);
  }

  return (
    <div className="bg-surface-raised border border-subtle rounded-lg p-4">
      <h3 className="text-xs font-mono text-muted tracking-wider uppercase mb-3">
        Score Trend
      </h3>
      {/* The chart is drawn for sight; this line says what it holds */}
      <p className="sr-only" data-testid="trend-summary">
        {series.current.length === 1 ? "1 scorecard session" : `${series.current.length} scorecard sessions`} on the line
        {avg !== null ? `, average ${avg}` : ""}.
        {hasEarlier
          ? ` ${series.earlier.length} with the earlier scoring method, shown apart and not averaged.`
          : ""}
      </p>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        className="w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        {/* Grid lines */}
        {[0, 25, 50, 75, 100].map((val) => {
          const y = padTop + chartH - ((val - minY) / (maxY - minY)) * chartH;
          return (
            <g key={val}>
              <line
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke="#3a3a44"
                strokeWidth={0.5}
                strokeDasharray={val === 50 ? "none" : "2,3"}
              />
              <text
                x={padX - 6}
                y={y + 3}
                textAnchor="end"
                fill="#8b8b98"
                fontSize={9}
                className="font-mono"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* Average line: the current method only (meaningless with one point) */}
        {avg !== null && (<>
        <line
          x1={padX}
          y1={avgY}
          x2={width - padX}
          y2={avgY}
          stroke="#d4a843"
          strokeWidth={0.75}
          strokeDasharray="4,4"
          opacity={0.5}
        />
        <text
          x={width - padX + 4}
          y={avgY + 3}
          fill="#d4a843"
          fontSize={8}
          className="font-mono"
          opacity={0.7}
        >
          avg
        </text>
        </>)}

        {/* Earlier scoring: a separate faint series (hollow points, dashed), never joined to the line */}
        {hasEarlier && (
          <g data-testid="trend-earlier" opacity={0.45}>
            {earlierPoints.length > 1 && (
              <polyline fill="none" stroke="#8b8b98" strokeWidth={1} strokeDasharray="2,3" points={earlierPolyline} />
            )}
            {earlierPoints.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r={2.5} fill="#0a0a0c" stroke="#8b8b98" strokeWidth={1} />
            ))}
          </g>
        )}

        {/* Score line */}
        <polyline
          fill="none"
          stroke="#d4a843"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polyline}
          style={{
            strokeDasharray: totalLength,
            strokeDashoffset: animated ? 0 : totalLength,
            transition: "stroke-dashoffset 1s ease-out",
          }}
        />

        {/* Data points */}
        {points.map((p, i) => (
          <circle
            key={i}
            data-testid="trend-point"
            cx={p.x}
            cy={p.y}
            r={3}
            fill="#d4a843"
            stroke="#0a0a0c"
            strokeWidth={1.5}
            style={{
              opacity: animated ? 1 : 0,
              transition: `opacity 0.3s ease ${0.8 + i * 0.05}s`,
            }}
          />
        ))}

        {/* X-axis labels (session numbers, both series) */}
        {allPoints.map((p) => (
          <text
            key={p.index}
            x={p.x}
            y={height - 6}
            textAnchor="middle"
            fill="#8b8b98"
            fontSize={8}
            className="font-mono"
          >
            {p.index + 1}
          </text>
        ))}
      </svg>
      {single && (
        <p className="text-xs text-muted text-center mt-1" data-testid="trend-single">
          1 down. Trend appears after 2.
        </p>
      )}
      {hasEarlier && (
        <p className="text-xs text-muted mt-1 flex items-center gap-2" data-testid="trend-earlier-label">
          <svg width="18" height="6" aria-hidden="true" className="shrink-0 opacity-60">
            <line x1="0" y1="3" x2="18" y2="3" stroke="#8b8b98" strokeWidth="1" strokeDasharray="2,3" />
          </svg>
          <span>
            Earlier scoring
            {series.current.length === 0
              ? ": a different method. Your trend starts with your next game."
              : ": a different method, not in the line or the average."}
          </span>
        </p>
      )}
    </div>
  );
}
