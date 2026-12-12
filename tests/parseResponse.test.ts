import { describe, expect, it } from "vitest";
import {
  parseDebriefResponse,
  parseDrillResponse,
  parseResponse,
} from "@/lib/parseResponse";
import { USER_TURNS, graderReply } from "./helpers/debrief";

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
  const reply = graderReply();

  it("parses and verifies a complete reply, and computes the overall score from the levels", () => {
    const parsed = parseDebriefResponse(JSON.stringify(reply), USER_TURNS);
    expect(parsed).not.toBeNull();
    expect(parsed!.scorecard.rubricVersion).toBe(1);
    expect(parsed!.scorecard.competencies.map((c) => [c.id, c.level])).toEqual([
      ["discovery", 2],
      ["listening", 3],
      ["value", 3],
      ["objections", 2],
      ["positions", 3],
      ["closing", 3],
    ]);
    // mean 16/6 = 2.667 / 3 = 88.9 → 89
    expect(parsed!.overall).toEqual({ score: 89, observed: 6, total: 6 });
    expect(parsed!.annotations).toHaveLength(6);
    expect(parsed!.scorecard.rewrites).toHaveLength(1);
    expect(parsed!.stats).toMatchObject({ quotes: 7, verifiedQuotes: 7, downgraded: 0 });
    expect(parsed!.planAdherence).toBeUndefined();
  });

  it("parses a reply wrapped in prose or a code fence", () => {
    expect(parseDebriefResponse("Here you go:\n" + JSON.stringify(reply), USER_TURNS)?.overall.score).toBe(89);
    expect(parseDebriefResponse("```json\n" + JSON.stringify(reply) + "\n```", USER_TURNS)?.overall.score).toBe(89);
  });

  it("returns null for unreadable or truncated JSON, or a reply without a competency list", () => {
    expect(parseDebriefResponse("", USER_TURNS)).toBeNull();
    expect(parseDebriefResponse('{"competencies": [', USER_TURNS)).toBeNull();
    expect(parseDebriefResponse(JSON.stringify({ ...reply, competencies: undefined }), USER_TURNS)).toBeNull();
    expect(parseDebriefResponse(JSON.stringify({ ...reply, competencies: "all strong" }), USER_TURNS)).toBeNull();
    expect(parseDebriefResponse("[1,2,3]", USER_TURNS)).toBeNull();
  });

  it("ignores a model-given overall score", () => {
    const parsed = parseDebriefResponse(JSON.stringify({ ...reply, overallScore: 12 }), USER_TURNS);
    expect(parsed?.overall.score).toBe(89);
  });

  it("keeps only string annotations, at most one per turn", () => {
    const parsed = parseDebriefResponse(
      JSON.stringify({ ...reply, annotations: ["Turn 1: a", 5, null, "Turn 2: b", "c", "d", "e", "f", "g"] }),
      USER_TURNS
    );
    expect(parsed?.annotations).toEqual(["Turn 1: a", "Turn 2: b", "c", "d", "e", "f"]);
    expect(parseDebriefResponse(JSON.stringify({ ...reply, annotations: "x" }), USER_TURNS)?.annotations).toEqual([]);
  });

  it("parses planAdherence when its score is a number, clamped and rounded, lists capped at 3", () => {
    const planAdherence = { score: 72, assessment: "Mostly held.", stuckTo: ["a", "b", "c", "d"], deviations: [1, "x"] };
    expect(parseDebriefResponse(JSON.stringify({ ...reply, planAdherence }), USER_TURNS)?.planAdherence).toEqual({
      score: 72,
      assessment: "Mostly held.",
      stuckTo: ["a", "b", "c"],
      deviations: ["x"],
    });
    expect(parseDebriefResponse(JSON.stringify({ ...reply, planAdherence: { score: 150 } }), USER_TURNS)?.planAdherence?.score).toBe(100);
    expect(parseDebriefResponse(JSON.stringify({ ...reply, planAdherence: { score: -3 } }), USER_TURNS)?.planAdherence?.score).toBe(0);
    expect(parseDebriefResponse(JSON.stringify({ ...reply, planAdherence: { score: "80" } }), USER_TURNS)?.planAdherence).toBeUndefined();
    expect(parseDebriefResponse(JSON.stringify({ ...reply, planAdherence: null }), USER_TURNS)?.planAdherence).toBeUndefined();
  });
});
