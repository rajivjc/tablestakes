"use client";

import { useState } from "react";
import type { Mode } from "@/lib/modes";
import type { PrepPlan } from "@/lib/game";

// The type lives with the game's data in lib/game.ts; re-exported for the screen's callers
export type { PrepPlan };

interface PrepScreenProps {
  onStart: (plan: PrepPlan) => void;
  onBack: () => void;
  /** Client conversations use meeting wording; Personal keeps the game wording. */
  mode?: Mode;
}

/** Copy per mode. The three fields and what the grader receives are the same in both. */
const COPY = {
  personal: {
    title: "Your Game Plan",
    batnaLabel: "BATNA",
    walkAwayLabel: "Walk-Away Point",
    batnaHelp: "Your best alternative if this negotiation fails",
    batnaPlaceholder: "e.g., I have another offer at $150K...",
    walkAwayHelp: "The minimum acceptable outcome — below this, you leave",
    walkAwayPlaceholder: "e.g., I won't accept less than $140K base...",
    openingLabel: "Opening Strategy",
    openingHelp: "How will you start? What's your first move?",
    openingPlaceholder: "e.g., Open with $170K anchored to market data...",
    start: "Start Negotiation",
  },
  client: {
    title: "Your meeting plan",
    batnaLabel: "Fallback",
    walkAwayLabel: "Your limit",
    batnaHelp: "What you will do if you cannot agree today",
    batnaPlaceholder: "e.g., Offer a one-year term at the current price...",
    walkAwayHelp: "The least you can accept — past this, you stop and regroup",
    walkAwayPlaceholder: "e.g., No more than 4% off, and only for a two-year term...",
    openingLabel: "Opening",
    openingHelp: "How will you open? What do you want to learn first?",
    openingPlaceholder: "e.g., Ask what the budget review means for them, then...",
    start: "Start conversation",
  },
} as const;

export default function PrepScreen({ onStart, onBack, mode = "personal" }: PrepScreenProps) {
  const copy = COPY[mode];
  const [batna, setBatna] = useState("");
  const [walkAway, setWalkAway] = useState("");
  const [openingStrategy, setOpeningStrategy] = useState("");

  const handleStart = () => {
    onStart({ batna, walkAway, openingStrategy });
  };

  return (
    <div className="screen-enter px-4 py-6 space-y-8">
      {/* Header */}
      <div className="space-y-2 pt-4">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="-ml-3 min-h-[44px] min-w-[44px] flex items-center justify-center text-muted hover:text-gray-200 transition-colors text-lg"
            aria-label="Back to setup"
          >
            &larr;
          </button>
          <h2 className="font-display text-2xl text-gray-100 italic">
            {copy.title}
          </h2>
        </div>
        <p className="text-sm text-muted pl-11">
          Define your plan. We&apos;ll grade you against it.
        </p>
      </div>

      {/* BATNA */}
      <section className="space-y-2">
        <label className="text-xs font-mono text-muted tracking-wider uppercase block">
          {copy.batnaLabel}
        </label>
        <p className="text-xs text-muted">
          {copy.batnaHelp}
        </p>
        <textarea
          value={batna}
          onChange={(e) => setBatna(e.target.value)}
          placeholder={copy.batnaPlaceholder}
          rows={2}
          maxLength={500}
          className="w-full bg-surface-raised border border-subtle rounded-lg px-4 py-3 text-base text-gray-200 placeholder:text-muted focus:outline-none focus:border-accent/50 resize-none"
        />
      </section>

      {/* Walk-Away Point */}
      <section className="space-y-2">
        <label className="text-xs font-mono text-muted tracking-wider uppercase block">
          {copy.walkAwayLabel}
        </label>
        <p className="text-xs text-muted">
          {copy.walkAwayHelp}
        </p>
        <textarea
          value={walkAway}
          onChange={(e) => setWalkAway(e.target.value)}
          placeholder={copy.walkAwayPlaceholder}
          rows={2}
          maxLength={500}
          className="w-full bg-surface-raised border border-subtle rounded-lg px-4 py-3 text-base text-gray-200 placeholder:text-muted focus:outline-none focus:border-accent/50 resize-none"
        />
      </section>

      {/* Opening Strategy */}
      <section className="space-y-2">
        <label className="text-xs font-mono text-muted tracking-wider uppercase block">
          {copy.openingLabel}
        </label>
        <p className="text-xs text-muted">
          {copy.openingHelp}
        </p>
        <textarea
          value={openingStrategy}
          onChange={(e) => setOpeningStrategy(e.target.value)}
          placeholder={copy.openingPlaceholder}
          rows={2}
          maxLength={500}
          className="w-full bg-surface-raised border border-subtle rounded-lg px-4 py-3 text-base text-gray-200 placeholder:text-muted focus:outline-none focus:border-accent/50 resize-none"
        />
      </section>

      {/* Actions */}
      <div className="space-y-3">
        <button
          onClick={handleStart}
          className="btn-primary w-full py-3.5 rounded-lg text-sm tracking-wide"
        >
          {copy.start}
        </button>
        <p className="text-center">
          <button
            onClick={onBack}
            className="min-h-[44px] min-w-[44px] px-3 text-sm text-muted hover:text-gray-200 transition-colors"
          >
            Back
          </button>
        </p>
      </div>
    </div>
  );
}
