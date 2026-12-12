import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import MomentumMeter from "@/components/MomentumMeter";
import DrillPicker from "@/components/DrillPicker";
import PrepScreen from "@/components/PrepScreen";

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};

describe("MomentumMeter", () => {
  const meter = (props: Partial<Parameters<typeof MomentumMeter>[0]> = {}) =>
    renderToStaticMarkup(<MomentumMeter score={38} delta={-4} completed={2} totalTurns={6} {...props} />);

  it("Personal keeps the momentum wording", () => {
    const t = text(meter());
    expect(t).toContain("Slight disadvantage");
    expect(t).toContain("Them");
    expect(t).toContain("You");
    expect(t).not.toContain("Client stance");
    expect(t).not.toContain("Resistant");
  });

  it("Client reads as the client's stance with neutral labels", () => {
    const html = meter({ mode: "client" });
    const t = text(html);
    expect(t).toContain("Client stance");
    expect(t).toContain("Guarded");
    expect(t).toContain("Resistant");
    expect(t).toContain("Receptive");
    expect(t).not.toMatch(/\bThem\b|Slight disadvantage/);
    // No red for a resistant client: the label is neutral grey
    expect(html).not.toContain("text-red-400\" data-testid=\"momentum-label\"");
    expect(html).toMatch(/data-testid="momentum-label" class="[^"]*text-gray-200/);
  });

  it.each([
    [10, "Resistant"],
    [50, "Neutral"],
    [60, "Open"],
    [90, "Receptive"],
  ])("Client at %i shows %s", (score, label) => {
    expect(meter({ mode: "client", score })).toMatch(new RegExp(`data-testid="momentum-label"[^>]*>${label}<`));
  });

  it("shows the reason under the meter only when there is one", () => {
    expect(meter({ mode: "client" })).not.toContain("stance-reason");
    const html = meter({ mode: "client", reason: "Heard the value, still worried about budget." });
    expect(html).toContain('data-testid="stance-reason"');
    expect(html).toContain('aria-live="polite"');
    expect(text(html)).toContain("Heard the value, still worried about budget.");
  });
});

describe("DrillPicker", () => {
  const t = text(renderToStaticMarkup(<DrillPicker onSelect={noop} onBack={noop} />));

  it("uses client-moment labels with the skill name underneath", () => {
    expect(t).toContain("Practice one moment");
    for (const label of ["Stating your number", "Answering a number that doesn’t work", "Saying no", "Moving the talk off price"]) {
      expect(t).toContain(label);
    }
    for (const skill of ["Anchoring", "Countering", "Walking Away", "Reframing"]) {
      expect(t.toLowerCase()).toContain(skill.toLowerCase());
    }
    expect(t).not.toMatch(/opponent/i);
  });
});

describe("PrepScreen", () => {
  it("Personal keeps the game plan wording", () => {
    const t = text(renderToStaticMarkup(<PrepScreen onStart={noop} onBack={noop} />));
    expect(t).toContain("Your Game Plan");
    expect(t).toContain("BATNA");
    expect(t).toContain("Walk-Away Point");
    expect(t).toContain("Start Negotiation");
  });

  it("Client uses meeting-plan wording", () => {
    const t = text(renderToStaticMarkup(<PrepScreen mode="client" onStart={noop} onBack={noop} />));
    expect(t).toContain("Your meeting plan");
    expect(t).toContain("Fallback");
    expect(t).toContain("Your limit");
    expect(t).toContain("Start conversation");
    expect(t).not.toMatch(/BATNA|Game Plan|opponent/);
  });
});
