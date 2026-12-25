/** The fight from NEW_RULES_FROM on: four strikes a round, the Deathblow last. */
import { describe, expect, it } from "vitest";
import { BOSSES } from "../bosses";
import { ROUNDS_PER_RUN } from "../config";
import { addDays, bossForDate, dailySeed } from "../daily";
import { generateEncounter, impactOffsetMs } from "../generator";
import { moveFor, motifNotes, omenFor, OMENS, planDay, type MoveId } from "../moves";
import { nextStrikeAt } from "../pacing";
import { NEW_RULES_FROM } from "../rules";
import { FIRST_SHAPE, FULL_SHAPE, roundOf, shapeFor } from "../shape";
import { runFinished, STAGGER_MARK, STAGGER_MAX, staggerStep, staggerTrack } from "../stagger";
import { emptyDaily } from "../storage";

const YEAR = Array.from({ length: 365 }, (_, i) => addDays(NEW_RULES_FROM, i));
const run = (score: number, n = FULL_SHAPE.total) => Array.from({ length: n }, () => ({ offset: 0, score }));

describe("which fight a date gets", () => {
  it("the day before is the old one, the day itself the new one, and practice follows its date", () => {
    const eve = addDays(NEW_RULES_FROM, -1);
    expect(shapeFor(dailySeed(eve))).toBe(FIRST_SHAPE);
    expect(shapeFor(dailySeed(NEW_RULES_FROM))).toBe(FULL_SHAPE);
    expect(shapeFor(`practice:${eve}:1:a`)).toBe(FIRST_SHAPE);
    expect(shapeFor(`practice:${NEW_RULES_FROM}:1:a`)).toBe(FULL_SHAPE);
  });
  it("sizes the day's record and encounter to match", () => {
    for (const date of [addDays(NEW_RULES_FROM, -1), NEW_RULES_FROM]) {
      const { total } = shapeFor(dailySeed(date));
      expect(emptyDaily(date).attempts).toHaveLength(total);
      expect(generateEncounter(dailySeed(date), bossForDate(date))).toHaveLength(total);
    }
  });
});

describe("the finale", () => {
  const S = FULL_SHAPE;
  it("never comes before the last blow, however well it goes", () => {
    for (let n = 1; n < S.total; n++) expect(staggerTrack(run(100, n), S).brokeAt).toBeNull();
    expect(staggerTrack(run(100), S)).toEqual({ value: STAGGER_MAX, brokeAt: S.total - 1 });
  });
  it("is still open in the last round, both ways", () => {
    const nine = staggerTrack(run(100, S.total - S.perRound), S);
    let falls = nine;
    for (let k = S.total - S.perRound; k < S.total; k++) falls = staggerStep(falls, k, 0, S);
    expect(falls.brokeAt).toBeNull();
    let rises = { value: STAGGER_MARK - 20, brokeAt: null as number | null };
    for (let k = S.total - S.perRound; k < S.total; k++) rises = staggerStep(rises, k, 100, S);
    expect(rises.brokeAt).toBe(S.total - 1);
  });
  it("a fight is over when the mark was missed, or once the Deathblow is played", () => {
    expect(runFinished(run(100), null, S)).toBe(false);
    expect(runFinished(run(100), { offset: 0, landed: true }, S)).toBe(true);
    expect(runFinished(run(40), null, S)).toBe(true);
  });
});

describe("rhythm inside a round", () => {
  it("a blow follows the last by the recovery alone: a quick move really is quick", () => {
    const S = FULL_SHAPE;
    expect(nextStrikeAt(0, S, 0, 900, 500)).toBe(900 + S.gapMs);
    expect(nextStrikeAt(3, S, 0, 900, 500)).toBe(900 + S.gapMs + S.breakMs + 500);
    // The guardian's beat between rounds needs 2.7 s.
    expect(S.gapMs + S.breakMs).toBeGreaterThanOrEqual(2700);
  });
  it("each move keeps its promise in four strikes", () => {
    const hold: Partial<Record<MoveId, number[][]>> = {};
    for (const date of YEAR) {
      const boss = bossForDate(date);
      const seed = dailySeed(date);
      const day = planDay(seed, boss);
      if (day.omen.id === "ashfall") continue;
      const strikes = generateEncounter(seed, boss);
      day.moves.forEach((m, r) => {
        const mine = strikes.filter((s) => roundOf(s.index, FULL_SHAPE) === r && !s.feint);
        if (mine.length === FULL_SHAPE.perRound) (hold[m] ??= []).push(mine.map((s) => s.holdMs));
      });
    }
    const each = (m: MoveId, ok: (h: number[]) => boolean) => {
      expect(hold[m]?.length, m).toBeGreaterThan(5);
      expect(hold[m]!.every(ok), m).toBe(true);
    };
    each("lull", ([a, b, c, d]) => d > Math.max(a, b, c));
    each("rush", ([a, b, c, d]) => a > Math.max(b, c, d));
    each("waver", ([a, b, c, d]) => Math.min(b, d) > Math.max(a, c));
    each("echo", ([a, b, c, d]) => c > Math.max(a, b, d) && a > b);
    each("grave", ([a, b, c, d]) => d < Math.min(a, b, c));
  });
  it("sings four notes for four strikes, inside the break", () => {
    for (const boss of BOSSES) {
      const pool = [...boss.moves.one, ...boss.moves.two, ...(boss.moves.newOne ?? []), ...(boss.moves.newTwo ?? [])];
      for (const id of pool) {
        const notes = motifNotes(moveFor(id, 4), 4);
        expect(notes).toHaveLength(4);
        expect(notes[3].at).toBeLessThan(1.3);
      }
    }
  });
  it("still opens with a plain round and gives every day ten moves", () => {
    for (const date of YEAR) {
      const day = planDay(dailySeed(date), bossForDate(date));
      expect(day.moves).toHaveLength(ROUNDS_PER_RUN);
      expect(day.moves[0]).toBe("measured");
      day.moves.forEach((m, r) => r > 0 && expect(m, `${date} round ${r + 1}`).not.toBe(day.moves[r - 1]));
      expect(day.moves.filter((m) => m === day.signature).length).toBeGreaterThanOrEqual(2);
      expect(new Set(day.moves).size).toBeGreaterThanOrEqual(3);
    }
  });
  it("no strike is over before it can be read", () => {
    for (const date of YEAR) {
      for (const s of generateEncounter(dailySeed(date), bossForDate(date))) {
        expect(impactOffsetMs(s)).toBeGreaterThanOrEqual(900);
      }
    }
  });
});

describe("the almanac", () => {
  const omens = YEAR.map((d) => omenFor(dailySeed(d)).id);
  it("never deals the same omen two nights running, and every one in any two weeks", () => {
    omens.forEach((o, i) => i > 0 && expect(o, YEAR[i]).not.toBe(omens[i - 1]));
    for (let i = 0; i + 16 <= omens.length; i++) {
      expect(new Set(omens.slice(i, i + 16)).size, YEAR[i]).toBe(OMENS.length);
    }
  });
  it("practice against tonight's guardian has tonight's omen and favourite, on other timings", () => {
    for (const date of YEAR.slice(0, 30)) {
      const boss = bossForDate(date);
      const tonight = planDay(dailySeed(date), boss);
      const practice = planDay(`practice:${date}:17:x`, boss);
      expect([practice.omen.id, practice.signature]).toEqual([tonight.omen.id, tonight.signature]);
      expect(practice.moves).not.toEqual(tonight.moves);
    }
  });
  it("a guardian comes back a week later with mostly other moves", () => {
    let shared = 0;
    let all = 0;
    for (const date of YEAR.slice(7)) {
      const boss = bossForDate(date);
      const set = (d: string) => new Set(planDay(dailySeed(d), boss).moves.filter((m) => m !== "measured"));
      const now = set(date);
      const then = set(addDays(date, -7));
      expect(now.size, date).toBeGreaterThanOrEqual(3);
      all += now.size;
      shared += [...now].filter((m) => then.has(m)).length;
    }
    expect(shared / all).toBeLessThan(0.4);
  });
  it("a guardian never favours the same move two weeks running", () => {
    const last: Record<string, string> = {};
    for (const date of YEAR) {
      const boss = bossForDate(date);
      const { signature } = planDay(dailySeed(date), boss);
      expect(signature, date).not.toBe(last[boss.id]);
      last[boss.id] = signature;
    }
  });
});
