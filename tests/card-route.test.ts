import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type RouteModule = typeof import("@/app/card/route");

const VALID = "s=74&st=hardball&d=hard&sc=salary&m=52,58,61,55,63,74&cb=1&g=1";
let route: RouteModule;
let ipCounter = 0;

function req(qs: string, ip?: string): NextRequest {
  return new NextRequest(`https://tablestakes.test/card?${qs}`, {
    headers: { "x-forwarded-for": ip ?? `10.0.0.${++ipCounter % 250}` },
  });
}

/** Width and height from a PNG's IHDR chunk. */
function pngSize(buf: Buffer): { width: number; height: number } {
  expect(buf.subarray(1, 4).toString("ascii")).toBe("PNG");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

beforeEach(async () => {
  vi.resetModules(); // fresh rate-limit state
  route = await import("@/app/card/route");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /card", () => {
  it("renders the valid example as a 1080×1350 PNG with a long-lived cache header", async () => {
    const res = await route.GET(req(VALID));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("public, max-age=86400, immutable");
    expect(pngSize(Buffer.from(await res.arrayBuffer()))).toEqual({ width: 1080, height: 1350 });
  }, 30_000);

  it("ignores unknown extra parameters: the image is byte-identical", async () => {
    const a = Buffer.from(await (await route.GET(req(VALID))).arrayBuffer());
    const b = Buffer.from(await (await route.GET(req(`${VALID}&t=hello`))).arrayBuffer());
    expect(b.equals(a)).toBe(true);
  }, 30_000);

  it.each([
    ["st=evil", VALID.replace("st=hardball", "st=evil")],
    ["s=150", VALID.replace("s=74", "s=150")],
    ["m with 5 values", VALID.replace("m=52,58,61,55,63,74", "m=52,58,61,55,63")],
    ["s=074", VALID.replace("s=74", "s=074")],
    ["duplicate s", `${VALID}&s=74`],
    ["nothing", ""],
  ])("returns a plain-text 400 for %s", async (_label, qs) => {
    const res = await route.GET(req(qs));
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("Invalid card parameters.");
  });

  it("caps renders per IP per hour in its own bucket, and does not count invalid requests", async () => {
    const rl = await import("@/lib/rateLimit");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
    for (let i = 0; i < 50; i++) await route.GET(req("s=bad", "203.0.113.9")); // invalid: not counted
    for (let i = 0; i < rl.CARD_IMAGE_IP_LIMIT; i++) expect(rl.takeCardImageToken("203.0.113.9")).toBe(true);
    const limited = await route.GET(req(VALID, "203.0.113.9"));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("3600");
    expect(await limited.text()).toMatch(/60 per hour/);
    // Another IP is unaffected, and the negotiate limits are untouched
    expect(rl.takeCardImageToken("203.0.113.10")).toBe(true);
    expect(rl.checkRequestRateLimit("203.0.113.9").allowed).toBe(true);
    expect(rl.checkRateLimit("203.0.113.9").allowed).toBe(true);
    // The window resets after an hour
    vi.setSystemTime(new Date("2026-12-12T11:00:01Z"));
    expect(rl.takeCardImageToken("203.0.113.9")).toBe(true);
  });
});
