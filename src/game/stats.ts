import { bossForDate, dayNumber } from "./daily";
import {
  GRADES,
  gradeFor,
  isCountedTap,
  runScore,
  type Grade,
  type StrikeResult,
} from "./scoring";

export interface Stats {
  played: number;
  currentStreak: number;
  bestStreak: number;
  /** Date (YYYY-MM-DD) of the last completed daily run. */
  lastCompleted: string | null;
  grades: Record<Grade, number>;
  /** Lifetime taps inside the scoring window, and their offset sums (ms). */
  tapCount: number;
  absOffsetSum: number;
  signedOffsetSum: number;
  /** Deathblows landed, lifetime. */
  deathblows: number;
  /** Best daily score, or null before the first one counted (older saves have none). */
  bestScore: number | null;
  /** The last run beat a best that was already on record. */
  freshBest: boolean;
  /** By guardian id: the last score against it, and the one before that. */
  foes: Record<string, { last: number; before: number | null }>;
}

export function emptyStats(): Stats {
  return {
    played: 0,
    currentStreak: 0,
    bestStreak: 0,
    lastCompleted: null,
    grades: Object.fromEntries(GRADES.map((g) => [g, 0])) as Record<Grade, number>,
    tapCount: 0,
    absOffsetSum: 0,
    signedOffsetSum: 0,
    deathblows: 0,
    bestScore: null,
    freshBest: false,
    foes: {},
  };
}

/**
 * Fold one completed daily run into the stats. Idempotent per date. The day
 * before the last one counted changes nothing either: a flight west lands on it
 * again, and it must neither count twice nor break the streak. Any further back
 * and the last date came from a clock that was set wrong, so start afresh.
 */
export function applyRun(
  stats: Stats,
  date: string,
  results: readonly StrikeResult[],
  deathblowLanded = false,
): Stats {
  const gap = stats.lastCompleted === null ? null : dayNumber(date) - dayNumber(stats.lastCompleted);
  if (gap === 0 || gap === -1) return stats;
  const currentStreak = gap === 1 ? stats.currentStreak + 1 : 1;
  const score = runScore(results);
  const grade = gradeFor(score);
  const foe = bossForDate(date).id;
  const taps = results.filter(isCountedTap);
  return {
    played: stats.played + 1,
    currentStreak,
    bestStreak: Math.max(stats.bestStreak, currentStreak),
    lastCompleted: date,
    grades: { ...stats.grades, [grade]: stats.grades[grade] + 1 },
    tapCount: stats.tapCount + taps.length,
    absOffsetSum: stats.absOffsetSum + taps.reduce((s, r) => s + Math.abs(r.offset), 0),
    signedOffsetSum: stats.signedOffsetSum + taps.reduce((s, r) => s + r.offset, 0),
    deathblows: (stats.deathblows ?? 0) + (deathblowLanded ? 1 : 0),
    bestScore: Math.max(stats.bestScore ?? 0, score),
    freshBest: stats.bestScore !== null && score > stats.bestScore,
    foes: { ...stats.foes, [foe]: { last: score, before: stats.foes?.[foe]?.last ?? null } },
  };
}

/** A streak is only alive if the last run was today or yesterday. */
export function liveStreak(stats: Stats, today: string): number {
  if (!stats.lastCompleted) return 0;
  const gap = dayNumber(today) - dayNumber(stats.lastCompleted);
  // -1 is a flight west: the last run was "tomorrow", and still counts.
  return gap >= -1 && gap <= 1 ? stats.currentStreak : 0;
}
