import { addDays, dailySeed, isValidDateString } from "./daily";
import type { StrikeResult } from "./scoring";
import { shapeFor } from "./shape";
import { runFinished, type DeathblowResult } from "./stagger";
import { emptyStats, type Stats } from "./stats";

const PREFIX = "deflect:v1:";
/**
 * Daily records are v2 (a run is ten rounds now, five strikes before). Stats stay on v1 so
 * streaks survive. Old v1 daily records are dropped by pruneDaily.
 */
const DAILY_PREFIX = "deflect:v2:daily:";
const LEGACY_DAILY_PREFIX = `${PREFIX}daily:`;
const STATS_KEY = `${PREFIX}stats`;
/** Named for the warm-up, so players from the page-of-rules days see it once. */
const HOWTO_KEY = `${PREFIX}seenWarmUp`;
const FULL_FIGHT_KEY = `${PREFIX}seenFullFight`;
const MUTED_KEY = `${PREFIX}muted`;

export interface DailyRecord {
  date: string;
  results: StrikeResult[];
  /** Void counter per strike, feeds the re-derived timing. */
  attempts: number[];
  /** Strike that had begun but not resolved when we last saved. */
  inProgress: number | null;
  /** The Deathblow, once played (absent in records from before stagger existed). */
  deathblow?: DeathblowResult | null;
  /** The Deathblow's one slip is gone, though the Deathblow is still owed. */
  slipSpent?: boolean;
  /** Blows taken back by pausing (see FREE_VOIDS). */
  stepsBack?: number;
  /** Every strike resolved and no Deathblow is owed (see stagger.ts runFinished). */
  done: boolean;
}

function read<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the game still plays, it just will not persist.
  }
}

export function emptyDaily(date: string): DailyRecord {
  return {
    date,
    results: [],
    attempts: new Array<number>(shapeFor(dailySeed(date)).total).fill(0),
    inProgress: null,
    deathblow: null,
    done: false,
  };
}

/**
 * Load today's record. A strike that was in flight when the page went away
 * counts as voided: its attempt counter is bumped so it replays with a new
 * timing instead of the one the player already saw.
 */
export function loadDaily(date: string): DailyRecord {
  const rec = read<DailyRecord>(DAILY_PREFIX + date);
  if (!rec || rec.date !== date || !Array.isArray(rec.results)) {
    return emptyDaily(date);
  }
  const shape = shapeFor(dailySeed(date));
  const attempts = emptyDaily(date).attempts.map((_, i) => rec.attempts?.[i] ?? 0);
  const results = rec.results.slice(0, shape.total);
  let inProgress = rec.inProgress ?? null;
  let stepsBack = rec.stepsBack ?? 0;
  if (inProgress !== null && inProgress >= results.length && inProgress < shape.total) {
    attempts[inProgress] += 1;
    // Leaving by reload is stepping out of a blow like any other.
    stepsBack += 1;
  }
  inProgress = null;
  const deathblow = rec.deathblow ?? null;
  const fixed: DailyRecord = {
    date,
    results,
    attempts,
    inProgress,
    deathblow,
    slipSpent: rec.slipSpent === true,
    stepsBack,
    // A record finished before stagger existed keeps its finished state.
    done: rec.done === true && results.length >= shape.total ? true : runFinished(results, deathblow, shape),
  };
  write(DAILY_PREFIX + date, fixed);
  return fixed;
}

/** A run on `date` has strikes in it and is not over. Reads only. */
export function isUnfinished(date: string): boolean {
  const rec = read<DailyRecord>(DAILY_PREFIX + date);
  return !!rec && Array.isArray(rec.results) && rec.results.length > 0 && rec.done !== true;
}

export function saveDaily(rec: DailyRecord): void {
  write(DAILY_PREFIX + rec.date, rec);
}

/**
 * Fights whose every blow was struck but whose Deathblow never came, on days now
 * gone: the phone died, or the tab was closed. The score was settled by the last
 * blow, so the day counts, with the Deathblow missed. Oldest first.
 */
export function settleOwed(today: string): DailyRecord[] {
  const settled: DailyRecord[] = [];
  try {
    const ls = window.localStorage;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (!k?.startsWith(DAILY_PREFIX)) continue;
      const date = k.slice(DAILY_PREFIX.length);
      if (!isValidDateString(date) || date >= today) continue;
      const rec = read<DailyRecord>(k);
      if (!rec || rec.done === true || !Array.isArray(rec.results)) continue;
      if (rec.results.length < shapeFor(dailySeed(date)).total) continue;
      settled.push({ ...rec, date, deathblow: { offset: null, landed: false }, inProgress: null, done: true });
    }
    settled.forEach(saveDaily);
  } catch {
    // storage blocked: nothing was saved, so nothing is owed
  }
  return settled.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Drop old records, and every legacy v1 one. The days either side of today stay:
 * a flight west must find yesterday's fight finished, not open again.
 */
export function pruneDaily(keepDate: string): void {
  try {
    const ls = window.localStorage;
    const kept = [-1, 0, 1].map((n) => DAILY_PREFIX + addDays(keepDate, n));
    const stale: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (!k) continue;
      if (k.startsWith(LEGACY_DAILY_PREFIX)) stale.push(k);
      else if (k.startsWith(DAILY_PREFIX) && !kept.includes(k)) stale.push(k);
    }
    stale.forEach((k) => ls.removeItem(k));
  } catch {
    // ignore
  }
}

export function loadStats(): Stats {
  return { ...emptyStats(), ...(read<Partial<Stats>>(STATS_KEY) ?? {}) };
}

export function saveStats(stats: Stats): void {
  write(STATS_KEY, stats);
}

export const hasSeenHowTo = () => read<boolean>(HOWTO_KEY) === true;
export const markHowToSeen = () => write(HOWTO_KEY, true);
/** Whether this player has been told that the fight grew (see shape.ts). */
export const hasSeenFullFight = () => read<boolean>(FULL_FIGHT_KEY) === true;
export const markFullFightSeen = () => write(FULL_FIGHT_KEY, true);
export const loadMuted = () => read<boolean>(MUTED_KEY) === true;
export const saveMuted = (muted: boolean) => write(MUTED_KEY, muted);

/** Debug only: forget a day's run so it can be replayed while tuning. */
export function clearDaily(date: string): void {
  try {
    window.localStorage.removeItem(DAILY_PREFIX + date);
  } catch {
    // ignore
  }
}
