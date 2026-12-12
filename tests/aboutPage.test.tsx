import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import AboutPage from "@/app/about/page";
import { COMPETENCIES } from "@/lib/rubric";
import { RUBRIC_ANCHORS } from "@/lib/server/rubric";

const html = renderToStaticMarkup(<AboutPage />);
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&apos;/g, "'")
  .replace(/&quot;/g, '"')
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

  it("has the assessment and judge sections, linkable by id, in that order before the architecture", () => {
    expect(html).toContain('id="assessment"');
    expect(html).toContain('id="judge-testing"');
    const a = text.indexOf("How the assessment works");
    const j = text.indexOf("How the judge is tested");
    const arch = text.indexOf("04 Architecture");
    expect(a).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(a);
    expect(arch).toBeGreaterThan(j);
  });

  it("names the three roles: client, stance observer, judge", () => {
    expect(text).toContain("The client Plays the other side in character");
    expect(text).toMatch(/The stance observer .*not part of the score/);
    expect(text).toMatch(/The judge One call after the sixth exchange, at temperature 0/);
    expect(text).toContain("It is not told the difficulty, and it gives no overall number.");
    expect(text).toContain("Difficulty plays no part in the reading; it changes only how the other side behaves.");
    expect(text).not.toContain("same reading at any setting");
  });

  it("lists the rubric: six competencies with their observable descriptions and the four levels", () => {
    for (const c of COMPETENCIES) {
      expect(text).toContain(c.label);
      expect(text).toContain(RUBRIC_ANCHORS[c.id].observable);
    }
    for (const level of ["0 Not observed", "1 Weak", "2 Competent", "3 Strong"]) expect(text).toContain(level);
    expect(text).toContain(RUBRIC_ANCHORS.positions.strong);
    expect(text).toContain(RUBRIC_ANCHORS.positions.level1Needs);
    expect(text).toMatch(/This is rubric v2: each level comes with examples of what counts and what does not/);
  });

  it("explains verbatim evidence checking, the computed overall and the seal", () => {
    expect(text).toMatch(/checks every quote against your message for that turn/);
    expect(text).toMatch(/A quote it cannot find is dropped, and a rating left without one becomes not observed/);
    expect(text).toMatch(/The judge gives no number\. The overall is the mean of the observed levels/);
    expect(text).toMatch(/an invented or edited reply never reaches the score/);
    expect(text).toMatch(/It does not stop a retry/);
  });

  it("says what the score is not", () => {
    expect(text).toContain("Practice feedback, not a performance rating.");
    expect(text).toContain("Not for hiring, promotion or performance decisions about anyone.");
    expect(text).toMatch(/no expert has rated these conversations/);
  });

  it("keeps the v1 live run as history with its date, n and known weaknesses, and says v2 is in validation", () => {
    expect(text).toContain("Rubric v1 · live run, 12 December 2026 · n = 280 judge calls (14 conversations × 20 runs) · temperature 0");
    expect(text).toMatch(/it measured rubric v1, the first version of the scorecard/);
    expect(text).toMatch(/rubric v2 \(rewritten descriptions with examples, and a calibration paragraph in its prompt\), which is in validation/);
    expect(text).toMatch(/no v2 numbers are published here yet\. The v1 results are kept below as history\./);
    expect(text).toMatch(/Known weaknesses of v1\./);
    expect(text).toMatch(/same level for every skill on every repeat run/);
    expect(text).toMatch(/no conversation labelled weak scored above one labelled strong/);
    expect(text).toMatch(/coarse between mediocre and weak/);
    // No v2 figures anywhere: the only run published is v1's
    expect(text).not.toMatch(/Rubric v2 ·|v2 run|rubric v2 scored/i);
    expect(text).toMatch(/one of four single-line changes did not move the skill it targeted/);
    expect(text).toMatch(/synthetic and ranked by the author, not by expert raters/);
    expect(text).not.toMatch(/In validation/);
  });

  it("describes the drills: 21 client drills over seven moments, graded per competency; Personal keeps 16", () => {
    expect(text).toMatch(/In Client conversations there are 21, three for each of seven moments/);
    expect(text).toMatch(/graded against the one rubric competency it practises/);
    expect(text).toMatch(/Personal keeps the original 16/);
    // No live run of the drill grader yet: no numbers, and said plainly
    expect(text).toMatch(/The client drill grader has had no run of its own yet either: it is in validation\./);
  });

  it("uses no emoji", () => {
    expect(text).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
