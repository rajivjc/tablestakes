import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ReviewFeedback, { FeedbackLink } from "@/components/ReviewFeedback";
import {
  FAIR_ANSWERS,
  FEEDBACK_SUBJECT,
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
    expect(t).toContain("Optional. Counted as an anonymous total, nothing you wrote is sent.");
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
