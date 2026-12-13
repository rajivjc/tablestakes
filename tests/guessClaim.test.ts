import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GUESS_CLAIM_TIMEOUT_MS, claimGuess, hashSessionId, resetGuessClaims } from "@/lib/server/guessClaim";
import { hashIp } from "@/lib/server/sharedRateLimit";

const ENV = { SUPABASE_URL: "https://ref.supabase.co/", SUPABASE_SECRET_KEY: "sb_secret_x" };
const SID = "c2Vzc2lvbi1hLTAwMDAwMA";

function answers(answer: unknown, status = 200) {
  return vi.fn().mockResolvedValue(new Response(JSON.stringify(answer), { status }));
}

beforeEach(() => resetGuessClaims());
afterEach(() => vi.restoreAllMocks());

describe("hashSessionId", () => {
  it("is 64 hex chars, stable for one key, different across keys and ids, and not the IP hash", () => {
    const a = hashSessionId(SID, "k1");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionId(SID, "k1")).toBe(a);
    expect(hashSessionId(SID, "k2")).not.toBe(a);
    expect(hashSessionId("c2Vzc2lvbi1hLTAwMDAwMQ", "k1")).not.toBe(a);
    // A different label from the IP hash, so the two can never collide
    expect(hashIp(SID, "k1")).not.toBe(a);
  });
});

describe("claimGuess with the shared store", () => {
  it("posts an HMAC of the session id, never the id, to claim_guess with the service key", async () => {
    const f = answers(true);
    expect(await claimGuess(SID, { env: ENV, fetchImpl: f })).toBe("first");
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://ref.supabase.co/rest/v1/rpc/claim_guess");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({ p_key: hashSessionId(SID, "sb_secret_x") });
    expect(init.body as string).not.toContain(SID);
    const headers = init.headers as Record<string, string>;
    expect(headers.apikey).toBe("sb_secret_x");
    expect(headers.Authorization).toBeUndefined();
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("sends Authorization too for a legacy JWT key", async () => {
    const f = answers(true);
    await claimGuess(SID, { env: { ...ENV, SUPABASE_SECRET_KEY: "eyJhbGciOi.test" }, fetchImpl: f });
    expect(((f.mock.calls[0][1] as RequestInit).headers as Record<string, string>).Authorization).toBe("Bearer eyJhbGciOi.test");
  });

  it("true is first, false is already", async () => {
    expect(await claimGuess(SID, { env: ENV, fetchImpl: answers(true) })).toBe("first");
    expect(await claimGuess(SID, { env: ENV, fetchImpl: answers(false) })).toBe("already");
  });

  it.each([
    ["a non-2xx answer", () => answers({ message: "nope" }, 500)],
    ["null (bad input)", () => answers(null)],
    ["a string", () => answers("true")],
    ["unreachable", () => vi.fn().mockRejectedValue(new TypeError("fetch failed"))],
    ["a timeout", () => vi.fn().mockRejectedValue(new DOMException("The operation timed out.", "TimeoutError"))],
  ])("%s is unavailable, logged without the id", async (_label, make) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await claimGuess(SID, { env: ENV, fetchImpl: make() })).toBe("unavailable");
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain(SID);
  });

  it("gives up after the 2 s timeout", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(GUESS_CLAIM_TIMEOUT_MS).toBe(2_000);
    vi.useFakeTimers();
    try {
      const hang = vi.fn((_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        })
      );
      const pending = claimGuess(SID, { env: ENV, fetchImpl: hang as unknown as typeof fetch });
      await vi.advanceTimersByTimeAsync(GUESS_CLAIM_TIMEOUT_MS + 10);
      expect(await pending).toBe("unavailable");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("claimGuess in memory (no store configured)", () => {
  it("first, then already, per session id; no fetch", async () => {
    const f = vi.fn();
    expect(await claimGuess(SID, { env: {}, fetchImpl: f })).toBe("first");
    expect(await claimGuess(SID, { env: {}, fetchImpl: f })).toBe("already");
    expect(await claimGuess("c2Vzc2lvbi1hLTAwMDAwMQ", { env: {}, fetchImpl: f })).toBe("first");
    expect(f).not.toHaveBeenCalled();
  });

  it("uses memory when only one of the two variables is set", async () => {
    const f = vi.fn();
    expect(await claimGuess(SID, { env: { SUPABASE_URL: ENV.SUPABASE_URL }, fetchImpl: f })).toBe("first");
    expect(f).not.toHaveBeenCalled();
  });

  it("forgets a claim after two days, as the store does", async () => {
    const t0 = Date.UTC(2026, 11, 13);
    expect(await claimGuess(SID, { env: {}, now: t0 })).toBe("first");
    expect(await claimGuess(SID, { env: {}, now: t0 + 24 * 3600_000 })).toBe("already");
    expect(await claimGuess(SID, { env: {}, now: t0 + 49 * 3600_000 })).toBe("first");
  });
});
