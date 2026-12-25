import { dayNumber } from "./daily";
import { seededRng } from "./prng";
import { hasNewRules, NEW_RULES_FROM } from "./rules";

/**
 * Fair dice repeat themselves: rolled freshly each date, the first week of 2027
 * would have had the same omen on five nights. So from the new rules on, what
 * makes a night is dealt from shuffled decks instead. Everything in a deck turns
 * up before it is shuffled again, and never the same card twice running.
 */
const NIGHT = /^(?:deflect|practice):(\d{4}-\d{2}-\d{2})(?=:|$)/;

/** Nights since the new rules began, or null before them. Practice is fought on its own night. */
export function nightOf(seed: string): number | null {
  const m = NIGHT.exec(seed);
  return m && hasNewRules(seed) ? dayNumber(m[1]) - dayNumber(NEW_RULES_FROM) : null;
}

function shuffled<T>(cards: readonly T[], rng: () => number): T[] {
  const out = [...cards];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Every deck so far, in order, for each kind of card. Filled as far as anyone has asked. */
const dealtSoFar = new Map<string, unknown[]>();

/**
 * Card number `i` of an endless run of shuffled decks. Cards `apart` places from
 * each other are never alike, across the seams too: 1 is the night before, 7 the
 * same weekday last week. Each deck is the first of many shuffles that fits.
 */
export function dealt<T>(name: string, i: number, cards: readonly T[], apart: readonly number[] = [1]): T {
  const key = `${name}|${cards.join()}|${apart.join()}`;
  const run = (dealtSoFar.get(key) ?? []) as T[];
  dealtSoFar.set(key, run);
  while (run.length <= i) {
    const at = run.length;
    const rng = seededRng(`almanac|${name}|${at / cards.length}`);
    let best: T[] = [];
    let fewest = Infinity;
    for (let tries = 0; tries < 400 && fewest > 0; tries++) {
      const deck = shuffled(cards, rng);
      const all = (k: number) => (k < at ? run[k] : deck[k - at]);
      const clashes = deck.reduce((n, c, k) => n + apart.filter((d) => at + k - d >= 0 && all(at + k - d) === c).length, 0);
      if (clashes < fewest) [best, fewest] = [deck, clashes];
    }
    run.push(...best);
  }
  return run[i];
}

const hands = new Map<string, unknown[][]>();

/**
 * The cards that go with this week's favourite (card `week` of the deck called
 * `name`). What was on the table last week, favourite included, comes last, so
 * two weeks running share as little as the deck allows.
 */
export function handOf<T>(name: string, week: number, cards: readonly T[], size: number): T[] {
  const key = `${name}|${cards.join()}|${size}`;
  const run = (hands.get(key) ?? []) as T[][];
  hands.set(key, run);
  while (run.length <= week) {
    const w = run.length;
    const favourite = dealt(name, w, cards);
    const before = w > 0 ? [...run[w - 1], dealt(name, w - 1, cards)] : [];
    const order = shuffled(cards.filter((c) => c !== favourite), seededRng(`almanac|${name}|hand|${w}`));
    run.push([...order.filter((c) => !before.includes(c)), ...order.filter((c) => before.includes(c))].slice(0, size));
  }
  return [...run[week]];
}
