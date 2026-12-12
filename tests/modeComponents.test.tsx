import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import MomentumMeter from "@/components/MomentumMeter";
import DrillPicker from "@/components/DrillPicker";
import PrepScreen from "@/components/PrepScreen";
import DrillActive from "@/components/DrillActive";
import TurnTimeline from "@/components/TurnTimeline";
import SkillRadar from "@/components/SkillRadar";
import { clientSkillProfile, skillProfile } from "@/lib/skills";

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

  it("groups the 21 client drills by the seven moments, in conversation order, numbered 01 to 07", () => {
    const html = renderToStaticMarkup(<DrillPicker onSelect={noop} onBack={noop} />);
    const rows = [...html.matchAll(/data-testid="drill-row-([a-z-]+)"/g)].map((m) => m[1]);
    expect(rows).toEqual(["discovery", "listening", "reframing", "countering", "anchoring", "walking-away", "closing"]);
    const order = [
      "Opening with a question",
      "Showing you heard them",
      "Moving the talk off price",
      "Answering a number that doesn’t work",
      "Stating your number",
      "Saying no",
      "Ending with a next step",
    ].map((m) => t.indexOf(m));
    expect(order.every((i, k) => i > -1 && (k === 0 || i > order[k - 1]))).toBe(true);
    for (const line of [
      "Ask about their situation before you pitch.",
      "Say back what they said before you answer.",
      "Name what happens next, who does it and by when.",
    ]) {
      expect(t).toContain(line);
    }
    expect(t).toMatch(/01 Opening with a question.*07 Ending with a next step/);
    // Before any history: each moment says it has 3 drills
    expect((t.match(/3 drills/g) ?? []).length).toBe(7);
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

  it("shows exactly today's four types, numbered 01 to 04, and none of the client moments", () => {
    const html = renderToStaticMarkup(<DrillPicker mode="personal" onSelect={noop} onBack={noop} />);
    const rows = [...html.matchAll(/data-testid="drill-row-([a-z-]+)"/g)].map((m) => m[1]);
    expect(rows).toEqual(["anchoring", "countering", "walking-away", "reframing"]);
    expect(t).toMatch(/01 Anchoring Set the opening frame 02 Countering .* 03 Walking Away .* 04 Reframing Shift the conversation/);
    expect(t).not.toMatch(/Discovery|Listening|Closing|Opening with a question|drills/);
  });
});

describe("DrillActive", () => {
  it("labels the other side Client in Client conversations and Opponent in Personal", () => {
    const client = text(renderToStaticMarkup(<DrillActive drillType="anchoring" onBack={noop} onBackToDrills={noop} />));
    expect(client).toContain("Stating your number");
    expect(client).toContain("Client");
    expect(client).not.toContain("Opponent");
    const personal = text(renderToStaticMarkup(<DrillActive mode="personal" drillType="anchoring" onBack={noop} onBackToDrills={noop} />));
    expect(personal).toContain("Anchoring");
    expect(personal).toContain("Opponent");
    expect(personal).not.toMatch(/Counterpart|Stating your number/);
  });

  it("opens a requested client drill, and ignores one from the other mode or type", () => {
    const html = renderToStaticMarkup(
      <DrillActive drillType="closing" scenarioId="client-closing-3" onBack={noop} onBackToDrills={noop} />
    );
    expect(text(html)).toContain("Agreed in Principle");
    expect(text(html)).toContain("Ending with a next step");
    expect(html).toContain('placeholder="Name the next step..."');
    // A Personal id in Client mode, or a client id of another type, falls back to a client drill of the type
    for (const scenarioId of ["anchoring-1", "client-discovery-1"]) {
      const t = text(renderToStaticMarkup(<DrillActive drillType="anchoring" scenarioId={scenarioId} onBack={noop} onBackToDrills={noop} />));
      expect(t).not.toMatch(/Salary Negotiation Opening|New-Business First Call/);
      expect(t).toMatch(/Ballpark on a New Project|Stating the Renewal Price|Pricing a Scope Change/);
    }
  });

  it("draws Personal drills from the original 16 only, and client drills from the 21", () => {
    const personalTitles = ["Salary Negotiation Opening", "Freelance Project Pricing", "Used Car Purchase", "Vendor Partnership Terms"];
    for (let i = 0; i < 12; i++) {
      const p = text(renderToStaticMarkup(<DrillActive mode="personal" drillType="anchoring" onBack={noop} onBackToDrills={noop} />));
      expect(personalTitles.some((title) => p.includes(title))).toBe(true);
      const c = text(renderToStaticMarkup(<DrillActive drillType="anchoring" onBack={noop} onBackToDrills={noop} />));
      expect(personalTitles.some((title) => c.includes(title))).toBe(false);
    }
  });
});

describe("DrillActive client follow-ups", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A localStorage holding these client drill results (newest first). */
  function stubDrills(ids: string[]) {
    const store = new Map<string, string>();
    store.set(
      "tablestakes-drills",
      JSON.stringify(
        ids.map((scenarioId, i) => ({
          schemaVersion: 2,
          id: `r${i}`,
          timestamp: 1000 - i,
          mode: "client",
          type: "walking-away",
          scenarioId,
          scenarioTitle: "x",
          userResponse: "x",
          score: 50,
          verdict: "",
          whatWorked: [],
          whatToImprove: [],
        }))
      )
    );
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    });
  }

  it("says fallback in Client and BATNA in Personal", () => {
    const client = text(renderToStaticMarkup(<DrillActive drillType="walking-away" onBack={noop} onBackToDrills={noop} />));
    expect(client).toContain("Your fallback:");
    expect(client).not.toContain("BATNA");
    const personal = text(renderToStaticMarkup(<DrillActive mode="personal" drillType="walking-away" onBack={noop} onBackToDrills={noop} />));
    expect(personal).toContain("Your BATNA:");
    expect(personal).not.toContain("fallback");
  });

  it("opens the client drill not yet practised, else the one practised longest ago", () => {
    stubDrills(["client-walking-away-1", "client-walking-away-3"]);
    for (let i = 0; i < 5; i++) {
      const t = text(renderToStaticMarkup(<DrillActive drillType="walking-away" onBack={noop} onBackToDrills={noop} />));
      expect(t).toContain("Unlimited Revisions and All the Risk");
    }
    stubDrills(["client-walking-away-2", "client-walking-away-1", "client-walking-away-3"]);
    const t = text(renderToStaticMarkup(<DrillActive drillType="walking-away" onBack={noop} onBackToDrills={noop} />));
    expect(t).toContain("Renewal Squeeze");
  });
});

describe("SkillRadar", () => {
  it("Personal keeps four axes; Client draws the six competencies", () => {
    const personal = renderToStaticMarkup(<SkillRadar profile={skillProfile([], [{ id: "d", timestamp: 1, type: "anchoring", scenarioId: "anchoring-1", scenarioTitle: "x", userResponse: "x", score: 60, verdict: "", whatWorked: [], whatToImprove: [] }])} />);
    expect(personal).toContain('data-axes="4"');
    expect(personal).toContain('viewBox="0 0 340 280"');
    expect(text(personal)).toMatch(/ANCHORING .*COUNTERING .*WALKING AWAY .*REFRAMING/);

    const profile = clientSkillProfile([], [
      { id: "c", timestamp: 1, mode: "client", type: "closing", scenarioId: "client-closing-1", scenarioTitle: "x", userResponse: "x", score: 40, verdict: "", whatWorked: [], whatToImprove: [] },
    ]);
    const client = renderToStaticMarkup(<SkillRadar mode="client" profile={profile} />);
    expect(client).toContain('data-axes="6"');
    expect(client).toContain('viewBox="0 0 400 280"');
    const t = text(client);
    expect(t).toMatch(/DISCOVERY .*LISTENING .*VALUE FRAMING .*OBJECTIONS .*POSITIONS .*CLOSING/);
    expect(t).toContain("Weakest: closing (40)");
    expect(t).toContain("1 drill results");
    // Six-sided grid
    const grid = client.match(/<polygon points="([^"]+)" fill="none"/)![1];
    expect(grid.split(" ")).toHaveLength(6);
    // The screen-reader table names competencies in Client and skills in Personal
    expect(client).toContain("<caption>Competency scores, 0 to 100</caption>");
    expect(client).toContain('<th scope="col">Competency</th>');
    expect(personal).toContain("<caption>Skill scores, 0 to 100</caption>");
    expect(personal).toContain('<th scope="col">Skill</th>');
  });

  it("renders nothing for a client profile with no evidence", () => {
    expect(renderToStaticMarkup(<SkillRadar mode="client" profile={clientSkillProfile([], [])} />)).toBe("");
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
