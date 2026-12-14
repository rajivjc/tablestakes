"use client";

import { SPEECH_REFUSED } from "@/lib/speechInput";
import type { SpeechInput } from "@/lib/useSpeechInput";

/** Shown on a touch screen where the browser has no speech recognition (the keyboard's own dictation still works). */
export const VOICE_HINT = "To talk instead of typing, use your keyboard's mic.";
/** The same on a computer: name the browsers that have it, and the system's own dictation. */
export const VOICE_HINT_DESKTOP =
  "Voice input works in Chrome, Edge and Safari. In this browser, type or use your computer's dictation.";
export const VOICE_LISTENING = "Listening. Press stop when you're done.";
/** Shown by the button the first time voice input is used in this browser. */
export const VOICE_NOTE =
  "Your browser turns speech into text using its maker's service (for example Google in Chrome, Apple in Safari). TableStakes never receives audio.";

/** The parts of the hook's result the view reads; tests render it with plain objects. */
export type VoiceView = Pick<SpeechInput, "support" | "touch" | "status" | "error" | "noteVisible" | "toggle">;

function MicIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14">
      <rect x="1" y="1" width="12" height="12" rx="2" fill="currentColor" />
    </svg>
  );
}

/**
 * The push-to-talk button beside a text field: a mic when idle, a stop square while listening.
 * A toggle: its accessible name stays the same and `aria-pressed` says whether it is listening.
 * Rendered only where the browser has speech recognition and has not refused it on this page
 * load. It fills the field; it never sends.
 */
export function VoiceButton({
  speech,
  disabled = false,
  fieldLabel,
}: {
  speech: VoiceView;
  disabled?: boolean;
  /** What the field is, for the accessible name ("your reply", "your fallback"). */
  fieldLabel: string;
}) {
  if (speech.support !== "supported") return null;
  const listening = speech.status === "listening";
  return (
    <button
      type="button"
      data-testid="voice-button"
      onClick={speech.toggle}
      disabled={disabled && !listening}
      aria-pressed={listening}
      aria-label={`Voice input for ${fieldLabel}`}
      title={listening ? "Stop" : "Speak instead of typing"}
      className={`shrink-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border transition-colors disabled:opacity-50 ${
        listening
          ? "border-accent text-accent bg-accent/10"
          : "border-subtle text-muted hover:border-muted hover:text-gray-200"
      }`}
    >
      {listening ? <StopIcon /> : <MicIcon />}
    </button>
  );
}

/**
 * The line under the field: listening (with a dot that pulses only when motion is allowed),
 * an error in one honest line, the first-use note on who transcribes, or, where the browser
 * has no speech recognition, a hint (the keyboard's mic on a touch screen; the browsers that
 * have it and the computer's dictation elsewhere), and once the browser has refused speech
 * recognition, that line in place of the mic. The listening and error lines sit in a polite
 * live region that is always present, so screen readers hear them change.
 */
export function VoiceStatus({ speech, hint = true }: { speech: VoiceView; hint?: boolean }) {
  if (speech.support === "unknown") return null;
  const still =
    speech.support === "unsupported"
      ? speech.touch
        ? VOICE_HINT
        : VOICE_HINT_DESKTOP
      : speech.support === "refused" && speech.status !== "error"
        ? SPEECH_REFUSED
        : null;
  if (still) {
    return hint ? (
      <p data-testid="voice-hint" className="text-[11px] text-muted">
        {still}
      </p>
    ) : null;
  }
  const listening = speech.status === "listening";
  const error = speech.status === "error" ? speech.error : null;
  return (
    <div className="space-y-1">
      <p data-testid="voice-status" aria-live="polite" className="text-[11px] font-mono">
        {listening && (
          <span className="inline-flex items-center gap-2 text-accent">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-accent motion-safe:animate-pulse" />
            {VOICE_LISTENING}
          </span>
        )}
        {error && <span className="text-red-400">{error}</span>}
      </p>
      {speech.noteVisible && (
        <p data-testid="voice-note" className="text-[11px] text-muted leading-relaxed">
          {VOICE_NOTE}
        </p>
      )}
    </div>
  );
}
