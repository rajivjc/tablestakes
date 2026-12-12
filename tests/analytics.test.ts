import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isValidEvent,
  referralSource,
  resetAnalyticsForTests,
  scoreBucket,
  track,
  trackApiFailure,
  trackLandingView,
  type EventName,
  type EventProps,
} from "@/lib/analytics";

const ROOT = join(__dirname, "..");

function withSearch(search: string) {
  vi.stubGlobal("window", { location: { search } });
}

let debug: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetAnalyticsForTests();
  debug = vi.spyOn(console, "debug").mockImplementation(() => {});
});

afterEach(() => {
  resetAnalyticsForTests();
});

const logs = () => debug.mock.calls.map((c: unknown[]) => String(c[0]));

/** One valid example per event. Typed so a new event must be added here. */
const VALID: { [E in EventName]: EventProps[E] } = {
  landing_view: { src: "x" },
  scenario_selected: { kind: "custom" },
  start: { mode: "skip" },
  turn_sent: { n: 6 },
  debrief_viewed: { score_bucket: "60-79", difficulty: "hard" },
  debrief_failed: {},
  share_clicked: { platform: "download" },
  history_opened: {},
  history_exported: {},
  drill_started: { type: "walking-away" },
  drill_completed: { type: "anchoring", score_bucket: "80-100" },
  rate_limited: {},
  api_error: { kind: "drill" },
  strategy_guessed: { correct: false },
};

describe("scoreBucket", () => {
  it.each([
    [0, "0-19"],
    [19, "0-19"],
    [19.9, "0-19"],
    [20, "20-39"],
    [39, "20-39"],
    [40, "40-59"],
    [59, "40-59"],
    [60, "60-79"],
    [79, "60-79"],
    [80, "80-100"],
    [100, "80-100"],
    [-5, "0-19"],
    [150, "80-100"],
    [Number.NaN, "0-19"],
  ])("%s → %s", (score, bucket) => {
    expect(scoreBucket(score)).toBe(bucket);
  });
});

describe("referralSource", () => {
  it.each([
    ["?ref=x", "x"],
    ["?ref=li", "li"],
    ["?ref=copy", "copy"],
    ["?ref=hn", "hn"],
    ["?ref=ph", "ph"],
    ["?ref=reddit", "reddit"],
    ["?ref=native", "native"],
    ["?ref=direct", "direct"],
    ["?debug_analytics=1&ref=x", "x"],
    ["", "direct"],
    ["?ref=", "direct"],
    ["?ref=evil", "direct"],
    ["?ref=X", "direct"],
    ["?ref=x%20", "direct"],
    ["?ref=%3Cscript%3E", "direct"],
  ])("%j → %s", (search, src) => {
    expect(referralSource(search)).toBe(src);
  });
});

describe("isValidEvent", () => {
  it.each(Object.entries(VALID))("accepts a valid %s", (event, props) => {
    expect(isValidEvent(event, props)).toBe(true);
  });

  it.each([
    ["unknown event", "page_view", {}],
    ["null props", "history_opened", null],
    ["array props", "history_opened", []],
    ["extra key on an empty event", "debrief_failed", { message: "Server error" }],
    ["extra key", "start", { mode: "skip", scenario: "zzqq" }],
    ["missing key", "debrief_viewed", { score_bucket: "60-79" }],
    ["free text in an enum", "scenario_selected", { kind: "I want a raise" }],
    ["wrong enum value", "share_clicked", { platform: "facebook" }],
    ["turn 0", "turn_sent", { n: 0 }],
    ["turn 7", "turn_sent", { n: 7 }],
    ["fractional turn", "turn_sent", { n: 2.5 }],
    ["turn as string", "turn_sent", { n: "1" }],
    ["raw score instead of bucket", "drill_completed", { type: "anchoring", score_bucket: 73 }],
    ["string boolean", "strategy_guessed", { correct: "true" }],
    ["inherited key", "turn_sent", Object.create({ n: 1 })],
  ])("rejects %s", (_label, event, props) => {
    expect(isValidEvent(event, props)).toBe(false);
  });
});

describe("track", () => {
  it("is a no-op without ?debug_analytics=1", () => {
    for (const [event, props] of Object.entries(VALID)) {
      track(event as EventName, props as never);
    }
    withSearch("?ref=x");
    track("history_opened", {});
    withSearch("?debug_analytics=0");
    track("history_opened", {});
    expect(debug).not.toHaveBeenCalled();
  });

  it("logs `[analytics] event props` with ?debug_analytics=1", () => {
    withSearch("?debug_analytics=1");
    track("turn_sent", { n: 3 });
    track("debrief_viewed", { score_bucket: "40-59", difficulty: "medium" });
    expect(logs()).toEqual([
      '[analytics] turn_sent {"n":3}',
      '[analytics] debrief_viewed {"score_bucket":"40-59","difficulty":"medium"}',
    ]);
  });

  it("drops invalid events without logging their props", () => {
    withSearch("?debug_analytics=1");
    track("start", { mode: "skip", scenario: "zzqq" } as never);
    // @ts-expect-error free text is not a valid kind
    track("scenario_selected", { kind: "zzqq" });
    // @ts-expect-error unknown event
    track("page_view", {});
    expect(logs().join("\n")).not.toContain("zzqq");
    expect(logs()).toEqual([
      "[analytics] dropped invalid event start",
      "[analytics] dropped invalid event scenario_selected",
      "[analytics] dropped invalid event page_view",
    ]);
  });

  it("never throws, even if logging fails", () => {
    withSearch("?debug_analytics=1");
    debug.mockImplementation(() => {
      throw new Error("console gone");
    });
    expect(() => track("history_opened", {})).not.toThrow();
  });

  it("makes no network, cookie or storage calls", () => {
    withSearch("?debug_analytics=1");
    const fetchSpy = vi.fn();
    const beacon = vi.fn();
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("navigator", { sendBeacon: beacon });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    for (const [event, props] of Object.entries(VALID)) {
      track(event as EventName, props as never);
    }
    trackLandingView();
    trackApiFailure("turn", 500);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});

describe("trackLandingView", () => {
  it("fires once per page load with the allowlisted source", () => {
    withSearch("?debug_analytics=1&ref=x");
    trackLandingView();
    trackLandingView();
    expect(logs()).toEqual(['[analytics] landing_view {"src":"x"}']);
  });

  it("maps an unknown ref to direct", () => {
    withSearch("?debug_analytics=1&ref=evil");
    trackLandingView();
    expect(logs()).toEqual(['[analytics] landing_view {"src":"direct"}']);
  });

  it("is safe without a window (server render)", () => {
    expect(() => trackLandingView()).not.toThrow();
  });
});

describe("trackApiFailure", () => {
  it("maps 429 to rate_limited and other statuses to api_error", () => {
    withSearch("?debug_analytics=1");
    trackApiFailure("turn", 429);
    trackApiFailure("debrief", 500);
    trackApiFailure("drill", 400);
    expect(logs()).toEqual([
      "[analytics] rate_limited {}",
      '[analytics] api_error {"kind":"debrief"}',
      '[analytics] api_error {"kind":"drill"}',
    ]);
  });
});

describe("source guards", () => {
  it("lib/analytics.ts uses no network, cookie or storage API", () => {
    const src = readFileSync(join(ROOT, "lib", "analytics.ts"), "utf8");
    expect(src).not.toMatch(
      /\bfetch\(|sendBeacon|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie|new Image\(/
    );
  });

  it("call sites never pass text, ids or timestamps", () => {
    const files = ["app/page.tsx", "components/DrillActive.tsx", "components/HistoryScreen.tsx"];
    const forbidden =
      /userInput|userResponse|trimmed|messages|content|briefing|keyTakeaway|verdict|prepPlan|timestamp|Date\.now|scenario\.(id|title|briefing)|crypto|\.label|\.message|error/;
    let calls = 0;
    for (const file of files) {
      const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
      for (const line of lines.filter((l) => /\btrack(\w*)\(/.test(l) && !/import /.test(l))) {
        calls++;
        expect(line, `${file}: ${line.trim()}`).not.toMatch(forbidden);
      }
    }
    expect(calls).toBeGreaterThanOrEqual(15);
  });
});
