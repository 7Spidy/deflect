import { dayNumber } from "./daily";
import { seededRng } from "./prng";
import { hasNewRules, NEW_RULES_FROM } from "./rules";

/**
 * Fair dice repeat themselves: rolled freshly each date, the first week of 2027
 * would have had the same omen on five nights. So from the new rules on, what
 * makes a night is dealt from shuffled decks instead. Everything in a deck turns
 * up before it is shuffled again, and never the same card twice running.
 */
const DAILY = /^deflect:(\d{4}-\d{2}-\d{2})$/;

/** Nights since the new rules began, or null for practice and earlier dates. */
export function nightOf(seed: string): number | null {
  const m = DAILY.exec(seed);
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

/** The card that closes deck `n`: fixed by its number alone, so the next deck can look back. */
function closing<T>(name: string, n: number, cards: readonly T[]): number {
  return Math.floor(seededRng(`almanac|${name}|${n}|last`)() * cards.length);
}

/** Card number `i` of an endless run of shuffled decks. No neighbours alike, across the seams too. */
export function dealt<T>(name: string, i: number, cards: readonly T[]): T {
  const size = cards.length;
  const n = Math.floor(i / size);
  const before = n > 0 ? cards[closing(name, n - 1, cards)] : null;
  const last = closing(name, n, cards);
  const rest = cards.filter((_, k) => k !== last);
  const rng = seededRng(`almanac|${name}|${n}`);
  let deck: T[] = [];
  for (let tries = 0; tries < 200; tries++) {
    deck = [...shuffled(rest, rng), cards[last]];
    if (deck[0] !== before && deck.every((c, k) => k === 0 || c !== deck[k - 1])) break;
  }
  return deck[i - n * size];
}
