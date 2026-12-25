import { MISS_WINDOW_MS } from "./config";
import type { StrikeResult } from "./scoring";
import { isRoundEnd, type RunShape } from "./shape";

/**
 * Stagger (posture, as in Sekiro). Good deflects fill the guardian's stagger
 * meter; misses and the breath it catches between rounds drain it. End the fight
 * with the meter past the mark (STAGGER_MARK) and the guardian staggers: one
 * Deathblow, a single fixed-rhythm tap (with one slip forgiven), the same for
 * everyone. It never changes the run score; it is the run's climax and its own
 * mark on the share. (In the first fights the meter broke the moment it filled,
 * which for most players was halfway: see shape.ts.)
 *
 * Pure: the meter is a function of the results, so a resumed run rebuilds it
 * exactly, and the engine and the UI can never disagree.
 */

export const STAGGER_MAX = 100;
/** Meter change per strike, by tier (same cut-offs as the fight feedback). */
export const STAGGER_GAIN = { true: 12, clean: 8, glancing: 4, grazed: 0, miss: -12 } as const;
/** Drained after every round's last strike: the guardian catches its breath. */
export const STAGGER_ROUND_RECOVERY = 8;

/** Where the meter must stand after the last strike of a fight with a finale. */
export const STAGGER_MARK = 60;
export const FINALE_GAIN = { true: 12, clean: 8, glancing: 3, grazed: -3, miss: -12 } as const;
/** The last round weighs half as much again, so a perfect one staggers it from nothing. */
export const LAST_ROUND_GAIN = { true: 18, clean: 12, glancing: 5, grazed: -4, miss: -18 } as const;
/**
 * In a fight with a finale the breath takes half of whatever the meter holds,
 * so it follows the last few rounds: nothing banked early wins the fight, and a
 * bad start can still be fought back.
 */
export const FINALE_RECOVERY = 1 / 2;

/**
 * Deathblow rhythm. DEATHBLOW_BEATS heartbeat pulses, DEATHBLOW_BEAT_MS apart;
 * the last one is the mark. Taps in the first DEATHBLOW_DEAF_MS are ignored
 * (a late tap meant for the strike before must not spend the Deathblow).
 *
 * One slip is forgiven (DEATHBLOW_SLIPS): a first tap outside the window, or no
 * tap by mark + DEATHBLOW_WINDOW_MS, schedules a retry mark one beat later with
 * one extra heartbeat. The second attempt gets the same window and decides.
 */
export const DEATHBLOW_BEATS = 3;
export const DEATHBLOW_BEAT_MS = 500;
export const DEATHBLOW_LEAD_MS = DEATHBLOW_BEATS * DEATHBLOW_BEAT_MS;
export const DEATHBLOW_WINDOW_MS = 90;
export const DEATHBLOW_DEAF_MS = 450;
/** No tap by mark + this: the guardian recovers. */
export const DEATHBLOW_LATE_MS = MISS_WINDOW_MS;
/** Slips forgiven per Deathblow: the first miss is a retry, the second fails. The engine plays exactly one retry. */
export const DEATHBLOW_SLIPS = 1;
/**
 * After a slip, taps this soon after the first mark are stragglers meant for it
 * and are ignored, so they cannot spend the retry. Measured from the first mark.
 */
export const DEATHBLOW_RETRY_DEAF_MS = DEATHBLOW_LATE_MS;

export interface DeathblowResult {
  /** tap - mark in ms (negative = early) of the deciding tap, or null for no tap. */
  offset: number | null;
  landed: boolean;
  /** Landed or failed after using the one slip. Absent in older saved runs. */
  slipped?: boolean;
}

/** What strike `index` does to the meter. */
export function staggerGain(score: number, shape: RunShape, index = 0): number {
  const last = index >= shape.total - shape.perRound;
  const gain = !shape.finale ? STAGGER_GAIN : last ? LAST_ROUND_GAIN : FINALE_GAIN;
  if (score >= 95) return gain.true;
  if (score >= 75) return gain.clean;
  if (score >= 40) return gain.glancing;
  if (score > 0) return gain.grazed;
  return gain.miss;
}

export interface StaggerState {
  value: number;
  /** Index of the strike whose result staggered it, or null. */
  brokeAt: number | null;
}

export const emptyStagger = (): StaggerState => ({ value: 0, brokeAt: null });

/** Fold strike `index` (with `score`) into the meter. Once broken it stays full. */
export function staggerStep(s: StaggerState, index: number, score: number, shape: RunShape): StaggerState {
  if (s.brokeAt !== null) return s;
  let value = Math.max(0, Math.min(STAGGER_MAX, s.value + staggerGain(score, shape, index)));
  if (shape.finale) {
    if (index >= shape.total - 1) {
      return value >= STAGGER_MARK ? { value: STAGGER_MAX, brokeAt: index } : { value, brokeAt: null };
    }
    if (isRoundEnd(index, shape)) value = Math.round(value * (1 - FINALE_RECOVERY));
    return { value, brokeAt: null };
  }
  if (value >= STAGGER_MAX) return { value: STAGGER_MAX, brokeAt: index };
  if (isRoundEnd(index, shape)) value = Math.max(0, value - STAGGER_ROUND_RECOVERY);
  return { value, brokeAt: null };
}

/** The meter after every result so far. */
export function staggerTrack(results: readonly StrikeResult[], shape: RunShape): StaggerState {
  let s = emptyStagger();
  results.forEach((r, i) => {
    s = staggerStep(s, i, r.score, shape);
  });
  return s;
}

/** Highest the meter reached in a run (100 if it broke). */
export function staggerPeak(results: readonly StrikeResult[], shape: RunShape): number {
  let s = emptyStagger();
  let peak = 0;
  results.forEach((r, i) => {
    const before = s.value;
    s = staggerStep(s, i, r.score, shape);
    // The peak is before the round's recovery is taken off.
    peak = Math.max(peak, s.value, Math.min(STAGGER_MAX, before + Math.max(0, staggerGain(r.score, shape, i))));
  });
  return peak;
}

/** `slipped`: this tap was the retry, after the first attempt missed. */
export function judgeDeathblow(offset: number | null, slipped = false): DeathblowResult {
  const tail = slipped ? { slipped: true } : {};
  if (offset === null || !Number.isFinite(offset)) return { offset: null, landed: false, ...tail };
  const rounded = Math.round(offset * 10) / 10;
  return { offset: rounded, landed: Math.abs(offset) <= DEATHBLOW_WINDOW_MS, ...tail };
}

/** The retry mark: exactly one beat after the mark that was missed. */
export function deathblowRetryMark(mark: number): number {
  return mark + DEATHBLOW_BEAT_MS;
}

/** The Deathblow is owed: the meter broke and it has not been played yet. */
export function deathblowPending(
  results: readonly StrikeResult[],
  deathblow: DeathblowResult | null | undefined,
  shape: RunShape,
): boolean {
  return !deathblow && staggerTrack(results, shape).brokeAt !== null;
}

/** A daily run is over when every strike resolved and no Deathblow is owed. */
export function runFinished(
  results: readonly StrikeResult[],
  deathblow: DeathblowResult | null | undefined,
  shape: RunShape,
): boolean {
  return results.length >= shape.total && !deathblowPending(results, deathblow, shape);
}
