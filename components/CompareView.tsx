"use client";

import type { ReactNode } from "react";
import { compareSessions, type ComparedItem, type Delta } from "@/lib/compare";
import type { SessionResult } from "@/lib/storage";
import { LEVEL_LABELS, competencyInfo } from "@/lib/rubric";

// ── Selection list ──

interface ComparePickerProps {
  sessions: SessionResult[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  onCompare: () => void;
  onCancel: () => void;
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "Unknown date" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function difficultyLabel(d: SessionResult["difficulty"] | null | undefined): string {
  return d === "easy" ? "Easy" : d === "hard" ? "Hard" : d === "medium" ? "Medium" : "—";
}

/** Compact, checkbox-style rows for picking exactly two sessions. */
export function ComparePicker({ sessions, selectedIds, onToggle, onCompare, onCancel }: ComparePickerProps) {
  const full = selectedIds.length >= 2;
  return (
    <div className="space-y-3" data-testid="compare-picker">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-xs font-mono text-muted tracking-wider uppercase">Pick two sessions</h3>
        <p className="text-xs text-muted" aria-live="polite">
          {selectedIds.length} of 2 selected
        </p>
      </div>
      <ul className="space-y-1.5">
        {sessions.map((s) => {
          const checked = selectedIds.includes(s.id);
          const disabled = full && !checked;
          return (
            <li key={s.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                aria-disabled={disabled}
                onClick={() => !disabled && onToggle(s.id)}
                className={`w-full min-h-[44px] px-3 py-2 rounded-lg border text-left flex items-center gap-3 transition-colors ${
                  checked ? "border-accent bg-accent/5" : "border-subtle hover:border-muted"
                } ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
              >
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 shrink-0 rounded-sm border flex items-center justify-center text-[10px] leading-none ${
                    checked ? "border-accent bg-accent text-surface" : "border-muted"
                  }`}
                >
                  {checked ? "✓" : ""}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-gray-200 truncate">{s.scenario?.title ?? "Untitled scenario"}</span>
                  <span className="block text-xs text-muted truncate">
                    {shortDate(s.timestamp)} · {s.strategy?.name ?? "Unknown"} · {difficultyLabel(s.difficulty)}
                    {!s.scorecard && " · Earlier scoring"}
                  </span>
                </span>
                <span className="text-lg font-display italic text-gray-100 shrink-0">{s.score ?? "—"}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 min-h-[44px] rounded-lg text-sm border border-subtle text-muted hover:text-gray-200 transition-colors"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onCompare}
          disabled={selectedIds.length !== 2}
          className="flex-1 min-h-[44px] btn-primary rounded-lg text-sm tracking-wide disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Compare
        </button>
      </div>
    </div>
  );
}

// ── Comparison ──

interface CompareViewProps {
  a: SessionResult;
  b: SessionResult;
  onBack: () => void;
}

/** "+12" in accent, "−8" / "±0" in muted; the sign is text, and screen readers also get words. */
function DeltaBadge({ d }: { d: Delta }) {
  if (d.text === null) return null;
  return (
    <span
      className={`ml-2 font-mono text-sm ${d.delta !== null && d.delta > 0 ? "text-accent" : "text-muted"}`}
      data-testid="compare-delta"
    >
      {d.text}
      <span className="sr-only"> ({d.words})</span>
    </span>
  );
}

function Sparkline({ values, label, emphasis }: { values: number[]; label: string; emphasis: boolean }) {
  const W = 120;
  const H = 36;
  if (values.length < 2) return <p className="text-xs text-muted">No momentum recorded</p>;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * W;
      const y = H - (Math.max(0, Math.min(100, v)) / 100) * H;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg viewBox={`0 -2 ${W} ${H + 4}`} className="w-full h-10" preserveAspectRatio="none" role="img" aria-label={`${label} momentum: ${values.join(", ")}`}>
      <line x1={0} y1={H / 2} x2={W} y2={H / 2} className="stroke-subtle" strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
      <polyline
        points={pts}
        fill="none"
        className={emphasis ? "stroke-accent" : "stroke-gray-400"}
        strokeWidth={1.5}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function ItemList({ items, empty }: { items: ComparedItem[]; empty: string }) {
  if (items.length === 0) return <p className="text-xs text-muted">{empty}</p>;
  return (
    <ul className="space-y-1">
      {items.map((item, i) => (
        <li key={i} className="text-xs text-gray-300 flex items-start gap-1.5">
          <span className="text-muted shrink-0" aria-hidden="true">·</span>
          <span className="flex-1">{item.text}</span>
          {item.both && (
            <span className="shrink-0 text-[10px] font-mono uppercase tracking-wider text-muted border border-muted/40 rounded px-1">
              both
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * One comparison row: a heading and two cells, side by side at ≥640px, stacked (older first)
 * below. A side passed as null is left out (a row that applies to one session only).
 */
function Row({ title, older, newer, olderLabel, newerLabel, testId }: { title: string; older: ReactNode | null; newer: ReactNode | null; olderLabel: string; newerLabel: string; testId?: string }) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <h4 className="text-xs font-mono text-muted tracking-wider uppercase">{title}</h4>
      {/* One side only (a mixed pair): its cell takes the full width */}
      <div className={`grid grid-cols-1 gap-2 ${older !== null && newer !== null ? "sm:grid-cols-2" : ""}`}>
        {older !== null && (
          <div className="bg-surface-overlay/40 rounded-lg px-3 py-2">
            <p className="text-[10px] font-mono text-muted tracking-wider uppercase mb-1">{olderLabel}</p>
            {older}
          </div>
        )}
        {newer !== null && (
          <div className="bg-surface-overlay/40 rounded-lg px-3 py-2">
            <p className="text-[10px] font-mono text-muted tracking-wider uppercase mb-1">{newerLabel}</p>
            {newer}
          </div>
        )}
      </div>
    </section>
  );
}

/** Level per competency for a scorecard session; a legacy session has none (its cell is left out). */
function LevelList({ session }: { session: SessionResult }) {
  if (!session.scorecard) return null;
  return (
    <ul className="space-y-1" data-testid="compare-levels">
      {session.scorecard.competencies.map((c) => (
        <li key={c.id} className="flex justify-between gap-2 text-xs">
          <span className="text-gray-400 truncate">{competencyInfo(c.id)?.short ?? c.id}</span>
          <span className={c.level > 0 ? "text-gray-200 shrink-0" : "text-muted shrink-0"}>{LEVEL_LABELS[c.level]}</span>
        </li>
      ))}
    </ul>
  );
}

export default function CompareView({ a, b, onBack }: CompareViewProps) {
  const c = compareSessions(a, b);
  const olderLabel = `Earlier · ${shortDate(c.older.timestamp)}`;
  const newerLabel = `Later · ${shortDate(c.newer.timestamp)}`;
  const num = (v: number | null) => <span className="text-2xl font-display italic text-gray-100">{v ?? "—"}</span>;
  // A scorecard session beside a legacy one: two scoring methods, so no delta, and the
  // competency and legacy-list rows show only the side that has them
  const mixed = c.methods === "different";
  // Both scorecards, graded against different rubric versions: same levels and maths, so the
  // delta stands, and each side whose version is not the newer one is labelled ("Rubric v1")
  const rubricNote = (s: SessionResult, spaced = false) =>
    c.rubrics.differ && s.scorecard && s.scorecard.rubricVersion < Math.max(c.rubrics.older ?? 0, c.rubrics.newer ?? 0) ? (
      <span className={`block text-[11px] text-muted${spaced ? " mt-1.5" : ""}`} data-testid="compare-rubric-note">
        Rubric v{s.scorecard.rubricVersion}
      </span>
    ) : null;
  const method = (s: SessionResult) =>
    mixed ? <span className="block text-[11px] text-muted">{s.scorecard ? "Scorecard" : "Earlier scoring"}</span> : rubricNote(s);

  return (
    <div className="space-y-5" data-testid="compare-view">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to history"
          className="-ml-2 min-h-[44px] min-w-[44px] px-2 text-muted hover:text-gray-200 transition-colors text-sm"
        >
          &larr;
        </button>
        <h3 className="font-display text-lg text-gray-100 italic">Comparison</h3>
      </div>

      <p className="text-sm text-gray-200" data-testid="compare-summary">
        {c.summary}
      </p>

      <Row
        title={mixed ? "Different scoring methods" : "Score"}
        testId="compare-score-row"
        olderLabel={olderLabel}
        newerLabel={newerLabel}
        older={
          <p>
            {num(c.score.older)}
            {method(c.older)}
          </p>
        }
        newer={
          <p>
            {num(c.score.newer)}
            <DeltaBadge d={c.score} />
            {method(c.newer)}
          </p>
        }
      />

      <Row
        title="Counterpart"
        olderLabel={olderLabel}
        newerLabel={newerLabel}
        older={<p className="text-sm text-gray-300">{c.strategy.older} · {difficultyLabel(c.difficulty.older)}</p>}
        newer={<p className="text-sm text-gray-300">{c.strategy.newer} · {difficultyLabel(c.difficulty.newer)}</p>}
      />

      {c.planAdherence && (
        <Row
          title="Plan adherence"
          olderLabel={olderLabel}
          newerLabel={newerLabel}
          older={num(c.planAdherence.older)}
          newer={
            <p>
              {num(c.planAdherence.newer)}
              <DeltaBadge d={c.planAdherence} />
            </p>
          }
        />
      )}

      <Row
        title="Final momentum"
        olderLabel={olderLabel}
        newerLabel={newerLabel}
        older={num(c.finalMomentum.older)}
        newer={
          <p>
            {num(c.finalMomentum.newer)}
            <DeltaBadge d={c.finalMomentum} />
          </p>
        }
      />

      <Row
        title="Momentum curve (0–100)"
        olderLabel={olderLabel}
        newerLabel={newerLabel}
        older={<Sparkline values={c.momentum.older} label="Earlier" emphasis={false} />}
        newer={<Sparkline values={c.momentum.newer} label="Later" emphasis />}
      />

      {(c.older.scorecard || c.newer.scorecard) && (
        <Row
          title="Competencies"
          testId="compare-competency-row"
          olderLabel={olderLabel}
          newerLabel={newerLabel}
          older={
            c.older.scorecard ? (
              <>
                <LevelList session={c.older} />
                {rubricNote(c.older, true)}
              </>
            ) : null
          }
          newer={
            c.newer.scorecard ? (
              <>
                <LevelList session={c.newer} />
                {rubricNote(c.newer, true)}
              </>
            ) : null
          }
        />
      )}

      {(!c.older.scorecard || !c.newer.scorecard) && (
        <>
          <Row
            title="Tactics used"
            olderLabel={olderLabel}
            newerLabel={newerLabel}
            older={c.older.scorecard ? null : <ItemList items={c.tactics.older} empty="None recorded" />}
            newer={c.newer.scorecard ? null : <ItemList items={c.tactics.newer} empty="None recorded" />}
          />

          <Row
            title="Missed opportunities"
            olderLabel={olderLabel}
            newerLabel={newerLabel}
            older={c.older.scorecard ? null : <ItemList items={c.missed.older} empty="None recorded" />}
            newer={c.newer.scorecard ? null : <ItemList items={c.missed.newer} empty="None recorded" />}
          />
        </>
      )}
    </div>
  );
}
