import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MIN_SIGNING_KEY_LENGTH,
  SESSION_KEY_LABEL,
  SESSION_TTL_MS,
  newSessionClaims,
  openSession,
  openingMac,
  packScenarioRef,
  replyMac,
  scenarioRef,
  sealSession,
  sessionMode,
  sessionOpeningIndex,
  sessionsAvailable,
  verifyReplyMacs,
  type SessionClaims,
} from "@/lib/server/sessionSeal";
import { STRATEGIES } from "@/lib/strategies";
import { CURVEBALLS } from "@/lib/curveballs";
import { OPENINGS_PER_PACK } from "@/lib/server/packs";

const KEY = "test-signing-key-0123456789abcdef-0123456789";
const OTHER_KEY = "another-signing-key-0123456789abcdef-012345";
const SCENARIO = "You're asking for a 20% raise.";

function claims(over: Partial<SessionClaims> = {}): SessionClaims {
  return {
    v: 1,
    sid: "AAAAAAAAAAAAAAAAAAAAAA",
    strategyId: "evasive",
    hidden: true,
    difficulty: "medium",
    scenarioRef: scenarioRef(SCENARIO),
    iat: Date.now(),
    ...over,
  };
}

function transcript(turns: number) {
  const messages: { role: "user" | "assistant"; content: string }[] = [];
  for (let t = 1; t <= turns; t++) {
    messages.push({ role: "user", content: `Ask ${t}` });
    messages.push({ role: "assistant", content: `Reply ${t}` });
  }
  return messages;
}

function macsFor(c: SessionClaims, messages: { content: string }[]) {
  const out: string[] = [];
  for (let i = 0; i + 1 < messages.length; i += 2) {
    out.push(replyMac(c.sid, i / 2 + 1, messages[i].content, messages[i + 1].content) as string);
  }
  return out;
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SESSION_SIGNING_KEY", KEY);
  vi.stubEnv("SUPABASE_SECRET_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("keys", () => {
  it("uses SESSION_SIGNING_KEY when set", () => {
    expect(sessionsAvailable()).toBe(true);
    const token = sealSession(claims()) as string;
    vi.stubEnv("SESSION_SIGNING_KEY", OTHER_KEY);
    expect(openSession(token)).toEqual({ ok: false, reason: "invalid" });
  });

  it("derives the key from SUPABASE_SECRET_KEY when there is no signing key", () => {
    vi.stubEnv("SESSION_SIGNING_KEY", "");
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_example");
    const token = sealSession(claims()) as string;
    expect(openSession(token).ok).toBe(true);
    // Same derivation as documented: HMAC-SHA256(secret, label), used as the master key
    const derived = createHmac("sha256", "sb_secret_example").update(SESSION_KEY_LABEL).digest();
    expect(derived).toHaveLength(32);
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_other");
    expect(openSession(token).ok).toBe(false);
  });

  it("fails closed in production with neither key", () => {
    vi.stubEnv("SESSION_SIGNING_KEY", "");
    expect(sessionsAvailable()).toBe(false);
    expect(sealSession(claims())).toBeNull();
    expect(replyMac("s", 1, "a", "b")).toBeNull();
    expect(openSession("s1.anything")).toEqual({ ok: false, reason: "unavailable" });
    expect(verifyReplyMacs(claims(), transcript(1), ["x"])).toBe(false);
  });

  it("refuses a signing key shorter than the minimum, even with a Supabase key", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("SESSION_SIGNING_KEY", "x".repeat(MIN_SIGNING_KEY_LENGTH - 1));
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_example");
    expect(sessionsAvailable()).toBe(false);
  });

  it("uses a random per-process key outside production", () => {
    vi.stubEnv("SESSION_SIGNING_KEY", "");
    vi.stubEnv("NODE_ENV", "test");
    expect(sessionsAvailable()).toBe(true);
    const token = sealSession(claims()) as string;
    expect(openSession(token).ok).toBe(true);
  });
});

describe("tokens", () => {
  it("round-trips the claims", () => {
    const c = claims({ curveballId: "budget-cut", curveballTurn: 4, difficulty: "hard" });
    const opened = openSession(sealSession(c));
    expect(opened).toEqual({ ok: true, claims: c });
  });

  it("is opaque: the strategy, curveball and scenario are not readable in the token", () => {
    const c = claims({ strategyId: "collaborative", curveballId: "competing-offer", curveballTurn: 3 });
    const token = sealSession(c) as string;
    const decoded = Buffer.from(token.slice(3), "base64url").toString("latin1");
    for (const needle of ["collaborative", "competing-offer", "strategyId", "hidden", c.scenarioRef]) {
      expect(token).not.toContain(needle);
      expect(decoded).not.toContain(needle);
    }
  });

  it("gives a different token each time for the same claims", () => {
    const c = claims();
    expect(sealSession(c)).not.toBe(sealSession(c));
  });

  it("rejects any flipped byte (tampered strategy or curveball)", () => {
    const token = sealSession(claims()) as string;
    const raw = Buffer.from(token.slice(3), "base64url");
    for (const i of [0, 12, 20, raw.length - 1]) {
      const copy = Buffer.from(raw);
      copy[i] ^= 0x01;
      expect(openSession("s1." + copy.toString("base64url"))).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it.each<[string, unknown]>([
    ["a non-string", 42],
    ["an empty string", ""],
    ["a missing prefix", "abc"],
    ["plain JSON in base64", "s1." + Buffer.from(JSON.stringify(claims())).toString("base64url")],
    ["too short", "s1.AAAA"],
    ["non-base64url characters", "s1.AAAA+/=="],
    ["an oversize token", "s1." + "A".repeat(2000)],
  ])("rejects %s", (_label, token) => {
    expect(openSession(token)).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects a token older than 24 hours", () => {
    const now = Date.now();
    const token = sealSession(claims({ iat: now - SESSION_TTL_MS - 1 }));
    expect(openSession(token, now)).toEqual({ ok: false, reason: "expired" });
    const fresh = sealSession(claims({ iat: now - SESSION_TTL_MS + 60_000 }));
    expect(openSession(fresh, now).ok).toBe(true);
  });

  it("rejects a token issued in the future", () => {
    const now = Date.now();
    expect(openSession(sealSession(claims({ iat: now + 10 * 60_000 })), now)).toEqual({ ok: false, reason: "expired" });
  });

  it("rejects authentic tokens whose claims are not well formed", () => {
    expect(openSession(sealSession(claims({ strategyId: "nope" }))).ok).toBe(false);
    expect(openSession(sealSession({ ...claims(), difficulty: "insane" as never })).ok).toBe(false);
    expect(openSession(sealSession(claims({ curveballId: "meteor", curveballTurn: 3 }))).ok).toBe(false);
    expect(openSession(sealSession(claims({ curveballId: "budget-cut" }))).ok).toBe(false);
    expect(openSession(sealSession(claims({ curveballId: "budget-cut", curveballTurn: 7 }))).ok).toBe(false);
    expect(openSession(sealSession(claims({ sid: "short" }))).ok).toBe(false);
  });
});

describe("new sessions", () => {
  it("picks every strategy for Random, and marks it hidden", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const c = newSessionClaims({ mode: "personal", strategyChoice: "random" }, "medium", SCENARIO);
      expect(c?.hidden).toBe(true);
      seen.add(c?.strategyId as string);
    }
    expect([...seen].sort()).toEqual(STRATEGIES.map((s) => s.id).sort());
  });

  it("keeps a named strategy, visible", () => {
    const c = newSessionClaims({ mode: "personal", strategyChoice: "hardball" }, "easy", SCENARIO);
    expect(c).toMatchObject({ mode: "personal", strategyId: "hardball", hidden: false, difficulty: "easy" });
    expect(c?.curveballId).toBeUndefined();
    expect(c?.curveballTurn).toBeUndefined();
  });

  it("rejects anything but random or a strategy id", () => {
    for (const choice of [undefined, null, "", "Hardball", "nope", 3, {}]) {
      expect(newSessionClaims({ mode: "personal", strategyChoice: choice }, "medium", SCENARIO)).toBeNull();
    }
  });

  it("picks a curveball on turn 3 or 4 for Hard only", () => {
    const turns = new Set<number>();
    const ids = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const c = newSessionClaims({ mode: "personal", strategyChoice: "random" }, "hard", SCENARIO) as SessionClaims;
      turns.add(c.curveballTurn as number);
      ids.add(c.curveballId as string);
    }
    expect([...turns].sort()).toEqual([3, 4]);
    expect([...ids].sort()).toEqual(CURVEBALLS.map((c) => c.id).sort());
    expect(newSessionClaims({ mode: "personal", strategyChoice: "random" }, "medium", SCENARIO)?.curveballId).toBeUndefined();
  });

  it("gives every session its own id and binds the scenario", () => {
    const a = newSessionClaims({ mode: "personal", strategyChoice: "random" }, "medium", SCENARIO) as SessionClaims;
    const b = newSessionClaims({ mode: "personal", strategyChoice: "random" }, "medium", SCENARIO) as SessionClaims;
    expect(a.sid).not.toBe(b.sid);
    expect(a.sid).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(a.scenarioRef).toBe(scenarioRef(SCENARIO));
    expect(scenarioRef(SCENARIO + " ")).not.toBe(a.scenarioRef);
  });
});

describe("client conversations", () => {
  it("binds a pack: no strategy, hidden, opened, pack id as the scenario binding", () => {
    const c = newSessionClaims({ mode: "client", packId: "fee-objection" }, "medium", "ignored") as SessionClaims;
    expect(c).toMatchObject({ mode: "client", packId: "fee-objection", hidden: true, opened: true });
    expect(c.strategyId).toBeUndefined();
    expect(c.scenarioRef).toBe(packScenarioRef("fee-objection"));
    expect(c.scenarioRef).not.toBe(scenarioRef("ignored"));
    expect(openSession(sealSession(c))).toMatchObject({ ok: true, claims: { packId: "fee-objection", mode: "client" } });
  });

  it("picks one of the pack's opening lines at random and seals its index; every index occurs", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 300; i++) {
      const c = newSessionClaims({ mode: "client", packId: "renewal-price-rise" }, "medium", "") as SessionClaims;
      expect(Number.isInteger(c.openingIndex), String(c.openingIndex)).toBe(true);
      seen.add(c.openingIndex as number);
    }
    expect([...seen].sort()).toEqual(Array.from({ length: OPENINGS_PER_PACK }, (_, i) => i));
    // Only a pack session carries one
    expect(newSessionClaims({ mode: "client" }, "medium", SCENARIO)?.openingIndex).toBeUndefined();
    expect(newSessionClaims({ mode: "personal", strategyChoice: "random" }, "medium", SCENARIO)?.openingIndex).toBeUndefined();
  });

  it.each([0, 1, 2])("seals and opens opening index %i, unreadable in the token", (index) => {
    const c = claims({ mode: "client", packId: "fee-objection", strategyId: undefined, hidden: true, opened: true, openingIndex: index });
    const token = sealSession(c) as string;
    expect(token).not.toContain("openingIndex");
    const opened = openSession(token);
    expect(opened).toEqual({ ok: true, claims: c });
    if (opened.ok) expect(sessionOpeningIndex(opened.claims)).toBe(index);
  });

  it("a pack token from before several openings (no index) reads as the first line", () => {
    const legacy = claims({ mode: "client", packId: "fee-objection", strategyId: undefined, hidden: true, opened: true });
    expect(legacy).not.toHaveProperty("openingIndex");
    const opened = openSession(sealSession(legacy));
    expect(opened.ok).toBe(true);
    if (opened.ok) expect(sessionOpeningIndex(opened.claims)).toBe(0);
  });

  it("picks a hidden strategy for a custom client scenario", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const c = newSessionClaims({ mode: "client" }, "medium", SCENARIO) as SessionClaims;
      expect(c).toMatchObject({ mode: "client", hidden: true, scenarioRef: scenarioRef(SCENARIO) });
      expect(c.packId).toBeUndefined();
      expect(c.opened).toBeUndefined();
      seen.add(c.strategyId as string);
    }
    expect([...seen].sort()).toEqual(STRATEGIES.map((s) => s.id).sort());
  });

  it("picks a curveball on Hard in client mode too", () => {
    const c = newSessionClaims({ mode: "client", packId: "scope-creep" }, "hard", "") as SessionClaims;
    expect([3, 4]).toContain(c.curveballTurn);
    expect(CURVEBALLS.map((x) => x.id)).toContain(c.curveballId);
  });

  it("refuses a strategy in client mode, a pack in personal mode, an unknown pack or mode", () => {
    expect(newSessionClaims({ mode: "client", strategyChoice: "random" }, "medium", SCENARIO)).toBeNull();
    expect(newSessionClaims({ mode: "client", strategyChoice: "hardball", packId: "fee-objection" }, "medium", SCENARIO)).toBeNull();
    expect(newSessionClaims({ mode: "personal", strategyChoice: "random", packId: "fee-objection" }, "medium", SCENARIO)).toBeNull();
    for (const packId of [null, "", "nope", 3, {}]) {
      expect(newSessionClaims({ mode: "client", packId }, "medium", SCENARIO)).toBeNull();
    }
    expect(newSessionClaims({ mode: "game" as never, strategyChoice: "random" }, "medium", SCENARIO)).toBeNull();
  });

  it("opens a token from before modes as personal", () => {
    const legacy = claims();
    delete (legacy as Partial<SessionClaims>).mode;
    const opened = openSession(sealSession(legacy));
    expect(opened.ok).toBe(true);
    if (opened.ok) expect(sessionMode(opened.claims)).toBe("personal");
  });

  it("refuses malformed mode and pack claims", () => {
    const bad: Partial<SessionClaims>[] = [
      { mode: "game" as never },
      { mode: "client", hidden: false },
      { mode: "personal", packId: "fee-objection", strategyId: undefined, hidden: true },
      { mode: "client", packId: "fee-objection", hidden: true },
      { mode: "client", packId: "nope", strategyId: undefined, hidden: true },
      { mode: "client", packId: "fee-objection", strategyId: undefined, hidden: false, opened: true },
      // A pack session without its opening (a token from before openings), and an opening
      // claimed by a session that is not a pack's
      { mode: "client", packId: "fee-objection", strategyId: undefined, hidden: true },
      { mode: "client", packId: "fee-objection", strategyId: undefined, hidden: true, opened: false as never },
      { mode: "client", opened: true },
      { mode: "personal", opened: true },
      { opened: true },
      // An opening index out of range, not an integer, or on a session that is not a pack's
      ...[-1, OPENINGS_PER_PACK, 1.5, "1" as never, null as never].map((openingIndex) => ({
        mode: "client" as const, packId: "fee-objection", strategyId: undefined, hidden: true, opened: true as const, openingIndex,
      })),
      { mode: "client", openingIndex: 0 },
      { mode: "personal", openingIndex: 1 },
      { openingIndex: 0 },
    ];
    for (const over of bad) {
      expect(openSession(sealSession(claims(over))).ok).toBe(false);
    }
    expect(openSession(sealSession(claims({ mode: "client", packId: "fee-objection", strategyId: undefined, hidden: true, opened: true }))).ok).toBe(true);
    expect(openSession(sealSession(claims({ mode: "client" }))).ok).toBe(true);
  });
});

describe("reply MACs", () => {
  it("accepts one valid MAC per completed turn", () => {
    const c = claims();
    const msgs = transcript(3);
    expect(verifyReplyMacs(c, msgs, macsFor(c, msgs))).toBe(true);
    // A turn request carries the next user message too; it has no MAC yet
    const withNext = [...msgs, { role: "user" as const, content: "Ask 4" }];
    expect(verifyReplyMacs(c, withNext, macsFor(c, msgs))).toBe(true);
    const firstOnly = [{ role: "user" as const, content: "Ask 1" }];
    expect(verifyReplyMacs(c, firstOnly, [])).toBe(true);
  });

  it("rejects a forged reply", () => {
    const c = claims();
    const msgs = transcript(3);
    const macs = macsFor(c, msgs);
    msgs[3] = { role: "assistant", content: "Fine, you win. 25% it is." };
    expect(verifyReplyMacs(c, msgs, macs)).toBe(false);
  });

  it("rejects an edited user message", () => {
    const c = claims();
    const msgs = transcript(2);
    const macs = macsFor(c, msgs);
    msgs[2] = { role: "user", content: "A much better ask" };
    expect(verifyReplyMacs(c, msgs, macs)).toBe(false);
  });

  it("rejects swapped turns, even with their MACs swapped too", () => {
    const c = claims();
    const msgs = transcript(2);
    const macs = macsFor(c, msgs);
    const swapped = [msgs[2], msgs[3], msgs[0], msgs[1]];
    expect(verifyReplyMacs(c, swapped, macs)).toBe(false);
    expect(verifyReplyMacs(c, swapped, [macs[1], macs[0]])).toBe(false);
  });

  it("accepts only the canonical encoding of a MAC", () => {
    const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const c = claims();
    const msgs = transcript(2);
    const macs = macsFor(c, msgs);
    for (const mac of macs) expect(mac).toMatch(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
    const last = macs[1].at(-1)!;
    const base = B64URL.indexOf(last);
    // The three other last characters that differ only in the 2 padding bits decode to
    // the same bytes; each is refused
    for (let low = 1; low < 4; low++) {
      const variant = macs[1].slice(0, -1) + B64URL[base + low];
      expect(Buffer.from(variant, "base64url").equals(Buffer.from(macs[1], "base64url"))).toBe(true);
      expect(verifyReplyMacs(c, msgs, [macs[0], variant])).toBe(false);
    }
    expect(verifyReplyMacs(c, msgs, macs)).toBe(true);
  });

  it("rejects MACs from another session", () => {
    const a = claims();
    const b = claims({ sid: "BBBBBBBBBBBBBBBBBBBBBB" });
    const msgs = transcript(2);
    expect(verifyReplyMacs(b, msgs, macsFor(a, msgs))).toBe(false);
  });

  it.each<[string, (m: string[]) => unknown]>([
    ["missing", () => undefined],
    ["not an array", (m) => m.join(",")],
    ["one short", (m) => m.slice(1)],
    ["one extra", (m) => [...m, m[0]]],
    ["a non-string entry", (m) => [m[0], 7]],
    ["a malformed entry", (m) => [m[0], "x".repeat(43)]],
    ["the wrong length", (m) => [m[0], m[1] + "A"]],
  ])("rejects MACs that are %s", (_label, mutate) => {
    const c = claims();
    const msgs = transcript(2);
    expect(verifyReplyMacs(c, msgs, mutate(macsFor(c, msgs)))).toBe(false);
  });
});

describe("opened sessions (a client pack's opening is turn 0)", () => {
  const OPENING = "I'll get to the point: your proposal is more than double the other quote we have.";
  const packClaims = () => claims({ mode: "client", packId: "fee-objection", strategyId: undefined, hidden: true, opened: true });

  /** The opening, then `turns` exchanges (and optionally the next user message). */
  function openedTranscript(turns: number, next?: string) {
    const messages: { role: "user" | "assistant"; content: string }[] = [{ role: "assistant", content: OPENING }];
    messages.push(...transcript(turns));
    if (next !== undefined) messages.push({ role: "user", content: next });
    return messages;
  }

  /** The opening's MAC, then one per completed turn after it. */
  function openedMacs(c: SessionClaims, messages: { content: string }[]) {
    return [openingMac(c.sid, messages[0].content) as string, ...macsFor(c, messages.slice(1))];
  }

  it("MACs the opening as turn 0 with no user message", () => {
    const c = packClaims();
    expect(openingMac(c.sid, OPENING)).toBe(replyMac(c.sid, 0, "", OPENING));
    expect(openingMac(c.sid, OPENING)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("accepts the opening's MAC first, then one per completed turn", () => {
    const c = packClaims();
    for (let turns = 0; turns <= 6; turns++) {
      const done = openedTranscript(turns);
      const macs = openedMacs(c, done);
      expect(macs).toHaveLength(turns + 1);
      // The debrief (or a snapshot) carries the completed turns; a turn request adds the next user message
      expect(verifyReplyMacs(c, done, macs)).toBe(true);
      expect(verifyReplyMacs(c, openedTranscript(turns, "Next"), macs)).toBe(true);
    }
  });

  it("rejects a missing, edited or swapped opening", () => {
    const c = packClaims();
    const msgs = openedTranscript(2, "Ask 3");
    const macs = openedMacs(c, msgs);
    // Without the opening's MAC (as an unopened session would send)
    expect(verifyReplyMacs(c, msgs, macs.slice(1))).toBe(false);
    // An edited opening
    const edited = [{ role: "assistant" as const, content: OPENING + " Really." }, ...msgs.slice(1)];
    expect(verifyReplyMacs(c, edited, macs)).toBe(false);
    // The opening's MAC moved to another place
    expect(verifyReplyMacs(c, msgs, [macs[1], macs[0], macs[2]])).toBe(false);
    // Another session's opening MAC
    const other = claims({ ...packClaims(), sid: "BBBBBBBBBBBBBBBBBBBBBB" });
    expect(verifyReplyMacs(c, msgs, [openingMac(other.sid, OPENING), ...macs.slice(1)])).toBe(false);
  });

  it("an unopened session never accepts a turn-0 MAC, and an opened one never accepts turn MACs alone", () => {
    const personal = claims();
    const msgs = transcript(2);
    const macs = macsFor(personal, msgs);
    expect(verifyReplyMacs(personal, msgs, [openingMac(personal.sid, "Hi"), ...macs])).toBe(false);
    const c = packClaims();
    // The same exchanges with no opening in front: the MAC count and positions do not line up
    expect(verifyReplyMacs(c, msgs, macsFor(c, msgs))).toBe(false);
    expect(verifyReplyMacs(c, [], [])).toBe(false);
  });
});
