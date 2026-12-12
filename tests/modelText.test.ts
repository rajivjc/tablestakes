import { describe, expect, it } from "vitest";
import { readModelText } from "@/lib/server/modelText";

describe("readModelText", () => {
  it("returns the text of a plain text response", () => {
    expect(readModelText({ content: [{ type: "text", text: "Hello" }], stop_reason: "end_turn" })).toEqual({
      text: "Hello",
      incomplete: false,
    });
  });

  it("finds the first text block when content[0] is another type", () => {
    const res = {
      content: [
        { type: "thinking", thinking: "..." },
        { type: "tool_use", id: "t", name: "x", input: {} },
        { type: "text", text: "first" },
        { type: "text", text: "second" },
      ],
      stop_reason: "end_turn",
    };
    expect(readModelText(res).text).toBe("first");
  });

  it("returns empty text when there is no text block", () => {
    expect(readModelText({ content: [], stop_reason: "end_turn" })).toEqual({ text: "", incomplete: false });
    expect(readModelText({ content: [{ type: "thinking" }] })).toEqual({ text: "", incomplete: false });
  });

  it("skips a text block whose text is not a string", () => {
    expect(readModelText({ content: [{ type: "text", text: 7 }, { type: "text", text: "ok" }] }).text).toBe("ok");
  });

  it.each(["max_tokens", "model_context_window_exceeded", "refusal"])(
    "marks a %s response incomplete and returns no text",
    (stop_reason) => {
      expect(readModelText({ content: [{ type: "text", text: '{"message":"cut' }], stop_reason })).toEqual({
        text: "",
        incomplete: true,
      });
    }
  );

  it.each(["end_turn", "stop_sequence", null, undefined])("treats stop_reason %s as complete", (stop_reason) => {
    expect(readModelText({ content: [{ type: "text", text: "x" }], stop_reason }).incomplete).toBe(false);
  });

  it("tolerates a missing or malformed response", () => {
    expect(readModelText(null)).toEqual({ text: "", incomplete: false });
    expect(readModelText(undefined)).toEqual({ text: "", incomplete: false });
    expect(readModelText({ content: "nope" } as never)).toEqual({ text: "", incomplete: false });
    expect(readModelText({ content: [null, { type: "text", text: "y" }] } as never).text).toBe("y");
  });
});
