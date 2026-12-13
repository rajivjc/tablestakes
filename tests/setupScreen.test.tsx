import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import SetupScreen, { POSITIONING_LINE } from "@/components/SetupScreen";
import { defaultPresetFor } from "@/lib/game";
import { CLIENT_PACKS } from "@/lib/packs";
import type { GameController } from "@/lib/useGame";
import type { Mode } from "@/lib/modes";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const at = (html: string, id: string) => html.indexOf(`data-testid="${id}"`);
const noop = () => {};

function setup(mode: Mode, over: Partial<GameController> = {}): string {
  const preset = defaultPresetFor(mode);
  const game = {
    setup: {
      scenario: preset.briefing,
      selectedPreset: preset.id,
      strategyChoice: "random",
      difficulty: "medium",
      isCustomScenario: false,
      showStrategies: false,
      planFirst: false,
      mode,
    },
    isClient: mode === "client",
    activePack: mode === "client" ? CLIENT_PACKS[0] : null,
    animateSetup: false,
    resumable: null,
    resumeGame: () => false,
    discardResume: noop,
    changeMode: noop,
    lastGame: null,
    drillRec: null,
    startDrill: noop,
    selectPreset: noop,
    selectCustom: noop,
    handleScenarioChange: noop,
    clearScenario: noop,
    togglePlanFirst: noop,
    startFromSetup: noop,
    startDrillPicker: noop,
    trackStart: noop,
    updateSetup: noop,
    ...over,
  } as unknown as GameController;
  return renderToStaticMarkup(<SetupScreen game={game} />);
}

describe("SetupScreen: positioning line", () => {
  it("leads the Client conversations hero, above the existing hero lines", () => {
    const html = setup("client");
    const t = text(html);
    expect(POSITIONING_LINE).toBe("Practice the conversation. Get feedback you can check.");
    expect(t).toContain(POSITIONING_LINE);
    expect(t.indexOf(POSITIONING_LINE)).toBeLessThan(t.indexOf("Rehearse the client conversation before it happens."));
    expect(t.indexOf("Rehearse the client conversation before it happens.")).toBeLessThan(
      t.indexOf("Renewals, fee pushback, discount requests."),
    );
    // Inside the intro column, once
    expect(at(html, "positioning-line")).toBeGreaterThan(at(html, "setup-intro"));
    expect(at(html, "positioning-line")).toBeLessThan(at(html, "mode-toggle"));
    expect(html.split('data-testid="positioning-line"').length - 1).toBe(1);
  });

  it("is not in Personal: its hero and subtitle are unchanged", () => {
    const t = text(setup("personal"));
    expect(t).not.toContain("Practice the conversation.");
    expect(t).not.toContain("Get feedback you can check.");
    expect(t).toContain("Practice tough negotiations.");
    expect(t).toContain("Six moves. Then the truth about how you did.");
    expect(t).toContain("Opponent Strategy");
    expect(t).toContain("Start negotiation");
    expect(t).toContain("Short on time? One-move drills");
  });
});

describe("SetupScreen: layout", () => {
  for (const mode of ["client", "personal"] as Mode[]) {
    it(`${mode}: phone reading order is unchanged: intro, form, How this works, the Start bar, drills, the footer`, () => {
      const html = setup(mode);
      const ids = ["setup-grid", "setup-intro", "mode-toggle", "setup-form", "setup-how", "setup-bar", "setup-drills", "setup-footer"];
      const pos = ids.map((id) => at(html, id));
      expect(pos.every((v, i) => v > -1 && (i === 0 || v > pos[i - 1]))).toBe(true);
      const t = text(html);
      const start = t.indexOf(mode === "client" ? "Start conversation" : "Start negotiation");
      const plan = t.indexOf("Plan first:");
      // As before the grid: the form's fields, How this works, then Plan first and Start, then
      // the drills link and the legal links
      expect(t.indexOf("How this works")).toBeGreaterThan(t.indexOf("Difficulty"));
      expect(plan).toBeGreaterThan(t.indexOf("How it's built"));
      expect(start).toBeGreaterThan(plan);
      expect(t.indexOf("Short on time?")).toBeGreaterThan(start);
      expect(t.indexOf("Privacy")).toBeGreaterThan(t.indexOf("Short on time?"));
      // The Start bar is not inside the form block: it follows How this works
      expect(html.indexOf('role="switch"')).toBeGreaterThan(at(html, "setup-how"));
      // Each appears once: the desktop placement is grid placement, not a second copy
      for (const once of ["How this works", "Short on time?", "Privacy", "Plan first:"]) {
        expect(t.split(once).length - 1).toBe(1);
      }
      for (const href of ['href="/privacy"', 'href="/terms"', 'href="/about"']) {
        expect(html.split(href).length - 1).toBe(1);
      }
      expect(html.split('role="switch"').length - 1).toBe(1);
    });
  }

  it("places the blocks from lg: intro, How this works and drills left; the form and the sticky Start bar right; the footer under both", () => {
    const html = setup("client");
    const cls = (id: string) => {
      const m = html.match(new RegExp(`data-testid="${id}"[^>]*class="([^"]*)"`)) ?? html.match(new RegExp(`class="([^"]*)"[^>]*data-testid="${id}"`));
      return m ? m[1].split(" ") : [];
    };
    expect(cls("setup-grid")).toEqual(expect.arrayContaining(["lg:grid", "lg:grid-rows-[auto_auto_1fr_auto_auto]"]));
    expect(cls("setup-intro")).toEqual(expect.arrayContaining(["lg:col-start-1", "lg:row-start-1"]));
    expect(cls("setup-how")).toEqual(expect.arrayContaining(["lg:col-start-1", "lg:row-start-2"]));
    expect(cls("setup-drills")).toEqual(expect.arrayContaining(["lg:col-start-1", "lg:row-start-3", "lg:row-span-2"]));
    expect(cls("setup-form")).toEqual(expect.arrayContaining(["lg:col-start-2", "lg:row-start-1", "lg:row-span-3"]));
    expect(cls("setup-bar")).toEqual(expect.arrayContaining(["sticky", "bottom-0", "lg:col-start-2", "lg:row-start-4"]));
    expect(cls("setup-footer")).toEqual(expect.arrayContaining(["lg:col-span-2", "lg:row-start-5"]));
    // The intro no longer sticks: How this works sits under it in the same column
    expect(cls("setup-intro")).not.toContain("lg:sticky");
    // Phones keep the old spacing: the footer takes the column's 32px, no margin override
    expect(cls("setup-footer").some((c) => /^!?-?mt-/.test(c))).toBe(false);
  });

  it("the footer carries Privacy, Terms and the feedback mail link (subject only, no body), in both modes", () => {
    for (const mode of ["client", "personal"] as Mode[]) {
      const html = setup(mode);
      const footer = html.slice(at(html, "setup-footer"));
      const t = text(footer.slice(footer.indexOf(">") + 1, footer.indexOf("</nav>")));
      expect(t).toBe("Privacy · Terms · Send feedback");
      expect(footer).toContain('data-testid="footer-feedback-link"');
      expect(html).toContain('href="mailto:hello@kitarun.com?subject=TableStakes%20feedback"');
      expect(html).not.toMatch(/mailto:[^"]*body=/);
    }
  });

  it("keeps the resume banner above the grid, full width", () => {
    const html = setup("client", {
      resumable: { mode: "client", wrapUpTurn: null, turnNumber: 2 },
    } as unknown as Partial<GameController>);
    expect(at(html, "resume-banner")).toBeGreaterThan(-1);
    expect(at(html, "resume-banner")).toBeLessThan(at(html, "setup-grid"));
    expect(text(html)).toContain("Resume your conversation (Move 3 of 6)");
  });
});
