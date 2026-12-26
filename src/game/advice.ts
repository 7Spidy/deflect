import type { Boss } from "./bosses";
import { deathblowBeat } from "./copy";
import { MISS_WINDOW_MS, PERFECT_WINDOW_MS, RAISE_MS } from "./config";
import { generateEncounter, impactOffsetMs, type Strike } from "./generator";
import { MOVES, moveFor, planDay } from "./moves";
import { runScore, type StrikeResult } from "./scoring";
import { roundOf, shapeFor } from "./shape";
import type { DeathblowResult } from "./stagger";

/**
 * The one thing that would have helped most, in a sentence. Each habit is
 * priced by the points it cost; the dearest one is named.
 */
export interface RoundLine {
  /** 1-based. */
  round: number;
  move: string;
  avg: number;
}

export interface Reading {
  advice: string;
  best: RoundLine;
  worst: RoundLine;
}

/** Taps this soon after a false start began (reaction time included) were drawn by it. */
const DRAWN_MS: readonly [number, number] = [90, 560];

export type Lie = "feint" | "stall" | null;

/** What drew this tap, if it was a lie. */
export function drawnBy(s: Strike | undefined, offset: number): Lie {
  if (!s) return null;
  const at = impactOffsetMs(s) + offset - RAISE_MS;
  if (s.feint && at >= s.feint.atMs + DRAWN_MS[0] && at <= s.feint.atMs + DRAWN_MS[1] && at < s.holdMs) return "feint";
  if (s.stall && offset < -60 && at >= s.holdMs + 90) return "stall";
  return null;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const v = [...values].sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
}

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

/** Nothing big to fix: the round that slipped and which way, or how wide the taps fell. */
function smallThings(results: readonly StrikeResult[], worst: RoundLine, perRound: number): string {
  const from = (worst.round - 1) * perRound;
  const there = results.slice(from, from + perRound).flatMap((r) => (r.offset === null ? [] : [r.offset]));
  const mid = Math.round(there.reduce((s, o) => s + o, 0) / Math.max(1, there.length));
  const oneWay = there.length >= 3 && there.filter((o) => Math.sign(o) === Math.sign(mid)).length >= perRound - 1;
  if (oneWay && Math.abs(mid) >= 25) {
    const hint = Object.values(MOVES).find((m) => m.name === worst.move);
    return `${worst.move} caught you ${Math.abs(mid)} ms ${mid < 0 ? "early" : "late"}: ${hint ? moveFor(hint.id, perRound).hint : "watch its rhythm"}.`;
  }
  const taps = results.flatMap((r) => (r.offset === null ? [] : [Math.abs(r.offset)]));
  const wide = Math.round(taps.reduce((s, o) => s + o, 0) / Math.max(1, taps.length));
  return `Your taps fall about ${wide} ms to either side. Watch the gold line, not the sword.`;
}

export function readRun(
  results: readonly StrikeResult[],
  seed: string,
  boss: Boss,
  /** Which timing each strike was finally fought on (see generateEncounter). */
  attempts: readonly number[] = [],
  deathblow: DeathblowResult | null = null,
): Reading | null {
  if (results.length === 0) return null;
  const shape = shapeFor(seed);
  const { perRound } = shape;
  const day = planDay(seed, boss);
  const strikes = generateEncounter(seed, boss, attempts, day);
  const lost = (list: readonly StrikeResult[]) => list.reduce((s, r) => s + 100 - r.score, 0);

  const lied: StrikeResult[] = [];
  const hung: StrikeResult[] = [];
  const silent: StrikeResult[] = [];
  const rest: StrikeResult[] = [];
  // Someone early on everything is early, not fooled: the median says which.
  const lean = median(results.flatMap((r) => (r.offset === null ? [] : [r.offset])));
  const habit = lean <= -150;
  results.forEach((r, i) => {
    const by = r.offset === null || habit ? null : drawnBy(strikes[i], r.offset);
    if (r.offset === null) silent.push(r);
    else if (by === "feint") lied.push(r);
    else if (by === "stall") hung.push(r);
    else rest.push(r);
  });

  const rounds: RoundLine[] = [];
  for (let i = 0; i < results.length; i += perRound) {
    const r = roundOf(i, shape);
    rounds.push({
      round: r + 1,
      move: moveFor(day.moves[r], perRound).name,
      avg: runScore(results.slice(i, i + perRound)),
    });
  }
  const best = rounds.reduce((a, b) => (b.avg > a.avg ? b : a));
  const worst = rounds.reduce((a, b) => (b.avg < a.avg ? b : a));

  const ms = Math.round(Math.abs(lean));
  // What the lean cost: the points its size takes off every tap it shifted.
  // Taps that scatter to both sides have no lean, whatever the middle one says.
  const taps = results.filter((r) => r.offset !== null);
  const sameSide = taps.filter((r) => Math.sign(r.offset ?? 0) === Math.sign(lean)).length;
  const leans = ms >= 15 && sameSide >= taps.length * 0.7;
  // The first few ms are free, so a small lean on a good run is not a fault.
  const perMs = 100 / (MISS_WINDOW_MS - PERFECT_WINDOW_MS);
  const leanCost = leans ? Math.min(lost(rest), rest.length * Math.max(0, ms - PERFECT_WINDOW_MS) * perMs) : 0;
  const options: Array<[cost: number, line: string]> = [
    [lost(silent), `${silent.length} ${silent.length === 1 ? "blow" : "blows"} went unanswered. Tap even when unsure: a near miss still scores.`],
    [lost(lied), `False starts drew you ${times(lied.length)}. The edge flashes only when the blow is real.`],
    [
      lost(hung),
      `The hanging blade drew you early ${times(hung.length)}. ${
        day.hangMs === null ? "Wait until it moves again." : "It hangs for the same beat all night."
      }`,
    ],
    [
      leanCost,
      lean < 0
        ? `You tend to tap ${ms} ms early. Let the steel touch first.`
        : `You tend to tap ${ms} ms late. Go a touch sooner.`,
    ],
  ];
  const [cost, line] = options.reduce((a, b) => (b[0] > a[0] ? b : a));
  const score = runScore(results);
  let advice = line;
  const missed = deathblow && !deathblow.landed;
  if (missed && (score >= 95 || cost < 60)) {
    const { offset } = deathblow;
    advice =
      offset === null
        ? `The Deathblow never came. Strike on the ${deathblowBeat()}.`
        : `Only the Deathblow got away, ${Math.round(Math.abs(offset))} ms ${offset < 0 ? "early" : "late"}. Strike on the ${deathblowBeat()}.`;
  } else if (score >= 95) advice = "Nothing to correct. Do it again tomorrow.";
  else if (cost < 60) advice = smallThings(results, worst, perRound);
  return { advice, best, worst };
}
