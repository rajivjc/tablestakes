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
    // One scored guess per session
    expect(text).toMatch(/A Random game's strategy guess is scored once per session: the first review of the session uses it/);
    expect(text).toMatch(/still names the strategy but scores no guess/);
    expect(text).toMatch(/one-way hash of the session id for at most 2 days, and if it cannot record it, the guess is not scored/);
    expect(text).toMatch(/invented or edited reply, or a changed or swapped opening, is refused before it is scored/);
    // A client pack's opening line is signed too, and the open request is listed
    expect(text).toMatch(/signs every reply, including a client pack's opening line/);
    expect(text).toMatch(/four handlers picked by a type field: open, turn, debrief and drill/);
    // Each pack has three opening lines; the server picks one and seals which
    expect(text).toMatch(/with one of three fixed first lines written for that client, picked at random by the server, and makes no model call/);
    expect(text).toMatch(/the server picks one of the pack's three and seals which/);
    expect(text).not.toMatch(/the client's fixed first line/);
  });

  it("says a curveball is skipped on a wrap-up turn", () => {
    expect(text).toContain("If you wrap up a client conversation on the curveball's turn, it is skipped");
  });

  it("says who made this, with the operator's name, LinkedIn and the feedback email", () => {
    expect(html).toContain('id="who-made-this"');
    expect(text).toContain("08 Who made this");
    expect(text).toContain(
      "TableStakes is made and run by Rajiv Jacob Cheriyan . Feedback, a bug, or a review you think was unfair: hello@kitarun.com ."
    );
    expect(html).toContain('href="https://www.linkedin.com/in/rajivjacobcheriyan/"');
    expect(html).toContain('href="mailto:hello@kitarun.com?subject=TableStakes%20feedback"');
    // Last, after the privacy section
    expect(text.indexOf("08 Who made this")).toBeGreaterThan(text.indexOf("07 Privacy"));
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
    expect(text).toMatch(/The judge One call after the last exchange \(the sixth, or earlier in a client conversation you wrapped up\), at temperature 0/);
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

  it("says a replay is practice and does not count toward the averages", () => {
    expect(text).toMatch(/you can replay from any of your turns and play on from there/);
    expect(text).toMatch(/open a turn to replay it\. The review also suggests one turn, where the client's stance \(in Personal, the momentum\) fell most, if that turn can be replayed\./);
    expect(text).toMatch(/Later, from History, while the session is under 24 hours old, you can replay from turn 2 on \(turn 1 too in a client pack's game\)\./);
    expect(text).toMatch(/A replay is practice: it is saved under the original and does not count toward your averages, trend or patterns\./);
  });

  it("says Client games can end from turn 4 and what that does to the evidence, and the wrapped-up games' live run", () => {
    expect(text).toMatch(/In Client conversations you can end the game from turn 4: your message on that turn is your last, the client answers once, and the review follows\./);
    expect(text).toMatch(/fewer skills are likely to be observed, and with fewer than 2 there is no overall score/);
    expect(text).toContain("Personal games always run six turns.");
    expect(text).toMatch(/When you wrapped up, the judge is told you chose to end the conversation there\./);
    expect(text).not.toMatch(/pending/);
    expect(text).toMatch(/All four landed on the right side of their pack's mediocre conversation/);
    expect(text).toMatch(/scored above it \(89 against 83\)/);
  });

  it("says what the score is not", () => {
    expect(text).toContain("Practice feedback, not a performance rating.");
    expect(text).toContain("Not for hiring, promotion or performance decisions about anyone.");
    expect(text).toMatch(/no expert has rated these conversations/);
  });

  it("publishes the rubric v2 live run per wording, with its date, n and known weaknesses, and keeps v1 as history", () => {
    expect(text).toContain("Rubric v2 · live run, 12 December 2026 · n = 400 judge calls (20 conversations × 10 runs × 2 wordings) · temperature 0");
    expect(text).toMatch(/Personal wording/);
    expect(text).toMatch(/Client wording/);
    expect(text).toContain("1,450 / 1,450");
    // The client packs run, with what it found
    expect(text).toContain("Client packs · live run, 13 December 2026 · n = 280 judge calls (28 conversations × 10 runs) · client wording · temperature 0");
    expect(text).toContain("1,990 / 2,010");
    expect(text).toMatch(/Twenty quotes failed the word check/);
    expect(text).toMatch(/In the third run, with the same prompt and the same conversation, it scored 83 on every run/);
    // The packs-context run: curveballs and plans, with its caveat
    expect(text).toMatch(/n = 60 judge calls, 6 conversations × 10 runs, 13 December 2026/);
    expect(text).toMatch(/strong 94, mediocre 47, weak 33/);
    expect(text).toMatch(/95, the mixed one 72 and the one that drifts 15/);
    expect(text).toMatch(/does not yet show that the plan score measures the plan rather than the play/);
    expect(text).toMatch(/In the first run, on the strong scope-creep conversation only closing came through/);
    expect(text).toMatch(/in the second run that conversation scored 89 on every run/);
    expect(text).toMatch(/The fault was in the app, not the judge/);
    expect(text).toContain("1,470 / 1,470");
    expect(text).toMatch(/4 \/ 8/);
    expect(text).toMatch(/3 \/ 8/);
    expect(text).toMatch(/same level for every skill on every repeat run/);
    expect(text).toMatch(/no conversation labelled weak scored above one labelled strong/);
    expect(text).toMatch(/rank correlation of 0\.91 \(Personal\) and 0\.92 \(Client\)/);
    // The earlier v2 runs and what they found are said plainly
    expect(text).toMatch(/Two earlier v2 runs the same day found the judge sometimes quoting the other side/);
    expect(text).toMatch(/Known weaknesses of v2\./);
    expect(text).toMatch(/none of the three single-line changes aimed at positions and concessions moved its level/);
    expect(text).toMatch(/different level on 10 of 120 skill ratings/);
    expect(text).toMatch(/synthetic and ranked by the author, not by expert raters/);
    // v1 kept as history, with its own numbers
    expect(text).toMatch(/Rubric v1, as history\./);
    expect(text).toMatch(/280 calls \(14 conversations × 20 runs\)/);
    expect(text).toMatch(/2,060 of 2,060 quotes passed/);
    expect(text).not.toMatch(/no v2 numbers are published/);
  });

  it("describes the drills: 21 client drills over seven moments, graded per competency; Personal keeps 16", () => {
    expect(text).toMatch(/In Client conversations there are 21, three for each of seven moments/);
    expect(text).toMatch(/graded against the one rubric competency it practises/);
    expect(text).toMatch(/Personal keeps the original 16/);
    // No live run of the drill grader yet: no numbers, and said plainly
    // The client drill grader's live run, with what it found
    expect(text).toContain("Client drills · live run, 13 December 2026 · n = 315 grader calls (63 replies × 5 runs) · temperature 0");
    expect(text).toMatch(/on every drill the strong reply scored above both\s+others/);
    expect(text).not.toMatch(/in validation/);
  });

  it("says the microphone is allowed for this site only, for voice input the browser transcribes", () => {
    expect(text).toContain("Camera and location are switched off; the microphone is allowed for this site only, for voice input.");
    expect(text).not.toMatch(/camera, microphone and location are switched off/);
    expect(text).toMatch(/Voice input uses your browser's own speech recognition/);
    expect(text).toMatch(/TableStakes never receives audio/);
    expect(text).toContain("Only the words you sent are judged, typed or spoken into the reply box, where you can read and edit them before you send.");
  });

  it("uses no emoji", () => {
    expect(text).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
