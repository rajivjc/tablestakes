import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Home from "@/app/page";
import { CLIENT_PACKS } from "@/lib/packs";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

// The page's first render (before any effect: no storage read, no saved game) after the split
// into lib/useGame.ts and the screen components
describe("Home: first render", () => {
  const html = renderToStaticMarkup(<Home />);

  it("shows setup in Client conversations with the first pack selected", () => {
    expect(html).toContain('data-testid="setup-screen"');
    expect(html).toContain('data-testid="mode-toggle"');
    expect(html).toContain('data-testid="pack-details"');
    expect(text(html)).toContain("Rehearse the client conversation before it happens.");
    expect(text(html)).toContain(CLIENT_PACKS[0].userRole);
    expect(text(html)).toContain("Start conversation");
    // The setup screen does not fade in on the first paint (it holds the LCP element)
    expect(html).not.toContain("screen-enter");
  });

  it("offers no History link, resume banner, return strip or overlay before storage is read", () => {
    expect(text(html)).not.toMatch(/\bHistory\b/);
    expect(html).not.toContain('data-testid="resume-banner"');
    expect(html).not.toContain('data-testid="return-strip"');
    expect(html).not.toContain('data-testid="analyzing-overlay"');
    expect(html).not.toContain('role="alertdialog"');
  });

  it("uses the wide frame on setup", () => {
    expect(html).toContain("max-w-lg lg:max-w-5xl");
  });
});
