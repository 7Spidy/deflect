import { GAME_NAME, ROUNDS_PER_RUN } from "./config";
import type { RunShape } from "./shape";
import { DEATHBLOW_BEATS } from "./stagger";

/**
 * Player-facing copy that quotes the run structure. Everything derives from
 * config and the day's shape, so changing either updates every screen.
 */

const WORDS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen", "twenty",
] as const;

export const numberWord = (n: number): string => WORDS[n] ?? String(n);
export const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const rounds = () => plural(ROUNDS_PER_RUN, "round", "rounds");

const ORDINALS = ["zeroth", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"] as const;

/** The beat the Deathblow is struck on, e.g. "third heartbeat". */
export const deathblowBeat = (): string => `${ORDINALS[DEATHBLOW_BEATS] ?? `${DEATHBLOW_BEATS}th`} heartbeat`;

/** Title screen tagline. */
export const tagline = (): string =>
  `A daily parry. ${capitalize(numberWord(ROUNDS_PER_RUN))} ${rounds()}. One tap per strike.`;

/** What the warm-up leaves unsaid, in three lines. */
export const rulesInBrief = (shape: RunShape): string[] => [
  `${capitalize(numberWord(ROUNDS_PER_RUN))} ${rounds()}, ${numberWord(shape.perRound)} ${plural(shape.perRound, "strike", "strikes")} each. One tap per strike.`,
  "Some blows lie. The edge flashes only when one is real.",
  shape.finale
    ? `Parries fill its stagger bar. End past the mark and the Deathblow is yours.`
    : `Parry well and it staggers. Then strike on the ${deathblowBeat()}.`,
];

/** For players who learned the first fights: what is different now. */
export const whatChanged = (shape: RunShape): string[] => [
  `${capitalize(numberWord(shape.perRound))} strikes a round, and they come faster on each other.`,
  "The Deathblow is the last thing that happens. End past the mark on its stagger bar to earn it.",
  "The last round moves that bar the most.",
];

/** Metadata and Open Graph description. */
export const pitch = (): string =>
  `One foe. ${capitalize(numberWord(ROUNDS_PER_RUN))} ${rounds()}. Tap at the instant of impact. ` +
  `A daily parry-timing duel scored to the millisecond, and no two days fight alike.`;

/** Open Graph banner line. */
export const bannerLine = (): string =>
  `ONE FOE · ${numberWord(ROUNDS_PER_RUN).toUpperCase()} ${rounds().toUpperCase()} · ONE TAP PER STRIKE`;

/** Open Graph alt text. */
export const ogAlt = (): string =>
  `${GAME_NAME}: the daily parry. One foe, ${numberWord(ROUNDS_PER_RUN)} ${rounds()}, one tap per strike.`;
