import { dealt, handOf, nightOf } from "./almanac";
import type { Boss, Range } from "./bosses";
import {
  HAS_PHASE_TWO,
  PHASE_TWO_DECEIT,
  PHASE_TWO_ROUND,
  PHASE_TWO_SWING,
  ROUNDS_PER_RUN,
  SIGNATURE_CHANCE,
  WARMUP_ROUNDS,
} from "./config";
import { seededRng } from "./prng";
import { hangFor, hasNewRules, HONEST_LIE_CHANCE, readableSwing } from "./rules";

/**
 * What makes one day's fight feel unlike another's.
 *
 *  Move       a named attack string: one rhythm shape per round. Learnable
 *             (a Lull is always quick, quick, long), never exact (jitter).
 *  Signature  the move the guardian favours today. Forced twice, then likely.
 *  Omen       a day-wide condition, the same for every guardian that date.
 *  Phase two  from PHASE_TWO_ROUND on, a harder moveset and a faster arm.
 *
 * All of it is a pure function of (seed, boss). Nothing here reads attempts,
 * so voiding a strike never changes the day's shape, only its timing.
 */

export type MoveId =
  | "measured"
  | "quicken"
  | "linger"
  | "flurry"
  | "lull"
  | "rush"
  | "heavy"
  | "waver"
  | "unruly"
  | "echo"
  | "grave";

export interface Move {
  id: MoveId;
  /** Shown between rounds as the telegraph for the next one. */
  name: string;
  /** One short line on the rhythm, for the title screen and results. */
  hint: string;
  /**
   * Control points across the round, 0 = the boss's shortest hold, 1 = its
   * longest. Interpolated, so any number of strikes works.
   */
  hold: readonly number[];
  /** Same, for swing speed (0 = fastest swing, 1 = slowest). */
  swing: readonly number[];
  /** Spread around each control point, as a fraction of the range (max 0.5). */
  jitter: number;
  /** If the round carries a feint or stall, it lands here (0..1 across the round). */
  tell?: { at: number; prefer: "feint" | "stall" };
  /** The same move told in four strikes, where three points would blur it. */
  four?: { hint?: string; hold?: readonly number[]; swing?: readonly number[] };
}

export const MOVES: Readonly<Record<MoveId, Move>> = {
  measured: {
    id: "measured",
    name: "Measured Cuts",
    hint: "every wait the same",
    hold: [0.5],
    swing: [0.5],
    jitter: 0.08,
  },
  quicken: {
    id: "quicken",
    name: "The Quickening",
    hint: "each wait shorter than the last",
    hold: [0.85, 0.1],
    swing: [0.7, 0.2],
    jitter: 0.08,
  },
  linger: {
    id: "linger",
    name: "The Long Count",
    hint: "each wait longer than the last",
    hold: [0.1, 0.9],
    swing: [0.4, 0.6],
    jitter: 0.08,
    tell: { at: 1, prefer: "feint" },
  },
  flurry: {
    id: "flurry",
    name: "Flurry",
    hint: "it barely waits before each blow",
    hold: [0.05],
    swing: [0.15],
    jitter: 0.06,
  },
  lull: {
    id: "lull",
    name: "The Lull",
    hint: "quick, quick, and then it waits",
    hold: [0.12, 0.12, 0.95],
    swing: [0.3, 0.3, 0.6],
    jitter: 0.07,
    tell: { at: 1, prefer: "stall" },
    four: {
      hint: "three quick ones, and then it waits",
      hold: [0.12, 0.12, 0.12, 0.95],
      swing: [0.3, 0.3, 0.3, 0.6],
    },
  },
  rush: {
    id: "rush",
    name: "The Rush",
    hint: "one long wait, then two short ones",
    hold: [0.95, 0.08, 0.08],
    swing: [0.6, 0.15, 0.15],
    jitter: 0.07,
    tell: { at: 0, prefer: "feint" },
    four: {
      hint: "one long wait, then three short ones",
      hold: [0.95, 0.08, 0.08, 0.08],
      swing: [0.6, 0.15, 0.15, 0.15],
    },
  },
  heavy: {
    id: "heavy",
    name: "Heavy Hand",
    hint: "long waits and slow blows",
    hold: [0.7, 0.85],
    swing: [0.9],
    jitter: 0.1,
    tell: { at: 0.5, prefer: "stall" },
  },
  waver: {
    id: "waver",
    name: "Wavering",
    hint: "short, long, short",
    hold: [0.15, 0.9, 0.2],
    swing: [0.4, 0.7, 0.3],
    jitter: 0.12,
    four: {
      hint: "short, long, short, long",
      hold: [0.15, 0.9, 0.15, 0.9],
      swing: [0.35, 0.7, 0.35, 0.7],
    },
  },
  unruly: {
    id: "unruly",
    name: "Unruly",
    hint: "no rhythm at all",
    hold: [0.5],
    swing: [0.5],
    jitter: 0.5,
  },
  echo: {
    id: "echo",
    name: "The Echo",
    hint: "a pair, a long breath, and the pair again",
    hold: [0.35, 0.08, 0.95, 0.08],
    swing: [0.35, 0.25, 0.5, 0.25],
    jitter: 0.07,
    tell: { at: 0.67, prefer: "feint" },
  },
  grave: {
    id: "grave",
    name: "Quick Grave",
    hint: "three long waits, and then hardly any",
    hold: [0.75, 0.75, 0.75, 0.05],
    swing: [0.6, 0.6, 0.6, 0.2],
    jitter: 0.07,
    tell: { at: 0.33, prefer: "stall" },
  },
};

const IN_FOUR = Object.fromEntries(
  Object.values(MOVES).map((m) => [m.id, { ...m, ...m.four }]),
) as Readonly<Record<MoveId, Move>>;

/** A move as it is fought in a round of `perRound` strikes. */
export const moveFor = (id: MoveId, perRound: number): Move => (perRound >= 4 ? IN_FOUR : MOVES)[id];

export type OmenId = "clear" | "bloodMoon" | "longNight" | "thinVeil" | "steadyHand" | "ashfall";

export interface Omen {
  id: OmenId;
  name: string;
  line: string;
  /** Relative odds of being drawn. */
  weight: number;
  holdScale: number;
  swingScale: number;
  deceitScale: number;
  jitterScale: number;
  /** Scene tint (rgb) and its strength, or null for none. */
  tint: readonly [number, number, number] | null;
  tintAlpha: number;
}

export const OMENS: readonly Omen[] = [
  {
    id: "clear",
    name: "Clear Night",
    line: "Nothing stirs but the foe.",
    weight: 3,
    holdScale: 1,
    swingScale: 1,
    deceitScale: 1,
    jitterScale: 1,
    tint: null,
    tintAlpha: 0,
  },
  {
    id: "bloodMoon",
    name: "Blood Moon",
    line: "Every swing comes quicker.",
    weight: 1.5,
    holdScale: 1,
    swingScale: 0.88,
    deceitScale: 1,
    jitterScale: 1,
    tint: [150, 20, 24],
    tintAlpha: 0.1,
  },
  {
    id: "longNight",
    name: "Long Night",
    line: "The waits run long.",
    weight: 1.5,
    holdScale: 1.15,
    swingScale: 1,
    deceitScale: 1,
    jitterScale: 1,
    tint: [30, 40, 110],
    tintAlpha: 0.12,
  },
  {
    id: "thinVeil",
    name: "Thin Veil",
    line: "Lies come easier tonight.",
    weight: 1.2,
    holdScale: 1,
    swingScale: 1,
    deceitScale: 1.6,
    jitterScale: 1,
    tint: [120, 90, 160],
    tintAlpha: 0.08,
  },
  {
    id: "steadyHand",
    name: "Steady Hand",
    line: "Its rhythm is clean and plain.",
    weight: 1.2,
    holdScale: 1,
    swingScale: 1,
    deceitScale: 0.5,
    jitterScale: 0.4,
    tint: [200, 170, 90],
    tintAlpha: 0.05,
  },
  {
    id: "ashfall",
    name: "Ashfall",
    line: "Its rhythm frays in the ash.",
    weight: 1.2,
    holdScale: 1,
    swingScale: 1,
    deceitScale: 1,
    jitterScale: 1.8,
    tint: [110, 105, 100],
    tintAlpha: 0.1,
  },
];

export interface DayPlan {
  omen: Omen;
  /** The move the guardian favours today. */
  signature: MoveId;
  /** One move per round. */
  moves: MoveId[];
  /** Plays by the fair-read rules (see rules.ts). */
  fair: boolean;
  /** How long every stall hangs tonight, or null when each one rolls its own. */
  hangMs: number | null;
}

export interface RoundRanges {
  hold: Range;
  swing: Range;
  feintChance: number;
  stallChance: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** A deck of omens: clear nights and Blood Moons twice, everything else once. */
const OMEN_DECK: readonly OmenId[] = ["clear", "clear", "bloodMoon", "longNight", "thinVeil", "steadyHand", "ashfall", "bloodMoon"];

/** Today's omen. Depends on the date seed only, so every guardian shares it. */
export function omenFor(seed: string): Omen {
  const night = nightOf(seed);
  if (night !== null) {
    const id = dealt("omen", night, OMEN_DECK, [1, 7]);
    return OMENS.find((o) => o.id === id) ?? OMENS[0];
  }
  const total = OMENS.reduce((s, o) => s + o.weight, 0);
  let roll = seededRng(`${seed}|omen`)() * total;
  for (const o of OMENS) {
    roll -= o.weight;
    if (roll < 0) return o;
  }
  return OMENS[0];
}

export const isPhaseTwo = (round: number) => HAS_PHASE_TWO && round >= PHASE_TWO_ROUND;

function pick<T>(items: readonly T[], roll: number): T {
  return items[Math.min(items.length - 1, Math.floor(roll * items.length))];
}

/** Moves a night has besides Measured Cuts and the favourite. */
const OTHER_MOVES = 3;

/**
 * The day's shape: omen, signature move and one move per round. Warm-up
 * rounds are always Measured Cuts. The signature is forced once in each phase
 * (or twice in a run with no phase two), and otherwise turns up with
 * SIGNATURE_CHANCE. Other moves never repeat back to back.
 */
export function planDay(seed: string, boss: Boss): DayPlan {
  const omen = omenFor(seed);
  const rng = seededRng(`${seed}|${boss.id}|moves`);
  const fair = hasNewRules(seed);
  const pools = fair
    ? { one: [...boss.moves.one, ...(boss.moves.newOne ?? [])], two: [...boss.moves.two, ...(boss.moves.newTwo ?? [])] }
    : boss.moves;
  // Measured Cuts is the warm-up, too plain to be anyone's favourite.
  const all = [...new Set([...pools.one, ...pools.two])];
  const pool = all.filter((m) => m !== "measured");
  const rolled = pick(pool.length ? pool : all, rng());
  // Each guardian comes once a week, and shows every favourite before repeating one.
  const night = nightOf(seed);
  const signature = night === null ? rolled : dealt(boss.id, Math.floor(night / 7), pool);

  const open = Array.from({ length: ROUNDS_PER_RUN }, (_, r) => r).filter((r) => r >= WARMUP_ROUNDS);
  const forced = new Set<number>();
  if (HAS_PHASE_TWO) {
    const one = open.filter((r) => r < PHASE_TWO_ROUND);
    const two = open.filter((r) => r >= PHASE_TWO_ROUND);
    if (one.length) forced.add(pick(one, rng()));
    if (two.length) forced.add(pick(two, rng()));
  } else {
    while (forced.size < Math.min(2, open.length)) forced.add(pick(open, rng()));
  }

  const moves: MoveId[] = [];
  // From the new rules on nothing runs back to back, the favourite included.
  if (fair && forced.has(PHASE_TWO_ROUND - 1) && forced.delete(PHASE_TWO_ROUND)) forced.add(PHASE_TWO_ROUND + 1);
  // A night is fought with the favourite and three others, so each rhythm can be
  // learned within the fight, and the guardian comes back next week with other ones.
  let sets: { one: readonly MoveId[]; two: readonly MoveId[] } = pools;
  if (night !== null) {
    const late = (m: MoveId) => (pools.two.includes(m) ? 1 : 0) - (pools.one.includes(m) ? 1 : 0);
    const hand = handOf(boss.id, Math.floor(night / 7), pool, OTHER_MOVES).sort((a, b) => late(a) - late(b));
    // The ones it keeps for its second phase come last; the middle one is in both.
    sets = { one: hand.slice(0, -1), two: hand.slice(1) };
  }
  const crowded = (r: number) => fair && (moves[r - 1] === signature || forced.has(r + 1));
  for (let r = 0; r < ROUNDS_PER_RUN; r++) {
    const sigRoll = rng();
    const poolRoll = rng();
    if (r < WARMUP_ROUNDS) {
      moves.push("measured");
      continue;
    }
    if (forced.has(r) || (sigRoll < SIGNATURE_CHANCE && !crowded(r))) {
      moves.push(signature);
      continue;
    }
    const phasePool = isPhaseTwo(r) ? sets.two : sets.one;
    const prev = moves[r - 1];
    const fresh = phasePool.filter((m) => m !== prev && m !== signature);
    moves.push(pick(fresh.length ? fresh : phasePool, poolRoll));
  }
  return { omen, signature, moves, fair, hangMs: hangFor(seed, boss.id) };
}

/** The boss's ranges and odds for one round, after the omen and the phase. */
export function roundRanges(boss: Boss, day: DayPlan, round: number): RoundRanges {
  const o = day.omen;
  const two = isPhaseTwo(round);
  const sw = o.swingScale * (two ? PHASE_TWO_SWING : 1);
  const deceit = o.deceitScale * (two ? PHASE_TWO_DECEIT : 1);
  const b = day.fair
    ? boss.now
    : { holdMs: boss.holdMs, swingMs: boss.swingMs, feint: boss.feintRoundChance, stall: boss.stallRoundChance };
  const honest = b.feint === 0 && b.stall === 0;
  const base = day.fair && honest && o.id === "thinVeil" ? HONEST_LIE_CHANCE : 0;
  const swing: Range = [Math.round(b.swingMs[0] * sw), Math.round(b.swingMs[1] * sw)];
  return {
    hold: [Math.round(b.holdMs[0] * o.holdScale), Math.round(b.holdMs[1] * o.holdScale)],
    swing: day.fair ? readableSwing(swing[0], swing[1]) : swing,
    feintChance: clamp01(Math.max(b.feint, base) * deceit),
    stallChance: clamp01(Math.max(b.stall, base) * deceit),
  };
}

/** A move's control points sampled at strike k of n. */
export function shapeAt(points: readonly number[], k: number, n: number): number {
  if (points.length === 1) return points[0];
  const t = n <= 1 ? 0.5 : k / (n - 1);
  const x = t * (points.length - 1);
  const i = Math.min(points.length - 2, Math.floor(x));
  const f = x - i;
  return points[i] + (points[i + 1] - points[i]) * f;
}

/** Position in a range: the shape point, spread by jitter, clamped to 0..1. */
export function spread(shape: number, jitter: number, roll: number): number {
  return clamp01(shape + (roll - 0.5) * 2 * Math.min(0.5, jitter));
}

/** Slot (0..n-1) a move's tell points at. */
export function tellSlot(move: Move, n: number): number | null {
  if (!move.tell) return null;
  return Math.max(0, Math.min(n - 1, Math.round(move.tell.at * (n - 1))));
}

/** Gap before each motif note: base plus the move's hold shape, in seconds. */
export const MOTIF_GAP: readonly [number, number] = [0.06, 0.24];
/** Unruly moves have no shape to sing, so they get a lurching fixed one. */
const UNRULY_GAPS = [0.1, 0.42, 0.18, 0.34];

export interface MotifNote {
  /** Seconds from the motif's start. */
  at: number;
  /** Semitones above the guardian's root: faster swings sing higher. */
  semis: number;
}

/**
 * A move's motif, one note per strike: the gaps follow the move's hold shape
 * and the pitch its swing shape. Built from the move's public shape only,
 * never a strike's real timing, so it teaches a rhythm without giving one away.
 */
export function motifNotes(move: Move, n: number): MotifNote[] {
  const notes: MotifNote[] = [];
  let at = 0;
  for (let k = 0; k < n; k++) {
    at +=
      move.jitter >= 0.3
        ? UNRULY_GAPS[k % UNRULY_GAPS.length]
        : MOTIF_GAP[0] + MOTIF_GAP[1] * shapeAt(move.hold, k, n);
    notes.push({ at, semis: Math.round((1 - shapeAt(move.swing, k, n)) * 7) });
  }
  return notes;
}
