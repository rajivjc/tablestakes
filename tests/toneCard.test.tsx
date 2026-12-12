import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ToneCard, { toneForSession } from "@/components/ToneCard";
import { toneProfile } from "@/lib/tone";

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ").trim();

const MESSAGES = [
  "I think maybe we could just look at something around $150k? Sorry if that's a lot.",
  "My number is 165k. I need an answer by Friday.",
  "Give me 12% and a 3 week start.",
];

describe("ToneCard (server render)", () => {
  const html = render(<ToneCard profile={toneProfile(MESSAGES)} />);
  const t = text(html);

  it("shows the overall confidence as a number and a word", () => {
    // per message 45, 90, 83 → mean 72.7 → 73, "mixed"
    expect(t).toContain("Confidence 73 (mixed)");
  });

  it("renders a 6-cell per-turn strip with values and dashes for missing turns", () => {
    expect((html.match(/<li /g) ?? []).length).toBe(6);
    expect(html).toContain('aria-label="Turn 1: 45, tentative"');
    expect(html).toContain('aria-label="Turn 2: 90, firm"');
    expect(html).toContain('aria-label="Turn 4: no message"');
    expect(t).toMatch(/T1 45 T2 90 T3 83 T4 — T5 — T6 —/);
  });

  it("shows the summary line and the phrases to cut", () => {
    expect(t).toContain("Three hedges in three moves. Say the number and stop.");
    expect(t).toMatch(/Cut: ‘i think’ ‘maybe’/);
  });

  it("uses no subtle-coloured text and no emoji", () => {
    expect(html).not.toMatch(/text-subtle/);
    expect(t).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });

  it("renders an empty profile without crashing", () => {
    const empty = text(render(<ToneCard profile={toneProfile([])} />));
    expect(empty).toContain("Confidence —");
    expect(empty).toContain("Nothing to score yet.");
    expect(empty).not.toContain("Cut:");
  });

  it("re-exports toneForSession for stored messages", () => {
    const profile = toneForSession([
      { role: "user", content: "My number is 165k." },
      { role: "assistant", content: "Maybe." },
    ]);
    expect(text(render(<ToneCard profile={profile} />))).toContain("T1 75");
  });
});
