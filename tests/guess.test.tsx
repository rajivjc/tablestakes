import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { guessSessionFields, isUnscoredGuess, readGuessResult, unscoredGuessLine } from "@/lib/guess";
import GuessResultLine from "@/components/GuessResultLine";
import SessionCard from "@/components/SessionCard";
import type { SessionResult } from "@/lib/storage";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("readGuessResult", () => {
  it("reads a scored guess and an unscored one", () => {
    expect(readGuessResult({ guessedId: "hardball", correct: true })).toEqual({ guessedId: "hardball", correct: true });
    const unscored = readGuessResult({ guessedId: "evasive", scored: false, reason: "already_scored" });
    expect(unscored).toEqual({ guessedId: "evasive", scored: false, reason: "already_scored" });
    expect(unscored && isUnscoredGuess(unscored)).toBe(true);
    expect(readGuessResult({ guessedId: "evasive", scored: false, reason: "unavailable" })).toEqual({
      guessedId: "evasive",
      scored: false,
      reason: "unavailable",
    });
  });

  it.each<[string, unknown]>([
    ["undefined", undefined],
    ["null", null],
    ["an array", []],
    ["an unknown id", { guessedId: "nope", correct: true }],
    ["a non-boolean correct", { guessedId: "hardball", correct: "yes" }],
    ["unscored with an unknown reason", { guessedId: "hardball", scored: false, reason: "late" }],
    ["unscored with a correct", { guessedId: "hardball", scored: false, reason: "unavailable", correct: true }],
    ["scored: true with a correct", { guessedId: "hardball", scored: true, correct: true }],
  ])("refuses %s", (_label, raw) => {
    expect(readGuessResult(raw)).toBeNull();
  });
});

describe("guessSessionFields", () => {
  it("saves a scored guess as strategyGuess, an unscored one apart, and nothing as nothing", () => {
    expect(guessSessionFields({ guessedId: "hardball", correct: false })).toEqual({ strategyGuess: { guessedId: "hardball", correct: false } });
    expect(guessSessionFields({ guessedId: "hardball", scored: false, reason: "already_scored" })).toEqual({
      unscoredGuess: { guessedId: "hardball", reason: "already_scored" },
    });
    expect(guessSessionFields(null)).toEqual({});
  });
});

describe("GuessResultLine", () => {
  it("a scored guess keeps its verdict", () => {
    expect(text(renderToStaticMarkup(<GuessResultLine guess={{ guessedId: "evasive", correct: true }} strategyLabel="Evasive" />))).toBe(
      "You read it."
    );
    const wrong = renderToStaticMarkup(<GuessResultLine guess={{ guessedId: "hardball", correct: false }} strategyLabel="Evasive" />);
    expect(text(wrong)).toBe("You guessed Hardball. They were playing Evasive.");
    expect(wrong).toContain('data-scored="true"');
  });

  it("an unscored guess says why, and gives no verdict", () => {
    const already = renderToStaticMarkup(
      <GuessResultLine guess={{ guessedId: "hardball", scored: false, reason: "already_scored" }} strategyLabel="Evasive" />
    );
    expect(text(already)).toBe("You guessed Hardball. This session's guess was already scored.");
    expect(already).toContain('data-scored="false"');
    expect(text(already)).not.toMatch(/read it|They were playing/);
    const down = renderToStaticMarkup(
      <GuessResultLine guess={{ guessedId: "hardball", scored: false, reason: "unavailable" }} strategyLabel="Evasive" />
    );
    expect(text(down)).toBe("You guessed Hardball. The guess could not be scored right now.");
    expect(unscoredGuessLine("unavailable")).toBe("The guess could not be scored right now.");
  });
});

describe("SessionCard and an unscored guess", () => {
  const base: SessionResult = {
    id: "s1",
    timestamp: "2026-12-03T10:00:00.000Z",
    scenario: { title: "Salary Negotiation", description: "", isCustom: false },
    strategy: { id: "hardball", name: "Hardball" },
    difficulty: "hard",
    score: 61,
    momentum: [50, 55, 60, 58, 62, 64],
    turns: [],
    debrief: { summary: "", annotations: [], tacticsUsed: [], missedOpportunities: [], languageFlags: [], keyTakeaway: "" },
  };

  it("tags it as not scored, never read or missed", () => {
    const html = renderToStaticMarkup(<SessionCard session={{ ...base, unscoredGuess: { guessedId: "hardball", reason: "already_scored" } }} />);
    expect(html).toContain('data-scored="false"');
    expect(text(html)).toContain("guess not scored");
    expect(text(html)).not.toMatch(/\bread\b|\bmissed\b/);
  });
});
