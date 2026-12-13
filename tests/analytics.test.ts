import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EVENTS_ENDPOINT,
  HISTORY_BANDS,
  historyBand,
  isValidEvent,
  optedOut,
  propsKey,
  referralSource,
  resetAnalyticsForTests,
  scoreBucket,
  track,
  trackApiFailure,
  trackLandingView,
  type EventName,
  type EventProps,
} from "@/lib/analytics";
import { FAIR_ANSWERS } from "@/lib/feedback";
import { gameSessions } from "@/lib/storage";
import { packGame, personalGame } from "./helpers/sealedSession";

const ROOT = join(__dirname, "..");

function withSearch(search: string) {
  vi.stubGlobal("window", { location: { search } });
}

let debug: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetAnalyticsForTests();
  debug = vi.spyOn(console, "debug").mockImplementation(() => {});
  // Default: a quiet stub, so no test reaches the network. Tests that inspect sends replace it.
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(null, { status: 204 }))));
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetAnalyticsForTests();
});

const logs = () => debug.mock.calls.map((c: unknown[]) => String(c[0]));

/** One valid example per event. Typed so a new event must be added here. */
const VALID: { [E in EventName]: EventProps[E] } = {
  landing_view: { src: "x" },
  scenario_selected: { kind: "custom" },
  start: { mode: "skip", history: "1-4" },
  turn_sent: { n: 6 },
  debrief_viewed: { score_bucket: "60-79", difficulty: "hard", mode: "client" },
  debrief_failed: {},
  share_clicked: { platform: "download" },
  history_opened: {},
  history_exported: {},
  drill_started: { type: "walking-away" },
  drill_completed: { type: "anchoring", score_bucket: "80-100" },
  rate_limited: {},
  api_error: { kind: "drill" },
  strategy_guessed: { correct: false },
  pass_offer_viewed: {},
  pass_offer_clicked: {},
  replay_started: { mode: "personal", from_turn: 4 },
  replay_completed: { mode: "client", from_turn: 1 },
  voice_used: {},
  wrapped_up: { n: 4 },
  feedback_fair: { answer: "partly", mode: "client" },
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

describe("historyBand", () => {
  // Saved sessions as lib/storage.ts reads them: Personal and client-pack games, and replays.
  // The start event counts them the way lib/useGame.ts does: gameSessions(getSessions()).length
  const game = (i: number) => (i % 2 ? packGame(`g${i}`) : personalGame(`g${i}`));
  const replay = (i: number) => personalGame(`r${i}`, { replayFromTurn: 3, replayOf: `g${i}` });
  const games = (n: number) => Array.from({ length: n }, (_, i) => game(i));
  const bandOf = (sessions: ReturnType<typeof game>[]) => historyBand(gameSessions(sessions).length);

  it("is none with no saved games", () => {
    expect(historyBand(0)).toBe("none");
    expect(bandOf([])).toBe("none");
  });

  it.each([
    [1, "1-4"],
    [2, "1-4"],
    [4, "1-4"],
    [5, "5+"],
    [6, "5+"],
    [50, "5+"],
  ] as const)("%i saved games → %s", (n, band) => {
    expect(historyBand(n)).toBe(band);
    expect(bandOf(games(n))).toBe(band);
  });

  it("ignores replays: they are practice on a game already counted", () => {
    expect(bandOf([replay(1), replay(2)])).toBe("none");
    expect(bandOf([game(1), replay(1), replay(2), replay(3), replay(4)])).toBe("1-4");
    expect(bandOf([...games(4), replay(1), replay(2), replay(3)])).toBe("1-4");
    expect(bandOf([...games(5), replay(1)])).toBe("5+");
  });

  it("reads anything that is not a finite count as none", () => {
    expect(historyBand(-1)).toBe("none");
    expect(historyBand(Number.NaN)).toBe("none");
    expect(historyBand(Number.POSITIVE_INFINITY)).toBe("none");
    expect(historyBand(null as never)).toBe("none");
    expect(historyBand(undefined as never)).toBe("none");
    expect(historyBand("9" as never)).toBe("none");
  });

  it("gives a band every start event accepts", () => {
    for (const n of [0, 1, 4, 5, 30]) {
      expect(isValidEvent("start", { mode: "skip", history: historyBand(n) })).toBe(true);
    }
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

  it("accepts all seven drill types, and nothing else", () => {
    for (const type of ["anchoring", "countering", "walking-away", "reframing", "discovery", "listening", "closing"]) {
      expect(isValidEvent("drill_started", { type })).toBe(true);
      expect(isValidEvent("drill_completed", { type, score_bucket: "40-59" })).toBe(true);
    }
    expect(isValidEvent("drill_started", { type: "client-discovery-1" })).toBe(false);
    expect(isValidEvent("drill_started", { type: "bluffing" })).toBe(false);
  });

  it("accepts a replay from every turn 1-6, in either mode", () => {
    for (let t = 1; t <= 6; t++) {
      for (const mode of ["client", "personal"]) {
        expect(isValidEvent("replay_started", { mode, from_turn: t })).toBe(true);
        expect(isValidEvent("replay_completed", { mode, from_turn: t })).toBe(true);
      }
    }
  });

  it("accepts feedback_fair with one of the three answers and a mode, and nothing else", () => {
    for (const answer of FAIR_ANSWERS.map((a) => a.id)) {
      for (const mode of ["client", "personal"]) expect(isValidEvent("feedback_fair", { answer, mode })).toBe(true);
    }
    for (const answer of ["Yes", "maybe", "unfair", "", 1, true, null]) {
      expect(isValidEvent("feedback_fair", { answer, mode: "client" })).toBe(false);
    }
    expect(isValidEvent("feedback_fair", { answer: "yes" })).toBe(false);
    expect(isValidEvent("feedback_fair", { mode: "client" })).toBe(false);
    expect(isValidEvent("feedback_fair", { answer: "yes", mode: "drill" })).toBe(false);
    expect(isValidEvent("feedback_fair", { answer: "no", mode: "client", text: "The judge missed my question" })).toBe(false);
    expect(isValidEvent("feedback_fair", { answer: "no", mode: "client", turn: 3 })).toBe(false);
  });

  it("accepts wrapped_up on turn 4 or 5 only, with nothing else", () => {
    expect(isValidEvent("wrapped_up", { n: 4 })).toBe(true);
    expect(isValidEvent("wrapped_up", { n: 5 })).toBe(true);
    for (const n of [1, 3, 6, 7, 4.5, "4", null]) expect(isValidEvent("wrapped_up", { n })).toBe(false);
    expect(isValidEvent("wrapped_up", {})).toBe(false);
    expect(isValidEvent("wrapped_up", { n: 4, mode: "client" })).toBe(false);
    expect(isValidEvent("wrapped_up", { n: 4, text: "Let's agree it" })).toBe(false);
    // turn_sent and the replay events keep their 1-6 range
    expect(isValidEvent("turn_sent", { n: 6 })).toBe(true);
    expect(isValidEvent("turn_sent", { n: 7 })).toBe(false);
  });

  it("accepts api_error for every request kind, the opening included, and rejects other kinds", () => {
    for (const kind of ["open", "turn", "debrief", "drill"]) {
      expect(isValidEvent("api_error", { kind })).toBe(true);
    }
    for (const kind of ["opening", "Open", "card", "", "service_unavailable", 1, null]) {
      expect(isValidEvent("api_error", { kind })).toBe(false);
    }
    // rate_limited carries no kind, the opening's included
    expect(isValidEvent("rate_limited", {})).toBe(true);
    expect(isValidEvent("rate_limited", { kind: "open" })).toBe(false);
  });

  it("accepts start in every mode with each history band, and nothing else", () => {
    expect(HISTORY_BANDS).toEqual(["none", "1-4", "5+"]);
    for (const mode of ["prep", "skip", "drill"]) {
      for (const history of HISTORY_BANDS) expect(isValidEvent("start", { mode, history })).toBe(true);
    }
    for (const history of ["", "0", "1", "5", "1-5", "5-", "many", "None", null, true, 0, 5]) {
      expect(isValidEvent("start", { mode: "skip", history })).toBe(false);
    }
  });

  it("accepts a client pack as a scenario kind", () => {
    expect(isValidEvent("scenario_selected", { kind: "pack" })).toBe(true);
  });

  it("accepts a debrief with no overall score as bucket none, and only for the debrief", () => {
    expect(isValidEvent("debrief_viewed", { score_bucket: "none", difficulty: "medium", mode: "personal" })).toBe(true);
    expect(isValidEvent("drill_completed", { type: "anchoring", score_bucket: "none" })).toBe(false);
  });

  it.each([
    ["unknown event", "page_view", {}],
    ["null props", "history_opened", null],
    ["array props", "history_opened", []],
    ["extra key on an empty event", "debrief_failed", { message: "Server error" }],
    ["extra key", "start", { mode: "skip", history: "none", scenario: "zzqq" }],
    ["start without a history band", "start", { mode: "skip" }],
    ["start with a raw game count", "start", { mode: "prep", history: 3 }],
    ["start with a count as a string", "start", { mode: "prep", history: "3" }],
    ["start with an unknown band", "start", { mode: "drill", history: "10+" }],
    ["start with history and no mode", "start", { history: "5+" }],
    ["start carrying a session id", "start", { mode: "skip", history: "1-4", last: "sess-1" }],
    ["missing key", "debrief_viewed", { score_bucket: "60-79" }],
    ["debrief without a mode", "debrief_viewed", { score_bucket: "60-79", difficulty: "hard" }],
    ["unknown mode", "debrief_viewed", { score_bucket: "60-79", difficulty: "hard", mode: "game" }],
    ["free text in an enum", "scenario_selected", { kind: "I want a raise" }],
    ["wrong enum value", "share_clicked", { platform: "facebook" }],
    ["turn 0", "turn_sent", { n: 0 }],
    ["turn 7", "turn_sent", { n: 7 }],
    ["fractional turn", "turn_sent", { n: 2.5 }],
    ["turn as string", "turn_sent", { n: "1" }],
    ["raw score instead of bucket", "drill_completed", { type: "anchoring", score_bucket: 73 }],
    ["string boolean", "strategy_guessed", { correct: "true" }],
    ["inherited key", "turn_sent", Object.create({ n: 1 })],
    ["replay from turn 0", "replay_started", { mode: "personal", from_turn: 0 }],
    ["replay from turn 7", "replay_completed", { mode: "client", from_turn: 7 }],
    ["replay turn as string", "replay_started", { mode: "client", from_turn: "4" }],
    ["replay without a mode", "replay_started", { from_turn: 4 }],
    ["replay with an unknown mode", "replay_completed", { mode: "drill", from_turn: 4 }],
    ["replay carrying a session id", "replay_started", { mode: "client", from_turn: 4, of: "orig-1" }],
    ["voice_used carrying the words", "voice_used", { text: "we can do 40" }],
    ["voice_used carrying a field", "voice_used", { field: "reply" }],
    ["voice_used carrying a language", "voice_used", { lang: "en-GB" }],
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
    track("debrief_viewed", { score_bucket: "40-59", difficulty: "medium", mode: "client" });
    expect(logs()).toEqual([
      '[analytics] turn_sent {"n":3}',
      '[analytics] debrief_viewed {"score_bucket":"40-59","difficulty":"medium","mode":"client"}',
    ]);
  });

  it("drops invalid events without logging their props", () => {
    withSearch("?debug_analytics=1");
    track("start", { mode: "skip", history: "none", scenario: "zzqq" } as never);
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

  it("posts exactly {e, p} to /api/events for each valid event, and touches no storage", () => {
    withSearch("");
    const fetchSpy = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    const beacon = vi.fn();
    const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("navigator", { sendBeacon: beacon });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    for (const [event, props] of Object.entries(VALID)) {
      track(event as EventName, props as never);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(Object.keys(VALID).length);
    const calls = fetchSpy.mock.calls as unknown as [string, RequestInit][];
    for (const [url, init] of calls) {
      expect(url).toBe(EVENTS_ENDPOINT);
      expect(init.method).toBe("POST");
      expect(init.keepalive).toBe(true);
      expect(init.credentials).toBeUndefined();
      const body = JSON.parse(String(init.body));
      expect(Object.keys(body).sort()).toEqual(["e", "p"]);
      expect(isValidEvent(body.e, body.p)).toBe(true);
    }
    expect(beacon).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("sends nothing for an invalid event", () => {
    withSearch("");
    const fetchSpy = vi.fn(() => Promise.resolve(new Response(null)));
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("navigator", {});
    track("turn_sent", { n: 9 });
    track("turn_sent", { n: 1, text: "hello" } as never);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["Global Privacy Control", { globalPrivacyControl: true }],
    ["Do Not Track", { doNotTrack: "1" }],
  ])("sends nothing when the browser sends %s", (_label, nav) => {
    withSearch("?debug_analytics=1");
    const fetchSpy = vi.fn(() => Promise.resolve(new Response(null)));
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("navigator", nav);
    track("history_opened", {});
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(logs()).toEqual(["[analytics] history_opened {}"]);
  });

  it("a failed send never throws", async () => {
    withSearch("");
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    vi.stubGlobal("navigator", {});
    expect(() => track("history_opened", {})).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });
});

describe("optedOut and propsKey", () => {
  it("opts out on GPC, DNT=1 or no navigator; not otherwise", () => {
    expect(optedOut({ globalPrivacyControl: true })).toBe(true);
    expect(optedOut({ doNotTrack: "1" })).toBe(true);
    expect(optedOut(undefined)).toBe(true);
    expect(optedOut({ doNotTrack: "0" })).toBe(false);
    expect(optedOut({})).toBe(false);
  });

  it("sorts keys so equal props give the same key", () => {
    expect(propsKey({ difficulty: "hard", score_bucket: "60-79" })).toBe(
      propsKey({ score_bucket: "60-79", difficulty: "hard" }),
    );
    expect(propsKey({})).toBe("{}");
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
    trackApiFailure("open", 503);
    trackApiFailure("open", 429);
    expect(logs()).toEqual([
      "[analytics] rate_limited {}",
      '[analytics] api_error {"kind":"debrief"}',
      '[analytics] api_error {"kind":"drill"}',
      '[analytics] api_error {"kind":"open"}',
      "[analytics] rate_limited {}",
    ]);
  });
});

describe("source guards", () => {
  it("lib/analytics.ts makes one fetch, to its own endpoint, and uses no cookie or storage API", () => {
    const src = readFileSync(join(ROOT, "lib", "analytics.ts"), "utf8");
    expect(src.match(/\bfetch\(/g)).toHaveLength(1);
    expect(src).toMatch(/fetch\(EVENTS_ENDPOINT,/);
    expect(src).toContain('EVENTS_ENDPOINT = "/api/events"');
    expect(src).not.toMatch(
      /sendBeacon|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie|new Image\(|credentials:/
    );
    // The history band takes a count; the module does not depend on the saved-history module
    expect(src).not.toMatch(/from "(\.\/|@\/lib\/)storage"/);
  });

  it("call sites never pass text, ids or timestamps", () => {
    // The game's calls live in lib/useGame.ts and the screens it renders (moved out of the page)
    const files = [
      "app/page.tsx",
      "lib/useGame.ts",
      "components/SetupScreen.tsx",
      "components/NegotiationScreen.tsx",
      "components/DebriefScreen.tsx",
      "components/DrillActive.tsx",
      "components/HistoryScreen.tsx",
    ];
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
