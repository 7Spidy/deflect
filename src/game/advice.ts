import type { Boss } from "./bosses";
import { roundOf, STRIKES_PER_ROUND } from "./config";
import { generateEncounter } from "./generator";
import { MOVES, planDay } from "./moves";
import { biasOf, runScore, type StrikeResult } from "./scoring";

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

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

export function readRun(results: readonly StrikeResult[], seed: string, boss: Boss): Reading | null {
  if (results.length === 0) return null;
  const day = planDay(seed, boss);
  const strikes = generateEncounter(seed, boss, [], day);
  const lost = (list: readonly StrikeResult[]) => list.reduce((s, r) => s + 100 - r.score, 0);

  const lied: StrikeResult[] = [];
  const hung: StrikeResult[] = [];
  const silent: StrikeResult[] = [];
  const rest: StrikeResult[] = [];
  results.forEach((r, i) => {
    const s = strikes[i];
    if (r.offset === null) silent.push(r);
    else if (s?.feint && r.offset < -s.swingMs) lied.push(r);
    else if (s?.stall && r.offset < -60) hung.push(r);
    else rest.push(r);
  });

  const rounds: RoundLine[] = [];
  for (let i = 0; i < results.length; i += STRIKES_PER_ROUND) {
    const r = roundOf(i);
    rounds.push({
      round: r + 1,
      move: MOVES[day.moves[r]].name,
      avg: runScore(results.slice(i, i + STRIKES_PER_ROUND)),
    });
  }
  const best = rounds.reduce((a, b) => (b.avg > a.avg ? b : a));
  const worst = rounds.reduce((a, b) => (b.avg < a.avg ? b : a));

  const bias = biasOf(rest);
  const lean = Math.round(Math.abs(bias.meanSigned));
  // What a steady lean cost: the points its size takes off every tap it shifted.
  const leanCost = lean >= 15 ? bias.count * lean * 0.35 : 0;
  const options: Array<[cost: number, line: string]> = [
    [lost(silent), `${silent.length} ${silent.length === 1 ? "blow" : "blows"} went unanswered. Any tap beats none.`],
    [lost(lied), `False starts drew you ${times(lied.length)}. The edge flashes only when the blow is real.`],
    [
      lost(hung),
      `The hanging blade drew you early ${times(hung.length)}. ${
        day.hangMs === null ? "Wait until it moves again." : "It hangs for the same beat all night."
      }`,
    ],
    [
      leanCost,
      bias.meanSigned < 0
        ? `You tap ${lean} ms early on average. Let the steel touch first.`
        : `You tap ${lean} ms late on average. Go a touch sooner.`,
    ],
  ];
  const [cost, line] = options.reduce((a, b) => (b[0] > a[0] ? b : a));
  const score = runScore(results);
  let advice = line;
  if (score >= 95) advice = "Nothing to correct. Do it again tomorrow.";
  else if (cost < 60) {
    const move = Object.values(MOVES).find((m) => m.name === worst.move);
    advice = `${worst.move} cost you most: ${move?.hint ?? "watch its rhythm"}.`;
  }
  return { advice, best, worst };
}
