import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type RouteModule = typeof import("@/app/api/keepalive/route");
let route: RouteModule;
let storeFetch: ReturnType<typeof vi.fn>;

const req = (auth?: string) =>
  new NextRequest("https://tablestakes.test/api/keepalive", { headers: auth ? { authorization: auth } : {} });

beforeEach(async () => {
  vi.resetModules(); // fresh throttle state
  vi.stubEnv("SUPABASE_URL", "https://store.test");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_test");
  vi.stubEnv("CRON_SECRET", "");
  storeFetch = vi.fn(async () => new Response(JSON.stringify("ok"), { status: 200 }));
  vi.stubGlobal("fetch", storeFetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
  route = await import("@/app/api/keepalive/route");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/keepalive", () => {
  it("calls the no-op store function with the secret key and answers 200 ok", async () => {
    const res = await route.GET(req());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
    const [url, init] = storeFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://store.test/rest/v1/rpc/keepalive");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).apikey).toBe("sb_secret_test");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("without CRON_SECRET, pings at most once per 10 minutes per instance", async () => {
    expect((await route.GET(req())).status).toBe(200);
    expect((await route.GET(req())).status).toBe(204);
    expect(storeFetch).toHaveBeenCalledTimes(1);
  });

  it("with CRON_SECRET, refuses other callers and always pings for the cron", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value-at-least-16");
    expect((await route.GET(req())).status).toBe(401);
    expect((await route.GET(req("Bearer wrong"))).status).toBe(401);
    expect(storeFetch).not.toHaveBeenCalled();
    expect((await route.GET(req("Bearer s3cret-value-at-least-16"))).status).toBe(200);
    expect((await route.GET(req("Bearer s3cret-value-at-least-16"))).status).toBe(200);
    expect(storeFetch).toHaveBeenCalledTimes(2);
  });

  it("answers 502 when the store fails and 204 without Supabase configured", async () => {
    storeFetch.mockRejectedValueOnce(new Error("down"));
    expect((await route.GET(req())).status).toBe(502);
    vi.resetModules();
    vi.stubEnv("SUPABASE_URL", "");
    route = await import("@/app/api/keepalive/route");
    expect((await route.GET(req())).status).toBe(204);
  });

  it("is scheduled daily in vercel.json", () => {
    const cfg = JSON.parse(readFileSync(join(__dirname, "..", "vercel.json"), "utf8"));
    expect(cfg.crons).toEqual([{ path: "/api/keepalive", schedule: "37 4 * * *" }]);
  });
});
