import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ChatTranscript from "@/components/ChatTranscript";
import { CURVEBALLS } from "@/lib/curveballs";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ").trim();

const OPENING = "Thanks for setting this up. Things are fine on our side, I think.";
const TURNS = [
  { role: "user" as const, content: "What has changed since the last review?" },
  { role: "assistant" as const, content: "The northern region is busy." },
  { role: "user" as const, content: "Busy how?" },
  { role: "assistant" as const, content: "Month-end takes a week." },
];

describe("ChatTranscript (server render)", () => {
  it("shows a pack's opening as the client's first bubble, before turn 1", () => {
    const html = renderToStaticMarkup(
      <ChatTranscript opening={OPENING} messages={TURNS} isClient counterpartRole="Casey Lindqvist · VP Finance" curveball={null} curveballTurn={null} />
    );
    const t = text(html);
    expect(html.indexOf('data-testid="opening-line"')).toBeLessThan(html.indexOf("You · Turn 1"));
    expect(t.indexOf(OPENING)).toBeLessThan(t.indexOf("What has changed"));
    expect((html.match(/data-testid="bubble-assistant"/g) ?? []).length).toBe(3);
    // The user's turns are still numbered from 1
    expect(t).toContain("You · Turn 1");
    expect(t).toContain("You · Turn 2");
    expect(t).not.toContain("Turn 3");
  });

  it("shows no opening when there is none (Personal, custom scenarios): the user's line comes first", () => {
    const html = renderToStaticMarkup(
      <ChatTranscript opening={null} messages={TURNS} isClient={false} counterpartRole="Engineering manager" curveball={null} curveballTurn={null} />
    );
    expect(html).not.toContain("opening-line");
    expect(html.indexOf("bubble-user")).toBeLessThan(html.indexOf("bubble-assistant"));
  });

  it("puts the curveball divider after the reply of the turn it landed on", () => {
    const curveball = CURVEBALLS[0];
    const html = renderToStaticMarkup(
      <ChatTranscript opening={OPENING} messages={TURNS} isClient counterpartRole="Client" curveball={curveball} curveballTurn={2} />
    );
    const t = text(html);
    expect(t.indexOf("New information")).toBeGreaterThan(t.indexOf("Month-end takes a week."));
    expect((html.match(/data-testid="curveball-row"/g) ?? []).length).toBe(1);
  });
});
