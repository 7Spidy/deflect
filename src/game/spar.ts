import { FEINT_DURATION_MS } from "./config";
import type { Strike } from "./generator";
import { STALL_TAIL_MS } from "./rules";

/**
 * The warm-up a first-time player gets instead of a page of rules: the first
 * blow answers itself so they see the moment, then slow ones until two land, then
 * one that lies first and one that hangs, then a Deathblow, which is how every fight should end.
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

/** [hold, swing] of each honest blow. Slow at first, near fight speed by the end. */
const SHAPE: ReadonlyArray<readonly [number, number]> = [
  [900, 700],
  [700, 640],
  [900, 600],
  [600, 560],
  [800, 520],
  [700, 480],
  [900, 460],
  [600, 440],
];

export const SPAR_DEMOS = 1;
/** A blow counts as learned from Clean upward. */
export const SPAR_GOOD = 75;
export const SPAR_GOAL = 2;
/** Tries at the blow that lies, and at the one that hangs, before the lesson moves on. */
export const SPAR_LIE_TRIES = 2;

/** The lie is learned by a parry that at least glances. Tapping at the flash does not. */
export const SPAR_LIE_GOOD = 40;

export type Lesson = "watch" | "parry" | "lie" | "hang";

export interface Course {
  lesson: Lesson;
  /** Honest blows parried so far. */
  held: number;
  /** Blows seen in the current lesson. */
  seen: number;
  over: boolean;
}

export const newCourse = (): Course => ({ lesson: "watch", held: 0, seen: 0, over: false });

/** How long the lesson's blade hangs, when the night has no length of its own. */
export const SPAR_HANG_MS = 340;

/** The next blow of the lesson, or null when there is nothing left to teach. */
export function sparStrike(c: Course, index: number, hangMs = SPAR_HANG_MS): Strike | null {
  if (c.over) return null;
  if (c.lesson === "hang") return { ...slow(index, 700, 300 + STALL_TAIL_MS), stall: { atMs: 300, durMs: hangMs } };
  if (c.lesson !== "lie") return slow(index, ...SHAPE[Math.min(SHAPE.length - 1, index)]);
  return { ...slow(index, 1150, 480), feint: { atMs: 320, durMs: FEINT_DURATION_MS } };
}

/** Fold a warm-up result in. Pure, so the order of the lessons can be tested. */
export function sparStep(c: Course, score: number): Course {
  if (c.lesson === "watch") return { ...c, lesson: "parry", seen: 0 };
  const seen = c.seen + 1;
  if (c.lesson === "parry") {
    const held = c.held + (score >= SPAR_GOOD ? 1 : 0);
    if (held >= SPAR_GOAL || seen >= SHAPE.length - 1) return { lesson: "lie", held, seen: 0, over: false };
    return { ...c, held, seen };
  }
  const passed = score >= SPAR_LIE_GOOD || seen >= SPAR_LIE_TRIES;
  if (c.lesson === "lie") return passed ? { ...c, lesson: "hang", seen: 0 } : { ...c, seen };
  return { ...c, seen, over: passed };
}

/** What to say after a warm-up blow. */
export function sparNote(offset: number | null, score: number, lesson: Lesson = "parry"): string {
  if (lesson === "lie" && offset !== null && offset < -400) return "That one was a lie. Wait for the flash.";
  if (lesson === "lie" && score >= SPAR_LIE_GOOD) return "You waited it out.";
  if (lesson === "lie" && offset !== null && offset < 0) return "The flash means it is coming. Tap when it lands.";
  if (lesson === "hang" && offset !== null && offset < -90) return "It was still hanging. Wait until it moves again.";
  if (lesson === "hang" && score >= SPAR_LIE_GOOD) return "You let it hang.";
  if (offset === null) return "No tap. Touch anywhere as the blade lands.";
  if (score >= 95) return "Dead on.";
  if (score >= SPAR_GOOD) return "That holds.";
  return offset < 0 ? "Too soon. Let the blade reach the line." : "Too late. Go as it lands, not after.";
}
