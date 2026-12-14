import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SPEECH_LANG,
  STOP_GRACE_MS,
  MIC_BLOCKED,
  SPEECH_REFUSED,
  createSpeechSession,
  joinSpeech,
  resetSpeechRefusedForTests,
  speechRefused,
  subscribeSpeechRefused,
  recognitionCtorOf,
  speechErrorMessage,
  speechLang,
  transcriptOf,
  type RecognitionLike,
  type RecognitionResultListLike,
  type SpeechState,
} from "@/lib/speechInput";

/** A recognition result list as the browser builds it: [transcript, isFinal] per result. */
function results(...items: Array<[string, boolean]>): RecognitionResultListLike {
  const list: Record<number, unknown> & { length: number } = { length: items.length };
  items.forEach(([transcript, isFinal], i) => {
    list[i] = { isFinal, length: 1, 0: { transcript } };
  });
  return list as unknown as RecognitionResultListLike;
}

/** A fake SpeechRecognition: records calls and lets the test fire the browser's events. */
class FakeRecognition implements RecognitionLike {
  static instances: FakeRecognition[] = [];
  static failStart = false;
  static failStop = false;
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 0;
  onresult: RecognitionLike["onresult"] = null;
  onerror: RecognitionLike["onerror"] = null;
  onend: RecognitionLike["onend"] = null;
  started = 0;
  stopped = 0;
  aborted = 0;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start() {
    if (FakeRecognition.failStart) throw new Error("InvalidStateError");
    this.started++;
  }
  stop() {
    if (FakeRecognition.failStop) throw new Error("InvalidStateError");
    this.stopped++;
  }
  abort() {
    this.aborted++;
  }
  // The browser's side
  hear(...items: Array<[string, boolean]>) {
    this.onresult?.({ results: results(...items) });
  }
  fail(error: string) {
    this.onerror?.({ error });
  }
  end() {
    this.onend?.();
  }
}

function startSession(base = "") {
  const texts: string[] = [];
  const states: SpeechState[] = [];
  const onDone = vi.fn();
  const session = createSpeechSession({
    Recognition: FakeRecognition,
    lang: "en-GB",
    base,
    onText: (t) => texts.push(t),
    onState: (s) => states.push(s),
    onDone,
  });
  const rec = FakeRecognition.instances[FakeRecognition.instances.length - 1];
  return { session, rec, texts, states, onDone, last: () => states[states.length - 1] };
}

beforeEach(() => {
  resetSpeechRefusedForTests();
  FakeRecognition.instances = [];
  FakeRecognition.failStart = false;
  FakeRecognition.failStop = false;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("feature detection and language", () => {
  it("finds the standard constructor, else the prefixed one, else none (unsupported)", () => {
    class Std {}
    class Prefixed {}
    expect(recognitionCtorOf({ SpeechRecognition: Std, webkitSpeechRecognition: Prefixed })).toBe(Std);
    expect(recognitionCtorOf({ webkitSpeechRecognition: Prefixed })).toBe(Prefixed);
    expect(recognitionCtorOf({})).toBeNull();
    expect(recognitionCtorOf({ webkitSpeechRecognition: "yes" })).toBeNull();
    expect(recognitionCtorOf(undefined)).toBeNull();
    expect(recognitionCtorOf(null)).toBeNull();
  });

  it("uses the browser's language, falling back to en-US", () => {
    expect(speechLang({ language: "en-GB" })).toBe("en-GB");
    expect(speechLang({ language: "zh-Hant-TW" })).toBe("zh-Hant-TW");
    expect(speechLang({ language: "" })).toBe(DEFAULT_SPEECH_LANG);
    expect(speechLang({ language: "not a tag" })).toBe(DEFAULT_SPEECH_LANG);
    expect(speechLang({})).toBe(DEFAULT_SPEECH_LANG);
    expect(speechLang(undefined)).toBe("en-US");
  });
});

describe("transcriptOf and joinSpeech", () => {
  it("joins every result's first alternative, trimmed, with single spaces", () => {
    expect(transcriptOf(results(["We can", true], [" do forty ", false]))).toBe("We can do forty");
    expect(transcriptOf(results(["", true], ["  ", false]))).toBe("");
    expect(transcriptOf(results())).toBe("");
  });

  it("appends to the field's text with one space when needed", () => {
    expect(joinSpeech("", "hello")).toBe("hello");
    expect(joinSpeech("I hear you.", "What changed?")).toBe("I hear you. What changed?");
    expect(joinSpeech("I hear you. ", "What changed?")).toBe("I hear you. What changed?");
    expect(joinSpeech("Line one\n", "line two")).toBe("Line one\nline two");
    expect(joinSpeech("Kept", "   ")).toBe("Kept");
  });
});

describe("speechErrorMessage", () => {
  it("gives one honest line per error, and none for our own abort", () => {
    expect(speechErrorMessage("not-allowed")).toBe("The microphone is blocked. Allow it in your browser's settings, or type instead.");
    expect(speechErrorMessage("not-allowed")).toBe(MIC_BLOCKED);
    // The browser refusing speech recognition itself is not a blocked microphone: allowing it would not help
    expect(speechErrorMessage("service-not-allowed")).toBe(SPEECH_REFUSED);
    expect(SPEECH_REFUSED).not.toBe(MIC_BLOCKED);
    expect(SPEECH_REFUSED).toMatch(/dictation/);
    expect(speechErrorMessage("no-speech")).toBe("No speech heard. Try again, or type instead.");
    expect(speechErrorMessage("audio-capture")).toBe("No microphone found. Type instead.");
    expect(speechErrorMessage("network")).toMatch(/speech service did not answer/);
    expect(speechErrorMessage("something-new")).toBe("Voice input stopped. Type instead.");
    expect(speechErrorMessage("aborted")).toBeNull();
    for (const code of ["not-allowed", "service-not-allowed", "no-speech", "audio-capture", "network", "language-not-supported", "x"]) {
      const line = speechErrorMessage(code)!;
      expect(line.split(/\s+/).length).toBeLessThanOrEqual(14);
      expect(line).not.toMatch(/[!]|sorry|oops/i);
    }
  });
});

describe("createSpeechSession", () => {
  it("start: configures the recognition (language, continuous, interim) and reports listening", () => {
    const { rec, states } = startSession();
    expect(rec.started).toBe(1);
    expect(rec.lang).toBe("en-GB");
    expect(rec.continuous).toBe(true);
    expect(rec.interimResults).toBe(true);
    expect(rec.maxAlternatives).toBe(1);
    expect(states).toEqual([{ status: "listening", error: null }]);
  });

  it("interim: appends the words as they are heard, after what was already typed", () => {
    const { rec, texts } = startSession("Thanks for that.");
    rec.hear(["so the", false]);
    rec.hear(["so the delay", false]);
    expect(texts).toEqual(["Thanks for that. so the", "Thanks for that. so the delay"]);
  });

  it("final: keeps the final words, and the session ends idle with the text left to edit", () => {
    const { rec, texts, last, onDone } = startSession("");
    rec.hear(["So the delay hurt", true], [" your board review", false]);
    rec.hear(["So the delay hurt", true], [" your board review.", true]);
    expect(texts[texts.length - 1]).toBe("So the delay hurt your board review.");
    rec.end();
    expect(last()).toEqual({ status: "idle", error: null });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("never sends: the only output is the field's text and the state", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { rec } = startSession();
    rec.hear(["hello", true]);
    rec.end();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("stop: asks the browser to stop, keeps late final words, then ends idle", () => {
    const { session, rec, texts, last } = startSession("");
    rec.hear(["we can do", false]);
    session.stop();
    expect(rec.stopped).toBe(1);
    expect(last().status).toBe("listening");
    rec.hear(["we can do forty", true]);
    rec.end();
    expect(texts[texts.length - 1]).toBe("we can do forty");
    expect(last()).toEqual({ status: "idle", error: null });
  });

  it("stop: finishes anyway if the browser never sends its end event", () => {
    vi.useFakeTimers();
    const { session, rec, last } = startSession("");
    rec.hear(["hello", true]);
    session.stop();
    vi.advanceTimersByTime(STOP_GRACE_MS - 1);
    expect(last().status).toBe("listening");
    expect(rec.aborted).toBe(0);
    vi.advanceTimersByTime(1);
    expect(last()).toEqual({ status: "idle", error: null });
    // The recognition is released, so the microphone does not stay open behind an idle button
    expect(rec.aborted).toBe(1);
    // A late end event changes nothing
    rec.end();
    expect(last()).toEqual({ status: "idle", error: null });
  });

  it("stop: a browser whose stop throws finishes at once and releases the recognition", () => {
    const { session, rec, last, onDone } = startSession("");
    rec.hear(["hello", true]);
    FakeRecognition.failStop = true;
    session.stop();
    expect(last()).toEqual({ status: "idle", error: null });
    expect(rec.aborted).toBe(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("stop: the browser's own end event needs no abort", () => {
    const { session, rec, last } = startSession("");
    rec.hear(["hello", true]);
    session.stop();
    rec.end();
    expect(last()).toEqual({ status: "idle", error: null });
    expect(rec.aborted).toBe(0);
  });

  it("error: permission denied ends in an error with one honest line", () => {
    const { rec, texts, last, onDone } = startSession("typed");
    rec.fail("not-allowed");
    rec.end();
    expect(last()).toEqual({ status: "error", error: speechErrorMessage("not-allowed") });
    expect(texts).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("error: a denied microphone does not mark speech recognition refused (allowing it and pressing again works)", () => {
    const { rec } = startSession();
    rec.fail("not-allowed");
    rec.end();
    expect(speechRefused()).toBe(false);
  });

  it("error: the browser refusing speech recognition ends in its own line and marks the page load refused", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSpeechRefused(listener);
    const { rec, last, onDone } = startSession("typed");
    expect(speechRefused()).toBe(false);
    rec.fail("service-not-allowed");
    expect(listener).not.toHaveBeenCalled();
    rec.end();
    expect(last()).toEqual({ status: "error", error: SPEECH_REFUSED });
    expect(speechRefused()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    // A second refusal does not notify again
    const second = startSession();
    second.rec.fail("service-not-allowed");
    second.rec.end();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("error: a refusal followed by a later different error keeps the later line, and is not marked", () => {
    const { rec, last } = startSession();
    rec.fail("service-not-allowed");
    rec.fail("network");
    rec.end();
    expect(last()).toEqual({ status: "error", error: speechErrorMessage("network") });
    expect(speechRefused()).toBe(false);
  });

  it("error: no speech (the browser's error, or an end with nothing heard)", () => {
    const a = startSession();
    a.rec.fail("no-speech");
    a.rec.end();
    expect(a.last()).toEqual({ status: "error", error: "No speech heard. Try again, or type instead." });
    const b = startSession();
    b.rec.end();
    expect(b.last()).toEqual({ status: "error", error: "No speech heard. Try again, or type instead." });
  });

  it("error: a no-speech error after words were heard keeps the words and ends idle", () => {
    const { rec, texts, last } = startSession();
    rec.hear(["fine", true]);
    rec.fail("no-speech");
    rec.end();
    expect(texts).toEqual(["fine"]);
    expect(last()).toEqual({ status: "idle", error: null });
  });

  it("error: a browser that refuses to start ends in an error at once", () => {
    FakeRecognition.failStart = true;
    const { states } = startSession();
    expect(states[states.length - 1]).toEqual({ status: "error", error: "Voice input stopped. Type instead." });
  });

  it("cancel: aborts, ends idle, and ignores anything still coming (a send never gets late words)", () => {
    const { session, rec, texts, last, onDone } = startSession("");
    rec.hear(["first", false]);
    session.cancel();
    expect(rec.aborted).toBe(1);
    expect(last()).toEqual({ status: "idle", error: null });
    rec.hear(["first words after send", true]);
    rec.fail("aborted");
    rec.end();
    expect(texts).toEqual(["first"]);
    expect(last()).toEqual({ status: "idle", error: null });
    expect(onDone).not.toHaveBeenCalled();
    // Cancelling twice is harmless
    session.cancel();
    expect(rec.aborted).toBe(1);
  });

  it("only one session listens at a time: starting another cancels the first", () => {
    const first = startSession("A");
    const second = startSession("B");
    expect(first.rec.aborted).toBe(1);
    expect(first.last()).toEqual({ status: "idle", error: null });
    first.rec.hear(["late", true]);
    expect(first.texts).toEqual([]);
    second.rec.hear(["words", true]);
    expect(second.texts).toEqual(["B words"]);
  });
});
