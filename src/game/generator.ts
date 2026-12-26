import type { Boss } from "./bosses";
import {
  FEINT_DURATION_MS,
  FEINT_FRACTION,
  FEINT_LEAD_MS,
  FEINT_MIN_HOLD_MS,
  FEINT_TAIL_MS,
  FREE_VOIDS,
  RAISE_MS,
  ROUNDS_PER_RUN,
  STALL_AT_FRACTION,
  STALL_DURATION_MS,
  WARMUP_ROUNDS,
} from "./config";
import { moveFor, planDay, roundRanges, shapeAt, spread, tellSlot, type DayPlan } from "./moves";
import { seededRng } from "./prng";
import { HANG_JITTER_MS, STALL_LEAD_FRACTION, STALL_TAIL_MS } from "./rules";
import { roundOf, shapeFor } from "./shape";

export interface Feint {
  /** Start of the twitch, in ms after the hold begins. */
  atMs: number;
  durMs: number;
}

/** A delayed swing: the blade hangs mid-travel, then snaps through. */
export interface Stall {
  /** Moving time into the swing at which the blade hangs. */
  atMs: number;
  durMs: number;
}

export interface Strike {
  index: number;
  attempt: number;
  holdMs: number;
  swingMs: number;
  feint: Feint | null;
  stall: Stall | null;
}

export type Deception = "feint" | "stall" | null;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Which strikes of the run carry a feint or a stall. Decided per round, so
 * deception is spread across the whole run (a run-wide cap would be spent in
 * the first few strikes). Depends on (seed, boss) only, never on attempts.
 * A strike taken back may come again without its lie (see generateEncounter). At most one deceptive strike per round (MAX_DECEPTIVE_PER_ROUND),
 * none in warm-up rounds. Odds come from roundRanges (omen and phase), and a
 * move with a tell puts its deception in the same slot every time, so a Lull
 * always hangs on its last blow.
 */
export function planDeception(seed: string, boss: Boss, day: DayPlan = planDay(seed, boss)): Deception[] {
  const { perRound, total } = shapeFor(seed);
  const plan: Deception[] = new Array<Deception>(total).fill(null);
  for (let r = WARMUP_ROUNDS; r < ROUNDS_PER_RUN; r++) {
    const rng = seededRng(`${seed}|${boss.id}|plan|${r}`);
    const ranges = roundRanges(boss, day, r);
    const move = moveFor(day.moves[r], perRound);
    const feintHit = rng() < ranges.feintChance;
    const stallHit = rng() < ranges.stallChance;
    const slotRoll = rng();
    const kindRoll = rng();
    let kind: Deception = null;
    if (feintHit && stallHit) {
      kind = move.tell ? move.tell.prefer : kindRoll < 0.5 ? "feint" : "stall";
    } else if (feintHit) kind = "feint";
    else if (stallHit) kind = "stall";
    // A feint needs room inside the hold; otherwise it becomes a stall (or nothing).
    if (kind === "feint" && ranges.hold[1] < FEINT_MIN_HOLD_MS) {
      kind = stallHit ? "stall" : null;
    }
    if (kind) {
      const slot = tellSlot(move, perRound) ?? Math.floor(slotRoll * perRound);
      plan[r * perRound + slot] = kind;
    }
  }
  return plan;
}

/**
 * One strike, derived only from (seed, boss, index, attempt, kind) and the
 * day plan (itself a function of seed and boss). Bumping the attempt counter
 * re-derives a different timing inside the same move shape, which is how a
 * voided strike is replayed without giving the player foreknowledge.
 */
export function generateStrike(
  seed: string,
  boss: Boss,
  index: number,
  attempt: number,
  kind: Deception,
  day: DayPlan = planDay(seed, boss),
): Strike {
  const rng = seededRng(`${seed}|${boss.id}|${index}|${attempt}`);
  // The first roll used to decide feints; the plan does that now. It is still
  // drawn so every other roll keeps its place in the sequence.
  rng();
  const holdRoll = rng();
  const swingRoll = rng();
  const feintPosRoll = rng();
  const atRoll = rng();
  const durRoll = rng();

  const shape = shapeFor(seed);
  const { perRound } = shape;
  const round = roundOf(index, shape);
  const k = index - round * perRound;
  const ranges = roundRanges(boss, day, round);
  const move = moveFor(day.moves[round], perRound);
  const jitter = move.jitter * day.omen.jitterScale;
  const [holdMin, holdMax] = ranges.hold;
  const [swingMin, swingMax] = ranges.swing;

  const hasFeint = kind === "feint" && holdMax >= FEINT_MIN_HOLD_MS;
  // A feint needs room inside the hold, so feint strikes map the move's shape
  // onto the upper part of the hold range. Still always within [holdMin, holdMax].
  const lo = hasFeint ? Math.max(holdMin, FEINT_MIN_HOLD_MS) : holdMin;
  const holdU = spread(shapeAt(move.hold, k, perRound), jitter, holdRoll);
  const swingU = spread(shapeAt(move.swing, k, perRound), jitter, swingRoll);
  const holdMs = Math.round(lerp(lo, holdMax, holdU));
  const rolled = Math.round(lerp(swingMin, swingMax, swingU));
  // A blow that hangs takes the travel it needs on both sides of the hang.
  const swingMs = kind === "stall" && day.fair ? Math.max(rolled, Math.ceil(STALL_TAIL_MS / (1 - STALL_LEAD_FRACTION))) : rolled;

  const feint: Feint | null = hasFeint
    ? {
        atMs: Math.round(
          lerp(
            FEINT_LEAD_MS,
            holdMs - FEINT_DURATION_MS - FEINT_TAIL_MS,
            feintPosRoll,
          ),
        ),
        durMs: FEINT_DURATION_MS,
      }
    : null;

  let stall: Stall | null = null;
  if (kind === "stall") {
    let atMs = Math.round(lerp(STALL_AT_FRACTION[0], STALL_AT_FRACTION[1], atRoll) * swingMs);
    let durMs = Math.round(lerp(STALL_DURATION_MS[0], STALL_DURATION_MS[1], durRoll));
    if (day.fair) atMs = Math.min(atMs, swingMs - STALL_TAIL_MS);
    if (day.hangMs !== null) durMs = day.hangMs + Math.round((durRoll - 0.5) * 2 * HANG_JITTER_MS);
    stall = { atMs, durMs };
  }

  return { index, attempt, holdMs, swingMs, feint, stall };
}

/**
 * The full run. `attempts[i]` is how many times strike i has been voided.
 * Deception comes from planDeception, one decision per round.
 */
export function generateEncounter(
  seed: string,
  boss: Boss,
  attempts: readonly number[] = [],
  day: DayPlan = planDay(seed, boss),
): Strike[] {
  const plan = planDeception(seed, boss, day);
  const strikes: Strike[] = [];
  let taken = 0;
  for (let i = 0; i < shapeFor(seed).total; i++) {
    const attempt = attempts[i] ?? 0;
    taken += attempt;
    // Having watched it lie once must not tell you that it will lie again. But a
    // fight stepped out of again and again, by whatever door, sheds no more lies.
    const honest = day.fair && taken <= FREE_VOIDS && attempt > 0 && plan[i] !== null && seededRng(`${seed}|${boss.id}|again|${i}|${attempt}`)() < 0.5;
    strikes.push(generateStrike(seed, boss, i, attempt, honest ? null : plan[i], day));
  }
  return strikes;
}

/** Ms from strike start to impact. Fixed at strike start, stall included. */
export function impactOffsetMs(strike: Strike): number {
  return RAISE_MS + strike.holdMs + strike.swingMs + (strike.stall?.durMs ?? 0);
}

export type StrikePhase = "raise" | "hold" | "swing" | "impact";

export interface BladePose {
  phase: StrikePhase;
  /** 0..1 progress of the raise. */
  raise: number;
  /** 0 = fully raised, 1 = blade on the guard line. */
  swing: number;
  feinting: boolean;
  /** The blade is hanging mid-swing (a stall). */
  stalled: boolean;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/** Feint twitch: fast out, snap back. Peaks at 1. */
function feintBump(v: number): number {
  const peak = 0.45;
  if (v < peak) return easeOutCubic(v / peak);
  const back = (v - peak) / (1 - peak);
  return 1 - back * back;
}

/**
 * Where the blade is `elapsed` ms after the strike began. Pure, so the
 * renderer and the debug overlay always agree with the timing rules.
 */
export function bladePose(strike: Strike, elapsed: number): BladePose {
  if (elapsed < RAISE_MS) {
    return {
      phase: "raise",
      raise: easeOutCubic(Math.max(0, elapsed) / RAISE_MS),
      swing: 0,
      feinting: false,
      stalled: false,
    };
  }
  const holdT = elapsed - RAISE_MS;
  if (holdT < strike.holdMs) {
    const f = strike.feint;
    if (f && holdT >= f.atMs && holdT < f.atMs + f.durMs) {
      return {
        phase: "hold",
        raise: 1,
        swing: FEINT_FRACTION * feintBump((holdT - f.atMs) / f.durMs),
        feinting: true,
        stalled: false,
      };
    }
    return { phase: "hold", raise: 1, swing: 0, feinting: false, stalled: false };
  }
  const swingT = holdT - strike.holdMs;
  const st = strike.stall;
  if (swingT < strike.swingMs + (st?.durMs ?? 0)) {
    let moving = swingT;
    let stalled = false;
    if (st) {
      if (swingT < st.atMs) {
        moving = swingT;
      } else if (swingT < st.atMs + st.durMs) {
        moving = st.atMs;
        stalled = true;
      } else {
        moving = swingT - st.durMs;
      }
    }
    const u = moving / strike.swingMs;
    return { phase: "swing", raise: 1, swing: u * u, feinting: false, stalled };
  }
  return { phase: "impact", raise: 1, swing: 1, feinting: false, stalled: false };
}
