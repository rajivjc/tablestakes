import { describe, expect, it } from "vitest";
import {
  parseDebriefResponse,
  parseDrillResponse,
  parseResponse,
} from "@/lib/parseResponse";

describe("parseResponse", () => {
  it("parses clean JSON", () => {
    expect(parseResponse<{ message: string }>('{"message":"No."}')).toEqual({ message: "No." });
  });

  it("trims surrounding whitespace", () => {
    expect(parseResponse("  \n{\"score\": 55}\n  ")).toEqual({ score: 55 });
  });

  it("strips a ```json code fence", () => {
    const raw = '```json\n{"message": "Counter at $150K."}\n```';
    expect(parseResponse(raw)).toEqual({ message: "Counter at $150K." });
  });

  it("strips a bare ``` code fence", () => {
    expect(parseResponse('```\n{"score": 40}\n```')).toEqual({ score: 40 });
  });

  it("strips an upper-case ```JSON code fence", () => {
    expect(parseResponse('```JSON\n{"score": 41}\n```')).toEqual({ score: 41 });
  });

  it("extracts a JSON object wrapped in prose", () => {
    const raw = 'Here is my response: {"message": "That is too low."} Let me know.';
    expect(parseResponse(raw)).toEqual({ message: "That is too low." });
  });

  it("extracts a fenced JSON object that follows prose", () => {
    const raw = 'Sure.\n```json\n{"score": 70}\n```';
    expect(parseResponse(raw)).toEqual({ score: 70 });
  });

  it("extracts a multi-line object from prose", () => {
    const raw = 'Analysis follows.\n{\n  "overallScore": 61,\n  "annotations": ["Turn 1: fine"]\n}\nEnd.';
    expect(parseResponse(raw)).toEqual({ overallScore: 61, annotations: ["Turn 1: fine"] });
  });

  it("returns null for truncated JSON", () => {
    expect(parseResponse('{"message": "I can offer')).toBeNull();
  });

  it("returns null for plain prose", () => {
    expect(parseResponse("I can't go any lower than that.")).toBeNull();
  });

  it("returns null for an empty string", () => {
    expect(parseResponse("")).toBeNull();
  });

  it("returns null when the extracted braces are not valid JSON", () => {
    expect(parseResponse("Prose {not: valid, json} more prose")).toBeNull();
  });

  it("finds the JSON object when prose contains braces before it", () => {
    expect(parseResponse('Note {aside} then {"score": 50}')).toEqual({ score: 50 });
  });

  it("finds the JSON object after an unclosed brace in prose", () => {
    expect(parseResponse('Note { unfinished, then {"score": 61} trailing')).toEqual({ score: 61 });
  });

  it("prefers a fenced block over braces in surrounding prose", () => {
    expect(parseResponse('See {this}:\n```json\n{"score": 42}\n```\nDone {x}.')).toEqual({ score: 42 });
  });

  it("handles braces inside JSON strings", () => {
    expect(parseResponse('Result: {"message": "Use {curly} braces }", "n": 1} ok')).toEqual({
      message: "Use {curly} braces }",
      n: 1,
    });
  });

  it("returns a nested object whole", () => {
    expect(parseResponse('Here: {"a": {"b": 2}} end')).toEqual({ a: { b: 2 } });
  });
});

describe("parseDrillResponse", () => {
  const full = {
    score: 72,
    verdict: "Solid anchor with a clear rationale.",
    whatWorked: ["Named a number first", "Cited market data"],
    whatToImprove: ["Drop the hedge"],
  };

  it("parses a complete drill response", () => {
    expect(parseDrillResponse(JSON.stringify(full))).toEqual(full);
  });

  it("parses a fenced drill response", () => {
    expect(parseDrillResponse("```json\n" + JSON.stringify(full) + "\n```")).toEqual(full);
  });

  it("clamps the score to 0-100", () => {
    expect(parseDrillResponse(JSON.stringify({ ...full, score: 140 }))?.score).toBe(100);
    expect(parseDrillResponse(JSON.stringify({ ...full, score: -12 }))?.score).toBe(0);
  });

  it("returns null when score is missing or not a number", () => {
    expect(parseDrillResponse(JSON.stringify({ ...full, score: undefined }))).toBeNull();
    expect(parseDrillResponse(JSON.stringify({ ...full, score: "72" }))).toBeNull();
  });

  it("returns null for malformed input", () => {
    expect(parseDrillResponse("not json")).toBeNull();
    expect(parseDrillResponse('{"score": 7')).toBeNull();
  });

  it("falls back when verdict and arrays are missing or the wrong type", () => {
    expect(parseDrillResponse(JSON.stringify({ score: 50, verdict: 3, whatWorked: "x" }))).toEqual({
      score: 50,
      verdict: "No verdict provided.",
      whatWorked: [],
      whatToImprove: [],
    });
  });

  it("keeps at most 3 entries per list", () => {
    const parsed = parseDrillResponse(
      JSON.stringify({ ...full, whatWorked: ["a", "b", "c", "d"], whatToImprove: ["1", "2", "3", "4", "5"] })
    );
    expect(parsed?.whatWorked).toEqual(["a", "b", "c"]);
    expect(parsed?.whatToImprove).toEqual(["1", "2", "3"]);
  });
});

describe("parseDebriefResponse", () => {
  const flag = { type: "hedging", label: "Hedging", detail: "Turn 2 used 'maybe'.", turnNumber: 2 };
  const full = {
    overallScore: 64,
    annotations: ["Turn 1: a", "Turn 2: b", "Turn 3: c", "Turn 4: d", "Turn 5: e", "Turn 6: f"],
    keyTakeaway: "Anchor first.",
    tacticsUsed: ["Anchoring in turn 1"],
    missedOpportunities: ["Ask about budget in turn 3"],
    languageFlags: [flag],
  };

  it("parses a complete debrief without a plan", () => {
    const parsed = parseDebriefResponse(JSON.stringify(full));
    expect(parsed).toEqual({ ...full, planAdherence: undefined });
  });

  it("parses a debrief wrapped in prose", () => {
    expect(parseDebriefResponse("Here you go:\n" + JSON.stringify(full))?.overallScore).toBe(64);
  });

  it("returns null when overallScore is missing or not a number", () => {
    expect(parseDebriefResponse(JSON.stringify({ ...full, overallScore: undefined }))).toBeNull();
    expect(parseDebriefResponse(JSON.stringify({ ...full, overallScore: "64" }))).toBeNull();
  });

  it("returns null for malformed input", () => {
    expect(parseDebriefResponse("")).toBeNull();
    expect(parseDebriefResponse('{"overallScore": 6')).toBeNull();
  });

  it("does not clamp overallScore itself (the route does)", () => {
    expect(parseDebriefResponse(JSON.stringify({ ...full, overallScore: 130 }))?.overallScore).toBe(130);
  });

  it("falls back to empty values when fields are missing or the wrong type", () => {
    const parsed = parseDebriefResponse(
      JSON.stringify({ overallScore: 50, annotations: "Turn 1: x", keyTakeaway: 5, tacticsUsed: null })
    );
    expect(parsed).toEqual({
      overallScore: 50,
      annotations: [],
      keyTakeaway: "",
      tacticsUsed: [],
      missedOpportunities: [],
      languageFlags: [],
      planAdherence: undefined,
    });
  });

  it("filters language flags that lack a string type or detail", () => {
    const parsed = parseDebriefResponse(
      JSON.stringify({
        ...full,
        languageFlags: [
          flag,
          null,
          "hedging",
          { label: "No type", detail: "x", turnNumber: 1 },
          { type: "vague", label: "No detail", turnNumber: 1 },
          { type: "assertive", label: "Numeric detail", detail: 4, turnNumber: 1 },
          { type: "specific", detail: "Missing label is allowed", turnNumber: 5 },
        ],
      })
    );
    expect(parsed?.languageFlags).toEqual([
      flag,
      { type: "specific", detail: "Missing label is allowed", turnNumber: 5 },
    ]);
  });

  it("returns an empty language flag list when the field is not an array", () => {
    expect(parseDebriefResponse(JSON.stringify({ ...full, languageFlags: flag }))?.languageFlags).toEqual([]);
  });

  it("parses planAdherence when its score is a number", () => {
    const planAdherence = {
      score: 77,
      assessment: "Held the walk-away point.",
      stuckTo: ["Opened at the planned number"],
      deviations: ["Conceded early on timeline"],
    };
    expect(parseDebriefResponse(JSON.stringify({ ...full, planAdherence }))?.planAdherence).toEqual(planAdherence);
  });

  it("clamps planAdherence score to 0-100", () => {
    const high = parseDebriefResponse(JSON.stringify({ ...full, planAdherence: { score: 150 } }));
    const low = parseDebriefResponse(JSON.stringify({ ...full, planAdherence: { score: -3 } }));
    expect(high?.planAdherence?.score).toBe(100);
    expect(low?.planAdherence?.score).toBe(0);
  });

  it("fills planAdherence defaults and caps its lists at 3", () => {
    const parsed = parseDebriefResponse(
      JSON.stringify({
        ...full,
        planAdherence: { score: 40, assessment: 9, stuckTo: ["a", "b", "c", "d"], deviations: "none" },
      })
    );
    expect(parsed?.planAdherence).toEqual({ score: 40, assessment: "", stuckTo: ["a", "b", "c"], deviations: [] });
  });

  it("omits planAdherence when its score is missing or not a number", () => {
    expect(
      parseDebriefResponse(JSON.stringify({ ...full, planAdherence: { assessment: "x" } }))?.planAdherence
    ).toBeUndefined();
    expect(
      parseDebriefResponse(JSON.stringify({ ...full, planAdherence: { score: "80" } }))?.planAdherence
    ).toBeUndefined();
    expect(parseDebriefResponse(JSON.stringify({ ...full, planAdherence: null }))?.planAdherence).toBeUndefined();
  });
});
