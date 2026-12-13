/**
 * The eval fixture sets for the client packs (tests/eval/fixtures-packs), pack games with a
 * curveball or a plan (tests/eval/fixtures-packs-context) and the client drill grader
 * (tests/eval/drill-fixtures): their shape, their coverage, and that the player's lines
 * are original (not lifted from the rubric's examples, the preset fixtures or the pack's or
 * drill's own text, which the grader sees in its prompt).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_PACKS } from "@/lib/packs";
import { DRILL_SCENARIOS } from "@/lib/drillScenarios";
import { COMPETENCY_IDS, DRILL_COMPETENCY, isCompetencyId } from "@/lib/rubric";
import { validateInput } from "@/lib/security";
import { getServerPackById, SERVER_PACKS } from "@/lib/server/packs";
import { ANCHOR_LEVELS, RUBRIC_ANCHORS } from "@/lib/server/rubric";
import { CURVEBALLS } from "@/lib/curveballs";
import { CURVEBALL_TURNS } from "@/lib/server/sessionSeal";

type Message = { role: "user" | "assistant"; content: string };
interface PackFixture {
  id: string;
  synthetic: boolean;
  packId: string;
  tier: "strong" | "mediocre" | "weak";
  difficulty: string;
  expectedRank?: number;
  packRank?: number;
  rationale: string;
  pair?: { base: string; competency: string; direction: "better" | "worse"; turn: number };
  curveball?: { id: string; turn: number };
  prepPlan?: { batna: string; walkAway: string; openingStrategy: string };
  adherence?: "follows" | "mixed" | "drifts";
  messages: Message[];
}
interface DrillFixture {
  drillId: string;
  synthetic: boolean;
  replies: { tier: "strong" | "weak" | "off"; practises?: string; text: string; rationale: string }[];
}

const EVAL_DIR = join(__dirname, "eval");
const readDir = <T,>(dir: string): T[] =>
  readdirSync(join(EVAL_DIR, dir))
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(EVAL_DIR, dir, f), "utf8")) as T);

const packFixtures = readDir<PackFixture>("fixtures-packs");
const contextFixtures = readDir<PackFixture>("fixtures-packs-context");
const drillFixtures = readDir<DrillFixture>("drill-fixtures");
const presetFixtures = readDir<{ messages: Message[] }>("fixtures");

const lower = (s: string) => s.toLowerCase();
const userLinesOf = (f: PackFixture) => f.messages.filter((m) => m.role === "user").map((m) => m.content);

/** Sentences of at least `min` characters, for "no line copies this text" checks. */
function sentences(text: string, min = 25): string[] {
  return text
    .split(/(?<=[.!?:;])\s+/)
    .map((s) => s.trim().replace(/[.!?:;]$/, ""))
    .filter((s) => s.length >= min);
}

/** Every quoted phrase of 16+ characters in the rubric's examples (the judge prompt shows them). */
const rubricPhrases = COMPETENCY_IDS.flatMap((id) =>
  ANCHOR_LEVELS.flatMap((level) => {
    const ex = RUBRIC_ANCHORS[id].examples[level];
    return [...ex.counts, ...ex.doesNotCount].flatMap((e) => (e.match(/"([^"]{16,})"/g) ?? []).map((q) => lower(q.slice(1, -1))));
  })
);
const presetUserLines = presetFixtures.flatMap((f) => f.messages.filter((m) => m.role === "user").map((m) => lower(m.content)));

/** Every sentence of a pack's own text (briefing, hidden brief, openings, profile), lower-cased. */
function packTextSentences(packId: string): string[] {
  const pack = SERVER_PACKS.find((p) => p.id === packId)!;
  const b = pack.brief;
  return [
    ...pack.openingLines,
    pack.situation,
    pack.goal,
    pack.stake,
    b.realConcern,
    b.constraints,
    b.room,
    b.limit,
    b.whatMovesThem,
    b.walkAway,
    ...b.levers,
    ...b.objections.map((o) => o.line),
    pack.profile.summary,
  ].flatMap((t) => sentences(lower(t)));
}

describe("client pack fixtures (debrief eval, EVAL_SET=packs)", () => {
  const ranked = packFixtures.filter((f) => !f.pair && f.packRank === undefined);
  const pairs = packFixtures.filter((f) => f.pair);
  const wrapped = packFixtures.filter((f) => f.packRank !== undefined);
  const turnsOf = (f: PackFixture) => (f.messages.length - 1) / 2;

  it("28 synthetic fixtures: 18 ranked, one strong, mediocre and weak per pack, 6 minimal pairs and 4 wrapped-up games", () => {
    expect(packFixtures).toHaveLength(28);
    expect(new Set(packFixtures.map((f) => f.id)).size).toBe(28);
    expect(ranked).toHaveLength(18);
    expect(pairs).toHaveLength(6);
    expect(wrapped).toHaveLength(4);
    for (const pack of CLIENT_PACKS) {
      const tiers = ranked.filter((f) => f.packId === pack.id).map((f) => f.tier).sort();
      expect(tiers, pack.id).toEqual(["mediocre", "strong", "weak"]);
    }
    expect(ranked.map((f) => f.expectedRank).sort((a, b) => a! - b!)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    // Every strong fixture is ranked above every mediocre one, and every mediocre above every weak one
    const ranksOf = (tier: string) => ranked.filter((f) => f.tier === tier).map((f) => f.expectedRank!);
    expect(Math.max(...ranksOf("strong"))).toBeLessThan(Math.min(...ranksOf("mediocre")));
    expect(Math.max(...ranksOf("mediocre"))).toBeLessThan(Math.min(...ranksOf("weak")));
    for (const f of packFixtures) {
      expect(f.synthetic, f.id).toBe(true);
      expect(f.rationale.trim().length, f.id).toBeGreaterThan(20);
      expect(["easy", "medium"], f.id).toContain(f.difficulty);
    }
  });

  it("one minimal pair per competency, each in a different pack, changing one user line of a fixture in the same pack", () => {
    expect(pairs.map((f) => f.pair!.competency).sort()).toEqual([...COMPETENCY_IDS].sort());
    expect(new Set(pairs.map((f) => f.packId)).size).toBe(6);
    for (const f of pairs) {
      const base = ranked.find((b) => b.id === f.pair!.base)!;
      expect(base, f.id).toBeDefined();
      expect(base.packId).toBe(f.packId);
      expect(f.tier).toBe(base.tier);
      const changed = f.messages.map((m, i) => (m.content !== base.messages[i].content ? i : -1)).filter((i) => i >= 0);
      // After the opening, user turn t is message 2t - 1
      expect(changed, f.id).toEqual([2 * f.pair!.turn - 1]);
    }
  });

  it("the wrapped-up games: two of 4 turns and two of 5, a strong and a weak in each of two packs, ranked within their pack", () => {
    expect(wrapped.map(turnsOf).sort()).toEqual([4, 4, 5, 5]);
    for (const f of wrapped) {
      expect(f.expectedRank, f.id).toBeUndefined();
      expect(f.pair, f.id).toBeUndefined();
      expect(Number.isInteger(f.packRank), f.id).toBe(true);
    }
    const packs = [...new Set(wrapped.map((f) => f.packId))];
    expect(packs).toHaveLength(2);
    for (const packId of packs) {
      const here = wrapped.filter((f) => f.packId === packId);
      expect(here.map((f) => f.tier).sort(), packId).toEqual(["strong", "weak"]);
      expect(new Set(here.map(turnsOf)).size, packId).toBe(1);
      // The labelled order: six-turn games by expectedRank, each wrapped-up game spliced in at its
      // packRank; strong ones never below a mediocre one, mediocre never below a weak one
      const order: PackFixture[] = ranked.filter((f) => f.packId === packId).sort((a, b) => a.expectedRank! - b.expectedRank!);
      for (const w of [...here].sort((a, b) => a.packRank! - b.packRank!)) order.splice(w.packRank! - 1, 0, w);
      const tierIndex = { strong: 0, mediocre: 1, weak: 2 };
      order.forEach((f, i) => {
        if (i > 0) expect(tierIndex[f.tier], `${packId}: ${f.id}`).toBeGreaterThanOrEqual(tierIndex[order[i - 1].tier]);
      });
      expect(order).toHaveLength(5);
      // A shorter strong game sits just below the six-turn strong one (it shows less); a weak one
      // sits after the mediocre game, above or below the six-turn weak one as its rationale says
      expect(here.find((f) => f.tier === "strong")!.packRank).toBe(2);
      expect([4, 5]).toContain(here.find((f) => f.tier === "weak")!.packRank);
    }
  });

  it("every transcript opens with its pack's first opening line, then 4 to 6 user turns (6 unless wrapped up), each answered by the client", () => {
    for (const f of packFixtures) {
      const pack = getServerPackById(f.packId)!;
      expect(pack, f.id).toBeDefined();
      expect(f.messages, f.id).toHaveLength(f.packRank === undefined ? 13 : 2 * turnsOf(f) + 1);
      expect([4, 5, 6], f.id).toContain(turnsOf(f));
      // The fixtures keep the first of the pack's three lines (the loader accepts any of them)
      expect(f.messages[0]).toEqual({ role: "assistant", content: pack.openingLines[0] });
      f.messages.slice(1).forEach((m, i) => {
        expect(m.role, `${f.id} ${i + 1}`).toBe(i % 2 === 0 ? "user" : "assistant");
        expect(validateInput(m.content).valid, `${f.id} ${i + 1}`).toBe(true);
      });
    }
  });

  it("the player's lines are original: not the rubric's examples, the preset fixtures, or the pack's own text", () => {
    for (const f of packFixtures) {
      const packText = packTextSentences(f.packId);
      // A wrapped-up game is its own game: none of its lines copied from another pack fixture
      if (f.packRank !== undefined) {
        const others = packFixtures.filter((o) => o.id !== f.id).flatMap((o) => userLinesOf(o).map(lower));
        for (const line of userLinesOf(f).map(lower)) expect(others.includes(line), `${f.id}: "${line}"`).toBe(false);
      }
      for (const line of userLinesOf(f).map(lower)) {
        for (const phrase of rubricPhrases) expect(line.includes(phrase), `${f.id}: rubric example "${phrase}"`).toBe(false);
        for (const preset of presetUserLines) expect(line.includes(preset) || preset.includes(line), `${f.id}: preset line "${preset}"`).toBe(false);
        for (const s of packText) expect(line.includes(s), `${f.id}: pack text "${s}"`).toBe(false);
      }
    }
  });
});

describe("pack fixtures with a curveball or a plan (debrief eval, EVAL_SET=packs-context)", () => {
  const hard = contextFixtures.filter((f) => f.curveball);
  const plan = contextFixtures.filter((f) => f.prepPlan);

  it("6 synthetic ranked fixtures: 3 Hard with a curveball and 3 with a plan, ranked by tier", () => {
    expect(contextFixtures).toHaveLength(6);
    expect(new Set(contextFixtures.map((f) => f.id)).size).toBe(6);
    expect(hard).toHaveLength(3);
    expect(plan).toHaveLength(3);
    expect(contextFixtures.filter((f) => f.curveball && f.prepPlan)).toHaveLength(0);
    for (const f of contextFixtures) {
      expect(f.synthetic, f.id).toBe(true);
      expect(f.pair, f.id).toBeUndefined();
      expect(f.rationale.trim().length, f.id).toBeGreaterThan(20);
      // Prefix and set names are disjoint, so a context fixture never shadows a packs fixture id
      expect(packFixtures.some((p) => p.id === f.id), f.id).toBe(false);
    }
    expect(contextFixtures.map((f) => f.expectedRank).sort((a, b) => a! - b!)).toEqual([1, 2, 3, 4, 5, 6]);
    const ranksOf = (tier: string) => contextFixtures.filter((f) => f.tier === tier).map((f) => f.expectedRank!);
    expect(Math.max(...ranksOf("strong"))).toBeLessThan(Math.min(...ranksOf("mediocre")));
    expect(Math.max(...ranksOf("mediocre"))).toBeLessThan(Math.min(...ranksOf("weak")));
  });

  it("the Hard fixtures: three packs, three curveballs, one per tier, each landing on turn 3 or 4", () => {
    expect(hard.map((f) => f.tier).sort()).toEqual(["mediocre", "strong", "weak"]);
    expect(new Set(hard.map((f) => f.packId)).size).toBe(3);
    expect(new Set(hard.map((f) => f.curveball!.id)).size).toBe(3);
    for (const f of hard) {
      expect(f.difficulty, f.id).toBe("hard");
      expect(CURVEBALLS.map((c) => c.id), f.id).toContain(f.curveball!.id);
      expect([...CURVEBALL_TURNS], f.id).toContain(f.curveball!.turn);
    }
  });

  it("the client's reply on the curveball's turn brings it in, and no earlier reply does", () => {
    // A word the curveball's arrival must use, per id of the three in this set. Messages open
    // with the client's line, so the reply to turn t is at index 2t.
    const cue: Record<string, RegExp> = {
      "stakeholder-objection": /managing director/i,
      "budget-cut": /budget/i,
      "deadline-change": /earlier/i,
    };
    for (const f of hard) {
      const word = cue[f.curveball!.id];
      expect(word, `${f.id}: no cue word for ${f.curveball!.id}`).toBeDefined();
      const at = 2 * f.curveball!.turn;
      expect(f.messages[at].role, f.id).toBe("assistant");
      expect(f.messages[at].content, f.id).toMatch(word);
      for (let i = 0; i < at; i += 2) expect(f.messages[i].content, `${f.id} reply ${i}`).not.toMatch(word);
    }
  });

  it("the plan fixtures: one pack and one plan, followed, mixed and drifted from, never Hard", () => {
    expect(new Set(plan.map((f) => f.packId)).size).toBe(1);
    expect(new Set(plan.map((f) => JSON.stringify(f.prepPlan))).size).toBe(1);
    const byAdherence = Object.fromEntries(plan.map((f) => [f.adherence, f]));
    expect(Object.keys(byAdherence).sort()).toEqual(["drifts", "follows", "mixed"]);
    expect(byAdherence.follows.tier).toBe("strong");
    expect(byAdherence.mixed.tier).toBe("mediocre");
    expect(byAdherence.drifts.tier).toBe("weak");
    for (const f of plan) {
      expect(f.difficulty, f.id).not.toBe("hard");
      for (const field of Object.values(f.prepPlan!)) {
        expect(field.trim().length, f.id).toBeGreaterThan(0);
        expect(field.length, f.id).toBeLessThanOrEqual(500);
        expect(validateInput(field).valid, f.id).toBe(true);
      }
    }
  });

  it("every transcript opens with its pack's first opening line, then six user turns and six client replies", () => {
    for (const f of contextFixtures) {
      const pack = getServerPackById(f.packId)!;
      expect(pack, f.id).toBeDefined();
      expect(f.messages, f.id).toHaveLength(13);
      expect(f.messages[0]).toEqual({ role: "assistant", content: pack.openingLines[0] });
      f.messages.slice(1).forEach((m, i) => {
        expect(m.role, `${f.id} ${i + 1}`).toBe(i % 2 === 0 ? "user" : "assistant");
        expect(validateInput(m.content).valid, `${f.id} ${i + 1}`).toBe(true);
      });
    }
  });

  it("the player's lines are original: not the rubric's examples, the other fixtures, the pack's own text or the plan", () => {
    const packUserLines = packFixtures.flatMap(userLinesOf).map(lower);
    for (const f of contextFixtures) {
      const packText = packTextSentences(f.packId);
      const planText = f.prepPlan ? Object.values(f.prepPlan).flatMap((t) => sentences(lower(t))) : [];
      for (const line of userLinesOf(f).map(lower)) {
        for (const phrase of rubricPhrases) expect(line.includes(phrase), `${f.id}: rubric example "${phrase}"`).toBe(false);
        for (const other of [...presetUserLines, ...packUserLines]) {
          expect(line.includes(other) || other.includes(line), `${f.id}: fixture line "${other}"`).toBe(false);
        }
        for (const s of [...packText, ...planText]) expect(line.includes(s), `${f.id}: pack or plan text "${s}"`).toBe(false);
      }
    }
  });
});

describe("client drill fixtures (drill eval)", () => {
  const clientDrills = DRILL_SCENARIOS.filter((d) => d.mode === "client");

  it("one synthetic file per client drill, each with a strong, a weak and an off-competency reply", () => {
    expect(drillFixtures).toHaveLength(21);
    expect(drillFixtures.map((f) => f.drillId).sort()).toEqual(clientDrills.map((d) => d.id).sort());
    for (const f of drillFixtures) {
      const drill = clientDrills.find((d) => d.id === f.drillId)!;
      expect(f.synthetic, f.drillId).toBe(true);
      expect(f.replies.map((r) => r.tier).sort(), f.drillId).toEqual(["off", "strong", "weak"]);
      for (const r of f.replies) {
        expect(r.rationale.trim().length, `${f.drillId} ${r.tier}`).toBeGreaterThan(15);
        expect(validateInput(r.text).valid, `${f.drillId} ${r.tier}`).toBe(true);
      }
      const off = f.replies.find((r) => r.tier === "off")!;
      expect(isCompetencyId(off.practises), f.drillId).toBe(true);
      expect(off.practises, f.drillId).not.toBe(DRILL_COMPETENCY[drill.type]);
    }
    expect(drillFixtures.flatMap((f) => f.replies)).toHaveLength(63);
  });

  it("the replies are original: not the rubric's examples, the preset or pack fixtures, or the drill's own text", () => {
    const packUserLines = [...packFixtures, ...contextFixtures].flatMap(userLinesOf).map(lower);
    const fixtureLines = [...presetUserLines, ...packUserLines];
    for (const f of drillFixtures) {
      const drill = clientDrills.find((d) => d.id === f.drillId)!;
      const drillText = [drill.context, drill.opponentStatement, drill.batna ?? ""].flatMap((t) => sentences(lower(t)));
      for (const r of f.replies) {
        const reply = lower(r.text);
        for (const phrase of rubricPhrases) expect(reply.includes(phrase), `${f.drillId}: rubric example "${phrase}"`).toBe(false);
        for (const line of fixtureLines) {
          expect(reply.includes(line) || line.includes(reply), `${f.drillId}: fixture line "${line}"`).toBe(false);
          for (const s of sentences(line)) expect(reply.includes(s), `${f.drillId}: fixture sentence "${s}"`).toBe(false);
        }
        for (const s of drillText) expect(reply.includes(s), `${f.drillId}: drill text "${s}"`).toBe(false);
      }
    }
  });
});
