import { describe, expect, it } from "vitest";
import {
  CLIENT_PRESETS,
  DEFAULT_PRESET,
  PERSONAL_PRESETS,
  buildSessionRecord,
  customCounterpartRole,
  defaultPresetFor,
  planHasContent,
  presetByBriefing,
  presetsFor,
  readDebrief,
  turnDetailsOf,
  type DebriefData,
  type Message,
  type SessionRecordInput,
} from "@/lib/game";
import { CLIENT_PACKS, packBriefing } from "@/lib/packs";
import { SCENARIOS, CUSTOM_COUNTERPART_ROLE } from "@/lib/scenarios";
import { CURVEBALLS } from "@/lib/curveballs";
import { SESSION_SCHEMA_VERSION, sanitizeSession } from "@/lib/storage";
import { levelsOf } from "@/lib/replay";
import { MESSAGES, USER_TURNS, graderReply } from "./helpers/debrief";
import { NOW, OPENING, PACK_ID, PERSONAL_SCENARIO, TOKEN, macAt } from "./helpers/sealedSession";

const MACS = [0, 1, 2, 3, 4, 5].map(macAt);
const HISTORY = [50, 55, 60, 52, 48, 61, 66];
const REASONS = ["Asked first.", null, "Named the cost.", null, null, "Closed with dates."];

/** A debrief response as the route sends it (scorecard, no overall the page trusts). */
function response(over: Record<string, unknown> = {}) {
  const { annotations, ...scorecard } = graderReply();
  return { scorecard: { rubricVersion: 2, ...scorecard }, overallScore: 1, annotations, strategy: "hardball", strategyLabel: "Hardball", ...over };
}

function personalDebrief(over: Record<string, unknown> = {}): DebriefData {
  const d = readDebrief(response(over), MESSAGES, "personal", null);
  if (!d) throw new Error("fixture did not read");
  return d;
}

function input(over: Partial<SessionRecordInput> = {}): SessionRecordInput {
  return {
    id: "session-1",
    timestamp: new Date(NOW).toISOString(),
    debrief: personalDebrief(),
    finalMessages: MESSAGES,
    momentumHistory: HISTORY,
    stanceReasons: REASONS,
    seal: { token: TOKEN, macs: MACS },
    mode: "personal",
    scenario: PERSONAL_SCENARIO,
    isCustomScenario: true,
    difficulty: "medium",
    prepPlan: null,
    opening: null,
    replayOrigin: null,
    sessionStartedAt: NOW - 1000,
    strategyChoice: "random",
    activePack: null,
    ...over,
  };
}

describe("setup presets", () => {
  it("lists the six client packs and the three Personal presets, by mode", () => {
    expect(presetsFor("client").map((p) => p.id)).toEqual(CLIENT_PACKS.map((p) => p.id));
    expect(presetsFor("personal").map((p) => p.id)).toEqual(SCENARIOS.map((s) => s.id));
    expect(CLIENT_PRESETS.every((p, i) => p.pack === CLIENT_PACKS[i] && p.briefing === packBriefing(CLIENT_PACKS[i]))).toBe(true);
    expect(PERSONAL_PRESETS.every((p) => p.pack === undefined)).toBe(true);
  });

  it("opens on the first pack in Client conversations and the salary preset in Personal", () => {
    expect(DEFAULT_PRESET).toBe(CLIENT_PRESETS[0]);
    expect(defaultPresetFor("client")).toBe(CLIENT_PRESETS[0]);
    expect(defaultPresetFor("personal").id).toBe("salary");
  });

  it("finds a preset by its exact briefing in that mode only", () => {
    const pack = CLIENT_PRESETS[2];
    expect(presetByBriefing("client", pack.briefing)).toBe(pack);
    expect(presetByBriefing("personal", pack.briefing)).toBeUndefined();
    expect(presetByBriefing("personal", PERSONAL_PRESETS[0].briefing + " ")).toBeUndefined();
  });

  it("names the other side of a custom scenario by mode", () => {
    expect(customCounterpartRole("client")).toBe("Client");
    expect(customCounterpartRole("personal")).toBe(CUSTOM_COUNTERPART_ROLE);
  });
});

describe("planHasContent", () => {
  it("is true when any of the three fields has text", () => {
    expect(planHasContent(null)).toBe(false);
    expect(planHasContent({ batna: " ", walkAway: "", openingStrategy: "\n" })).toBe(false);
    expect(planHasContent({ batna: "", walkAway: "", openingStrategy: "Ask first" })).toBe(true);
    expect(planHasContent({ batna: "Other offer", walkAway: "", openingStrategy: "" })).toBe(true);
  });
});

describe("readDebrief", () => {
  it("reads a Personal debrief and recomputes the overall from the verified levels", () => {
    const d = personalDebrief();
    expect(d.strategy).toBe("hardball");
    expect(d.strategyLabel).toBe("Hardball");
    expect(d.overallScore).not.toBe(1);
    expect(d.observed).toBe(6);
    expect(d.annotations).toHaveLength(6);
  });

  it("refuses an unknown strategy in Personal, and anything that is not an object", () => {
    expect(readDebrief(response({ strategy: "bluff" }), MESSAGES, "personal", null)).toBeNull();
    for (const raw of [null, "x", [], 3]) expect(readDebrief(raw, MESSAGES, "personal", null)).toBeNull();
  });

  it("drops a level whose quote is not the user's own words", () => {
    const base = graderReply();
    const competencies = (base.competencies as { id: string; level: number; evidence: unknown[]; why: string }[]).map((c) =>
      c.id === "closing" ? { ...c, evidence: [{ turn: 6, quote: "Words the user never wrote at all here." }] } : c
    );
    const d = readDebrief(response({ scorecard: { rubricVersion: 2, ...base, competencies } }), MESSAGES, "personal", null)!;
    expect(d.scorecard.competencies.find((c) => c.id === "closing")?.level).toBe(0);
    expect(d.observed).toBe(5);
  });

  it("needs the client profile and this game's pack in Client conversations", () => {
    const profile = { label: "Budget holder", summary: "Protects next year's budget." };
    const ok = readDebrief(response({ strategy: undefined, packId: PACK_ID, clientProfile: profile }), MESSAGES, "client", PACK_ID);
    expect(ok?.clientProfile).toEqual(profile);
    expect(readDebrief(response({ packId: "fee-objection", clientProfile: profile }), MESSAGES, "client", PACK_ID)).toBeNull();
    expect(readDebrief(response({ packId: PACK_ID }), MESSAGES, "client", PACK_ID)).toBeNull();
    expect(readDebrief(response({ packId: PACK_ID, clientProfile: { label: "", summary: "" } }), MESSAGES, "client", PACK_ID)).toBeNull();
    // A custom client scenario names a known strategy instead of a pack
    expect(readDebrief(response({ clientProfile: profile }), MESSAGES, "client", null)?.strategyLabel).toBe("Hardball");
    expect(readDebrief(response({ strategy: "x", clientProfile: profile }), MESSAGES, "client", null)).toBeNull();
  });
});

describe("buildSessionRecord", () => {
  it("builds a Personal Random game that storage reads back unchanged", () => {
    const record = buildSessionRecord(input({ debrief: personalDebrief({ guess: { guessedId: "hardball", correct: true } }) }))!;
    expect(record.schemaVersion).toBe(SESSION_SCHEMA_VERSION);
    expect(record.strategy).toEqual({ id: "hardball", name: "Hardball" });
    expect(record.scenario).toEqual({ title: "Custom Scenario", description: PERSONAL_SCENARIO, isCustom: true });
    expect(record.momentum).toEqual(HISTORY.slice(1));
    expect(record.turns.map((t) => t.stanceReason ?? null)).toEqual(REASONS);
    expect(record.turns[0]).toMatchObject({ turnNumber: 1, userMessage: USER_TURNS[0], momentum: 55 });
    expect(record.debrief.annotations[3]).toEqual({ turnNumber: 4, text: "Traded term length for price instead of discounting." });
    expect(record.strategyGuess).toEqual({ guessedId: "hardball", correct: true });
    expect(record.sealedSession).toEqual({ token: TOKEN, replyMacs: MACS, startedAt: NOW - 1000, strategyChoice: "random", scenario: PERSONAL_SCENARIO });
    expect(record.sessionStartedAt).toBe(NOW - 1000);
    expect(sanitizeSession(record, { keepSealedSession: true, now: NOW })).toEqual(record);
  });

  it("files a client pack under the pack, with its opening and no scenario text in the seal", () => {
    const pack = CLIENT_PACKS.find((p) => p.id === PACK_ID)!;
    const profile = { label: "Budget holder", summary: "Protects next year's budget." };
    const debrief = readDebrief(response({ strategy: undefined, packId: PACK_ID, clientProfile: profile }), MESSAGES, "client", PACK_ID)!;
    const record = buildSessionRecord(
      input({
        debrief,
        mode: "client",
        scenario: packBriefing(pack),
        isCustomScenario: false,
        opening: { content: OPENING, mac: macAt(6) },
        activePack: pack,
      })
    )!;
    expect(record.packId).toBe(PACK_ID);
    expect(record.opening).toBe(OPENING);
    expect(record.strategy).toEqual({ id: PACK_ID, name: profile.label });
    expect(record.scenario).toEqual({ title: pack.title, description: pack.situation, isCustom: false });
    expect(record.sealedSession?.replyMacs).toEqual([macAt(6), ...MACS]);
    expect(record.sealedSession).not.toHaveProperty("scenario");
    expect(record).not.toHaveProperty("strategyGuess");
  });

  it("saves a replay's origin, a plan with content, and the curveball's label", () => {
    const curveball = CURVEBALLS[0];
    const origin = { of: "game-1", fromTurn: 4, beforeLine: USER_TURNS[3], beforeLevels: levelsOf([]), strategyId: "hardball" };
    const plan = { batna: "Another offer", walkAway: "", openingStrategy: "" };
    const record = buildSessionRecord(
      input({ debrief: personalDebrief({ curveball: { id: curveball.id, turn: 3 }, planAdherence: { score: 70, assessment: "Kept to it.", stuckTo: [], deviations: [] } }), replayOrigin: origin, prepPlan: plan, difficulty: "hard" })
    )!;
    expect(record).toMatchObject({ replayFromTurn: 4, replayOf: "game-1", prepPlan: plan, curveballLabel: curveball.label, curveballTurn: 3, difficulty: "hard" });
    expect(record.planAdherence?.score).toBe(70);
  });

  it("leaves out an empty plan, a replay of an unsaved game's id, and the seal without a start time", () => {
    const origin = { of: null, fromTurn: 2, beforeLine: USER_TURNS[1], beforeLevels: levelsOf([]), strategyId: null };
    const record = buildSessionRecord(
      input({ prepPlan: { batna: " ", walkAway: "", openingStrategy: "" }, replayOrigin: origin, sessionStartedAt: null })
    )!;
    expect(record).not.toHaveProperty("prepPlan");
    expect(record.replayFromTurn).toBe(2);
    expect(record).not.toHaveProperty("replayOf");
    expect(record).not.toHaveProperty("sealedSession");
    expect(record).not.toHaveProperty("sessionStartedAt");
  });

  it("is null when the other side cannot be named", () => {
    const debrief = { ...personalDebrief(), strategy: "bluff" };
    expect(buildSessionRecord(input({ debrief }))).toBeNull();
    // Client mode without a client profile
    expect(buildSessionRecord(input({ mode: "client" }))).toBeNull();
  });
});

describe("turnDetailsOf", () => {
  it("pairs each turn with its reply, delta, reason and curveball", () => {
    const rows = turnDetailsOf(MESSAGES, HISTORY, REASONS, CURVEBALLS[1], 3);
    expect(rows).toHaveLength(6);
    expect(rows[0]).toEqual({ user: USER_TURNS[0], them: MESSAGES[1].content, delta: 5, reason: "Asked first.", curveball: false });
    expect(rows[2]).toMatchObject({ delta: -8, curveball: true });
    expect(rows[1].reason).toBeNull();
  });

  it("stops at the first incomplete turn and reads a missing reading as no delta", () => {
    const partial: Message[] = MESSAGES.slice(0, 5);
    const rows = turnDetailsOf(partial, [50, 55], [], null, null);
    expect(rows).toHaveLength(2);
    expect(rows[1].delta).toBeNull();
    expect(rows.every((r) => r.curveball === false && r.reason === null)).toBe(true);
  });
});
