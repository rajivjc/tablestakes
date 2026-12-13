import { afterEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, checkRequestRateLimit, IP_REQUEST_LIMIT } from "@/lib/rateLimit";
import { hashIp, sharedStoreConfig, takeUsage } from "@/lib/server/sharedRateLimit";

const ENV = { SUPABASE_URL: "https://ref.supabase.co/", SUPABASE_SECRET_KEY: "sb_secret_x" };

function okFetch(answer: unknown = "ok") {
  return vi.fn().mockResolvedValue(new Response(JSON.stringify(answer), { status: 200 }));
}

afterEach(() => vi.restoreAllMocks());

describe("sharedStoreConfig", () => {
  it("needs both variables and trims a trailing slash", () => {
    expect(sharedStoreConfig({})).toBeNull();
    expect(sharedStoreConfig({ SUPABASE_URL: "https://a.supabase.co" })).toBeNull();
    expect(sharedStoreConfig({ SUPABASE_SECRET_KEY: "k" })).toBeNull();
    expect(sharedStoreConfig(ENV)).toEqual({ url: "https://ref.supabase.co", key: "sb_secret_x" });
  });
});

describe("hashIp", () => {
  it("is 64 hex chars, stable for one key, different across keys and IPs", () => {
    const a = hashIp("203.0.113.7", "k1");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(hashIp("203.0.113.7", "k1")).toBe(a);
    expect(hashIp("203.0.113.7", "k2")).not.toBe(a);
    expect(hashIp("203.0.113.8", "k1")).not.toBe(a);
  });
});

describe("takeUsage with the shared store", () => {
  it("sends apikey only for sb_secret_ keys, and Authorization too for legacy JWT keys", async () => {
    const f = okFetch();
    await takeUsage("1.2.3.4", false, { env: ENV, fetchImpl: f });
    let headers = (f.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers.apikey).toBe("sb_secret_x");
    expect(headers.Authorization).toBeUndefined();

    const g = okFetch();
    await takeUsage("1.2.3.4", false, { env: { ...ENV, SUPABASE_SECRET_KEY: "eyJhbGciOi.test" }, fetchImpl: g });
    headers = (g.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer eyJhbGciOi.test");
  });

  it("allows on 'ok' and refuses on any other answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await takeUsage("1.2.3.4", true, { env: ENV, fetchImpl: okFetch("ok") })).toEqual({ allowed: true });
    expect((await takeUsage("1.2.3.4", true, { env: ENV, fetchImpl: okFetch("bad_input") })).allowed).toBe(false);
    expect((await takeUsage("1.2.3.4", true, { env: ENV, fetchImpl: okFetch(null) })).allowed).toBe(false);
    // A prototype key must not be read as a reason: the refusal text is the plain capacity line
    expect(await takeUsage("1.2.3.4", true, { env: ENV, fetchImpl: okFetch("toString") })).toEqual({
      allowed: false,
      reason: "Service is at capacity. Try again later.",
    });
  });

  it("does not touch the in-memory counters", async () => {
    for (let i = 0; i < IP_REQUEST_LIMIT + 20; i++) await takeUsage("192.0.2.200", true, { env: ENV, fetchImpl: okFetch() });
    expect(checkRequestRateLimit("192.0.2.200").allowed).toBe(true);
    expect(checkRateLimit("192.0.2.200").allowed).toBe(true);
  });
});

describe("takeUsage without the shared store", () => {
  it("falls back to the in-memory counters", async () => {
    const f = vi.fn();
    for (let i = 0; i < IP_REQUEST_LIMIT; i++) {
      expect(await takeUsage("192.0.2.201", false, { env: {}, fetchImpl: f })).toEqual({ allowed: true });
    }
    expect(f).not.toHaveBeenCalled();
    expect(checkRequestRateLimit("192.0.2.201")).toEqual({ allowed: false, reason: "Too many requests. Come back tomorrow." });
  });
});
