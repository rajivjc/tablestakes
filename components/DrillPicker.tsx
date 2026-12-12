"use client";

import { useEffect, useState } from "react";
import { DRILL_TYPES, drillScenariosFor, drillTypesFor, type DrillType } from "@/lib/drillScenarios";
import { recommendDrill, type DrillRecommendation } from "@/lib/patterns";
import { drillsForMode, gameSessions, getDrillResults, getSessions, type DrillResult } from "@/lib/storage";
import type { Mode } from "@/lib/modes";

interface DrillPickerProps {
  /** A type, and for the recommended client moment the recommended drill. */
  onSelect: (type: DrillType, scenarioId?: string) => void;
  onBack: () => void;
  /**
   * "client" (default): the 21 client drills, grouped by the seven client moments ("Practice
   * one moment"). "personal": the original four types and 16 drills, in the game wording
   * (Quick Drills, skill names first).
   */
  mode?: Mode;
}

interface TypeStats {
  best: number;
  last: number;
  /** Distinct drills of this type practised. */
  practised: number;
}

/** Best and most recent score per drill type (results are stored newest first). */
function statsByType(drills: DrillResult[]): Partial<Record<DrillType, TypeStats>> {
  const out: Partial<Record<DrillType, TypeStats>> = {};
  const seen: Partial<Record<DrillType, Set<string>>> = {};
  for (const d of drills) {
    if (!d || typeof d.score !== "number" || !Number.isFinite(d.score)) continue;
    const ids = (seen[d.type] ??= new Set());
    if (d.scenarioId) ids.add(d.scenarioId);
    const cur = out[d.type];
    if (!cur) out[d.type] = { best: d.score, last: d.score, practised: 0 };
    else cur.best = Math.max(cur.best, d.score);
    out[d.type]!.practised = ids.size;
  }
  return out;
}

export default function DrillPicker({ onSelect, onBack, mode = "client" }: DrillPickerProps) {
  const client = mode === "client";
  // Read from storage after mount (keeps server and client markup identical)
  const [stats, setStats] = useState<Partial<Record<DrillType, TypeStats>>>({});
  const [recommendation, setRecommendation] = useState<DrillRecommendation | null>(null);

  useEffect(() => {
    // Games only: a replay is practice and does not feed the recommendation
    const sessions = gameSessions(getSessions());
    const all = getDrillResults();
    // Stats and recommendations read this mode's drill results only
    setStats(statsByType(drillsForMode(all, mode)));
    // No history in this mode: no recommendation (recommendDrill would fall back to its default).
    // Client mode counts client sessions and client drills only; Personal counts everything.
    const hasHistory =
      mode === "client"
        ? sessions.some((s) => s?.mode === "client") || drillsForMode(all, "client").length > 0
        : sessions.length > 0 || all.length > 0;
    if (!hasHistory) return;
    setRecommendation(recommendDrill(sessions, all, mode));
  }, [mode]);

  const types = drillTypesFor(mode)
    .map((type) => DRILL_TYPES.find((d) => d.type === type))
    .filter((d): d is (typeof DRILL_TYPES)[number] => !!d);
  const perType = (type: DrillType) => drillScenariosFor(mode).filter((s) => s.type === type).length;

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

      {/* Drill cards: one per type (Personal) or client moment, in the mode's order */}
      <div className="space-y-3" data-testid="drill-moments">
        {types.map((drill, i) => {
          const s = stats[drill.type];
          const recommended = recommendation?.type === drill.type;
          // Client moments are numbered in conversation order; Personal keeps its codes
          const code = client ? String(i + 1).padStart(2, "0") : drill.code;
          return (
            <button
              key={drill.type}
              onClick={() => onSelect(drill.type, recommended ? recommendation?.scenarioId : undefined)}
              data-testid={`drill-row-${drill.type}`}
              className={`w-full text-left px-4 py-4 rounded-lg border bg-surface-raised hover:border-muted transition-all group ${
                recommended ? "border-accent/60" : "border-subtle"
              }`}
            >
              <div className="flex items-start gap-3">
                <span className="font-mono text-sm text-accent w-6 shrink-0 pt-px">{code}</span>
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
                    <p className="text-[10px] font-mono text-muted tracking-wider uppercase mt-1" data-testid={`drill-count-${drill.type}`}>
                      {drill.label} · {s ? `${Math.min(s.practised, perType(drill.type))} of ${perType(drill.type)} done` : `${perType(drill.type)} drills`}
                    </p>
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
