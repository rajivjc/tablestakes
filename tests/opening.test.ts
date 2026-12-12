import { afterEach, describe, expect, it, vi } from "vitest";
import { requestOpening, splitOpening, wireMacs, wireMessages, type Opening } from "@/lib/opening";

const LINE = "I'll get to the point: your proposal is more than double the other quote we have.";
const MAC0 = "O".repeat(43);
const MAC1 = "A".repeat(43);
const TOKEN = "s1." + "T".repeat(80);
const OPENING: Opening = { content: LINE, mac: MAC0 };
const TURNS = [
  { role: "user" as const, content: "What would make the fee easier to justify?" },
  { role: "assistant" as const, content: "Show me what the extra money buys." },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("wire shape", () => {
  it("puts the opening and its MAC in front of the turns", () => {
    expect(wireMessages(OPENING, TURNS)).toEqual([{ role: "assistant", content: LINE }, ...TURNS]);
    expect(wireMacs(OPENING, [MAC1])).toEqual([MAC0, MAC1]);
    expect(wireMessages(OPENING, [])).toEqual([{ role: "assistant", content: LINE }]);
  });

  it("leaves a game without an opening as it is (Personal, custom scenarios)", () => {
    expect(wireMessages(null, TURNS)).toEqual(TURNS);
    expect(wireMacs(null, [MAC1])).toEqual([MAC1]);
  });

  it("splits a conversation as sent back into the opening and the turns", () => {
    const split = splitOpening(true, wireMessages(OPENING, TURNS), wireMacs(OPENING, [MAC1]));
    expect(split).toEqual({ opening: OPENING, messages: TURNS, macs: [MAC1] });
    expect(splitOpening(false, TURNS, [MAC1])).toEqual({ opening: null, messages: TURNS, macs: [MAC1] });
  });

  it("refuses to split an opened conversation that does not start with the client", () => {
    expect(splitOpening(true, TURNS, [MAC1])).toBeNull();
    expect(splitOpening(true, [], [])).toBeNull();
    expect(splitOpening(true, wireMessages(OPENING, []), [])).toBeNull();
  });
});

describe("requestOpening", () => {
  function stubFetch(status: number, body: unknown) {
    const fetchMock = vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("sends the pack id, the mode and the difficulty only, and reads the line, MAC and token", async () => {
    const fetchMock = stubFetch(200, { message: LINE, replyMac: MAC0, sessionToken: TOKEN });
    expect(await requestOpening("fee-objection", "hard")).toEqual({ ok: true, opening: OPENING, sessionToken: TOKEN });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/negotiate");
    expect(JSON.parse(init.body as string)).toEqual({ type: "open", mode: "client", packId: "fee-objection", difficulty: "hard" });
  });

  it("passes on the server's error and status (429 shows the limit card)", async () => {
    stubFetch(429, { error: "Daily session limit reached. Come back tomorrow." });
    expect(await requestOpening("fee-objection", "medium")).toEqual({
      ok: false,
      status: 429,
      error: "Daily session limit reached. Come back tomorrow.",
    });
    stubFetch(500, "not json");
    expect(await requestOpening("fee-objection", "medium")).toEqual({ ok: false, status: 500, error: "Something went wrong. Try again." });
  });

  it.each<[string, unknown]>([
    ["no line", { replyMac: MAC0, sessionToken: TOKEN }],
    ["a blank line", { message: "  ", replyMac: MAC0, sessionToken: TOKEN }],
    ["no MAC", { message: LINE, sessionToken: TOKEN }],
    ["a malformed MAC", { message: LINE, replyMac: "short", sessionToken: TOKEN }],
    ["no token", { message: LINE, replyMac: MAC0 }],
    ["a malformed token", { message: LINE, replyMac: MAC0, sessionToken: "eyJhbGciOi" }],
    ["not an object", [LINE]],
  ])("treats a reply with %s as a failure the user can retry", async (_label, body) => {
    stubFetch(200, body);
    expect(await requestOpening("fee-objection", "medium")).toEqual({ ok: false, status: 0, error: "Something went wrong. Try again." });
  });

  it("treats a network failure as a failure the user can retry", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect(await requestOpening("fee-objection", "medium")).toEqual({ ok: false, status: 0, error: "Something went wrong. Try again." });
  });
});
