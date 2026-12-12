"use client";

import { useEffect, useState } from "react";
import { DRILL_TYPES, type DrillType } from "@/lib/drillScenarios";
import { recommendDrill, type DrillRecommendation } from "@/lib/patterns";
import { getDrillResults, getSessions, type DrillResult } from "@/lib/storage";
import type { Mode } from "@/lib/modes";

interface DrillPickerProps {
  onSelect: (type: DrillType) => void;
  onBack: () => void;
  /**
   * "client" (default): client-moment labels ("Practice one moment"). "personal": the game
   * wording (Quick Drills, skill names first).
   */
  mode?: Mode;
}

interface TypeStats {
  best: number;
  last: number;
}

/** Best and most recent score per drill type (results are stored newest first). */
function statsByType(drills: DrillResult[]): Partial<Record<DrillType, TypeStats>> {
  const out: Partial<Record<DrillType, TypeStats>> = {};
  for (const d of drills) {
    if (!d || typeof d.score !== "number" || !Number.isFinite(d.score)) continue;
    const cur = out[d.type];
    if (!cur) out[d.type] = { best: d.score, last: d.score };
    else cur.best = Math.max(cur.best, d.score);
  }
  return out;
}

export default function DrillPicker({ onSelect, onBack, mode = "client" }: DrillPickerProps) {
  const client = mode === "client";
  // Read from storage after mount (keeps server and client markup identical)
  const [stats, setStats] = useState<Partial<Record<DrillType, TypeStats>>>({});
  const [recommendation, setRecommendation] = useState<DrillRecommendation | null>(null);

  useEffect(() => {
    const sessions = getSessions();
    const drills = getDrillResults();
    setStats(statsByType(drills));
    // No history at all: no recommendation (recommendDrill would fall back to its default)
    if (sessions.length === 0 && drills.length === 0) return;
    setRecommendation(recommendDrill(sessions, drills));
  }, []);

  return (
    <div className="screen-enter px-4 py-6 space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          aria-label="Back to setup"
          className="-ml-3 min-h-[44px] min-w-[44px] flex items-center justify-center text-muted hover:text-gray-200 transition-colors text-sm shrink-0"
        >
          &larr;
        </button>
        <div>
          <h2 className="font-display text-xl text-gray-100 italic">
            {client ? "Practice one moment" : "Quick Drills"}
          </h2>
          <p className="text-sm text-muted">
            {client ? "One line from the other side. One reply. A scored review." : "One turn. One skill. Instant feedback."}
          </p>
        </div>
      </div>

      {/* Drill cards */}
      <div className="space-y-3">
        {DRILL_TYPES.map((drill) => {
          const s = stats[drill.type];
          const recommended = recommendation?.type === drill.type;
          return (
            <button
              key={drill.type}
              onClick={() => onSelect(drill.type)}
              data-testid={`drill-row-${drill.type}`}
              className={`w-full text-left px-4 py-4 rounded-lg border bg-surface-raised hover:border-muted transition-all group ${
                recommended ? "border-accent/60" : "border-subtle"
              }`}
            >
              <div className="flex items-start gap-3">
                <span className="font-mono text-sm text-accent w-6 shrink-0 pt-px">{drill.code}</span>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="text-sm font-medium text-gray-200 group-hover:text-accent transition-colors">
                      {client ? drill.moment : drill.label}
                    </p>
                    {recommended && (
                      <span
                        data-testid="drill-recommended"
                        className="text-[10px] font-mono uppercase tracking-wider text-accent border border-accent/50 rounded px-1.5 py-0.5"
                      >
                        Recommended
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted">{client ? drill.momentLine : drill.description}</p>
                  {client && (
                    <p className="text-[10px] font-mono text-muted tracking-wider uppercase mt-1">{drill.label}</p>
                  )}
                  {recommended && recommendation && (
                    <p className="text-xs text-muted mt-1" data-testid="drill-recommended-reason">
                      {recommendation.reason}
                    </p>
                  )}
                </div>
                {s && (
                  <span className="text-xs font-mono text-gray-400 shrink-0 pt-px" data-testid={`drill-stats-${drill.type}`}>
                    Best {s.best} · Last {s.last}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
