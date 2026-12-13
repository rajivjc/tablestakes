import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type RateLimitModule = typeof import("@/lib/rateLimit");

const DAY_MS = 86_400_000;
const START = new Date("2026-06-01T00:00:00Z");

let rl: RateLimitModule;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  // The limiter keeps state in module scope; load a fresh copy for every test.
  vi.resetModules();
  rl = await import("@/lib/rateLimit");
});

afterEach(() => {
  vi.useRealTimers();
});

function startSessions(ip: string, n: number) {
  for (let i = 0; i < n; i++) rl.incrementRateLimit(ip);
}

function sendRequests(ip: string, n: number) {
  for (let i = 0; i < n; i++) rl.incrementRequestRateLimit(ip);
}

describe("session rate limit (per IP, 15/day)", () => {
  it("allows a new IP", () => {
    expect(rl.checkRateLimit("1.1.1.1")).toEqual({ allowed: true });
  });

  it("does not count checks, only increments", () => {
    for (let i = 0; i < 50; i++) rl.checkRateLimit("1.1.1.1");
    expect(rl.checkRateLimit("1.1.1.1").allowed).toBe(true);
  });

  it("allows the 15th session and blocks the 16th", () => {
    startSessions("1.1.1.1", 14);
    expect(rl.checkRateLimit("1.1.1.1").allowed).toBe(true);
    rl.incrementRateLimit("1.1.1.1");
    expect(rl.checkRateLimit("1.1.1.1")).toEqual({
      allowed: false,
      reason: "Daily session limit reached. Come back tomorrow.",
    });
  });

  it("tracks IPs independently", () => {
    startSessions("1.1.1.1", 15);
    expect(rl.checkRateLimit("1.1.1.1").allowed).toBe(false);
    expect(rl.checkRateLimit("2.2.2.2").allowed).toBe(true);
  });

  it("stays blocked until 24 hours after the IP's first session", () => {
    startSessions("1.1.1.1", 15);
    vi.advanceTimersByTime(DAY_MS - 1);
    expect(rl.checkRateLimit("1.1.1.1").allowed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(rl.checkRateLimit("1.1.1.1")).toEqual({ allowed: true });
  });

  it("measures the window from the first session, not the latest", () => {
    rl.incrementRateLimit("1.1.1.1");
    vi.advanceTimersByTime(DAY_MS / 2);
    startSessions("1.1.1.1", 14);
    expect(rl.checkRateLimit("1.1.1.1").allowed).toBe(false);
    vi.advanceTimersByTime(DAY_MS / 2);
    expect(rl.checkRateLimit("1.1.1.1").allowed).toBe(true);
  });
});

describe("global session rate limit (500/day)", () => {
  function startGlobalSessions(n: number) {
    // Spread across IPs so the per-IP limit is never hit.
    for (let i = 0; i < n; i++) rl.incrementRateLimit(`10.0.${Math.floor(i / 10)}.${i % 10}`);
  }

  it("allows the 500th session and blocks the 501st for every IP", () => {
    startGlobalSessions(499);
    expect(rl.checkRateLimit("9.9.9.9").allowed).toBe(true);
    startGlobalSessions(1);
    expect(rl.checkRateLimit("9.9.9.9")).toEqual({
      allowed: false,
      reason: "Service is at capacity. Try again later.",
    });
  });

  it("reports capacity before the per-IP limit when both are hit", () => {
    startSessions("1.1.1.1", 15);
    startGlobalSessions(485);
    expect(rl.checkRateLimit("1.1.1.1").reason).toBe("Service is at capacity. Try again later.");
  });

  it("resets 24 hours after the module was loaded", () => {
    startGlobalSessions(500);
    vi.advanceTimersByTime(DAY_MS - 1);
    expect(rl.checkRateLimit("9.9.9.9").allowed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(rl.checkRateLimit("9.9.9.9")).toEqual({ allowed: true });
  });
});

describe("request rate limit (per IP, 120/day)", () => {
  it("is 15 pack games x 8 requests", () => {
    expect(rl.IP_REQUEST_LIMIT).toBe(120);
  });

  it("allows a new IP", () => {
    expect(rl.checkRequestRateLimit("1.1.1.1")).toEqual({ allowed: true });
  });

  it("allows the 120th request and blocks the 121st", () => {
    sendRequests("1.1.1.1", 119);
    expect(rl.checkRequestRateLimit("1.1.1.1").allowed).toBe(true);
    sendRequests("1.1.1.1", 1);
    expect(rl.checkRequestRateLimit("1.1.1.1")).toEqual({
      allowed: false,
      reason: "Too many requests. Come back tomorrow.",
    });
  });

  it("tracks IPs independently", () => {
    sendRequests("1.1.1.1", 120);
    expect(rl.checkRequestRateLimit("2.2.2.2").allowed).toBe(true);
  });

  it("is independent of the session limit", () => {
    sendRequests("1.1.1.1", 120);
    expect(rl.checkRateLimit("1.1.1.1").allowed).toBe(true);
    startSessions("2.2.2.2", 15);
    expect(rl.checkRequestRateLimit("2.2.2.2").allowed).toBe(true);
  });

  it("resets 24 hours after the IP's first request", () => {
    sendRequests("1.1.1.1", 120);
    vi.advanceTimersByTime(DAY_MS - 1);
    expect(rl.checkRequestRateLimit("1.1.1.1").allowed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(rl.checkRequestRateLimit("1.1.1.1")).toEqual({ allowed: true });
  });
});

describe("global request ceiling (4,000/day)", () => {
  function sendGlobalRequests(n: number) {
    for (let i = 0; i < n; i++) rl.incrementRequestRateLimit(`10.${Math.floor(i / 60_000)}.${Math.floor(i / 60) % 1000}.${i % 60}`);
  }

  it("is 500 games x 8 requests (a client pack's opening, 6 turns, the debrief)", () => {
    expect(rl.GLOBAL_REQUEST_LIMIT).toBe(4_000);
  });

  it("allows the 4,000th request and blocks the 4,001st for every IP", () => {
    sendGlobalRequests(3_999);
    expect(rl.checkRequestRateLimit("9.9.9.9").allowed).toBe(true);
    sendGlobalRequests(1);
    expect(rl.checkRequestRateLimit("9.9.9.9")).toEqual({
      allowed: false,
      reason: "Service is at capacity. Try again later.",
    });
  });

  it("does not count checks, only increments", () => {
    for (let i = 0; i < 5_000; i++) rl.checkRequestRateLimit(`8.8.${Math.floor(i / 200)}.${i % 200}`);
    expect(rl.checkRequestRateLimit("9.9.9.9").allowed).toBe(true);
  });

  it("is independent of the global session limit", () => {
    sendGlobalRequests(4_000);
    expect(rl.checkRateLimit("9.9.9.9").allowed).toBe(true);
  });

  it("resets 24 hours after the module was loaded", () => {
    sendGlobalRequests(4_000);
    vi.advanceTimersByTime(DAY_MS - 1);
    expect(rl.checkRequestRateLimit("9.9.9.9").allowed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(rl.checkRequestRateLimit("9.9.9.9")).toEqual({ allowed: true });
  });
});
