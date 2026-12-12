import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import MomentumMeter from "@/components/MomentumMeter";
import DrillPicker from "@/components/DrillPicker";
import PrepScreen from "@/components/PrepScreen";
import DrillActive from "@/components/DrillActive";
import TurnTimeline from "@/components/TurnTimeline";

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

  it("Client uses no winning or losing colours: grey toward Resistant, the accent toward Receptive", () => {
    for (const [score, delta] of [[38, -4], [72, 6]] as const) {
      const html = meter({ mode: "client", score, delta });
      expect(html).not.toMatch(/text-emerald-400|text-red-400|#4b9c6b|#5ab87a|#d4655a|#c44b4b/);
      expect(html).toMatch(/data-testid="momentum-delta" class="[^"]*text-gray-200/);
    }
    expect(meter({ mode: "client", score: 72, delta: 6 })).toContain("#d4a843");
    // Personal keeps green and red
    expect(meter({ score: 72, delta: 6 })).toMatch(/text-emerald-400[\s\S]*#5ab87a/);
    expect(meter({ score: 38, delta: -4 })).toMatch(/text-red-400[\s\S]*#c44b4b/);
  });

  it("shows the reason under the meter only when there is one", () => {
    expect(meter({ mode: "client" })).not.toContain("stance-reason");
    const html = meter({ mode: "client", reason: "Heard the value, still worried about budget." });
    expect(html).toContain('data-testid="stance-reason"');
    expect(html).toContain('aria-live="polite"');
    expect(text(html)).toContain("Heard the value, still worried about budget.");
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["empty", ""],
    ["blank", "   "],
    ["a lone dash", "\u2014"],
    ["a lone hyphen", "-"],
    ["an ellipsis", "\u2026"],
  ])("renders no reason line and no stray mark when the reason is %s", (_label, reason) => {
    for (const mode of ["client", "personal"] as const) {
      const html = meter({ mode, reason });
      expect(html).not.toContain("stance-reason");
      expect(text(html)).not.toMatch(/[\u2014\u2026]/);
    }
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

describe("DrillPicker in Personal", () => {
  const t = text(renderToStaticMarkup(<DrillPicker mode="personal" onSelect={noop} onBack={noop} />));

  it("keeps the game wording: Quick Drills and skill names", () => {
    expect(t).toContain("Quick Drills");
    expect(t).toContain("One turn. One skill. Instant feedback.");
    for (const skill of ["Anchoring", "Countering", "Walking Away", "Reframing"]) expect(t).toContain(skill);
    expect(t).not.toMatch(/Practice one moment|Stating your number/);
  });
});

describe("DrillActive", () => {
  it("labels the other side Counterpart in Client conversations and Opponent in Personal", () => {
    const client = text(renderToStaticMarkup(<DrillActive drillType="anchoring" onBack={noop} onBackToDrills={noop} />));
    expect(client).toContain("Stating your number");
    expect(client).toContain("Counterpart");
    const personal = text(renderToStaticMarkup(<DrillActive mode="personal" drillType="anchoring" onBack={noop} onBackToDrills={noop} />));
    expect(personal).toContain("Anchoring");
    expect(personal).toContain("Opponent");
    expect(personal).not.toMatch(/Counterpart|Stating your number/);
  });
});

describe("TurnTimeline", () => {
  const timeline = (mode?: "client" | "personal") =>
    renderToStaticMarkup(
      <TurnTimeline
        annotations={["Turn 1: Opened well."]}
        details={[{ user: "My ask", them: "Their reply", delta: 6 }]}
        expanded={[1]}
        mode={mode}
      />
    );

  it("Personal keeps Them and Momentum, green for a gain", () => {
    const html = timeline();
    expect(text(html)).toContain("Them:");
    expect(text(html)).toContain("Momentum +6");
    expect(html).toContain("text-emerald-400");
  });

  it("Client reads Client and Stance, in neutral colours", () => {
    const html = timeline("client");
    expect(text(html)).toContain("Client:");
    expect(text(html)).toContain("Stance +6");
    expect(text(html)).not.toMatch(/Them:|Momentum/);
    expect(html).not.toMatch(/text-emerald-400|text-red-400/);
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
