import type { Strike } from "./generator";

/**
 * The warm-up a first-time player gets instead of a page of rules: the first
 * blow answers itself so they see the moment, then slow ones until two land.
 * Nothing here is saved or scored.
 */
const slow = (index: number, holdMs: number, swingMs: number): Strike => ({
  index,
  attempt: 0,
  holdMs,
  swingMs,
  feint: null,
  stall: null,
});

/** [hold, swing] of each warm-up blow. Slow at first, near fight speed by the end. */
const SHAPE: ReadonlyArray<readonly [number, number]> = [
  [900, 700],
  [700, 640],
  [900, 600],
  [600, 560],
  [800, 520],
  [700, 480],
  [900, 460],
  [600, 440],
  [800, 420],
];

export const SPAR_DEMOS = 1;
export const SPAR_STRIKES: readonly Strike[] = SHAPE.map(([h, s], i) => slow(i, h, s));
/** A blow counts as learned from Clean upward. */
export const SPAR_GOOD = 75;
export const SPAR_GOAL = 2;

/** What to say after a warm-up blow. */
export function sparNote(offset: number | null, score: number): string {
  if (offset === null) return "No tap. Touch anywhere as the blade lands.";
  if (score >= 95) return "Dead on.";
  if (score >= SPAR_GOOD) return "That holds.";
  return offset < 0 ? "Too soon. Let the blade reach the line." : "Too late. Go as it lands, not after.";
}
