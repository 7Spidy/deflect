import { seededRng } from "./prng";

/**
 * Rules that arrived after launch. A date that people may already have played
 * must never change under them, so new rules switch on by date: NEW_RULES_FROM.
 * Practice follows the date it is played on, so it always teaches today's fight.
 *
 * The longer fight with the Deathblow at its end is in shape.ts. Fair reads:
 *  - No swing is shorter than READ_SWING_MS. A blade that crosses the screen in
 *    170 ms is over before anyone can react to it, so hitting it was a guess.
 *  - After a stall lets go, at least STALL_TAIL_MS of travel is left: long enough
 *    that waiting for the blade to move again, as the warm-up teaches, is on time.
 *  - The hang is one length for the whole night (give or take HANG_JITTER_MS),
 *    so the first one teaches the rest. It still changes from day to day.
 */
export const NEW_RULES_FROM = "2027-01-01";
export const READ_SWING_MS = 260;
/** A floored range keeps at least this much spread, so the arm still varies. */
export const READ_SPREAD_MS = 40;
export const STALL_TAIL_MS = 230;
/** Of a stalled swing at least this much is seen before it hangs, so the hang reads as one. */
export const STALL_LEAD_FRACTION = 0.38;
export const HANG_RANGE_MS = [290, 390] as const;
export const HANG_JITTER_MS = 12;
/**
 * Under the Thin Veil even an honest guardian lies now and then, or the omen
 * itself would be the lie. Odds per round of a feint, and of a stall.
 */
export const HONEST_LIE_CHANCE = 0.22;

const DATED = /^(?:deflect|practice):(\d{4}-\d{2}-\d{2})(?=:|$)/;

/** True when this seed plays by the new rules. A practice seed with no date does. */
export function hasNewRules(seed: string): boolean {
  const m = DATED.exec(seed);
  if (m) return m[1] >= NEW_RULES_FROM;
  return seed.startsWith("practice:");
}

/** Tonight's hang, or null under the original rules (a fresh length per stall). */
export function hangFor(seed: string, bossId: string): number | null {
  if (!hasNewRules(seed)) return null;
  const roll = seededRng(`${seed}|${bossId}|hang`)();
  return Math.round(HANG_RANGE_MS[0] + (HANG_RANGE_MS[1] - HANG_RANGE_MS[0]) * roll);
}

/** A swing range lifted to the readable floor. */
export function readableSwing(lo: number, hi: number): [number, number] {
  const a = Math.max(lo, READ_SWING_MS);
  return [a, Math.max(hi, a + READ_SPREAD_MS)];
}
