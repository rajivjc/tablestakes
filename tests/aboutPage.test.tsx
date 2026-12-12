import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import AboutPage from "@/app/about/page";

const text = renderToStaticMarkup(<AboutPage />)
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&apos;/g, "'")
  .replace(/\s+/g, " ")
  .trim();

describe("About page (server render)", () => {
  it("explains sealed sessions in plain words", () => {
    expect(text).toContain("Sealed sessions");
    expect(text).toMatch(/sealed token your browser cannot read or change/);
    expect(text).toMatch(/invented or edited reply is refused before it is scored/);
  });

  it("makes no claim the product cannot back", () => {
    expect(text).not.toMatch(/\b(accurate|validated|certified|readiness|compliance review)\b/i);
  });
});
