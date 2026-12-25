import { GAME_NAME, ROUNDS_PER_RUN, STRIKES_PER_ROUND } from "./config";
import { DEATHBLOW_BEATS } from "./stagger";

/**
 * Player-facing copy that quotes the run structure. Everything derives from
 * config, so changing ROUNDS_PER_RUN or STRIKES_PER_ROUND updates every screen.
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
const strikes = () => plural(STRIKES_PER_ROUND, "strike", "strikes");

const ORDINALS = ["zeroth", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"] as const;

/** The beat the Deathblow is struck on, e.g. "third heartbeat". */
export const deathblowBeat = (): string => `${ORDINALS[DEATHBLOW_BEATS] ?? `${DEATHBLOW_BEATS}th`} heartbeat`;

/** Title screen tagline. */
export const tagline = (): string =>
  `A daily parry. ${capitalize(numberWord(ROUNDS_PER_RUN))} ${rounds()}. One tap per strike.`;

/** What the warm-up leaves unsaid, in three lines. */
export const rulesInBrief = (): string[] => [
  `${capitalize(numberWord(ROUNDS_PER_RUN))} ${rounds()}, ${numberWord(STRIKES_PER_ROUND)} ${strikes()} each. One tap per strike.`,
  "Some blows lie. The edge flashes only when one is real.",
  `Parry well and it staggers. Then strike on the ${deathblowBeat()}.`,
];

/** How-to line 3. */
export const howToStrikes = (): string =>
  `${capitalize(numberWord(ROUNDS_PER_RUN))} ${rounds()} of ${numberWord(STRIKES_PER_ROUND)} ${strikes()}. ` +
  `One chance each. Beware false starts, and the blade that hangs.`;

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
