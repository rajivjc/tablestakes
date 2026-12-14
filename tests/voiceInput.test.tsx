import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SPEECH_REFUSED } from "@/lib/speechInput";
import { VOICE_HINT, VOICE_HINT_DESKTOP, VOICE_LISTENING, VOICE_NOTE, VoiceButton, VoiceStatus, type VoiceView } from "@/components/VoiceInput";
import PrepScreen from "@/components/PrepScreen";
import DrillActive from "@/components/DrillActive";

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ").trim();
const noop = () => {};

const view = (patch: Partial<VoiceView> = {}): VoiceView => ({
  support: "supported",
  touch: true,
  status: "idle",
  error: null,
  noteVisible: false,
  toggle: noop,
  ...patch,
});

describe("VoiceButton", () => {
  it("is a 44px mic button with an accessible name where speech recognition exists", () => {
    const html = renderToStaticMarkup(<VoiceButton speech={view()} fieldLabel="your reply" />);
    expect(html).toContain('data-testid="voice-button"');
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-label="Voice input for your reply"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("min-h-[44px]");
    expect(html).toContain("min-w-[44px]");
  });

  it("becomes a stop control while listening, enabled even while the field is busy", () => {
    const html = renderToStaticMarkup(<VoiceButton speech={view({ status: "listening" })} disabled fieldLabel="your reply" />);
    expect(html).toContain('aria-label="Voice input for your reply"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).not.toMatch(/<button[^>]* disabled=""/);
  });

  it("is disabled with the field when idle", () => {
    const html = renderToStaticMarkup(<VoiceButton speech={view()} disabled fieldLabel="your reply" />);
    expect(html).toMatch(/<button[^>]* disabled=""/);
  });

  it("renders nothing where the browser has no speech recognition, or before the page has run", () => {
    expect(renderToStaticMarkup(<VoiceButton speech={view({ support: "unsupported" })} fieldLabel="x" />)).toBe("");
    expect(renderToStaticMarkup(<VoiceButton speech={view({ support: "unknown" })} fieldLabel="x" />)).toBe("");
  });

  it("renders nothing once the browser has refused speech recognition on this page load", () => {
    expect(renderToStaticMarkup(<VoiceButton speech={view({ support: "refused" })} fieldLabel="x" />)).toBe("");
  });
});

describe("VoiceStatus", () => {
  it("keeps an empty polite live region when idle", () => {
    const html = renderToStaticMarkup(<VoiceStatus speech={view()} />);
    expect(html).toContain('aria-live="polite"');
    expect(text(html)).toBe("");
  });

  it("says it is listening, with a dot that pulses only when motion is allowed", () => {
    const html = renderToStaticMarkup(<VoiceStatus speech={view({ status: "listening" })} />);
    expect(text(html)).toBe(VOICE_LISTENING);
    expect(html).toContain("motion-safe:animate-pulse");
    expect(html).not.toMatch(/(?<!motion-safe:)animate-pulse/);
  });

  it("shows the error line", () => {
    const html = renderToStaticMarkup(
      <VoiceStatus speech={view({ status: "error", error: "No speech heard. Try again, or type instead." })} />
    );
    expect(text(html)).toBe("No speech heard. Try again, or type instead.");
    expect(html).toContain('aria-live="polite"');
  });

  it("shows the first-use note on who turns speech into text", () => {
    const html = renderToStaticMarkup(<VoiceStatus speech={view({ noteVisible: true })} />);
    expect(text(html)).toContain(VOICE_NOTE);
    expect(VOICE_NOTE).toContain("Google in Chrome, Apple in Safari");
    expect(VOICE_NOTE).toContain("TableStakes never receives audio.");
  });

  it("where unsupported on a touch screen shows the keyboard-mic hint once (or not at all when asked)", () => {
    expect(text(renderToStaticMarkup(<VoiceStatus speech={view({ support: "unsupported" })} />))).toBe(VOICE_HINT);
    expect(VOICE_HINT).toBe("To talk instead of typing, use your keyboard's mic.");
    expect(renderToStaticMarkup(<VoiceStatus speech={view({ support: "unsupported" })} hint={false} />)).toBe("");
  });

  it("where unsupported on a computer names the browsers that have it and the computer's dictation", () => {
    const html = renderToStaticMarkup(<VoiceStatus speech={view({ support: "unsupported", touch: false })} />);
    expect(text(html)).toBe(VOICE_HINT_DESKTOP);
    expect(html).toContain('data-testid="voice-hint"');
    expect(VOICE_HINT_DESKTOP).toBe("Voice input works in Chrome, Edge and Safari. In this browser, type or use your computer's dictation.");
    expect(renderToStaticMarkup(<VoiceStatus speech={view({ support: "unsupported", touch: false })} hint={false} />)).toBe("");
  });

  it("once refused: the refusal in the live line on the press that failed, then a still line in place of the mic", () => {
    const failed = renderToStaticMarkup(<VoiceStatus speech={view({ support: "refused", status: "error", error: SPEECH_REFUSED })} />);
    expect(failed).toContain('aria-live="polite"');
    expect(text(failed)).toBe(SPEECH_REFUSED);
    const later = renderToStaticMarkup(<VoiceStatus speech={view({ support: "refused" })} />);
    expect(later).toContain('data-testid="voice-hint"');
    expect(text(later)).toBe(SPEECH_REFUSED);
    expect(renderToStaticMarkup(<VoiceStatus speech={view({ support: "refused" })} hint={false} />)).toBe("");
  });

  it("renders nothing before the page has run in a browser", () => {
    expect(renderToStaticMarkup(<VoiceStatus speech={view({ support: "unknown" })} />)).toBe("");
  });
});

describe("screens with voice input (server render: support not yet known)", () => {
  it("the prep plan's fields keep their labels, now tied to the fields, and no voice UI before the page runs", () => {
    const html = renderToStaticMarkup(<PrepScreen onStart={noop} onBack={noop} mode="client" />);
    expect((html.match(/<textarea/g) ?? []).length).toBe(3);
    expect((html.match(/maxLength="500"/g) ?? []).length).toBe(3);
    expect((html.match(/<label for="/g) ?? []).length).toBe(3);
    expect(html).not.toContain('data-testid="voice-button"');
    expect(html).not.toContain('data-testid="voice-hint"');
    const t = text(html);
    for (const label of ["Fallback", "Your limit", "Opening"]) expect(t).toContain(label);
  });

  it("the drill reply box is named and has no voice UI before the page runs", () => {
    const html = renderToStaticMarkup(<DrillActive drillType="anchoring" onBack={noop} onBackToDrills={noop} />);
    expect(html).toContain('aria-label="Your reply"');
    expect(html).not.toContain('data-testid="voice-button"');
  });
});
