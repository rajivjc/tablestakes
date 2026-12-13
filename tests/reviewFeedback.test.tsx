import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ReviewFeedback, { FeedbackLink } from "@/components/ReviewFeedback";
import {
  FAIR_ANSWERS,
  FAIRNESS_NOTE,
  FEEDBACK_SUBJECT,
  fairButtonState,
  fairnessAnswered,
  feedbackMailto,
  markFairnessAnswered,
  resetFairnessForTests,
} from "@/lib/feedback";
import { CONTACT_EMAIL } from "@/lib/legal";
import { isValidEvent } from "@/lib/analytics";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const count = (html: string, needle: string) => html.split(needle).length - 1;

afterEach(() => resetFairnessForTests());

describe("feedbackMailto", () => {
  it("is the contact address with the subject encoded and no body", () => {
    expect(FEEDBACK_SUBJECT).toBe("TableStakes feedback");
    expect(feedbackMailto()).toBe("mailto:hello@kitarun.com?subject=TableStakes%20feedback");
    expect(feedbackMailto()).toBe(`mailto:${CONTACT_EMAIL}?subject=TableStakes%20feedback`);
    const query = new URL(feedbackMailto()).search;
    expect([...new URLSearchParams(query).keys()]).toEqual(["subject"]);
    expect(feedbackMailto()).not.toMatch(/body=/i);
  });
});

describe("fairness answers", () => {
  it("are Yes, Partly and No, each a valid feedback_fair answer in both modes", () => {
    expect(FAIR_ANSWERS.map((a) => a.label)).toEqual(["Yes", "Partly", "No"]);
    for (const { id } of FAIR_ANSWERS) {
      expect(isValidEvent("feedback_fair", { answer: id, mode: "client" })).toBe(true);
      expect(isValidEvent("feedback_fair", { answer: id, mode: "personal" })).toBe(true);
    }
  });

  it("the analytics schema accepts exactly these answers", () => {
    const ids = FAIR_ANSWERS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const answer of ["", "Yes", "YES", "maybe", "unsure", "fair", "0", "yes ", "partly,no"]) {
      expect(isValidEvent("feedback_fair", { answer, mode: "client" })).toBe(false);
    }
    for (const answer of [1, true, null, ["yes"]]) {
      expect(isValidEvent("feedback_fair", { answer, mode: "client" })).toBe(false);
    }
  });

  it("after an answer every button is aria-disabled, not disabled, and only the chosen one is pressed", () => {
    for (const { id } of FAIR_ANSWERS) expect(fairButtonState(null, id)).toEqual({ ariaDisabled: false, pressed: false });
    for (const { id: chosen } of FAIR_ANSWERS) {
      const states = FAIR_ANSWERS.map(({ id }) => fairButtonState(chosen, id));
      expect(states.every((st) => st.ariaDisabled)).toBe(true);
      expect(states.filter((st) => st.pressed)).toHaveLength(1);
      expect(fairButtonState(chosen, chosen).pressed).toBe(true);
      for (const st of states) expect(Object.keys(st).sort()).toEqual(["ariaDisabled", "pressed"]);
    }
  });

  it("remembers an answered game by its key, in memory, and never a game without one", () => {
    expect(fairnessAnswered("tok-1")).toBe(false);
    markFairnessAnswered("tok-1");
    expect(fairnessAnswered("tok-1")).toBe(true);
    expect(fairnessAnswered("tok-2")).toBe(false);
    markFairnessAnswered(null);
    markFairnessAnswered("");
    expect(fairnessAnswered(null)).toBe(false);
    expect(fairnessAnswered("")).toBe(false);
    resetFairnessForTests();
    expect(fairnessAnswered("tok-1")).toBe(false);
  });
});

describe("ReviewFeedback (server render)", () => {
  it("asks the question with three 44px buttons, none pressed, and the feedback link", () => {
    const html = renderToStaticMarkup(<ReviewFeedback mode="client" gameKey="tok" isReplay={false} />);
    const t = text(html);
    expect(t).toContain("Was this feedback fair?");
    for (const id of ["yes", "partly", "no"]) expect(html).toContain(`data-testid="fairness-${id}"`);
    expect(count(html, 'aria-pressed="false"')).toBe(3);
    expect(count(html, "min-h-[44px]")).toBe(4);
    expect(html).not.toMatch(/disabled=""/);
    expect(FAIRNESS_NOTE).toBe("Optional. Only the answer is counted, as an anonymous total; nothing you wrote is sent.");
    expect(t).toContain(FAIRNESS_NOTE);
    // Never the disabled attribute: an answered button must keep keyboard focus
    expect(count(html, 'aria-disabled="false"')).toBe(3);
    expect(t).not.toContain("Thanks.");
    expect(html).toContain('role="status"');
    expect(html).toContain('href="mailto:hello@kitarun.com?subject=TableStakes%20feedback"');
    expect(t).toContain("Send feedback");
  });

  it("a replay's review asks again only when its game was not answered on this page load", () => {
    expect(text(renderToStaticMarkup(<ReviewFeedback mode="personal" gameKey="tok" isReplay />))).toContain(
      "Was this feedback fair?"
    );
    markFairnessAnswered("tok");
    const replay = renderToStaticMarkup(<ReviewFeedback mode="personal" gameKey="tok" isReplay />);
    expect(replay).not.toContain('data-testid="fairness-question"');
    // The link stays
    expect(replay).toContain('data-testid="review-feedback-link"');
    // Another game's replay still asks; a new game's review always asks
    expect(renderToStaticMarkup(<ReviewFeedback mode="personal" gameKey="other" isReplay />)).toContain(
      'data-testid="fairness-question"'
    );
    expect(renderToStaticMarkup(<ReviewFeedback mode="personal" gameKey="tok" isReplay={false} />)).toContain(
      'data-testid="fairness-question"'
    );
  });

  it("FeedbackLink carries no body and nothing from a game", () => {
    const html = renderToStaticMarkup(<FeedbackLink testId="x" />);
    expect(html).toContain('href="mailto:hello@kitarun.com?subject=TableStakes%20feedback"');
    expect(html).toContain('data-testid="x"');
    expect(html).not.toMatch(/body=/);
  });
});
