import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_PACKS, getPackById, packBriefing, packCounterpartLabel } from "@/lib/packs";
import { SERVER_PACKS, getServerPackById, packPromptFragment, packScenario } from "@/lib/server/packs";

const EXPECTED_IDS = [
  "renewal-price-rise",
  "fee-objection",
  "discount-at-signing",
  "service-recovery",
  "qbr-discovery",
  "scope-creep",
];

describe("client packs (visible half)", () => {
  it("has the six packs, unique ids", () => {
    expect(CLIENT_PACKS.map((p) => p.id)).toEqual(EXPECTED_IDS);
    expect(new Set(CLIENT_PACKS.map((p) => p.id)).size).toBe(6);
  });

  it.each(CLIENT_PACKS.map((p) => [p.id, p] as const))("%s has every visible field", (_id, p) => {
    for (const key of ["title", "stake", "userRole", "clientName", "clientRole", "situation", "goal"] as const) {
      expect(typeof p[key]).toBe("string");
      expect(p[key].trim().length).toBeGreaterThan(0);
    }
    expect(p.situation.length).toBeLessThanOrEqual(400);
  });

  it("titles are unique and the fee pack quotes the objection", () => {
    expect(new Set(CLIENT_PACKS.map((p) => p.title)).size).toBe(6);
    expect(getPackById("fee-objection")?.title).toMatch(/too expensive/);
  });

  it("getPackById resolves known ids only", () => {
    expect(getPackById("scope-creep")?.clientName).toBeTruthy();
    expect(getPackById("nope")).toBeUndefined();
    expect(getPackById(undefined)).toBeUndefined();
    expect(getPackById(3)).toBeUndefined();
    expect(getPackById("__proto__")).toBeUndefined();
  });

  it("builds the briefing the user reads and the bubble label", () => {
    const p = CLIENT_PACKS[0];
    const b = packBriefing(p);
    expect(b).toContain(p.situation);
    expect(b).toContain(p.goal);
    // The client opens a pack conversation, so the brief says who speaks first
    expect(b).toMatch(/Morgan speaks first\.$/);
    for (const pack of CLIENT_PACKS) expect(packBriefing(pack)).toMatch(new RegExp(`${pack.clientName.split(" ")[0]} speaks first\\.$`));
    expect(packCounterpartLabel(p)).toBe(`${p.clientName} · ${p.clientRole.split(",")[0]}`);
  });

  it("names no real-world regulated products and stays fictional in tone", () => {
    const all = JSON.stringify(CLIENT_PACKS);
    expect(all).not.toMatch(/\b(insurance|mortgage|pension|investment|loan|securities)\b/i);
  });
});

describe("client packs (server half)", () => {
  it("every visible pack has a hidden brief, an opening line and a profile", () => {
    expect(SERVER_PACKS.map((p) => p.id)).toEqual(EXPECTED_IDS);
    for (const p of SERVER_PACKS) {
      const b = p.brief;
      for (const v of [b.realConcern, b.constraints, b.room, b.whatMovesThem, b.walkAway, p.openingLine, p.profile.label, p.profile.summary]) {
        expect(v.trim().length).toBeGreaterThan(0);
      }
      expect(b.objections.length).toBeGreaterThanOrEqual(2);
      for (const o of b.objections) {
        expect(o.when.trim()).not.toBe("");
        expect(o.line.trim()).not.toBe("");
      }
      expect(p.profile.label.split(" ").length).toBeLessThanOrEqual(4);
    }
  });

  it("profiles are distinct", () => {
    expect(new Set(SERVER_PACKS.map((p) => p.profile.label)).size).toBe(6);
  });

  it("resolves by id and builds the prompt fragment from the brief", () => {
    const p = getServerPackById("renewal-price-rise")!;
    expect(getServerPackById("nope")).toBeUndefined();
    const f = packPromptFragment(p);
    expect(f).toContain(p.clientName);
    expect(f).toContain(p.brief.realConcern);
    expect(f).toContain(p.brief.walkAway);
    expect(f).toContain(p.openingLine);
    for (const o of p.brief.objections) expect(f).toContain(o.line);
    expect(f).toMatch(/Do not volunteer your limits/);
    expect(packScenario(p)).toBe(packBriefing(p));
  });

  /** Money and percentage figures in a text ("$15,000", "4%", "10 to 15%" gives 10% and 15%). */
  const figures = (text: string) => {
    const out = new Set<string>();
    for (const m of text.matchAll(/\$\d[\d,]*/g)) out.add(m[0]);
    for (const m of text.matchAll(/(\d+)(?: to (\d+))?%/g)) {
      out.add(`${m[1]}%`);
      if (m[2]) out.add(`${m[2]}%`);
    }
    return [...out];
  };

  it("every pack's brief names its limit, with a figure, and at least two levers", () => {
    for (const p of SERVER_PACKS) {
      const b = p.brief;
      expect(b.limit, p.id).toMatch(/^Without a lever, /);
      expect(b.limit, p.id).toMatch(/With (?:a|any one) lever/);
      expect(figures(b.limit).length, p.id).toBeGreaterThan(0);
      expect(b.levers.length, p.id).toBeGreaterThanOrEqual(2);
      for (const lever of b.levers) expect(lever.trim().length, p.id).toBeGreaterThan(10);
      expect(new Set(b.levers).size, p.id).toBe(b.levers.length);
    }
  });

  it("the limit and the revealed profile name only figures the brief and the briefing already hold", () => {
    for (const p of SERVER_PACKS) {
      const b = p.brief;
      const source = new Set(figures([p.situation, b.realConcern, b.constraints, b.room, b.walkAway].join(" ")));
      for (const f of figures(b.limit)) expect(source.has(f), `${p.id} limit ${f}`).toBe(true);
      // The profile shown after the review states the same limits the client played to
      for (const f of figures(p.profile.summary)) expect(source.has(f) || figures(b.limit).includes(f), `${p.id} profile ${f}`).toBe(true);
    }
    // The figure the production check found out of step: the renewal profile and limit agree on 4%
    const renewal = getServerPackById("renewal-price-rise")!;
    expect(renewal.brief.limit).toContain("4%");
    expect(renewal.profile.summary).toContain("4%");
  });

  it("the client prompt restates the limit and the levers as rules", () => {
    for (const p of SERVER_PACKS) {
      const fragment = packPromptFragment(p);
      expect(fragment, p.id).toContain("Your limits. These are rules for this whole conversation, not starting points:");
      expect(fragment, p.id).toContain(`- ${p.brief.limit}`);
      expect(fragment, p.id).toContain(`the only things that let you move past that line: ${p.brief.levers.join("; ")}.`);
      expect(fragment, p.id).toContain("A lever counts only when the user offers it in this conversation.");
      expect(fragment, p.id).toContain("Never agree to terms past your limit, even in the final exchange.");
    }
  });

  it("keeps the hidden brief out of the client-safe module", () => {
    const visible = readFileSync(join(__dirname, "..", "lib", "packs.ts"), "utf8");
    for (const p of SERVER_PACKS) {
      expect(visible).not.toContain(p.brief.realConcern);
      expect(visible).not.toContain(p.brief.walkAway);
      expect(visible).not.toContain(p.openingLine);
      expect(visible).not.toContain(p.profile.summary);
    }
    expect(visible).not.toMatch(/^import .*(server-only|lib\/server)/m);
  });

  it("the server module is guarded by server-only", () => {
    const server = readFileSync(join(__dirname, "..", "lib", "server", "packs.ts"), "utf8");
    expect(server).toMatch(/^import "server-only";$/m);
  });
});
