/**
 * Voice input: the browser's own speech recognition turns what the user says into text in a
 * field they then read, edit and send themselves. Nothing here sends anything: no audio and no
 * text reaches TableStakes from this module. The browser's speech service is its maker's
 * (Google in Chrome, Apple in Safari); /privacy says so.
 *
 * Pure and client-safe. `createSpeechSession` drives one listening session against any object
 * shaped like `SpeechRecognition`, so it is tested with a fake; `lib/useSpeechInput.ts` wraps it
 * for React.
 */

/** One alternative of one recognition result: only the transcript is read. */
export interface RecognitionAlternativeLike {
  readonly transcript: string;
}

export interface RecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: RecognitionAlternativeLike;
}

export interface RecognitionResultListLike {
  readonly length: number;
  readonly [index: number]: RecognitionResultLike;
}

export interface RecognitionResultEventLike {
  readonly results: RecognitionResultListLike;
}

export interface RecognitionErrorEventLike {
  readonly error: string;
}

/** The part of `SpeechRecognition` this module uses. */
export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionResultEventLike) => void) | null;
  onerror: ((event: RecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type RecognitionCtor = new () => RecognitionLike;

/** The standard constructor, else the prefixed one (Chrome, Safari), else null. */
export function recognitionCtorOf(win: unknown): RecognitionCtor | null {
  if (typeof win !== "object" || win === null) return null;
  const w = win as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as RecognitionCtor) : null;
}

export const DEFAULT_SPEECH_LANG = "en-US";

/** The page's language for recognition: the browser's, else en-US. */
export function speechLang(nav: unknown): string {
  const lang = typeof nav === "object" && nav !== null ? (nav as { language?: unknown }).language : undefined;
  return typeof lang === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(lang) ? lang : DEFAULT_SPEECH_LANG;
}

/** Every result's first alternative, trimmed, in order, joined by single spaces. */
export function transcriptOf(results: RecognitionResultListLike): string {
  const parts: string[] = [];
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    const text = result && result.length > 0 ? String(result[0]?.transcript ?? "").trim() : "";
    if (text) parts.push(text);
  }
  return parts.join(" ");
}

/** The field's text before listening, then what was said, with one space between when needed. */
export function joinSpeech(base: string, spoken: string): string {
  const said = spoken.trim();
  if (!said) return base;
  if (!base || /\s$/.test(base)) return base + said;
  return `${base} ${said}`;
}

/** "not-allowed": the microphone permission was denied for this site. Allowing it and pressing again works. */
export const MIC_BLOCKED = "The microphone is blocked. Allow it in your browser's settings, or type instead.";
/**
 * "service-not-allowed": the browser itself will not run speech recognition for websites here (on an
 * iPhone, typically a browser other than Safari, the home-screen app, or Siri & Dictation turned off).
 * Pressing again will not help, so the mic is hidden for the rest of the page load.
 */
export const SPEECH_REFUSED = "This browser won't transcribe speech for websites. Type, or use your device's dictation.";

/**
 * One honest line per error code; null for "aborted" (our own cancel, not a failure).
 * Unknown codes get the generic line.
 */
export function speechErrorMessage(code: string): string | null {
  if (code === "aborted") return null;
  if (code === "not-allowed") return MIC_BLOCKED;
  if (code === "service-not-allowed") return SPEECH_REFUSED;
  if (code === "no-speech") return "No speech heard. Try again, or type instead.";
  if (code === "audio-capture") return "No microphone found. Type instead.";
  if (code === "network") return "Your browser's speech service did not answer. Type instead.";
  if (code === "language-not-supported") return "Your browser cannot transcribe this language. Type instead.";
  return "Voice input stopped. Type instead.";
}

export type SpeechStatus = "idle" | "listening" | "error";

export interface SpeechState {
  status: SpeechStatus;
  /** The one-line message when status is "error", else null. */
  error: string | null;
}

export const IDLE: SpeechState = { status: "idle", error: null };

/** How long to wait for the browser's end event after Stop before finishing anyway. */
export const STOP_GRACE_MS = 2_000;

export interface SpeechSession {
  /** Stop listening and keep what was heard (the browser may still deliver the last words). */
  stop(): void;
  /** Stop now and ignore anything still coming (used before a send and on unmount). */
  cancel(): void;
}

export interface SpeechSessionOptions {
  Recognition: RecognitionCtor;
  lang: string;
  /** The field's text when listening started; what is said is appended to it. */
  base: string;
  /** The field's new text: the base plus everything heard so far, interim words included. */
  onText: (text: string) => void;
  onState: (state: SpeechState) => void;
  /** Called once when the session ends with something heard (not on cancel). */
  onDone?: () => void;
}

/*
 * The browser refused speech recognition itself ("service-not-allowed") on this page load. Every
 * field's mic reads it (through useSyncExternalStore), so all of them hide at once; a reload resets it.
 */
let refused = false;
const refusedListeners = new Set<() => void>();

export function speechRefused(): boolean {
  return refused;
}

export function subscribeSpeechRefused(listener: () => void): () => void {
  refusedListeners.add(listener);
  return () => {
    refusedListeners.delete(listener);
  };
}

function markSpeechRefused() {
  if (refused) return;
  refused = true;
  for (const listener of [...refusedListeners]) listener();
}

/** Tests only: forget an earlier refusal. */
export function resetSpeechRefusedForTests() {
  refused = false;
}

/** At most one session listens at a time across the page: starting one cancels the other. */
let activeSession: SpeechSession | null = null;

/**
 * Start listening. Reports "listening" at once, then text as results arrive, then "idle" at the
 * end, or "error" with a message (no speech heard counts as an error: the user pressed the mic
 * and nothing reached the field). Never sends anything anywhere.
 */
export function createSpeechSession(options: SpeechSessionOptions): SpeechSession {
  activeSession?.cancel();
  const { Recognition, lang, base, onText, onState, onDone } = options;
  let finished = false;
  let heard = false;
  let pendingError: string | null = null;
  let pendingRefusal = false;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;
  let recognition: RecognitionLike | null = null;

  const detach = () => {
    if (graceTimer) clearTimeout(graceTimer);
    graceTimer = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
    }
  };

  const finish = (state: SpeechState) => {
    if (finished) return;
    finished = true;
    detach();
    if (activeSession === session) activeSession = null;
    if (state.status === "error" && pendingRefusal) markSpeechRefused();
    onState(state);
    if (heard && state.status !== "error") onDone?.();
  };

  const end = () => {
    if (pendingError) finish({ status: "error", error: pendingError });
    else if (!heard) finish({ status: "error", error: speechErrorMessage("no-speech") });
    else finish(IDLE);
  };

  // Finish without the browser's end event, then abort so the microphone is released
  const endAndRelease = () => {
    const r = recognition;
    end();
    try {
      r?.abort();
    } catch {
      // already stopped
    }
  };

  const session: SpeechSession = {
    stop() {
      if (finished || !recognition) return;
      try {
        recognition.stop();
      } catch {
        endAndRelease();
        return;
      }
      if (!graceTimer) graceTimer = setTimeout(endAndRelease, STOP_GRACE_MS);
    },
    cancel() {
      if (finished) return;
      const r = recognition;
      heard = false;
      finish(IDLE);
      try {
        r?.abort();
      } catch {
        // already stopped
      }
    },
  };
  activeSession = session;

  try {
    recognition = new Recognition();
    recognition.lang = lang;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      if (finished) return;
      const spoken = transcriptOf(event.results);
      if (!spoken) return;
      heard = true;
      onText(joinSpeech(base, spoken));
    };
    recognition.onerror = (event) => {
      if (finished) return;
      const message = speechErrorMessage(String(event?.error ?? ""));
      // A no-speech error after words were heard is not a failure: the words stay
      if (message && !(event?.error === "no-speech" && heard)) {
        pendingError = message;
        pendingRefusal = event?.error === "service-not-allowed";
      }
    };
    recognition.onend = () => end();
    onState({ status: "listening", error: null });
    recognition.start();
  } catch {
    finish({ status: "error", error: speechErrorMessage("start-failed") });
  }
  return session;
}
