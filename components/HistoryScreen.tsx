"use client";

import { useState, useEffect, useRef, type ChangeEvent } from "react";
import {
  getSessions,
  getDrillResults,
  drillsForMode,
  clearSessions,
  exportHistory,
  importHistory,
  MAX_IMPORT_BYTES,
  IMPORT_NOT_EXPORT_MESSAGE,
  IMPORT_TOO_LARGE_MESSAGE,
  type SessionResult,
  type DrillResult,
} from "@/lib/storage";
import { skillProfile, clientSkillProfile, hasSkillEvidence } from "@/lib/skills";
import type { Mode } from "@/lib/modes";
import SkillRadar from "./SkillRadar";
import CompareView, { ComparePicker } from "./CompareView";
import { detectPatterns } from "@/lib/patterns";
import ScoreTrend from "./ScoreTrend";
import StatsRow from "./StatsRow";
import PatternInsights from "./PatternInsights";
import SessionCard from "./SessionCard";
import DrillHistory from "./DrillHistory";
import { track } from "@/lib/analytics";

interface HistoryScreenProps {
  onBack: () => void;
  onNewSession: () => void;
  /** Opens the drill picker; enables the "Try a one-move drill" call to action on an empty Drills tab. */
  onOpenDrills?: () => void;
  /**
   * The current mode, for the skill radar only. "personal" (default): the four skill axes, as
   * before. "client": the six scorecard competencies, from client sessions and client drills.
   */
  mode?: Mode;
}

type HistoryTab = "negotiations" | "drills";

type TransferStatus = { kind: "ok" | "error"; text: string } | null;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export default function HistoryScreen({ onBack, onNewSession, onOpenDrills, mode = "personal" }: HistoryScreenProps) {
  const [sessions, setSessions] = useState<SessionResult[]>([]);
  // Read for the skill radar only; DrillHistory keeps its own list
  const [drills, setDrills] = useState<DrillResult[]>([]);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [activeTab, setActiveTab] = useState<HistoryTab>("negotiations");
  const [transferStatus, setTransferStatus] = useState<TransferStatus>(null);
  // Bumped after an import so DrillHistory remounts and re-reads storage
  const [drillsVersion, setDrillsVersion] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Session comparison: off → picking two sessions → viewing them side by side
  const [compareMode, setCompareMode] = useState<"off" | "select" | "view">("off");
  const [compareIds, setCompareIds] = useState<string[]>([]);

  useEffect(() => {
    setSessions(getSessions());
    setDrills(getDrillResults());
  }, []);

  // Once per mount; the ref keeps StrictMode's double effect from logging twice
  const openedTracked = useRef(false);
  useEffect(() => {
    if (openedTracked.current) return;
    openedTracked.current = true;
    track("history_opened", {});
  }, []);

  const exitCompare = () => {
    setCompareMode("off");
    setCompareIds([]);
  };

  const toggleCompareId = (id: string) => {
    setCompareIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : ids.length < 2 ? [...ids, id] : ids));
  };

  const showComparison = () => {
    if (compareIds.length !== 2) return;
    setCompareMode("view");
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  };

  const comparePair = compareIds
    .map((id) => sessions.find((s) => s.id === id))
    .filter((s): s is SessionResult => Boolean(s));

  const handleClear = () => {
    clearSessions();
    exitCompare();
    setSessions([]);
    setShowClearConfirm(false);
  };

  const handleExport = () => {
    exportHistory();
    track("history_exported", {});
    setTransferStatus(null);
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset so choosing the same file again still fires a change event
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setTransferStatus({ kind: "error", text: IMPORT_TOO_LARGE_MESSAGE });
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setTransferStatus({ kind: "error", text: IMPORT_NOT_EXPORT_MESSAGE });
      return;
    }
    const result = importHistory(text);
    if (!result.ok) {
      setTransferStatus({ kind: "error", text: result.error });
      return;
    }
    setSessions(getSessions());
    setDrills(getDrillResults());
    setDrillsVersion((v) => v + 1);
    setTransferStatus({
      kind: "ok",
      text: `Imported ${plural(result.sessions, "session", "sessions")}, ${plural(result.drills, "drill", "drills")}. Skipped ${result.skipped}.`,
    });
  };

  const patterns = detectPatterns(sessions);

  return (
    <div className="screen-enter px-4 py-6 space-y-6 pb-24">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            aria-label="Back to setup"
            className="-ml-3 min-h-[44px] min-w-[44px] flex items-center justify-center text-muted hover:text-gray-200 transition-colors text-sm"
          >
            &larr;
          </button>
          <h2 className="font-display text-xl text-gray-100 italic">History</h2>
        </div>
        <button
          onClick={onNewSession}
          className="-mr-2 min-h-[44px] min-w-[44px] px-2 text-xs font-mono text-muted hover:text-accent transition-colors tracking-wide uppercase"
        >
          New Session
        </button>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-subtle">
        <button
          onClick={() => setActiveTab("negotiations")}
          className={`flex-1 min-h-[44px] pt-2 pb-2.5 text-sm font-mono tracking-wide transition-colors ${
            activeTab === "negotiations"
              ? "text-accent border-b-2 border-accent"
              : "text-muted hover:text-gray-300"
          }`}
        >
          Negotiations
        </button>
        <button
          onClick={() => setActiveTab("drills")}
          className={`flex-1 min-h-[44px] pt-2 pb-2.5 text-sm font-mono tracking-wide transition-colors ${
            activeTab === "drills"
              ? "text-accent border-b-2 border-accent"
              : "text-muted hover:text-gray-300"
          }`}
        >
          Drills
        </button>
      </div>

      {/* Skill radar: both tabs, once there is enough history */}
      {compareMode === "off" &&
        (mode === "client" ? (
          hasSkillEvidence(sessions.filter((s) => s.mode === "client").length, drillsForMode(drills, "client").length) ? (
            <SkillRadar mode="client" profile={clientSkillProfile(sessions, drills)} />
          ) : (
            // Earlier Personal (or pre-mode) history only: say where its radar went
            hasSkillEvidence(sessions.length, drillsForMode(drills, "personal").length) && (
              <p className="text-xs text-muted" data-testid="skill-radar-mode-note">
                The radar shows client sessions and drills. Switch to Personal for your earlier games.
              </p>
            )
          )
        ) : (
          hasSkillEvidence(sessions.length, drillsForMode(drills, "personal").length) && <SkillRadar profile={skillProfile(sessions, drills)} />
        ))}

      {/* Tab content */}
      {activeTab === "negotiations" && (
        <>
          {sessions.length === 0 ? (
            <div className="text-center py-16 space-y-4">
              <p className="font-display text-lg text-gray-200 italic">
                No sessions yet
              </p>
              <p className="text-sm text-muted">
                Complete your first negotiation to start tracking your progress.
              </p>
              <button
                onClick={onNewSession}
                className="btn-primary px-6 py-3 rounded-lg text-sm tracking-wide mt-4"
              >
                Start Practicing
              </button>
            </div>
          ) : compareMode === "view" && comparePair.length === 2 ? (
            <CompareView a={comparePair[0]} b={comparePair[1]} onBack={exitCompare} />
          ) : compareMode === "select" ? (
            <ComparePicker
              sessions={sessions}
              selectedIds={compareIds}
              onToggle={toggleCompareId}
              onCompare={showComparison}
              onCancel={exitCompare}
            />
          ) : (
            <>
              {/* Section A: Performance Overview */}
              <ScoreTrend sessions={sessions} />
              <StatsRow sessions={sessions} />
              <PatternInsights insights={patterns} />

              {/* Section B: Session List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-xs font-mono text-muted tracking-wider uppercase">
                    Past Sessions
                  </h3>
                  {sessions.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => setCompareMode("select")}
                      className="-mr-2 min-h-[44px] px-2 text-xs font-mono text-muted hover:text-accent transition-colors tracking-wide uppercase"
                    >
                      Compare
                    </button>
                  )}
                </div>
                {sessions.map((session) => (
                  <SessionCard key={session.id} session={session} />
                ))}
              </div>

              {/* Clear History */}
              <div className="pt-4">
                {showClearConfirm ? (
                  <div className="bg-surface-raised border border-danger/30 rounded-lg p-4 space-y-3">
                    <p className="text-sm text-gray-200">
                      This will delete all saved sessions. This cannot be undone.
                    </p>
                    <div className="flex gap-2">
                      <button
                        onClick={handleClear}
                        className="flex-1 min-h-[44px] py-2 rounded-lg text-sm font-medium bg-danger/20 text-red-400 border border-danger/30 hover:bg-danger/30 transition-colors"
                      >
                        Delete All
                      </button>
                      <button
                        onClick={() => setShowClearConfirm(false)}
                        className="flex-1 min-h-[44px] py-2 rounded-lg text-sm font-medium border border-subtle text-muted hover:text-gray-200 transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={() => setShowClearConfirm(true)}
                    className="block mx-auto min-h-[44px] px-3 text-xs font-mono text-muted hover:text-red-400 transition-colors tracking-wide uppercase"
                  >
                    Clear History
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}

      {activeTab === "drills" && <DrillHistory key={drillsVersion} onCleared={() => setDrills([])} onStartDrill={onOpenDrills} />}

      {/* Export / Import (both histories) */}
      <div className="space-y-1">
        <div className="flex items-center justify-center gap-1">
          <button
            onClick={handleExport}
            className="min-h-[44px] px-3 text-xs font-mono text-muted hover:text-accent transition-colors tracking-wide uppercase"
          >
            Export
          </button>
          <span className="text-subtle text-xs" aria-hidden="true">·</span>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-3 text-xs font-mono text-muted hover:text-accent transition-colors tracking-wide uppercase"
          >
            Import
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            data-testid="history-import-input"
            onChange={handleImportFile}
          />
        </div>
        {transferStatus && (
          <p
            role="status"
            className={`text-xs text-center ${transferStatus.kind === "error" ? "text-red-400" : "text-muted"}`}
          >
            {transferStatus.text}
          </p>
        )}
      </div>
    </div>
  );
}
