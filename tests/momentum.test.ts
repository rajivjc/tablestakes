import { describe, expect, it } from "vitest";
import { formatDelta, momentumBand, momentumFill, monogram } from "@/lib/momentum";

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
