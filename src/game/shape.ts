import { ROUNDS_PER_RUN } from "./config";
import { hasNewRules } from "./rules";

/**
 * How a fight is laid out. The first fights had three strikes a round, a fixed
 * cycle between them and a Deathblow the moment the meter filled. From
 * NEW_RULES_FROM a round has four, the next blow comes on the heels of the last
 * (so a Flurry really is one), and the Deathblow is the last thing that happens.
 */
export interface RunShape {
  perRound: number;
  /** Strikes in the whole fight. */
  total: number;
  /** Recovery after an impact before the next strike begins. */
  gapMs: number;
  /** Strike start to next strike start, floor. 0 for none. */
  cycleMs: number;
  /** Extra beat after a round's last strike. With gapMs, never under 2.7 s: the guardian's beat needs it. */
  breakMs: number;
  /** The meter is weighed once, after the last strike, instead of breaking when full. */
  finale: boolean;
}

export const FIRST_SHAPE: RunShape = {
  perRound: 3,
  total: 3 * ROUNDS_PER_RUN,
  gapMs: 1500,
  cycleMs: 3600,
  breakMs: 1200,
  finale: false,
};

export const FULL_SHAPE: RunShape = {
  perRound: 4,
  total: 4 * ROUNDS_PER_RUN,
  gapMs: 1100,
  cycleMs: 0,
  breakMs: 1600,
  finale: true,
};

export const shapeFor = (seed: string): RunShape => (hasNewRules(seed) ? FULL_SHAPE : FIRST_SHAPE);

/** 0-based round of strike `i`. */
export const roundOf = (i: number, shape: RunShape): number => Math.floor(i / shape.perRound);
export const isRoundEnd = (i: number, shape: RunShape): boolean => (i + 1) % shape.perRound === 0;
