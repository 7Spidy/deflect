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

/** One deck in order: no neighbours alike, and its last card fixed by its number alone. */
function deck<T>(name: string, n: number, cards: readonly T[]): T[] {
  const rng = seededRng(`almanac|${name}|${n}`);
  let out = shuffled(cards, rng);
  for (let tries = 0; tries < 50 && out.some((c, i) => i > 0 && c === out[i - 1]); tries++) out = shuffled(cards, rng);
  return out;
}

/** Card number `i` of an endless run of shuffled decks. */
export function dealt<T>(name: string, i: number, cards: readonly T[]): T {
  const size = cards.length;
  const n = Math.floor(i / size);
  const now = deck(name, n, cards);
  // The seam: if this deck opens as the last one closed, move that card one back or more.
  if (n > 0 && size > 2 && now[0] === deck(name, n - 1, cards)[size - 1]) {
    const k = now.findIndex((c, j) => j > 0 && j < size - 1 && c !== now[0] && now[j + 1] !== now[0] && (j < 2 || now[j - 1] !== now[0]));
    if (k > 0) [now[0], now[k]] = [now[k], now[0]];
  }
  return now[i - n * size];
}
