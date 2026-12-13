import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type RouteModule = typeof import("@/app/api/events/route");

let route: RouteModule;
let ipCounter = 0;

function req(body: unknown, opts: { origin?: string | null; ip?: string; raw?: boolean } = {}): NextRequest {
  const headers: Record<string, string> = {
    host: "tablestakes.test",
    "content-type": "application/json",
    "x-forwarded-for": opts.ip ?? `10.1.0.${++ipCounter % 250}`,
  };
  const origin = opts.origin === undefined ? "https://tablestakes.test" : opts.origin;
  if (origin) headers.origin = origin;
  return new NextRequest("https://tablestakes.test/api/events", {
    method: "POST",
    headers,
    body: opts.raw ? String(body) : JSON.stringify(body),
  });
}

let storeFetch: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.resetModules(); // fresh in-memory event bucket
  vi.stubEnv("SUPABASE_URL", "https://store.test/");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_test");
  storeFetch = vi.fn(async () => new Response(JSON.stringify("ok"), { status: 200 }));
  vi.stubGlobal("fetch", storeFetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
  route = await import("@/app/api/events/route");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/events", () => {
  it("stores a valid event as (event, sorted props) and answers 204 with no body", async () => {
    const res = await route.POST(req({ e: "debrief_viewed", p: { score_bucket: "60-79", difficulty: "hard", mode: "client" } }));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(storeFetch).toHaveBeenCalledTimes(1);
    const [url, init] = storeFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://store.test/rest/v1/rpc/record_event");
    expect((init.headers as Record<string, string>).apikey).toBe("sb_secret_test");
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(JSON.parse(String(init.body))).toEqual({
      p_event: "debrief_viewed",
      p_props: '{"difficulty":"hard","mode":"client","score_bucket":"60-79"}',
    });
  });

  it("stores replay_started and replay_completed with their mode and turn only", async () => {
    expect((await route.POST(req({ e: "replay_started", p: { mode: "personal", from_turn: 4 } }))).status).toBe(204);
    expect((await route.POST(req({ e: "replay_completed", p: { from_turn: 1, mode: "client" } }))).status).toBe(204);
    const bodies = storeFetch.mock.calls.map((c) => JSON.parse(String((c as [string, RequestInit])[1].body)));
    expect(bodies).toEqual([
      { p_event: "replay_started", p_props: '{"from_turn":4,"mode":"personal"}' },
      { p_event: "replay_completed", p_props: '{"from_turn":1,"mode":"client"}' },
    ]);
  });

  it("stores start with its mode and history band only", async () => {
    expect((await route.POST(req({ e: "start", p: { mode: "skip", history: "5+" } }))).status).toBe(204);
    expect((await route.POST(req({ e: "start", p: { history: "none", mode: "drill" } }))).status).toBe(204);
    const bodies = storeFetch.mock.calls.map((c) => JSON.parse(String((c as [string, RequestInit])[1].body)));
    expect(bodies).toEqual([
      { p_event: "start", p_props: '{"history":"5+","mode":"skip"}' },
      { p_event: "start", p_props: '{"history":"none","mode":"drill"}' },
    ]);
  });

  it("stores voice_used with no props", async () => {
    expect((await route.POST(req({ e: "voice_used", p: {} }))).status).toBe(204);
    expect(JSON.parse(String((storeFetch.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({
      p_event: "voice_used",
      p_props: "{}",
    });
  });

  it("stores feedback_fair with its answer and mode only", async () => {
    expect((await route.POST(req({ e: "feedback_fair", p: { mode: "personal", answer: "no" } }))).status).toBe(204);
    expect(JSON.parse(String((storeFetch.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({
      p_event: "feedback_fair",
      p_props: '{"answer":"no","mode":"personal"}',
    });
  });

  it("stores wrapped_up with its turn only", async () => {
    expect((await route.POST(req({ e: "wrapped_up", p: { n: 5 } }))).status).toBe(204);
    expect(JSON.parse(String((storeFetch.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({
      p_event: "wrapped_up",
      p_props: '{"n":5}',
    });
  });

  it("stores api_error with kind open (a failed client pack opening)", async () => {
    expect((await route.POST(req({ e: "api_error", p: { kind: "open" } }))).status).toBe(204);
    expect(JSON.parse(String((storeFetch.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({
      p_event: "api_error",
      p_props: '{"kind":"open"}',
    });
  });

  it("never sends the IP or anything but event and props to the store", async () => {
    await route.POST(req({ e: "pass_offer_clicked", p: {} }, { ip: "203.0.113.9" }));
    const body = String((storeFetch.mock.calls[0] as [string, RequestInit])[1].body);
    expect(body).not.toContain("203.0.113");
    expect(Object.keys(JSON.parse(body)).sort()).toEqual(["p_event", "p_props"]);
  });

  it.each([
    ["unknown event", { e: "page_view", p: {} }],
    ["free text in props", { e: "turn_sent", p: { n: 1, text: "my salary is 90k" } }],
    ["out-of-range value", { e: "turn_sent", p: { n: 9 } }],
    ["an unknown api_error kind", { e: "api_error", p: { kind: "opening" } }],
    ["a kind on rate_limited", { e: "rate_limited", p: { kind: "open" } }],
    ["a replay from turn 7", { e: "replay_started", p: { mode: "client", from_turn: 7 } }],
    ["a replay carrying text", { e: "replay_completed", p: { mode: "client", from_turn: 2, line: "I need 170K" } }],
    ["a wrap-up on turn 6", { e: "wrapped_up", p: { n: 6 } }],
    ["a wrap-up on turn 3", { e: "wrapped_up", p: { n: 3 } }],
    ["a wrap-up carrying the mode", { e: "wrapped_up", p: { n: 4, mode: "client" } }],
    ["voice_used carrying what was said", { e: "voice_used", p: { text: "I need 170K" } }],
    ["a fairness answer outside the three", { e: "feedback_fair", p: { answer: "unfair", mode: "client" } }],
    ["a fairness answer without the mode", { e: "feedback_fair", p: { answer: "yes" } }],
    ["a fairness answer carrying a comment", { e: "feedback_fair", p: { answer: "no", mode: "client", comment: "too harsh" } }],
    ["a start without its history band", { e: "start", p: { mode: "skip" } }],
    ["a start with a raw game count", { e: "start", p: { mode: "skip", history: 7 } }],
    ["a start with an unknown band", { e: "start", p: { mode: "prep", history: "10+" } }],
    ["a start carrying a session id", { e: "start", p: { mode: "prep", history: "1-4", id: "sess-1" } }],
    ["extra top-level key", { e: "history_opened", p: {}, id: "abc" }],
    ["missing props", { e: "history_opened" }],
    ["array body", [1, 2]],
    ["inherited event name", { e: "toString", p: {} }],
  ])("rejects %s with 400 and stores nothing", async (_label, body) => {
    const res = await route.POST(req(body));
    expect(res.status).toBe(400);
    expect(storeFetch).not.toHaveBeenCalled();
  });

  it("rejects bad JSON and bodies over 1KB", async () => {
    expect((await route.POST(req("{not json", { raw: true }))).status).toBe(400);
    const big = { e: "history_opened", p: {}, pad: "x".repeat(2_000) };
    expect((await route.POST(req(big))).status).toBe(400);
    expect(storeFetch).not.toHaveBeenCalled();
  });

  it("refuses a foreign or missing origin with 403", async () => {
    expect((await route.POST(req({ e: "history_opened", p: {} }, { origin: "https://evil.test" }))).status).toBe(403);
    expect((await route.POST(req({ e: "history_opened", p: {} }, { origin: null }))).status).toBe(403);
    expect(storeFetch).not.toHaveBeenCalled();
  });

  it("caps one IP at 200 stored events an hour, silently", async () => {
    const { EVENT_IP_LIMIT } = await import("@/lib/rateLimit");
    for (let i = 0; i < EVENT_IP_LIMIT + 5; i++) {
      const res = await route.POST(req({ e: "history_opened", p: {} }, { ip: "198.51.100.7" }));
      expect(res.status).toBe(204);
    }
    expect(storeFetch).toHaveBeenCalledTimes(EVENT_IP_LIMIT);
  });

  it("answers 204 when the store fails or is unreachable", async () => {
    storeFetch.mockResolvedValueOnce(new Response("no", { status: 500 }));
    expect((await route.POST(req({ e: "history_opened", p: {} }))).status).toBe(204);
    storeFetch.mockRejectedValueOnce(new Error("down"));
    expect((await route.POST(req({ e: "history_opened", p: {} }))).status).toBe(204);
    storeFetch.mockResolvedValueOnce(new Response(JSON.stringify("full"), { status: 200 }));
    expect((await route.POST(req({ e: "history_opened", p: {} }))).status).toBe(204);
  });

  it("stores nothing and still answers 204 without the Supabase variables", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    const res = await route.POST(req({ e: "history_opened", p: {} }));
    expect(res.status).toBe(204);
    expect(storeFetch).not.toHaveBeenCalled();
  });
});
