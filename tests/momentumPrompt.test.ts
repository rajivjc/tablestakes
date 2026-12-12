import { describe, expect, it } from "vitest";
import { buildMomentumPrompt } from "@/lib/prompts";
import { DIFFICULTIES } from "@/lib/difficulty";
import { MAX_TOKENS } from "@/lib/server/model";

describe("buildMomentumPrompt (the stance and momentum evaluator)", () => {
  const modes = ["personal", "client"] as const;

  it("contains no difficulty adjustment in either mode", () => {
    for (const mode of modes) {
      const prompt = buildMomentumPrompt("You're renewing a contract.", mode);
      expect(prompt, mode).not.toMatch(/difficulty/i);
      expect(prompt, mode).not.toMatch(/\bhard\b|\beasy\b|\bmedium\b/i);
      expect(prompt, mode).not.toMatch(/factor (?:this|that) in/i);
      for (const d of DIFFICULTIES) expect(prompt, mode).not.toContain(`${d.label} difficulty`);
    }
  });

  it("takes no difficulty argument: the scenario and the mode are its only inputs", () => {
    expect(buildMomentumPrompt.length).toBeLessThanOrEqual(2);
    expect(buildMomentumPrompt("S", "client")).toBe(buildMomentumPrompt("S", "client"));
    expect(buildMomentumPrompt("S")).toBe(buildMomentumPrompt("S", "personal"));
  });

  it("asks for a short reason without double quotes and nothing around the JSON", () => {
    for (const mode of modes) {
      const prompt = buildMomentumPrompt("S", mode);
      expect(prompt).toContain('Respond with ONLY a JSON object: {"score": NUMBER, "reason": "..."}');
      expect(prompt).toContain('"reason": at most 10 words');
      expect(prompt).toContain("No quotes from the conversation and no double quotes inside it. Always include it.");
      expect(prompt).toContain("Nothing before or after the JSON object.");
    }
  });

  it("keeps the mode's own scale", () => {
    expect(buildMomentumPrompt("S", "client")).toContain("100 = receptive");
    expect(buildMomentumPrompt("S", "personal")).toContain("100 = the user completely dominates");
  });

  it("client: the opening cue before the client's first line is a stage direction, not the professional's words", () => {
    expect(buildMomentumPrompt("S", "client")).toContain(
      'A role "user" message in parentheses before the client\'s first line is a stage direction, not the professional\'s words'
    );
    expect(buildMomentumPrompt("S", "personal")).not.toContain("stage direction");
  });

  it("leaves headroom for a fence or a line of prose in the token ceiling", () => {
    expect(MAX_TOKENS.momentum).toBe(180);
  });
});
