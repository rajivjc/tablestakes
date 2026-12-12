import { describe, expect, it } from "vitest";
import {
  STANCE_REASON_MAX_WORDS,
  cleanStanceReason,
  formatDelta,
  momentumBand,
  momentumFill,
  monogram,
  stanceBand,
} from "@/lib/momentum";

describe("momentumBand", () => {
  it.each([
    [0, "They're in control", "them"],
    [29, "They're in control", "them"],
    [30, "Slight disadvantage", "them"],
    [40, "Slight disadvantage", "them"],
    [44, "Slight disadvantage", "them"],
    [45, "Even ground", "even"],
    [50, "Even ground", "even"],
    [54, "Even ground", "even"],
    [55, "You're ahead", "you"],
    [57, "You're ahead", "you"],
    [69, "You're ahead", "you"],
    [70, "You're dominating", "you"],
    [100, "You're dominating", "you"],
  ])("%i → %s", (score, label, tone) => {
    expect(momentumBand(score)).toMatchObject({ label, tone });
  });
});

describe("formatDelta", () => {
  it("always writes the sign", () => {
    expect(formatDelta(6)).toBe("+6");
    expect(formatDelta(-4)).toBe("−4");
    expect(formatDelta(0)).toBe("±0");
  });
});

describe("momentumFill", () => {
  it("grows right of centre above 50 and left below", () => {
    expect(momentumFill(57)).toEqual({ left: 50, width: 7, side: "you" });
    expect(momentumFill(40)).toEqual({ left: 40, width: 10, side: "them" });
    expect(momentumFill(50)).toEqual({ left: 50, width: 0, side: "none" });
    expect(momentumFill(140)).toEqual({ left: 50, width: 50, side: "you" });
    expect(momentumFill(-5)).toEqual({ left: 0, width: 50, side: "them" });
  });
});

describe("monogram", () => {
  it("takes up to two initials", () => {
    expect(monogram("Engineering manager")).toBe("EM");
    expect(monogram("Account executive")).toBe("AE");
    expect(monogram("Client lead")).toBe("CL");
    expect(monogram("Counterpart")).toBe("C");
  });
});

describe("stanceBand (Client conversations)", () => {
  it.each([
    [0, "Resistant", "them"],
    [29, "Resistant", "them"],
    [30, "Guarded", "them"],
    [44, "Guarded", "them"],
    [45, "Neutral", "even"],
    [50, "Neutral", "even"],
    [54, "Neutral", "even"],
    [55, "Open", "you"],
    [69, "Open", "you"],
    [70, "Receptive", "you"],
    [100, "Receptive", "you"],
  ])("%i reads %s", (score, label, tone) => {
    expect(stanceBand(score)).toMatchObject({ label, tone });
  });

  it("uses the same cut points as the momentum bands", () => {
    for (let s = 0; s <= 100; s++) expect(stanceBand(s).tone).toBe(momentumBand(s).tone);
  });
});

describe("cleanStanceReason", () => {
  it("keeps a short reason as one line", () => {
    expect(cleanStanceReason("  Client heard  the value\n but wants proof. ")).toBe("Client heard the value but wants proof.");
  });

  it(`cuts anything over ${STANCE_REASON_MAX_WORDS} words with an ellipsis`, () => {
    const long = "one two three four five six seven eight nine ten eleven twelve, thirteen fourteen";
    const out = cleanStanceReason(long)!;
    expect(out).toBe("one two three four five six seven eight nine ten eleven twelve\u2026");
    expect(out.replace("\u2026", "").split(" ").length).toBe(STANCE_REASON_MAX_WORDS);
  });

  it("keeps exactly twelve words untouched", () => {
    const twelve = "a b c d e f g h i j k l";
    expect(cleanStanceReason(twelve)).toBe(twelve);
  });

  it.each([
    ["a number", 5],
    ["null", null],
    ["blank", "   "],
    ["JSON", '{"score": 40}'],
    ["markup", "<b>open</b>"],
  ])("returns null for %s", (_label, raw) => {
    expect(cleanStanceReason(raw)).toBeNull();
  });

  it.each([
    ["a lone hyphen", "-"],
    ["a lone em dash", "\u2014"],
    ["dashes and spaces", " \u2013 \u2014 "],
    ["an ellipsis", "..."],
    ["a lone ellipsis character", "\u2026"],
    ["a bullet", "\u2022"],
    ["empty quotes", '""'],
  ])("returns null for %s, so the meter shows no stray mark", (_label, raw) => {
    expect(cleanStanceReason(raw)).toBeNull();
  });

  it("drops a leading dash or bullet and wrapping double quotes", () => {
    expect(cleanStanceReason("- Client asked for proof.")).toBe("Client asked for proof.");
    expect(cleanStanceReason("\u2014 Client asked for proof.")).toBe("Client asked for proof.");
    expect(cleanStanceReason("\u2022 Client asked for proof.")).toBe("Client asked for proof.");
    expect(cleanStanceReason('"Client asked for proof."')).toBe("Client asked for proof.");
    expect(cleanStanceReason("\u201CClient asked for proof.\u201D")).toBe("Client asked for proof.");
    // An apostrophe at the end is part of the words, not a wrapping quote
    expect(cleanStanceReason("You matched the clients\u2019")).toBe("You matched the clients\u2019");
    expect(cleanStanceReason("Price moved 5%.")).toBe("Price moved 5%.");
  });

  it("keeps quotes that do not wrap the whole reason", () => {
    expect(cleanStanceReason('"Budget" worries outweigh "value"')).toBe('"Budget" worries outweigh "value"');
    expect(cleanStanceReason("“Budget” worries outweigh “value”")).toBe(
      "“Budget” worries outweigh “value”"
    );
  });

  it("keeps a plain arrow or comparison, which is text, not markup", () => {
    expect(cleanStanceReason("Paraphrase -> client felt heard.")).toBe("Paraphrase -> client felt heard.");
    expect(cleanStanceReason("Stance > 50 after the check-back.")).toBe("Stance > 50 after the check-back.");
    expect(cleanStanceReason("Price <-> value trade landed.")).toBe("Price <-> value trade landed.");
  });

  it.each([["<i>", "Client <i>softened</i>."], ["a closing tag", "Client softened</p>"], ["a comment", "Client <!-- x --> softened"], ["a script tag", "< script>x"], ["a \"<\" before a letter", "Budget < cost now."]])(
    "still returns null for %s",
    (_label, raw) => {
      expect(cleanStanceReason(raw)).toBeNull();
    }
  );

  it("caps a very long single run of text", () => {
    expect(cleanStanceReason("x".repeat(500))!.length).toBeLessThanOrEqual(120);
  });
});
