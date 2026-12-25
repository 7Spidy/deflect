/** What the game forgives and what it does not: late taps, pauses, a lost Deathblow. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bossForWeekday, BOSSES } from "../bosses";
import { FREE_VOIDS, LATE_ANSWER_MS, MISS_WINDOW_MS } from "../config";
import { addDays, dailySeed } from "../daily";
import { Engine, type EngineOptions } from "../engine";
import { generateEncounter, impactOffsetMs, planDeception } from "../generator";
import { omenFor, OMENS, planDay, roundRanges } from "../moves";
import { NEW_RULES_FROM } from "../rules";
import { makeResult, type StrikeResult } from "../scoring";
import { FULL_SHAPE } from "../shape";
import { newCourse, sparNote, sparStep } from "../spar";
import { emptyStagger, STAGGER_MARK, staggerStep, type StaggerState } from "../stagger";
import { loadDaily, settleOwed } from "../storage";

vi.mock("../scene", () => ({
  computeLayout: () => ({ w: 400, h: 800, cx: 200, gy: 400, impactAngle: 2.6 }),
  Scene: class {
    constructor() {
      return new Proxy(this, { get: () => () => {} });
    }
  },
}));

const SEED = "practice:forgiving";
const BOSS = bossForWeekday(5);
const strikes = generateEncounter(SEED, BOSS);
let clock = 0;
let raf: ((t: number) => void) | null = null;

function rig(over: Partial<EngineOptions> = {}) {
  const got = { results: [] as StrikeResult[], late: [] as StrikeResult[], began: 0, index: -1, steps: 0, voids: 0, held: 0 };
  const engine = new Engine({
    canvas: {
      getContext: () => new Proxy({}, { get: () => () => {}, set: () => true }),
      getBoundingClientRect: () => ({ width: 400, height: 800 }),
    } as unknown as HTMLCanvasElement,
    boss: BOSS,
    seed: SEED,
    startIndex: 0,
    attempts: [],
    stagger: emptyStagger(),
    deathblow: null,
    reducedMotion: false,
    audio: new Proxy({}, { get: () => () => {} }) as never,
    onStrikeStart: (i) => Object.assign(got, { index: i, began: clock }),
    onResult: (i, r) => {
      got.results[i] = r;
    },
    onLate: (_, r) => got.late.push(r),
    onVoid: (_i, _a, steps) => {
      got.voids += 1;
      got.steps = steps;
    },
    onHeld: () => {
      got.held += 1;
    },
    onComplete: () => undefined,
    ...over,
  });
  engine.start();
  return { engine, got };
}
const until = (cond: () => boolean) => {
  for (let i = 0; i < 30_000 && !cond(); i++) {
    clock += 8;
    const cb = raf;
    raf = null;
    cb?.(clock);
  }
  expect(cond()).toBe(true);
};

beforeEach(() => {
  clock = 1000;
  raf = null;
  vi.stubGlobal("performance", { now: () => clock });
  vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => {
    raf = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("document", { addEventListener() {}, removeEventListener() {}, hidden: false });
  vi.stubGlobal("window", { devicePixelRatio: 1 });
});
afterEach(() => vi.unstubAllGlobals());

describe("a tap that comes far too late", () => {
  const impact = (r: ReturnType<typeof rig>) => r.got.began + impactOffsetMs(strikes[r.got.index]);
  it("is told how late it was, and still scores nothing", () => {
    const r = rig();
    until(() => r.got.results.length === 1);
    expect(r.got.results[0].offset).toBeNull();
    const at = impact(r) + 420;
    until(() => clock >= at);
    r.engine.tap(at);
    r.engine.tap(at + 1);
    expect(r.got.late).toEqual([{ offset: 420, score: 0 }]);
  });
  it("is somebody there: three in a row never ask whether anyone is", () => {
    const r = rig();
    for (let n = 1; n <= 5; n++) {
      until(() => r.got.results.length === n);
      r.engine.tap(clock + 40);
    }
    expect(r.got.held).toBe(0);
    expect(r.got.late).toHaveLength(5);
  });
  it("cannot reach into the next strike", () => {
    expect(LATE_ANSWER_MS).toBeLessThan(MISS_WINDOW_MS + FULL_SHAPE.gapMs);
  });
});

describe("stepping out from under a blade", () => {
  it("is free a few times, and then the blow counts", () => {
    const r = rig();
    const up = () => until(() => clock > r.got.began + 600 && r.got.index === 0);
    for (let n = 1; n <= FREE_VOIDS; n++) {
      up();
      r.engine.pause();
      expect(r.got.steps).toBe(n);
      const was = r.got.began;
      r.engine.resume();
      until(() => r.got.began > was);
    }
    up();
    r.engine.pause();
    expect(r.got.voids).toBe(FREE_VOIDS);
    expect(r.got.results).toEqual([{ offset: null, score: 0 }]);
  });
  it("a call or a locked phone always takes the blow back", () => {
    const r = rig({ stepsBack: FREE_VOIDS });
    until(() => clock > r.got.began + 600 && r.got.index === 0);
    r.engine.pause("hidden");
    expect(r.got.voids).toBe(1);
    expect(r.got.steps).toBe(FREE_VOIDS);
  });
  it("having seen the lie does not tell you it will lie again", () => {
    let kept = 0;
    let dropped = 0;
    for (let d = 0; d < 60; d++) {
      const seed = dailySeed(addDays(NEW_RULES_FROM, d));
      const boss = bossForWeekday(0);
      const plan = planDeception(seed, boss);
      generateEncounter(seed, boss, plan.map(() => 1)).forEach((s, i) => {
        if (!plan[i]) expect(s.feint ?? s.stall).toBeNull();
        else if (s.feint || s.stall) kept++;
        else dropped++;
      });
    }
    expect(kept / (kept + dropped)).toBeGreaterThan(0.35);
    expect(kept / (kept + dropped)).toBeLessThan(0.65);
  });
});

describe("a fight that lost only its Deathblow", () => {
  const store = (rec: object) => {
    const map = new Map([["deflect:v2:daily:2027-01-04", JSON.stringify(rec)]]);
    vi.stubGlobal("window", {
      localStorage: {
        get length() {
          return map.size;
        },
        key: (i: number) => [...map.keys()][i] ?? null,
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => void map.set(k, v),
        removeItem: (k: string) => void map.delete(k),
      },
    });
  };
  const all = Array.from({ length: FULL_SHAPE.total }, () => makeResult(0));
  const rec = { date: "2027-01-04", results: all, attempts: [], inProgress: null, deathblow: null, done: false };
  it("counts once its day is over, with the Deathblow missed, and only once", () => {
    store(rec);
    expect(settleOwed("2027-01-04")).toEqual([]);
    expect(settleOwed("2027-01-05")).toMatchObject([{ date: "2027-01-04", done: true, deathblow: { landed: false } }]);
    expect(settleOwed("2027-01-05")).toEqual([]);
    expect(loadDaily("2027-01-04").done).toBe(true);
  });
  it("but a fight with blows still to come does not", () => {
    store({ ...rec, results: all.slice(1) });
    expect(settleOwed("2027-01-05")).toEqual([]);
  });
});

describe("the last round", () => {
  it("can always be won, and always be lost", () => {
    const last = (from: number, score: number) => {
      let s: StaggerState = { value: from, brokeAt: null };
      for (let i = FULL_SHAPE.total - FULL_SHAPE.perRound; i < FULL_SHAPE.total; i++) s = staggerStep(s, i, score, FULL_SHAPE);
      return s.brokeAt !== null;
    };
    expect(last(0, 100)).toBe(true);
    // The most anyone can carry in: a full meter, halved.
    expect(last(50, 0)).toBe(false);
    expect(50).toBeLessThan(STAGGER_MARK);
  });
});

describe("the warm-up's lie", () => {
  it("is not passed by tapping at the flash", () => {
    const lie = { ...newCourse(), lesson: "lie" as const };
    expect(sparStep(lie, 26).over).toBe(false);
    expect(sparNote(-230, 26, "lie")).toMatch(/Tap when it lands/);
    expect(sparStep(lie, 60).over).toBe(true);
  });
});

describe("the climb from Monday to Sunday", () => {
  const seed = dailySeed(NEW_RULES_FROM);
  const week = [1, 2, 3, 4, 5, 6, 0].map(bossForWeekday);
  it("more lies as the week goes on", () => {
    const lies = week.map((b) => b.now.feint + b.now.stall);
    lies.forEach((v, i) => i > 0 && expect(v, week[i].name).toBeGreaterThanOrEqual(lies[i - 1]));
  });
  it("a Blood Moon and the second phase quicken every guardian", () => {
    const night = (id: string) => ({ ...planDay(seed, BOSS), omen: OMENS.find((o) => o.id === id)! });
    for (const b of BOSSES) {
      const mid = (id: string, round: number) => {
        const [lo, hi] = roundRanges(b, night(id), round).swing;
        return (lo + hi) / 2;
      };
      expect(mid("clear", 1) - mid("bloodMoon", 1), b.name).toBeGreaterThanOrEqual(30);
      expect(mid("clear", 1) - mid("clear", 7), b.name).toBeGreaterThanOrEqual(15);
    }
  });
  it("no omen follows itself in ten years", () => {
    let last = "";
    for (let i = 0; i < 3650; i++) {
      const { id } = omenFor(dailySeed(addDays(NEW_RULES_FROM, i)));
      expect(id).not.toBe(last);
      last = id;
    }
  });
});
