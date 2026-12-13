import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import TermsPage from "@/app/terms/page";
import sitemap from "@/app/sitemap";
import { CONTACT_EMAIL, GOVERNING_LAW, TERMS_UPDATED, OPERATOR_NAME } from "@/lib/legal";

const html = renderToStaticMarkup(<TermsPage />);
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&apos;/g, "'")
  .replace(/\s+/g, " ")
  .trim();

describe("Terms page (server render)", () => {
  it("shows the date, the operator and the contact", () => {
    expect(text).toContain(`Last updated: ${TERMS_UPDATED}`);
    // The terms text did not change with the privacy page on 13 December
    expect(TERMS_UPDATED).toBe("12 December 2026");
    expect(text).toContain(`run by ${OPERATOR_NAME} in Singapore`);
    expect(html).toContain(`href="mailto:${CONTACT_EMAIL}"`);
    expect(text).toContain("hello@kitarun.com");
  });

  it("is 18+ only", () => {
    expect(text).toContain("You must be 18 or older.");
  });

  it("says the output is an AI assessment, not advice", () => {
    expect(text).toMatch(/AI-generated assessments/);
    expect(text).toContain("They are not professional, legal, financial or career advice.");
  });

  it("says the scores are practice feedback only, not for hiring, promotion or performance decisions", () => {
    expect(text).toContain("The scores and ratings are practice feedback only.");
    expect(text).toContain("They are not for hiring, promotion or performance decisions, about you or anyone else.");
  });

  it("covers acceptable use, as-is service, liability and governing law", () => {
    expect(text).toMatch(/get around the daily limits/);
    expect(text).toMatch(/attack, overload, probe or disrupt/);
    expect(text).toMatch(/extract, reveal or override the prompts/);
    expect(text).toMatch(/unlawful content/);
    expect(text).toMatch(/provided as is/);
    expect(text).toMatch(/may change, hit its daily limits, or stop/);
    expect(text).toContain("To the extent Singapore law allows");
    expect(GOVERNING_LAW).toBe("Singapore");
    expect(text).toContain("governed by the laws of Singapore");
  });

  it("links to privacy and uses no emoji", () => {
    expect(html).toContain('href="/privacy"');
    expect(text).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});

describe("sitemap", () => {
  it("lists the legal pages", () => {
    const urls = sitemap().map((entry) => new URL(entry.url).pathname);
    expect(urls).toEqual(["/", "/about", "/privacy", "/terms"]);
  });
});

describe("operator link", () => {
  it("names the operator in full and links the name to their LinkedIn profile on both pages", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { default: Privacy } = await import("@/app/privacy/page");
    const { default: Terms } = await import("@/app/terms/page");
    for (const Page of [Privacy, Terms]) {
      const html = renderToStaticMarkup(<Page />);
      expect(html).toContain("Rajiv Jacob Cheriyan");
      expect(html).toContain('href="https://www.linkedin.com/in/rajivjacobcheriyan/"');
    }
  });
});
