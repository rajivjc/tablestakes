"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { track } from "@/lib/analytics";
import { readPrefs, updatePrefs } from "@/lib/modes";
import {
  IDLE,
  createSpeechSession,
  recognitionCtorOf,
  speechLang,
  type SpeechSession,
  type SpeechState,
} from "@/lib/speechInput";

/** "unknown" until the page has run in a browser (the server render shows no button and no hint). */
export type SpeechSupport = "unknown" | "supported" | "unsupported";

export interface SpeechInput extends SpeechState {
  support: SpeechSupport;
  /** The note on who transcribes: shown from the first press in this browser until the next press. */
  noteVisible: boolean;
  /** The mic button: start listening, or stop when listening. */
  toggle: () => void;
  /** Stop at once and drop anything still coming, and clear an error line; call before sending the field's text. */
  cancel: () => void;
}

const noSubscribe = () => () => {};
const browserSupport = (): SpeechSupport => (recognitionCtorOf(window) ? "supported" : "unsupported");
const serverSupport = (): SpeechSupport => "unknown";

/**
 * Push-to-talk into one text field. What is said is appended to the field as it is heard
 * (interim words included) through `onChange`, the same path as typing; the user reads, edits
 * and sends it themselves. Never sends anything: no audio and no text leave the page from here.
 */
export function useSpeechInput({
  value,
  onChange,
  onDone,
}: {
  value: string;
  onChange: (text: string) => void;
  /** Called when a session ends with something heard, e.g. to focus the field for editing. */
  onDone?: () => void;
}): SpeechInput {
  const support = useSyncExternalStore(noSubscribe, browserSupport, serverSupport);
  const [state, setState] = useState<SpeechState>(IDLE);
  const [noteVisible, setNoteVisible] = useState(false);
  const sessionRef = useRef<SpeechSession | null>(null);
  const latest = useRef({ value, onChange, onDone });
  useEffect(() => {
    latest.current = { value, onChange, onDone };
  });

  const cancel = useCallback(() => {
    sessionRef.current?.cancel();
    sessionRef.current = null;
    // An error line from an earlier press does not outlive the reply it was about
    setState((current) => (current.status === "error" ? IDLE : current));
  }, []);

  const toggle = useCallback(() => {
    // A live session: this press is Stop (keep what was heard)
    if (sessionRef.current) {
      sessionRef.current.stop();
      return;
    }
    const Recognition = recognitionCtorOf(window);
    if (!Recognition) return;
    // The note shows from the first press in this browser until the next press
    const firstUse = !readPrefs().voiceNoteSeen;
    setNoteVisible(firstUse);
    if (firstUse) updatePrefs({ voiceNoteSeen: true });
    track("voice_used", {});
    let ended = false;
    let session: SpeechSession | null = null;
    session = createSpeechSession({
      Recognition,
      lang: speechLang(navigator),
      base: latest.current.value,
      onText: (text) => latest.current.onChange(text),
      onState: (next) => {
        setState(next);
        if (next.status === "listening") return;
        ended = true;
        if (session && sessionRef.current === session) sessionRef.current = null;
      },
      onDone: () => latest.current.onDone?.(),
    });
    // The browser may have refused to start, in which case the session has already ended
    if (!ended) sessionRef.current = session;
  }, []);

  // Leaving the screen stops the microphone
  useEffect(() => cancel, [cancel]);

  return { support, ...state, noteVisible, toggle, cancel };
}
