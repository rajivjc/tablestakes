import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PassOffer, { PASS_PRICE_USD } from "@/components/PassOffer";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("PassOffer (Week Pass interest test)", () => {
  const html = renderToStaticMarkup(<PassOffer />);

  it("shows the offer with the price constant and a 44px button", () => {
    expect(text(html)).toContain("A real negotiation coming up?");
    expect(text(html)).toContain(`Get the pass: $${PASS_PRICE_USD}`);
    expect(html).toMatch(/data-testid="pass-offer-button"[^>]*min-h-\[44px\]|min-h-\[44px\][^>]*data-testid="pass-offer-button"/);
    expect(text(html)).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });

  it("has the honest note in source, and only the two offer events", () => {
    const src = readFileSync(join(__dirname, "..", "components", "PassOffer.tsx"), "utf8");
    expect(src).toContain("Nothing was charged, and nothing about you was stored.");
    const events = [...src.matchAll(/track\("(\w+)"/g)].map((m) => m[1]);
    expect(events.sort()).toEqual(["pass_offer_clicked", "pass_offer_viewed"]);
    expect(src).not.toMatch(/fetch\(|localStorage|sessionStorage|document\.cookie/);
  });
});
