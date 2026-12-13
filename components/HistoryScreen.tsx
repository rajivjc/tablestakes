"use client";

import { useState, useEffect, useRef, type ChangeEvent } from "react";
import {
  getSessions,
  getDrillResults,
  clearSessions,
  gameSessions,
  exportHistory,
  importHistory,
  MAX_IMPORT_BYTES,
  IMPORT_NOT_EXPORT_MESSAGE,
  IMPORT_TOO_LARGE_MESSAGE,
  type SessionResult,
  type DrillResult,
} from "@/lib/storage";
import { skillProfile, clientSkillProfile, hasSkillEvidence } from "@/lib/skills";
import { MODES, MODE_LABELS, historyModeOf, readPrefs, updatePrefs, type Mode } from "@/lib/modes";
import { groupReplays, historyForMode, historyPatterns } from "@/lib/history";
import SkillRadar from "./SkillRadar";
import CompareView, { ComparePicker } from "./CompareView";
import ScoreTrend from "./ScoreTrend";
import StatsRow from "./StatsRow";
import PatternInsights from "./PatternInsights";
import SessionCard from "./SessionCard";
import DrillHistory from "./DrillHistory";
import { track } from "@/lib/analytics";
import type { InProgressGame } from "@/lib/inProgress";

interface HistoryScreenProps {
  onBack: () => void;
  onNewSession: () => void;
  /** Opens the drill picker; enables the "Try a one-move drill" call to action on an empty Drills tab. */
  onOpenDrills?: () => void;
  /**
   * The current mode. History opens on it unless History's own switch was used since the mode
   * last changed (tablestakes-prefs historyMode). Everything below the switch reads the shown
   * mode only. Default "personal".
   */
  mode?: Mode;
  /**
   * Replay from a turn of a saved game (or replay) whose session is under 24 hours old: the
   * game restored before that turn. Without it, History offers no replay.
   */
  onReplay?: (game: InProgressGame) => void;
}

/** What one mode's history is called in sentences: "client conversations", "Personal sessions". */
const MODE_NOUNS: Record<Mode, string> = { client: "client conversations", personal: "Personal sessions" };

type HistoryTab = "negotiations" | "drills";

type TransferStatus = { kind: "ok" | "error"; text: string } | null;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export default function HistoryScreen({ onBack, onNewSession, onOpenDrills, mode = "personal", onReplay }: HistoryScreenProps) {
  const [sessions, setSessions] = useState<SessionResult[]>([]);
  // Read for the skill radar only; DrillHistory keeps its own list
  const [drills, setDrills] = useState<DrillResult[]>([]);
  // The mode shown: History's own last choice, else the current mode (browser only; the
  // screen is never server-rendered in the app)
  const [historyMode, setHistoryMode] = useState<Mode>(() =>
    typeof window === "undefined" ? mode : historyModeOf(readPrefs(), mode)
  );
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [activeTab, setActiveTab] = useState<HistoryTab>("negotiations");
  const [transferStatus, setTransferStatus] = useState<TransferStatus>(null);
  // Bumped after an import so DrillHistory remounts and re-reads storage (it also remounts on
  // a mode switch, which closes its clear confirm)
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

  // Everything below the switch reads this mode only
  const view = historyForMode(sessions, drills, historyMode);

  const chooseHistoryMode = (next: Mode) => {
    if (next === historyMode) return;
    setHistoryMode(next);
    updatePrefs({ historyMode: next });
    exitCompare();
    setShowClearConfirm(false);
  };

  const comparePair = compareIds
    .map((id) => view.sessions.find((s) => s.id === id))
    .filter((s): s is SessionResult => Boolean(s));

  // Clears the shown mode's sessions only
  const handleClear = () => {
    clearSessions(historyMode);
    exitCompare();
    setSessions(getSessions());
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

  // Scorecard sessions only: Earlier scoring is a different method (replays are left out too)
  const patterns = historyPatterns(view.sessions);
  // Replays are practice: the radar reads games only, and the list nests replays under their game
  const games = gameSessions(view.sessions);
  const replayCount = view.sessions.length - games.length;
  const groups = groupReplays(view.sessions);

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

      {/* Mode switch: everything below reads the chosen mode only */}
      <div
        role="group"
        aria-label="History for"
        data-testid="history-mode"
        className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-subtle bg-surface-raised"
      >
        {MODES.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={historyMode === m}
            onClick={() => chooseHistoryMode(m)}
            className={`min-h-[44px] px-2 rounded-md text-sm font-medium transition-colors ${
              historyMode === m ? "bg-accent/15 text-accent" : "text-muted hover:text-gray-200"
            }`}
          >
            {MODE_LABELS[m]}
          </button>
        ))}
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

      {/* Skill radar: both tabs, once the shown mode has enough history */}
      {compareMode === "off" &&
        hasSkillEvidence(games.length, view.drills.length) &&
        (historyMode === "client" ? (
          <SkillRadar mode="client" profile={clientSkillProfile(games, view.drills)} />
        ) : (
          <SkillRadar profile={skillProfile(games, view.drills)} />
        ))}

      {/* Tab content */}
      {activeTab === "negotiations" && (
        <>
          {view.sessions.length === 0 ? (
            <div className="text-center py-16 space-y-4">
              <p className="font-display text-lg text-gray-200 italic">
                No sessions yet
              </p>
              <p className="text-sm text-muted">
                {historyMode === "client"
                  ? "Finish your first client conversation to start tracking your progress."
                  : "Complete your first negotiation to start tracking your progress."}
              </p>
              {view.other.sessions > 0 && (
                <p className="text-xs text-muted" data-testid="history-other-mode">
                  {plural(view.other.sessions, "session", "sessions")} under {MODE_LABELS[view.other.mode]}.
                </p>
              )}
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
              sessions={view.sessions}
              selectedIds={compareIds}
              onToggle={toggleCompareId}
              onCompare={showComparison}
              onCancel={exitCompare}
            />
          ) : (
            <>
              {/* Section A: Performance Overview */}
              <ScoreTrend sessions={view.sessions} />
              <StatsRow sessions={view.sessions} />
              {replayCount > 0 && (
                <p data-testid="history-replay-note" className="text-xs text-muted">
                  Replays are practice: listed under their original, and left out of the trend, averages and patterns.
                </p>
              )}
              <PatternInsights insights={patterns} />

              {/* Section B: Session List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-xs font-mono text-muted tracking-wider uppercase">
                    Past Sessions
                  </h3>
                  {view.sessions.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => setCompareMode("select")}
                      className="-mr-2 min-h-[44px] px-2 text-xs font-mono text-muted hover:text-accent transition-colors tracking-wide uppercase"
                    >
                      Compare
                    </button>
                  )}
                </div>
                {groups.map((group) => (
                  <div key={group.session.id} className="space-y-2">
                    <SessionCard session={group.session} onReplay={onReplay} />
                    {group.replays.length > 0 && (
                      <div
                        data-testid="replay-group"
                        role="group"
                        aria-label="Replays of this session"
                        className="ml-4 pl-3 border-l border-accent/30 space-y-2"
                      >
                        {group.replays.map((replay) => (
                          <SessionCard key={replay.id} session={replay} onReplay={onReplay} />
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Clear History */}
              <div className="pt-4">
                {showClearConfirm ? (
                  <div className="bg-surface-raised border border-danger/30 rounded-lg p-4 space-y-3">
                    <p className="text-sm text-gray-200">
                      This will delete your saved {MODE_NOUNS[historyMode]}. This cannot be undone.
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

      {activeTab === "drills" && (
        <DrillHistory key={`${drillsVersion}-${historyMode}`} mode={historyMode} onCleared={() => setDrills(getDrillResults())} onStartDrill={onOpenDrills} />
      )}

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
