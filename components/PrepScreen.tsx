"use client";

import { useId, useRef, useState } from "react";
import type { Mode } from "@/lib/modes";
import type { PrepPlan } from "@/lib/game";
import { VoiceButton, VoiceStatus } from "@/components/VoiceInput";
import { useSpeechInput } from "@/lib/useSpeechInput";

/** Each plan field's length limit, the same for typing and speech. */
const PLAN_FIELD_MAX = 500;

/**
 * One plan field: label, help line, the text box and its voice input. Speech is appended to
 * what is already there and cut at the field's limit, like typing.
 */
function PlanField({
  label,
  voiceName,
  help,
  placeholder,
  value,
  onChange,
  voiceHint,
}: {
  label: string;
  /** The field's name for the mic's accessible name ("your fallback"); not the label lowercased. */
  voiceName: string;
  help: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  /** Show the keyboard-mic hint where the browser has no speech recognition (one field only). */
  voiceHint: boolean;
}) {
  const id = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const speech = useSpeechInput({
    value,
    onChange: (text) => onChange(text.slice(0, PLAN_FIELD_MAX)),
    onDone: () => fieldRef.current?.focus(),
  });
  return (
    <section className="space-y-2">
      <label htmlFor={id} className="text-xs font-mono text-muted tracking-wider uppercase block">
        {label}
      </label>
      <p className="text-xs text-muted">{help}</p>
      <div className="flex gap-2 items-start">
        <textarea
          id={id}
          ref={fieldRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          readOnly={speech.status === "listening"}
          placeholder={placeholder}
          rows={2}
          maxLength={PLAN_FIELD_MAX}
          className="flex-1 min-w-0 w-full bg-surface-raised border border-subtle rounded-lg px-4 py-3 text-base text-gray-200 placeholder:text-muted focus:outline-none focus:border-accent/50 resize-none"
        />
        <VoiceButton speech={speech} fieldLabel={voiceName} />
      </div>
      <VoiceStatus speech={speech} hint={voiceHint} />
    </section>
  );
}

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
    batnaVoice: "your BATNA",
    walkAwayLabel: "Walk-Away Point",
    walkAwayVoice: "your walk-away point",
    batnaHelp: "Your best alternative if this negotiation fails",
    batnaPlaceholder: "e.g., I have another offer at $150K...",
    walkAwayHelp: "The minimum acceptable outcome — below this, you leave",
    walkAwayPlaceholder: "e.g., I won't accept less than $140K base...",
    openingLabel: "Opening Strategy",
    openingVoice: "your opening strategy",
    openingHelp: "How will you start? What's your first move?",
    openingPlaceholder: "e.g., Open with $170K anchored to market data...",
    start: "Start Negotiation",
  },
  client: {
    title: "Your meeting plan",
    batnaLabel: "Fallback",
    batnaVoice: "your fallback",
    walkAwayLabel: "Your limit",
    walkAwayVoice: "your limit",
    batnaHelp: "What you will do if you cannot agree today",
    batnaPlaceholder: "e.g., Offer a one-year term at the current price...",
    walkAwayHelp: "The least you can accept — past this, you stop and regroup",
    walkAwayPlaceholder: "e.g., No more than 4% off, and only for a two-year term...",
    openingLabel: "Opening",
    openingVoice: "your opening",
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

      <PlanField
        label={copy.batnaLabel}
        voiceName={copy.batnaVoice}
        help={copy.batnaHelp}
        placeholder={copy.batnaPlaceholder}
        value={batna}
        onChange={setBatna}
        voiceHint
      />
      <PlanField
        label={copy.walkAwayLabel}
        voiceName={copy.walkAwayVoice}
        help={copy.walkAwayHelp}
        placeholder={copy.walkAwayPlaceholder}
        value={walkAway}
        onChange={setWalkAway}
        voiceHint={false}
      />
      <PlanField
        label={copy.openingLabel}
        voiceName={copy.openingVoice}
        help={copy.openingHelp}
        placeholder={copy.openingPlaceholder}
        value={openingStrategy}
        onChange={setOpeningStrategy}
        voiceHint={false}
      />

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
