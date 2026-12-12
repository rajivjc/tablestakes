import { describe, expect, it } from "vitest";
import {
  messageSignals,
  scoreSignals,
  stripQuoted,
  toneForSession,
  toneProfile,
  toneSummary,
  userTurns,
  TONE_BASELINE,
} from "@/lib/tone";

const sig = (text: string) => messageSignals(text);
const words = (line: string) => line.split(/\s+/).filter(Boolean).length;

describe("signals", () => {
  it.each([
    ["hedges", "I think maybe we just need kind of a sort of deal, I guess. Hopefully possibly a bit more. Perhaps.", 10],
    ["apologies", "Sorry. Apologies for the delay. I'm afraid that is late. I apologize.", 4],
    ["permission", "Would it be possible to talk? Is it okay if I ask? Do you think you could move? Would you mind?", 4],
    ["undercut", "I know this is a lot. I understand if not. Feel free to say no. No pressure.", 4],
  ] as const)("counts %s", (key, text, count) => {
    expect(sig(text)[key].count).toBe(count);
  });

  it("returns the matched phrases in order, lowercased, with whitespace collapsed", () => {
    expect(sig("Maybe. I   THINK so. Just maybe.").hedges.phrases).toEqual(["maybe", "i think", "just", "maybe"]);
  });

  it("respects word boundaries", () => {
    const s = sig("Justice requires adjustment. Maybelline is a brand. The sorrowful kindness of sorting abits.");
    expect(s.hedges.count).toBe(0);
    expect(s.apologies.count).toBe(0);
  });

  it("does not split contractions or hyphenated words into matches", () => {
    expect(sig("It's just-in-time delivery.").hedges.count).toBe(0);
    expect(sig("I'm afraid not.").apologies.phrases).toEqual(["i'm afraid"]);
  });

  it("normalises curly apostrophes", () => {
    expect(sig("I’m afraid not.").apologies.count).toBe(1);
  });

  it("matches phrases across extra whitespace and line breaks", () => {
    expect(sig("Would it   be\npossible?").permission.count).toBe(1);
  });

  it("ignores text inside double and curly quotes", () => {
    expect(stripQuoted('You said "maybe later" and “just wait” and ‘sorry’.')).not.toMatch(/maybe|just|sorry/);
    const s = sig('You said "maybe we can just wait" last week. My number is $150k.');
    expect(s.hedges.count).toBe(0);
    expect(s.anchors.count).toBe(1);
  });

  it("keeps straight single quotes as apostrophes", () => {
    expect(sig("I can't wait, I'm just tired").hedges.count).toBe(1);
  });

  describe("concrete anchors", () => {
    it.each([
      ["$150k", ["$150k"]],
      ["£1,200.50 a month", ["£1,200.50"]],
      ["€90 per seat", ["€90"]],
      ["$1.2m budget", ["$1.2m"]],
      ["165k base", ["165k"]],
      ["a 12% raise", ["12%"]],
      ["3 weeks and 40 seats", ["3 weeks", "40 seats"]],
      ["by March 3", ["march 3"]],
      ["the 3rd of March", ["3rd of march"]],
      ["due 12/31/2026", ["12/31/2026"]],
      ["a Q3 review", ["q3"]],
      ["an answer by Friday", ["by friday"]],
    ])("finds %j", (text, phrases) => {
      expect(sig(text).anchors.phrases).toEqual(phrases);
    });

    it("counts a currency amount once, not as currency plus number", () => {
      expect(sig("$150k").anchors.count).toBe(1);
    });

    it("ignores bare numbers without a unit", () => {
      expect(sig("I have 2 kids and 3 ideas").anchors.count).toBe(0);
    });
  });

  describe("direct asks", () => {
    it("counts first-person asks", () => {
      expect(sig("I need 170k. I want a signing bonus. My number is 165k.").directAsks.phrases).toEqual([
        "i need",
        "i want",
        "my number is",
      ]);
    });

    it("counts sentences that start with an imperative verb", () => {
      expect(sig("Give me 12%. Send the contract. Let's close today.").directAsks.phrases).toEqual(["give", "send", "let's"]);
    });

    it("does not count those verbs mid-sentence", () => {
      expect(sig("We could give it a try.").directAsks.count).toBe(0);
    });
  });

  it("counts questions, sentences and words", () => {
    const s = sig("Can we talk? I need 170k. Is that fair?");
    expect(s).toMatchObject({ questions: 2, sentences: 3, words: 9 });
    expect(s.questionRatio).toBeCloseTo(2 / 3);
  });
});

describe("confidence", () => {
  it("starts at the baseline for neutral text", () => {
    expect(scoreSignals(sig("We have been working together for a while now."))).toBe(TONE_BASELINE);
  });

  it("rises with anchors and direct asks, within their caps", () => {
    expect(scoreSignals(sig("My number is $170k by Friday."))).toBe(60 + 16 + 7);
    const many = sig("I need $1. I need $2. I need $3. I need $4. I need $5. I need $6.");
    expect(scoreSignals(many)).toBe(100); // 60 + 24 (capped) + 21 (capped) = 105, clamped
  });

  it("falls with hedges, apologies, permission and undercutting, within their caps", () => {
    expect(scoreSignals(sig("I think we are close on the overall terms here."))).toBe(55);
    expect(scoreSignals(sig("Sorry, sorry, sorry, sorry about the overall timing here."))).toBe(60 - 16);
    const worst = sig(
      "Sorry, I think maybe we could just possibly, if that's okay, would it be possible, I know this is a lot, I understand if not, no pressure, kind of sort of perhaps hopefully a bit."
    );
    expect(scoreSignals(worst)).toBe(Math.max(0, 60 - 30 - 8 - 16 - 20));
  });

  it("does not penalise a message made mostly of questions", () => {
    expect(scoreSignals(sig("Is that your best offer? Can you do better? Really?"))).toBe(60);
    expect(scoreSignals(sig("What does success look like for you this year? Who else decides?"))).toBe(60);
  });

  it("does not count hedge words inside a question as hedges", () => {
    const s = sig("Could you maybe walk me through how the budget is set? I think that matters.");
    expect(s.hedges.phrases).toEqual(["i think"]);
  });

  it("does not count hedge words inside a reflection as hedges", () => {
    for (const text of [
      "It sounds like timing matters more than price, maybe more than anything.",
      "So what I'm hearing is that the budget is kind of fixed.",
      "I think you're saying the renewal date is the real problem.",
      "If I understand you, the board just wants a smaller first year.",
    ]) {
      expect(sig(text).hedges.count, text).toBe(0);
    }
  });

  it("still counts hedges in a question that names a number (a tentative offer)", () => {
    const s = sig("Maybe we could just do $150k?");
    expect(s.hedges.phrases).toEqual(["maybe", "just"]);
    expect(scoreSignals(s)).toBe(60 + 8 - 10);
  });

  it("drops slightly for very short or very long messages", () => {
    expect(scoreSignals(sig("Fine."))).toBe(55);
    expect(scoreSignals(sig(Array.from({ length: 130 }, () => "word").join(" ") + "."))).toBe(55);
  });

  it("is an integer clamped to 0–100", () => {
    for (const text of ["", "x", "My number is $1 $2 $3 $4 $5. I need it. Give it. Send it.", "sorry ".repeat(40)]) {
      const c = scoreSignals(sig(text));
      expect(Number.isInteger(c)).toBe(true);
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(100);
    }
  });
});

describe("toneProfile", () => {
  const msgs = [
    "I think maybe we could just look at something around $150k? Sorry if that's a lot.",
    "My number is 165k. I need an answer by Friday.",
    "",
  ];

  it("scores each message, null for blank ones, and averages the rest", () => {
    const p = toneProfile(msgs);
    expect(p.messages.map((m) => m.confidence)).toEqual([45, 90, null]);
    expect(p.overall.confidence).toBe(68); // (45 + 90) / 2 = 67.5
  });

  it("sums signals across messages", () => {
    const o = toneProfile(msgs).overall;
    expect(o.signals.hedges.count).toBe(3);
    expect(o.signals.anchors.phrases).toEqual(["$150k", "165k", "by friday"]);
    expect(o.signals.directAsks.count).toBe(2);
    expect(o.averageWords).toBe(13);
  });

  it("handles empty and malformed input", () => {
    expect(toneProfile([]).overall.confidence).toBeNull();
    expect(toneProfile(null as unknown as string[]).messages).toEqual([]);
    const p = toneProfile([42, null, { text: "x" }, "  "] as unknown as string[]);
    expect(p.messages.every((m) => m.confidence === null)).toBe(true);
    expect(p.overall.confidence).toBeNull();
  });

  it("is deterministic and does not mutate its input", () => {
    const input = Object.freeze([...msgs]);
    expect(toneProfile(input as string[])).toEqual(toneProfile(input as string[]));
    expect(input).toEqual(msgs);
  });
});

describe("toneSummary", () => {
  const six = (text: string) => Array.from({ length: 6 }, () => text);

  it("spells counts up to twenty and uses digits above", () => {
    // 4 hedges per message x 6 messages = 24
    expect(toneSummary(toneProfile(six("I think we could just maybe do 150k. Kind of."))).line).toBe(
      "24 hedges in six moves. Say the number and stop."
    );
  });

  it("calls out hedging with number words", () => {
    const p = toneProfile(["I think 150k works. Maybe.", "Just 150k.", "Kind of firm on 150k.", "I need 150k, maybe.", "Sort of fixed at 150k.", "Give me 150k. Hopefully."]);
    expect(toneSummary(p)).toEqual({
      line: "Seven hedges in six moves. Say the number and stop.",
      cut: ["maybe", "i think"],
    });
  });

  it("calls out apologies, permission and undercutting when they cost the most", () => {
    expect(toneSummary(toneProfile(["Sorry, my number is 150k.", "Apologies, I need 150k."])).line).toBe(
      "Two apologies in two moves. Nothing to apologize for."
    );
    expect(toneSummary(toneProfile(["Would it be possible to get 150k?", "Would you mind 150k?"])).line).toBe(
      "Asked permission two times. You do not need it."
    );
    expect(toneSummary(toneProfile(["I know this is a lot, but 150k."])).line).toBe(
      "Undercut your own ask one time. Stop conceding in advance."
    );
  });

  it("uses the singular for one item in one move", () => {
    expect(toneSummary(toneProfile(["I think it should be 150k and maybe more."])).line).toBe(
      "Two hedges in one move. Say the number and stop."
    );
  });

  it("praises clean, specific, direct language and nudges otherwise", () => {
    expect(toneSummary(toneProfile(["My number is 165k by Friday."])).line).toBe(
      "Specific numbers, direct asks, little hedging. Keep it."
    );
    expect(toneSummary(toneProfile(["We have worked together a long time."])).line).toBe("No numbers on the table. Name one.");
    expect(toneSummary(toneProfile(["The market rate is 165k for this role."])).line).toBe("Numbers, but no ask. Say what you want.");
  });

  it("ranks phrases to cut by frequency, then category order, then first appearance", () => {
    // just 3; maybe 2 and sorry 2 tie: hedges come before apologies
    const { cut } = toneSummary(toneProfile(["Sorry, just 150k.", "Just maybe 150k.", "Maybe just 150k. Sorry."]));
    expect(cut).toEqual(["just", "maybe"]);
    // sorry 3 beats maybe 1 on frequency, whatever the category
    expect(toneSummary(toneProfile(["Sorry. Sorry. Sorry. Maybe 150k."])).cut).toEqual(["sorry", "maybe"]);
  });

  it("handles a profile with nothing to score", () => {
    expect(toneSummary(toneProfile([]))).toEqual({ line: "Nothing to score yet.", cut: [] });
    expect(toneSummary(null as never)).toEqual({ line: "Nothing to score yet.", cut: [] });
  });

  it("keeps every line to 12 words or fewer, with no emoji or exclamation marks", () => {
    const inputs = [
      [],
      ["Sorry sorry sorry sorry sorry sorry sorry sorry sorry sorry sorry sorry 150k."],
      ["Would it be possible? ".repeat(30)],
      ["I know this is a lot. ".repeat(25)],
      ["just ".repeat(100)],
      ["My number is 165k by Friday."],
      ["Hello there."],
      ["It is 165k on the market."],
    ];
    for (const msgs of inputs) {
      const { line } = toneSummary(toneProfile(msgs));
      expect(words(line), line).toBeLessThanOrEqual(12);
      expect(line).not.toMatch(/!|\n|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
      expect(line).toMatch(/\.$/);
    }
  });
});

describe("toneForSession", () => {
  it("picks the user turns from live { role, content } messages", () => {
    const messages = [
      { role: "user", content: "I need 170k." },
      { role: "assistant", content: "Maybe. Sorry, I think not." },
      { role: "user", content: "Give me 165k." },
    ];
    expect(userTurns(messages)).toEqual(["I need 170k.", "Give me 165k."]);
    const p = toneForSession(messages);
    expect(p.messages).toHaveLength(2);
    expect(p.overall.signals.hedges.count).toBe(0);
  });

  it("picks userMessage from stored session turns", () => {
    const turns = [
      { turnNumber: 1, userMessage: "Maybe 150k?", aiResponse: "No.", momentum: 50 },
      { turnNumber: 2, userMessage: "My number is 160k.", aiResponse: "Fine.", momentum: 60 },
    ];
    expect(userTurns(turns)).toEqual(["Maybe 150k?", "My number is 160k."]);
  });

  it("skips malformed entries and non-arrays", () => {
    expect(userTurns([null, 5, { role: "user" }, { role: "system", content: "x" }, { role: "user", content: "ok" }])).toEqual(["ok"]);
    expect(userTurns("nope")).toEqual([]);
    expect(toneForSession(undefined).overall.confidence).toBeNull();
  });
});
