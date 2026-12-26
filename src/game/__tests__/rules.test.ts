import { describe, expect, it } from "vitest";
import { drawnBy, readRun } from "../advice";
import { BOSSES } from "../bosses";
import { addDays, bossForDate, dailySeed, playDate } from "../daily";
import { generateEncounter } from "../generator";
import { MOVES, planDay } from "../moves";
import { hashString } from "../prng";
import { NEW_RULES_FROM, HANG_JITTER_MS, hasNewRules, READ_SWING_MS, STALL_TAIL_MS } from "../rules";
import { makeResult } from "../scoring";
import { sparNote } from "../spar";
import { applyRun, emptyStats, liveStreak } from "../stats";

/** Taken from the build that was live on 25 Dec 2026. If this moves, someone's past day moved. */
const FINGERPRINT = 367007403;

const encounter = (date: string) => generateEncounter(dailySeed(date), bossForDate(date));
const dates = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));

describe("fair reads", () => {
  it("never changes a date before they begin (fingerprint of launch to 31 Dec 2026)", () => {
    const all = dates("2026-11-10", 52);
    expect(all.at(-1)).toBe("2026-12-31");
    expect(hashString(JSON.stringify(all.map(encounter)))).toBe(FINGERPRINT);
  });

  it("begin on their date, and in practice", () => {
    expect(hasNewRules(dailySeed(addDays(NEW_RULES_FROM, -1)))).toBe(false);
    expect(hasNewRules(dailySeed(NEW_RULES_FROM))).toBe(true);
    expect(hasNewRules("practice:1:a")).toBe(true);
  });

  it("every swing can be seen, and every hang leaves time to answer", () => {
    for (const date of dates(NEW_RULES_FROM, 730)) {
      for (const s of encounter(date)) {
        expect(s.swingMs).toBeGreaterThanOrEqual(READ_SWING_MS);
        if (!s.stall) continue;
        expect(s.swingMs - s.stall.atMs).toBeGreaterThanOrEqual(STALL_TAIL_MS);
        // And enough is seen first that the hang reads as a hang.
        expect(s.stall.atMs / s.swingMs).toBeGreaterThan(0.37);
      }
    }
  });

  it("one night, one hang; another night, another", () => {
    const seen = new Set<number>();
    for (const date of dates(NEW_RULES_FROM, 365)) {
      const hang = planDay(dailySeed(date), bossForDate(date)).hangMs!;
      seen.add(hang);
      for (const s of encounter(date)) {
        if (s.stall) expect(Math.abs(s.stall.durMs - hang)).toBeLessThanOrEqual(HANG_JITTER_MS);
      }
    }
    expect(seen.size).toBeGreaterThan(40);
  });
});

describe("omens tell the truth", () => {
  it("under the Thin Veil every guardian lies, and on other nights the honest ones do not", () => {
    for (const date of dates(NEW_RULES_FROM, 365)) {
      const boss = bossForDate(date);
      const lies = encounter(date).filter((s) => s.feint || s.stall).length;
      const veil = planDay(dailySeed(date), boss).omen.id === "thinVeil";
      if (boss.weekday === 1 || boss.weekday === 2) {
        if (!veil) expect(lies).toBe(0);
      }
    }
    const veiled = dates(NEW_RULES_FROM, 730).filter(
      (d) => [1, 2].includes(bossForDate(d).weekday) && planDay(dailySeed(d), bossForDate(d)).omen.id === "thinVeil",
    );
    const lying = veiled.filter((d) => encounter(d).some((s) => s.feint || s.stall));
    expect(lying.length / veiled.length).toBeGreaterThan(0.9);
  });
});

describe("which date to play", () => {
  const at = (h: number, m = 0) => new Date(2027, 0, 5, h, m);
  it("is today, whatever last night left behind, once the small hours are over", () => {
    expect(playDate(at(3), () => true)).toBe("2027-01-05");
    expect(playDate(at(23, 59), () => true)).toBe("2027-01-05");
  });
  it("lets last night's unfinished fight be finished before 3 AM", () => {
    expect(playDate(at(0, 1), (d) => d === "2027-01-04")).toBe("2027-01-04");
    expect(playDate(at(0, 1), () => false)).toBe("2027-01-05");
  });
  it("adds days across months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });
});

describe("records", () => {
  const run = [0, 0, 0].map(makeResult);
  it("a flight west neither counts a day twice nor breaks the streak", () => {
    let s = applyRun(emptyStats(), "2027-01-04", run);
    s = applyRun(s, "2027-01-05", run);
    expect(applyRun(s, "2027-01-04", run)).toEqual(s);
    expect(liveStreak(s, "2027-01-04")).toBe(2);
    expect(liveStreak(s, "2027-01-06")).toBe(2);
    expect(liveStreak(s, "2027-01-07")).toBe(0);
  });
  it("keeps the best score, and loads saves from before it existed", () => {
    const old = { ...emptyStats(), lastCompleted: "2027-01-04", played: 3 };
    let s = applyRun(old, "2027-01-05", [makeResult(100)]);
    expect(s.bestScore).toBe(75);
    expect(s.freshBest).toBe(false);
    s = applyRun(s, "2027-01-06", [makeResult(100)]);
    expect(s.freshBest).toBe(false);
    s = applyRun(s, "2027-01-07", [makeResult(20)]);
    expect(s).toMatchObject({ bestScore: 100, freshBest: true });
  });
  it("remembers the last score against each guardian", () => {
    let s = applyRun(emptyStats(), "2027-01-04", [makeResult(100)]);
    expect(s.foes["toll-keeper"]).toEqual({ last: 75, before: null });
    s = applyRun(s, "2027-01-05", run);
    s = applyRun(s, "2027-01-11", run);
    expect(s.foes["toll-keeper"]).toEqual({ last: 100, before: 75 });
  });
  it("a clock that was set ahead does not freeze the records", () => {
    let s = applyRun(emptyStats(), "2027-03-01", run);
    expect(liveStreak(s, "2027-01-05")).toBe(0);
    s = applyRun(s, "2027-01-05", run);
    s = applyRun(s, "2027-01-06", run);
    expect(s).toMatchObject({ played: 3, currentStreak: 2, lastCompleted: "2027-01-06" });
  });
});

describe("advice", () => {
  const seed = "practice:advice";
  const boss = BOSSES[6];
  const strikes = generateEncounter(seed, boss);
  const say = (offset: (i: number) => number | null) =>
    readRun(strikes.map((_, i) => makeResult(offset(i))), seed, boss)!.advice;

  it("names the habit that cost most", () => {
    expect(say(() => 0)).toMatch(/Nothing to correct/);
    expect(say(() => 90)).toMatch(/90 ms late/);
    expect(say(() => -90)).toMatch(/early/);
    expect(say(() => -400)).toMatch(/400 ms early/);
    expect(say((i) => (i < 6 ? null : 20))).toMatch(/6 blows went unanswered/);
    expect(strikes.some((s) => s.feint)).toBe(true);
    const drawn = say((i) => {
      const s = strikes[i];
      return s.feint ? s.feint.atMs + 250 - s.holdMs - s.swingMs : 20;
    });
    expect(drawn).toMatch(/False starts/);
  });
  it("with nothing big to fix it says how wide, or where and which way, and never uses a dash", () => {
    expect(say((i) => (i % 2 === 0 ? 55 : -55))).toMatch(/about 55 ms to either side/);
    const line = say((i) => (i >= 12 && i < 16 ? 70 : i % 2 === 0 ? 65 : -65));
    expect(Object.values(MOVES).some((m) => line.startsWith(`${m.name} caught you 70 ms late`))).toBe(true);
    for (const f of [() => 0, () => 90, () => null]) expect(say(f)).not.toMatch(/[–—]/);
  });
  it("a tap at a lie is known as one, and a merely early tap is not", () => {
    const feint = strikes.find((s) => s.feint)!;
    const stall = strikes.find((s) => s.stall)!;
    const honest = strikes.find((s) => !s.feint && !s.stall)!;
    expect(drawnBy(feint, feint.feint!.atMs + 250 - feint.holdMs - feint.swingMs)).toBe("feint");
    expect(drawnBy(stall, -STALL_TAIL_MS - 60)).toBe("stall");
    for (const s of strikes) expect(drawnBy(s, 0)).toBeNull();
    expect(drawnBy(honest, -350)).toBeNull();
  });
  it("the warm-up says which way a tap missed", () => {
    expect(sparNote(-200, 37)).toMatch(/Too soon/);
    expect(sparNote(200, 37)).toMatch(/Too late/);
    expect(sparNote(null, 0)).toMatch(/No tap/);
  });
});
