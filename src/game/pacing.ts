import type { Boss } from "./bosses";
import { INTRO_MS, isPhaseShift, OUTRO_MS, PHASE_SHIFT_MS, ROUNDS_PER_RUN, TARGET_RUN_MS } from "./config";
import { generateEncounter, impactOffsetMs } from "./generator";
import { isRoundEnd, roundOf, shapeFor, type RunShape } from "./shape";

/** Extra wait after strike i before the next one: round break, phase shift. */
export function breakAfter(i: number, shape: RunShape): number {
  if (!isRoundEnd(i, shape) || i >= shape.total - 1) return 0;
  return shape.breakMs + (isPhaseShift(roundOf(i, shape) + 1) ? PHASE_SHIFT_MS : 0);
}

/**
 * When the strike after `i` begins, given when `i` began and when it resolved.
 * The engine and the sums below both use this, so they cannot drift apart.
 * `pad` is the night's extra breath between rounds (see roundPad).
 */
export function nextStrikeAt(i: number, shape: RunShape, began: number, resolved: number, pad: number): number {
  const wait = breakAfter(i, shape);
  return Math.max(resolved + shape.gapMs, began + shape.cycleMs) + wait + (wait > 0 ? pad : 0);
}

/**
 * Wall-clock length of a run in which every tap lands exactly on impact (and
 * no Deathblow follows). Real runs are never shorter: a late tap or a miss
 * resolves after impact, which only lengthens the gap.
 */
function runMs(seed: string, boss: Boss, pad: number): number {
  const shape = shapeFor(seed);
  let t = INTRO_MS;
  generateEncounter(seed, boss).forEach((s, i) => {
    const hit = t + impactOffsetMs(s);
    t = i === shape.total - 1 ? hit + OUTRO_MS : nextStrikeAt(i, shape, t, hit, pad);
  });
  return t;
}

/**
 * A fight never lasts less than TARGET_RUN_MS. On a night of quick moves the
 * missing seconds are shared out between the rounds, never inside one.
 */
export function roundPad(seed: string, boss: Boss): number {
  return Math.max(0, Math.ceil((TARGET_RUN_MS - runMs(seed, boss, 0)) / (ROUNDS_PER_RUN - 1)));
}

export const simulateRunMs = (seed: string, boss: Boss): number => runMs(seed, boss, roundPad(seed, boss));
