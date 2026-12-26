/**
 * Drives the real Engine through whole runs with a fake clock: what a tap, a
 * pause, a hidden page or a phone put down does to a strike.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../scene", () => ({
  computeLayout: () => ({ w: 400, h: 800, cx: 200, gy: 400, impactAngle: 2.6 }),
  Scene: class {
    constructor() {
      return new Proxy(this, { get: () => () => {} });
    }
  },
}));

import { bossForWeekday } from "../bosses";
import { IDLE_STRIKES, RAISE_MS, TARGET_RUN_MS } from "../config";
import { Engine, type EngineOptions, type HoldReason } from "../engine";
import { generateEncounter, impactOffsetMs } from "../generator";
import { FULL_SHAPE } from "../shape";
import { runScore, type StrikeResult } from "../scoring";
import { newCourse, SPAR_DEMOS, SPAR_GOAL, sparStep, sparStrike } from "../spar";
import { emptyStagger, type DeathblowResult } from "../stagger";

let clock = 0;
let rafCb: ((t: number) => void) | null = null;
let onVisibility: (() => void) | null = null;
const doc = { hidden: false };

interface Rig {
  engine: Engine;
  results: StrikeResult[];
  voids: number;
  held: HoldReason[];
  done: boolean;
  blow: DeathblowResult | null;
  starts: Array<{ index: number; at: number }>;
}

function rig(over: Partial<EngineOptions> = {}): Rig {
  const canvas = {
    getContext: () => new Proxy({}, { get: () => () => {}, set: () => true }),
    getBoundingClientRect: () => ({ width: 400, height: 800 }),
    width: 0,
    height: 0,
  };
  const r: Omit<Rig, "engine"> = { results: [], voids: 0, held: [], done: false, blow: null, starts: [] };
  const engine = new Engine({
    canvas: canvas as unknown as HTMLCanvasElement,
    boss: bossForWeekday(5),
    seed: "practice:engine-run",
    startIndex: 0,
    attempts: [],
    stagger: emptyStagger(),
    deathblow: null,
    reducedMotion: false,
    audio: new Proxy({}, { get: () => () => {} }) as never,
    onStrikeStart: (index) => r.starts.push({ index, at: clock }),
    onResult: (i, res) => {
      r.results[i] = res;
    },
    onVoid: () => {
      r.voids += 1;
    },
    onDeathblow: (b) => {
      r.blow = b;
    },
    onHeld: (reason) => r.held.push(reason),
    onComplete: () => {
      r.done = true;
    },
    ...over,
  });
  engine.start();
  return Object.assign(r, { engine });
}

function step(ms = 16) {
  clock += ms;
  const cb = rafCb;
  rafCb = null;
  cb?.(clock);
}
const until = (cond: () => boolean, limit = 400_000) => {
  const end = clock + limit;
  while (!cond() && clock < end) step();
  expect(cond()).toBe(true);
};
const strikesOf = () => generateEncounter("practice:engine-run", bossForWeekday(5));

beforeEach(() => {
  clock = 1000;
  rafCb = null;
  doc.hidden = false;
  vi.stubGlobal("performance", { now: () => clock });
  vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => {
    rafCb = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("document", {
    addEventListener: (_: string, f: () => void) => {
      onVisibility = f;
    },
    removeEventListener() {},
    get hidden() {
      return doc.hidden;
    },
  });
  vi.stubGlobal("window", { devicePixelRatio: 1 });
});

describe("a strike and its one tap", () => {
  it("a tap while the blade is still going up spends nothing", () => {
    const r = rig();
    until(() => r.starts.length === 1);
    const t0 = r.starts[0].at;
    r.engine.tap(t0 + RAISE_MS - 60);
    expect(r.results).toHaveLength(0);
    const impact = t0 + impactOffsetMs(strikesOf()[0]);
    until(() => clock >= impact);
    r.engine.tap(impact);
    expect(r.results[0].score).toBe(100);
  });

  it("a tap after the blade is up is the strike's one tap, however early", () => {
    const r = rig();
    until(() => r.starts.length === 1);
    const t0 = r.starts[0].at;
    until(() => clock >= t0 + RAISE_MS + 20);
    r.engine.tap(clock);
    const impact = t0 + impactOffsetMs(strikesOf()[0]);
    until(() => clock >= impact);
    r.engine.tap(impact);
    expect(r.results[0].score).toBe(0);
  });
});

describe("holding the fight", () => {
  it("voids a strike whose blade has not landed", () => {
    const r = rig();
    until(() => r.starts.length === 1);
    until(() => clock > r.starts[0].at + RAISE_MS + 100);
    r.engine.pause();
    expect(r.voids).toBe(1);
    expect(r.results).toHaveLength(0);
  });

  it("does not take back a miss: a blade that has landed counts", () => {
    const r = rig();
    until(() => r.starts.length === 1);
    until(() => clock > r.starts[0].at + impactOffsetMs(strikesOf()[0]) + 40);
    r.engine.pause();
    expect(r.voids).toBe(0);
    expect(r.results[0]).toEqual({ offset: null, score: 0 });
    r.engine.resume();
    until(() => r.starts.length === 2);
    expect(r.starts[1].index).toBe(1);
  });

  it("stays held after the page comes back, until the player says so", () => {
    const r = rig();
    until(() => r.starts.length === 1);
    doc.hidden = true;
    onVisibility?.();
    doc.hidden = false;
    onVisibility?.();
    expect(r.held).toEqual(["hidden"]);
    for (let i = 0; i < 600; i++) step();
    expect(r.starts).toHaveLength(1);
    r.engine.resume("hidden");
    until(() => r.starts.length === 2);
  });

  it("holds by itself when nobody answers, and never plays the day out alone", () => {
    const r = rig();
    until(() => r.held.length === 1, 60_000);
    expect(r.held).toEqual(["idle"]);
    expect(r.results).toHaveLength(IDLE_STRIKES);
    for (let i = 0; i < 2000; i++) step();
    expect(r.results).toHaveLength(IDLE_STRIKES);
    r.engine.resume("idle");
    until(() => r.results.length === IDLE_STRIKES + 1);
  });
});

describe("whole runs", () => {
  it("perfect timing scores 100 at any frame rate, and ends on the Deathblow", () => {
    for (const frame of [7, 16, 33, 90]) {
      const began = clock;
      const resolvedWhenBlowBegan: number[] = [];
      const r: Rig = rig({ onDeathblowStart: () => resolvedWhenBlowBegan.push(r.results.length) });
      let due = 0;
      let beat = 0;
      while (!r.done && clock < 1_000_000) {
        const live = r.starts.at(-1);
        if (live && live.index === due && r.results[due] === undefined) {
          const impact = live.at + impactOffsetMs(strikesOf()[due]);
          if (clock >= impact) {
            r.engine.tap(impact);
            due += 1;
          }
        }
        const m = /mark in (-?\d+) ms/.exec(r.engine.debug().phase);
        if (m && Number(m[1]) <= 0 && beat === 0) {
          beat = 1;
          r.engine.tap(clock + Number(m[1]));
        }
        step(frame);
      }
      expect(r.results).toHaveLength(FULL_SHAPE.total);
      expect(runScore(r.results)).toBe(100);
      expect(r.blow?.landed).toBe(true);
      expect(resolvedWhenBlowBegan).toEqual([FULL_SHAPE.total]);
      expect(clock - began).toBeGreaterThanOrEqual(TARGET_RUN_MS);
    }
  });
});

describe("the warm-up", () => {
  it("shows the moment, asks for two parries, then lies once, and touches nothing else", () => {
    const onStagger = vi.fn();
    const onRoundEnd = vi.fn();
    let course = newCourse();
    const seen: string[] = [];
    const results: StrikeResult[] = [];
    const r = rig({
      spar: { next: (i) => sparStrike(course, i), demos: SPAR_DEMOS },
      onStagger,
      onRoundEnd,
      onResult: (i, res) => {
        seen.push(course.lesson);
        results[i] = res;
        course = sparStep(course, res.score);
      },
    });
    let due = SPAR_DEMOS;
    while (!r.done && clock < 200_000) {
      const live = r.starts.at(-1);
      if (live && live.index === due) {
        const impact = live.at + impactOffsetMs(sparStrike(course, due)!);
        if (clock >= impact) {
          r.engine.tap(impact);
          due += 1;
        }
      }
      step();
    }
    expect(r.done).toBe(true);
    expect(seen).toEqual(["watch", ...Array<string>(SPAR_GOAL).fill("parry"), "lie", "hang"]);
    expect(results.every((x) => x.score === 100)).toBe(true);
    expect(onStagger).not.toHaveBeenCalled();
    expect(onRoundEnd).not.toHaveBeenCalled();
  });

  it("never traps anyone: it ends however badly it goes", () => {
    let course = newCourse();
    let n = 0;
    while (!course.over && n < 50) {
      course = sparStep(course, 0);
      n += 1;
    }
    expect(course.over).toBe(true);
    expect(n).toBeLessThan(14);
  });
});

describe("the end of the fight", () => {
  const last = FULL_SHAPE.total - 1;
  const markOf = (r: Rig) => Number(/mark in (-?\d+) ms/.exec(r.engine.debug().phase)?.[1] ?? Number.NaN);
  it("a Deathblow that lands fells the guardian, and only then does the fight close", () => {
    const deathblow = vi.fn();
    const audio = new Proxy({}, { get: (_t, k) => (k === "deathblow" ? deathblow : () => {}) }) as never;
    const r = rig({ startIndex: FULL_SHAPE.total, stagger: { value: 100, brokeAt: last }, audio });
    until(() => markOf(r) <= 0);
    r.engine.tap(clock + markOf(r));
    const at = clock;
    expect(deathblow).toHaveBeenCalledWith(true, true);
    until(() => r.done);
    expect(clock - at).toBeGreaterThan(3000);
    expect(clock - at).toBeLessThan(3600);
  });
  it("a guardian that kept its feet gets no Deathblow", () => {
    const starts = vi.fn();
    const r = rig({ startIndex: last, stagger: { value: 20, brokeAt: null }, onDeathblowStart: starts });
    until(() => r.done);
    expect(starts).not.toHaveBeenCalled();
    expect(r.blow).toBeNull();
  });
});

describe("the Deathblow's one slip", () => {
  const owed = { stagger: { value: 100, brokeAt: 5 }, startIndex: 6 } as const;
  const markIn = (r: Rig) => {
    const m = /mark in (-?\d+) ms/.exec(r.engine.debug().phase);
    return m ? Number(m[1]) : null;
  };

  it("does not come back by holding the fight", () => {
    const slips = vi.fn();
    const r = rig({ ...owed, onDeathblowSlip: slips });
    until(() => slips.mock.calls.length === 1);
    r.engine.pause();
    r.engine.resume();
    until(() => markIn(r) !== null);
    until(() => r.blow !== null);
    expect(r.blow).toMatchObject({ landed: false, slipped: true });
    expect(slips).toHaveBeenCalledTimes(1);
  });

  it("a last mark that has gone by is a miss, held or not", () => {
    const r = rig({ ...owed, slipSpent: true });
    until(() => (markIn(r) ?? 1) < -100);
    r.engine.pause();
    expect(r.blow).toMatchObject({ landed: false });
  });

  it("holding before any mark costs nothing", () => {
    const r = rig(owed);
    until(() => (markIn(r) ?? 9999) < 700);
    r.engine.pause();
    r.engine.resume();
    until(() => (markIn(r) ?? 9999) < 700);
    const at = clock + markIn(r)!;
    until(() => clock >= at);
    r.engine.tap(at);
    expect(r.blow).toEqual({ offset: 0, landed: true });
  });
});
