import { drawnBy, type Lie } from "./advice";
import type { GameAudio } from "./audio";
import type { Boss } from "./bosses";
import {
  ANGLE_RAISED_DEG,
  ANGLE_REST_DEG,
  DISPLAY_LEAD_FRAMES,
  DISPLAY_LEAD_MAX_MS,
  EARLY_TICK_MS,
  FREE_VOIDS,
  GAP_MS,
  IDLE_STRIKES,
  INTRO_MS,
  isPhaseShift,
  LATE_ANSWER_MS,
  MISS_WINDOW_MS,
  OUTRO_MS,
  RAISE_MS,
} from "./config";
import { bladePose, generateEncounter, impactOffsetMs, type Strike } from "./generator";
import { moveFor, planDay, type DayPlan, type Move } from "./moves";
import { nextStrikeAt, roundPad } from "./pacing";
import { computeLayout, Scene, type Layout } from "./scene";
import { makeResult, type StrikeResult } from "./scoring";
import { isRoundEnd, roundOf, shapeFor, type RunShape } from "./shape";
import {
  DEATHBLOW_BEAT_MS,
  DEATHBLOW_BEATS,
  DEATHBLOW_DEAF_MS,
  DEATHBLOW_LATE_MS,
  DEATHBLOW_LEAD_MS,
  DEATHBLOW_RETRY_DEAF_MS,
  DEATHBLOW_WINDOW_MS,
  deathblowRetryMark,
  judgeDeathblow,
  staggerStep,
  type DeathblowResult,
  type StaggerState,
} from "./stagger";

/** Pixel ratio ceiling by how hard the phone is struggling (see AdaptiveQuality). */
const PIXELS = [2, 2, 1.5, 1.25] as const;

/** From the last blow to the first beat of the Deathblow that ends the fight. */
const FINALE_BREATH_MS = 1700;
/** A Deathblow that ends the fight fells the guardian: it stands a moment, then goes to embers. */
const FALL_DELAY_MS = 520;
const FALL_MS = 1500;
const FALL_OUTRO_MS = 3200;

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  boss: Boss;
  seed: string;
  /** Index of the first strike to play (resuming a saved run). */
  startIndex: number;
  attempts: number[];
  /** Consecutive True deflects already banked before this engine started. */
  priorTrueStreak?: number;
  /** Stagger meter rebuilt from the results already banked (see stagger.ts). */
  stagger: StaggerState;
  /** The Deathblow, if this run already played it. */
  deathblow: DeathblowResult | null;
  /** The Deathblow's one slip was already spent before this engine started. */
  slipSpent?: boolean;
  /** Blows the player already took back by pausing in this fight. */
  stepsBack?: number;
  reducedMotion: boolean;
  audio: GameAudio;
  onStrikeStart: (index: number) => void;
  /** `lie` is set when the tap answered a false start instead of the blow. */
  onResult: (index: number, result: StrikeResult, lie?: Lie) => void;
  /** The strike just called unanswered was answered after all, far too late. Still worth nothing. */
  onLate?: (index: number, result: StrikeResult) => void;
  /** The last strike of a round resolved. */
  onRoundEnd?: (round: number) => void;
  /** A strike was voided (tab hidden, or the player paused). `attempts` is the updated counter list. */
  onVoid: (index: number, attempts: number[], stepsBack: number) => void;
  /** The meter moved. `broke` is true on the result that filled it. */
  onStagger?: (state: StaggerState) => void;
  /** The guardian staggered and the Deathblow beats began. */
  onDeathblowStart?: () => void;
  /** The first attempt missed: one retry follows (the slip is spent). */
  onDeathblowSlip?: () => void;
  onDeathblow?: (result: DeathblowResult) => void;
  /**
   * The page came back, or nobody has answered for a while. The fight stays
   * held until the UI calls `resume(reason)`, so it never restarts on a player
   * who is still putting the phone back in their hand.
   */
  onHeld?: (reason: HoldReason) => void;
  /**
   * The fight was just held, whatever the reason: clear anything mid-count.
   * `landed`: the blade had come down unanswered before the hold.
   */
  onPause?: (landed: boolean) => void;
  onComplete: () => void;
  /** Warm-up: play these strikes instead of the seeded run. No rounds, no stagger. */
  spar?: SparOptions;
}

export interface SparOptions {
  /** The next blow, or null when the lesson is over. */
  next: (index: number) => Strike | null;
  /** The first few answer themselves, to show the moment. */
  demos: number;
  /** Close the lesson with one Deathblow. */
  deathblow?: boolean;
}

export interface DebugInfo {
  phase: string;
  strike: number;
  attempt: number;
  holdMs: number | null;
  swingMs: number | null;
  feintAtMs: number | null;
  stallAtMs: number | null;
  stallDurMs: number | null;
  impactAt: number | null;
  toImpact: number | null;
  lastOffset: number | null;
}

type Mode = "intro" | "gap" | "strike" | "deathblow" | "outro" | "done";
export type HoldReason = "ui" | "hidden" | "idle" | "rotate";

interface Seg {
  to: number;
  dur: number;
  ease: (t: number) => number;
}

/** Blade animation after a result: a chain of eased segments. */
interface Anim {
  from: number;
  start: number;
  segs: Seg[];
}

const rad = (d: number) => (d * Math.PI) / 180;
const RAISED = rad(ANGLE_RAISED_DEG);
const REST = rad(ANGLE_REST_DEG);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeOutBackC = (c: number) => (t: number) =>
  1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);

function animAngle(a: Anim, now: number): number {
  let t = now - a.start;
  let from = a.from;
  for (const seg of a.segs) {
    if (t < seg.dur) return from + (seg.to - from) * seg.ease(Math.max(0, t) / seg.dur);
    t -= seg.dur;
    from = seg.to;
  }
  return from;
}

/**
 * Runs the encounter: schedules strikes against performance.now(), turns taps
 * into results, and draws every frame. All rules come from the pure modules.
 */
export class Engine {
  private ctx: CanvasRenderingContext2D;
  private scene: Scene;
  private day: DayPlan;
  private shape: RunShape;
  /** Tonight's extra breath between rounds. */
  private pad: number;
  private layout: Layout = computeLayout(1, 2);
  private dpr = 1;
  /** How far the picture has been coarsened for a slow phone (index into PIXELS). */
  private coarse = 0;
  private raf = 0;
  private destroyed = false;

  private mode: Mode = "intro";
  private startedAt = 0;
  private nextAt = 0;
  /** What was left of the wait when the fight was held. */
  private owedWait = 0;
  private index: number;
  private attempts: number[];
  private stepsBack: number;
  private holds = new Set<HoldReason>();
  private trueStreak: number;
  private stagger: StaggerState;
  /** The warm-up's Deathblow has begun. */
  private sparBlow = false;
  /** The meter broke and the Deathblow is owed. */
  private owed: boolean;
  private dbT0 = 0;
  private dbMark = 0;
  private dbTapped: number | null = null;
  /** 0 on the first mark, 1 once the slip is spent and the retry mark is live. */
  private dbAttempt: 0 | 1 = 0;
  /** When the slip was spent (raw clock), or null. The closing ring restarts here. */
  private dbSlipAt: number | null = null;
  /** The slip is gone for good: holding the fight does not bring it back. */
  private slipSpent: boolean;

  /** When the guardian fell, or null while it stands. */
  private fellAt: number | null = null;

  private strike: Strike | null = null;
  private t0 = 0;
  private impactAt = 0;
  private locked: StrikeResult | null = null;
  private fxDone = false;
  private whooshed = false;
  private feintWhooshed = false;
  private stallDipped = false;
  private glinted = false;
  private resumeWhooshed = false;
  private stalled = false;
  private raiseFrom = REST;

  private angle = REST;
  private anim: Anim | null = null;
  private history: Array<[number, number]> = [];
  private lastOffset: number | null = null;
  /** Unanswered strikes in a row. */
  private idle = 0;
  /** The last strike, if it went unanswered: a tap may still be on its way. */
  private unanswered: { index: number; impactAt: number; meter: StaggerState } | null = null;
  private lastFrameAt = 0;
  /** Smoothed frame interval, for the display lead. */
  private frameMs = 1000 / 60;

  constructor(private o: EngineOptions) {
    const ctx = o.canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is not available");
    this.ctx = ctx;
    this.day = planDay(o.seed, o.boss);
    this.shape = shapeFor(o.seed);
    this.pad = o.spar ? 0 : roundPad(o.seed, o.boss);
    this.scene = new Scene(o.boss, o.reducedMotion, o.seed, this.day.omen);
    this.index = o.startIndex;
    // Resuming a saved run: the arena already carries the marks of the rounds behind it.
    this.scene.restore(roundOf(o.startIndex, this.shape));
    this.attempts = [...o.attempts];
    this.stepsBack = o.stepsBack ?? 0;
    this.trueStreak = o.priorTrueStreak ?? 0;
    this.stagger = o.stagger;
    this.owed = o.stagger.brokeAt !== null && !o.deathblow;
    this.slipSpent = o.slipSpent === true;
    this.resize();
  }

  start(): void {
    const now = performance.now();
    this.startedAt = now;
    this.nextAt = now + (this.o.spar ? GAP_MS : INTRO_MS);
    this.mode = "intro";
    // The first round's motif, near the end of the reveal.
    if (!this.o.spar && this.index < this.shape.total) {
      this.motif(roundOf(this.index, this.shape), INTRO_MS / 1000 - 1.25);
    }
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener?.("blur", this.onBlur);
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener?.("blur", this.onBlur);
    this.scene.destroy();
  }

  resize(): void {
    const { canvas } = this.o;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, PIXELS[this.coarse]);
    this.dpr = dpr;
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.layout = computeLayout(w, h);
  }

  /** True while the player or the page has the fight held. */
  get paused(): boolean {
    return this.holds.size > 0;
  }

  /**
   * Hold the fight. An in-flight strike that has not been tapped is voided
   * (its attempt counter is bumped, so it returns with new timing). A strike
   * that is already locked (tapped, waiting for impact) is not voided, and one
   * whose blade has already landed counts as unanswered: holding the fight is
   * not a way to take a miss back.
   */
  pause(reason: HoldReason = "ui"): void {
    const now = performance.now();
    this.holds.add(reason);
    // Beats and motifs are scheduled ahead; none may sound after the fight stops.
    this.o.audio.hush();
    this.o.onPause?.(this.mode === "strike" && this.strike !== null && !this.locked && now >= this.impactAt);
    // Pausing takes a blow back for free a few times a fight. After that, stepping
    // out from under a raised blade is leaving it unanswered. A call or a locked
    // phone is never the player's doing, and never costs a thing.
    const spent = reason === "ui" && !this.o.spar && this.stepsBack >= FREE_VOIDS;
    if (this.mode === "strike" && this.strike && !this.locked && (now >= this.impactAt || spent)) {
      this.locked = makeResult(null);
      this.o.onResult(this.index, this.locked);
      this.resolveFx(now);
      // Closed by the hold: no tap after it can answer this blow.
      this.unanswered = null;
    }
    if (this.mode === "strike" && this.strike && !this.locked) {
      // Void: bump the attempt so the replay has a fresh, unseen timing.
      this.attempts[this.index] = (this.attempts[this.index] ?? 0) + 1;
      if (reason === "ui") this.stepsBack += 1;
      this.strike = null;
      this.anim = {
        from: this.angle,
        start: now,
        segs: [{ to: REST, dur: 300, ease: easeOutCubic }],
      };
      this.mode = "gap";
      this.nextAt = now;
      this.stalled = false;
      this.scene.kick("release", now);
      this.o.onVoid(this.index, [...this.attempts], this.stepsBack);
    }
    if (this.mode === "deathblow" && this.dbTapped === null && this.lastMarkGone(now)) {
      this.resolveDeathblow(now);
    }
    if (this.mode === "deathblow" && this.dbTapped === null) {
      // A mark that has gone by unanswered spent the slip, held or not.
      if (this.dbAttempt === 0 && now >= this.dbMark + DEATHBLOW_WINDOW_MS) this.useSlip();
      // The rhythm is fixed, with nothing to reroll: the count starts again.
      this.mode = "gap";
      this.nextAt = now;
      // The warm-up owes its Deathblow again, too.
      this.sparBlow = false;
      this.scene.deathblowCancel();
      this.scene.kick("release", now);
    }
    if (this.mode === "gap" && Number.isFinite(this.nextAt)) this.owedWait = Math.max(0, this.nextAt - now);
    this.nextAt = Number.POSITIVE_INFINITY;
  }

  /** Release a hold. The fight restarts once no hold is left. */
  resume(reason: HoldReason = "ui"): void {
    if (!this.holds.delete(reason) || this.holds.size > 0) return;
    this.idle = 0;
    const now = performance.now();
    if (this.mode === "intro" || this.mode === "gap") {
      // A break cut short is given back: phase two never turns over a raised blade.
      this.nextAt = now + Math.max(GAP_MS, this.owedWait);
      this.owedWait = 0;
      // Back at the top of a round: its rhythm is played again, as its name is shown again.
      if (this.mode === "gap" && !this.owed && !this.o.spar && this.index < this.shape.total && this.index % this.shape.perRound === 0) {
        this.motif(roundOf(this.index, this.shape), (this.nextAt - now) / 1000 - 1.25);
      }
    } else if (this.mode === "outro") {
      this.nextAt = now + 400;
    }
  }

  /**
   * Register a tap. `timeStamp` is the event's own timestamp (pointerdown or
   * keydown), which shares a clock with performance.now().
   */
  tap(timeStamp: number): void {
    if (this.paused) return;
    const now = performance.now();
    // Guard against browsers that report a different time origin.
    const t = Math.abs(timeStamp - now) < 2000 ? timeStamp : now;
    if (this.mode === "deathblow") {
      if (this.dbTapped !== null || t - this.dbT0 < DEATHBLOW_DEAF_MS) return;
      // A tap that was on time for the first mark but reached us after the frame
      // loop had already timed it out into the retry still counts for the first
      // mark. (A slip spent by an early tap is never undone.)
      const first = this.dbMark - DEATHBLOW_BEAT_MS;
      if (
        this.dbAttempt === 1 &&
        this.dbSlipAt !== null &&
        this.dbSlipAt >= first + DEATHBLOW_WINDOW_MS &&
        Math.abs(t - first) <= DEATHBLOW_WINDOW_MS
      ) {
        this.dbAttempt = 0;
        this.dbSlipAt = null;
        this.slipSpent = false;
        this.dbMark -= DEATHBLOW_BEAT_MS;
      }
      if (this.dbAttempt === 0 && !this.slipSpent) {
        // Past the first window the frame loop spends the slip; this tap was a straggler.
        if (t - this.dbMark > DEATHBLOW_WINDOW_MS) return;
      } else if (this.dbAttempt === 1 && t - (this.dbMark - DEATHBLOW_BEAT_MS) < DEATHBLOW_RETRY_DEAF_MS) {
        // Still the first mark's aftermath: it must not spend the retry.
        return;
      }
      if (t - this.dbMark > DEATHBLOW_LATE_MS) return;
      this.scene.tapAck(now, this.layout);
      if (this.dbAttempt === 0 && !this.slipSpent && Math.abs(t - this.dbMark) > DEATHBLOW_WINDOW_MS) {
        // An early miss spends the slip at once and the retry starts.
        this.spendSlip(now);
        return;
      }
      this.dbTapped = t;
      // Resolve on the mark (or now, if the tap was late), like a strike. A tap too
      // early to land is answered at once: there is nothing left to wait for.
      const wasted = this.dbMark - t > DEATHBLOW_WINDOW_MS;
      if (wasted) this.o.audio.hush();
      if (wasted || t >= this.dbMark) this.resolveDeathblow(now);
      return;
    }
    if ((this.mode === "gap" || this.mode === "outro") && this.unanswered) {
      const { index, impactAt, meter } = this.unanswered;
      this.unanswered = null;
      if (t - impactAt <= LATE_ANSWER_MS) {
        // It was an answer: say how late, not "no tap". Past the window it is worth
        // nothing. A tap that was in time, and only reached us late, keeps its score.
        this.idle = 0;
        this.lastOffset = t - impactAt;
        this.scene.whiffEarly(now);
        const result = makeResult(t - impactAt);
        if (result.score > 0 && !this.o.spar) {
          this.stagger = staggerStep(meter, index, result.score, this.shape);
          this.o.onStagger?.(this.stagger);
          if (this.mode === "outro" && this.stagger.brokeAt !== null) {
            // The blow that broke it only reached us late: the Deathblow is owed after all.
            this.owed = true;
            this.mode = "gap";
            this.nextAt = now + FINALE_BREATH_MS;
          }
        }
        this.o.onLate?.(index, result);
        return;
      }
    }
    if (this.mode === "gap") this.scene.whiffEarly(now);
    if (this.mode !== "strike" || !this.strike || this.locked) return;
    if (this.o.spar && this.index < this.o.spar.demos) return;
    // The blade is still going up: nothing to parry yet, so nothing is spent.
    if (t - this.t0 < RAISE_MS) {
      this.scene.whiffEarly(now);
      return;
    }
    this.idle = 0;
    const offset = t - this.impactAt;
    this.lastOffset = offset;
    this.locked = makeResult(offset);

    // Acknowledge every tap at once, whatever its grade: the guard line
    // answers, and a ghost blade shows where the blade was versus the line.
    this.scene.tapAck(now, this.layout);
    if (this.locked.score < 95) this.scene.ghost(now, this.currentAngle(now));
    if (this.locked.score === 0 && offset < 0) {
      this.scene.whiffEarly(now);
      this.o.audio.whiff();
    } else if (offset < -EARLY_TICK_MS) {
      // Answer the thumb now; the clash itself waits for the steel.
      this.o.audio.tick();
      this.vibrate(6);
    }

    this.o.onResult(this.index, this.locked, drawnBy(this.strike, offset));
    // Late taps land on a blade that is already on the line: resolve now.
    // Early taps resolve on the impact frame, when the blade arrives.
    if (t >= this.impactAt) this.resolveFx(now);
  }

  debug(): DebugInfo {
    const now = performance.now();
    const s = this.strike;
    let phase: string = this.mode;
    if (this.mode === "strike" && s) phase = bladePose(s, now - this.t0).phase;
    if (this.mode === "deathblow") phase = `deathblow${this.dbAttempt === 1 ? " retry" : ""} (mark in ${Math.round(this.dbMark - now)} ms)`;
    if (this.paused) phase = `${phase} (held)`;
    return {
      phase,
      strike: this.index + 1,
      attempt: this.attempts[this.index] ?? 0,
      holdMs: s?.holdMs ?? null,
      swingMs: s?.swingMs ?? null,
      feintAtMs: s?.feint?.atMs ?? null,
      stallAtMs: s?.stall?.atMs ?? null,
      stallDurMs: s?.stall?.durMs ?? null,
      impactAt: s ? this.impactAt : null,
      toImpact: s ? this.impactAt - now : null,
      lastOffset: this.lastOffset,
    };
  }

  private moveOf(round: number): Move {
    return moveFor(this.day.moves[round], this.shape.perRound);
  }

  /** The rhythm of a round's move, `at` seconds from now. */
  private motif(round: number, at: number): void {
    this.o.audio.motif(this.moveOf(round), this.shape.perRound, this.o.boss.interlude.kind, at);
  }

  private beginStrike(now: number): void {
    if (this.o.spar) {
      this.strike = this.o.spar.next(this.index);
      if (!this.strike && this.o.spar.deathblow && !this.sparBlow) {
        // The lesson ends the way a fight does.
        this.sparBlow = true;
        this.beginDeathblow(now);
        return;
      }
      if (!this.strike) {
        this.mode = "outro";
        this.nextAt = now;
        return;
      }
    } else {
      this.strike = generateEncounter(this.o.seed, this.o.boss, this.attempts, this.day)[this.index];
    }
    this.t0 = now;
    // The answer is fixed here, before anything moves. A stall is already in it.
    this.impactAt = now + impactOffsetMs(this.strike);
    this.locked = null;
    this.fxDone = false;
    this.whooshed = false;
    this.feintWhooshed = false;
    this.stallDipped = false;
    this.glinted = false;
    this.resumeWhooshed = false;
    this.stalled = false;
    this.raiseFrom = this.currentAngle(now);
    this.anim = null;
    this.mode = "strike";
    this.scene.kick("strikeStart", now);
    this.o.onStrikeStart(this.index);
  }

  /** Sparks, sound and blade reaction at the moment steel meets (or fails to). */
  private resolveFx(now: number): void {
    if (this.fxDone) return;
    this.fxDone = true;
    const result = this.locked;
    const score = result?.score ?? 0;
    const offset = result?.offset ?? null;
    const audio = this.o.audio;
    const from = this.angle;
    const impact = this.layout.impactAngle;
    const rest = (ease: (t: number) => number, dur: number): Seg => ({ to: REST, dur, ease });

    if (score >= 95) {
      this.trueStreak += 1;
      this.scene.perfect(now, this.layout, this.trueStreak);
      this.scene.kick("true", now);
      audio.trueStrike(this.trueStreak);
      this.vibrate([18, 30, 36]);
      this.anim = { from, start: now, segs: [rest(easeOutBackC(1.9), 420)] };
    } else {
      this.trueStreak = 0;
      if (score >= 75) {
        this.scene.clean(now, this.layout);
        this.scene.kick("clean", now);
        audio.clang(score);
        this.vibrate(14);
        this.anim = { from, start: now, segs: [rest(easeOutBackC(1.9 * 0.8), 420)] };
      } else if (score >= 40) {
        this.scene.glancing(now, this.layout);
        this.scene.kick("glancing", now);
        audio.scrape();
        this.vibrate(10);
        // Slides about 4 degrees past the line, then scrapes back.
        this.anim = {
          from,
          start: now,
          segs: [{ to: impact + rad(4), dur: 110, ease: easeOutCubic }, rest(easeOutCubic, 380)],
        };
      } else if (score > 0) {
        this.scene.grazed(now, this.layout);
        this.scene.kick("grazed", now);
        audio.clack();
        this.vibrate(10);
        // Clips about 8 degrees past the line.
        this.anim = {
          from,
          start: now,
          segs: [{ to: impact + rad(8), dur: 90, ease: easeOutCubic }, rest(easeOutCubic, 420)],
        };
      } else {
        const early = offset !== null && offset < 0;
        // One long, dull buzz: nothing like the crisp ones a parry gives.
        this.vibrate(70);
        if (early) {
          // The tap cut empty air (whiff played at tap time); now the blade lands unopposed.
          this.scene.unopposed(now, this.layout);
          this.scene.kick("late", now);
          audio.thud();
        } else {
          this.scene.bite(now, this.layout);
          this.scene.kick(offset === null ? "unanswered" : "late", now);
          audio.crack();
          audio.thud();
        }
        this.anim = {
          from,
          start: now,
          segs: [{ to: impact + rad(24), dur: 240, ease: easeOutCubic }],
        };
      }
    }

    if (offset === null) this.idle += 1;
    this.unanswered = offset === null ? { index: this.index, impactAt: this.impactAt, meter: this.stagger } : null;

    if (this.o.spar) {
      this.nextAt = now + GAP_MS;
      this.strike = null;
      this.stalled = false;
      this.index += 1;
      this.mode = "gap";
      if (this.paused) this.nextAt = Number.POSITIVE_INFINITY;
      return;
    }

    // Stagger: fold this result into the meter (the same pure step a resume replays).
    const before = this.stagger;
    this.stagger = staggerStep(before, this.index, score, this.shape);
    if (this.stagger !== before) this.o.onStagger?.(this.stagger);
    if (before.brokeAt === null && this.stagger.brokeAt !== null) this.owed = true;

    // This is what guarantees the run length (see pacing.ts).
    this.nextAt = nextStrikeAt(this.index, this.shape, this.t0, now, this.pad);
    if (isRoundEnd(this.index, this.shape)) {
      const round = roundOf(this.index, this.shape);
      // The between-round beat. It runs inside the break and is fixed before the
      // next strike exists, so it can say nothing about that strike's timing.
      if (this.index < this.shape.total - 1) {
        const shift = isPhaseShift(round + 1);
        this.scene.interlude(round, now, shift);
        // Held already (the dialog came up while a tapped blow was still falling): no sound.
        if (!this.paused) this.o.audio.interlude(this.o.boss.interlude.kind, shift);
        // The next round's motif, after the beat (and after the turn, before phase two).
        if (!this.paused) this.motif(round + 1, shift ? 3.75 : 1.8);
      }
      this.o.onRoundEnd?.(round);
    }

    this.strike = null;
    this.stalled = false;
    this.index += 1;
    if (this.index >= this.shape.total && !this.owed) {
      this.mode = "outro";
      this.nextAt = now + OUTRO_MS;
    } else {
      // A Deathblow owed after the final strike gets its turn before the outro,
      // after a held breath: the guardian drops before the count begins.
      this.mode = "gap";
      if (this.index >= this.shape.total) this.nextAt = now + FINALE_BREATH_MS;
    }
    if (this.mode === "gap" && this.idle >= IDLE_STRIKES && !this.paused) {
      // The phone was put down. Do not play the rest of the day out to nobody.
      this.holds.add("idle");
      this.o.audio.hush();
      this.o.onHeld?.("idle");
    }
    // Held (by the line above, or a tapped strike that was already locked when
    // the player stepped away): wait for the player to come back.
    if (this.paused) {
      if (this.mode === "gap") this.owedWait = Math.max(0, this.nextAt - now);
      this.nextAt = Number.POSITIVE_INFINITY;
    }
  }

  /** The guardian staggers: heartbeat beats count down to the mark. */
  private beginDeathblow(now: number): void {
    this.mode = "deathblow";
    this.dbT0 = now;
    this.dbMark = now + DEATHBLOW_LEAD_MS;
    this.dbTapped = null;
    // Always the whole Deathblow with the slip unused (also after a pause).
    this.dbAttempt = 0;
    this.dbSlipAt = null;
    this.anim = { from: this.angle, start: now, segs: [{ to: REST + rad(10), dur: 420, ease: easeOutCubic }] };
    this.scene.deathblowStart(now);
    this.scene.kick("stagger", now);
    this.o.audio.heartbeats(DEATHBLOW_LEAD_MS / 1000, DEATHBLOW_BEATS);
    this.o.onDeathblowStart?.();
  }

  private useSlip(): void {
    if (this.slipSpent) return;
    this.slipSpent = true;
    this.o.onDeathblowSlip?.();
  }

  /** No mark is left to answer: the window of the last one has closed. */
  private lastMarkGone(now: number): boolean {
    return (this.dbAttempt === 1 || this.slipSpent) && now >= this.dbMark + DEATHBLOW_WINDOW_MS;
  }

  /** The first attempt missed: schedule the retry one beat later, one extra heartbeat. */
  private spendSlip(now: number): void {
    this.dbAttempt = 1;
    this.dbSlipAt = now;
    this.dbMark = deathblowRetryMark(this.dbMark);
    this.dbTapped = null;
    this.scene.deathblowSlip(now, this.layout);
    this.o.audio.slip();
    this.o.audio.heartbeats((this.dbMark - now) / 1000, 1);
    this.useSlip();
  }

  private resolveDeathblow(now: number): void {
    if (this.mode !== "deathblow") return;
    const result = judgeDeathblow(this.dbTapped === null ? null : this.dbTapped - this.dbMark, this.slipSpent);
    this.owed = false;
    if (result.landed) {
      this.scene.deathblowLanded(now, this.layout);
      this.scene.kick("deathblow", now);
      this.o.audio.deathblow(true, this.index >= this.shape.total);
      this.vibrate([30, 40, 80]);
    } else {
      this.scene.deathblowFailed(now, this.layout);
      this.scene.kick("late", now);
      this.o.audio.deathblow(false);
    }
    this.anim = { from: this.angle, start: now, segs: [{ to: REST, dur: 500, ease: easeOutCubic }] };
    this.o.onDeathblow?.(result);
    if (this.index >= this.shape.total) {
      this.mode = "outro";
      this.nextAt = now + OUTRO_MS + 600;
      if (result.landed) {
        this.fellAt = now + FALL_DELAY_MS;
        this.nextAt = now + FALL_OUTRO_MS;
        this.scene.fall(this.fellAt, FALL_MS);
        // The sword goes with the hand that held it.
        this.anim.segs.push({ to: rad(174), dur: 900, ease: (t) => t * t });
      }
    } else {
      this.mode = "gap";
      // A longer beat after the climax, then the fight goes on.
      this.nextAt = now + GAP_MS + 900;
    }
    if (this.paused) this.nextAt = Number.POSITIVE_INFINITY;
  }

  private presence(now: number): number {
    const here = Math.min(1, (now - this.startedAt) / (INTRO_MS * 0.8));
    if (this.fellAt === null || now <= this.fellAt) return here;
    return here * Math.max(0, 1 - (now - this.fellAt) / FALL_MS);
  }

  private vibrate(pattern: number | number[]): void {
    try {
      navigator.vibrate?.(pattern);
    } catch {
      // unsupported
    }
  }

  private currentAngle(now: number): number {
    if (this.mode === "strike" && this.strike) {
      const elapsed = now - this.t0;
      const pose = bladePose(this.strike, elapsed);
      if (pose.phase === "raise") {
        return this.raiseFrom + (RAISED - this.raiseFrom) * pose.raise;
      }
      if (pose.phase === "impact") {
        // Blade bears down on the line until it is answered or breaks through.
        const press = Math.min(1, (now - this.impactAt) / MISS_WINDOW_MS);
        return this.layout.impactAngle + rad(2.5) * press;
      }
      return RAISED + (this.layout.impactAngle - RAISED) * pose.swing;
    }
    if (this.anim) return animAngle(this.anim, now);
    return this.angle;
  }

  private onVisibility = (): void => {
    if (document.hidden) this.pause("hidden");
    // With the last blow already struck there is nothing to wait for.
    else if (this.o.onHeld && this.mode !== "outro") this.o.onHeld("hidden");
    else this.resume("hidden");
  };

  /**
   * Something took the taps away and left the page in sight: a call banner, the
   * notification shade, another window. Wait for a tap, like after a hidden tab.
   */
  private onBlur = (): void => {
    if (!this.o.onHeld || this.mode === "outro" || this.mode === "done") return;
    this.pause("hidden");
    this.o.onHeld("hidden");
  };

  /** How far ahead of the clock to draw, so the blade is seen where it is. */
  private get displayLead(): number {
    return Math.min(DISPLAY_LEAD_MAX_MS, this.frameMs * DISPLAY_LEAD_FRAMES);
  }

  private frame = (frameTime: number): void => {
    if (this.destroyed) return;
    // rAF timestamps can trail performance.now(); never draw the past.
    const now = Math.max(frameTime, performance.now());
    if (this.lastFrameAt > 0) {
      const d = frameTime - this.lastFrameAt;
      if (d > 2 && d < 50) this.frameMs += (d - this.frameMs) * 0.08;
    }
    this.lastFrameAt = frameTime;
    const lead = this.displayLead;
    // Sound also arrives late, by much more over Bluetooth. Cues start that much early.
    const heard = typeof this.o.audio.latencyMs === "number" ? this.o.audio.latencyMs : 0;

    if ((this.mode === "intro" || this.mode === "gap") && now >= this.nextAt) {
      if (this.owed) this.beginDeathblow(now);
      else if (this.o.spar || this.index < this.shape.total) this.beginStrike(now);
      else {
        this.mode = "outro";
        this.nextAt = now + OUTRO_MS;
      }
    } else if (this.mode === "outro" && now >= this.nextAt) {
      this.mode = "done";
      this.o.onComplete();
    }

    // A slow phone gets fewer pixels, changed over only while no blade is up.
    const strain = Math.min(PIXELS.length - 1, this.scene.strain);
    if (this.mode === "gap" && strain !== this.coarse) {
      const was = PIXELS[this.coarse];
      this.coarse = strain;
      if (PIXELS[strain] !== was) this.resize();
    }

    if (this.mode === "strike" && this.strike) {
      const s = this.strike;
      const holdT = now - this.t0 - RAISE_MS;
      const swingT = holdT - s.holdMs;
      if (s.feint && !this.feintWhooshed && holdT >= s.feint.atMs - heard && holdT < s.holdMs) {
        this.feintWhooshed = true;
        this.o.audio.whoosh(s.feint.durMs * 0.5, 0.45);
      }
      if (!this.glinted && holdT >= s.holdMs - lead) {
        // The edge catches the light only when a blow is real.
        this.glinted = true;
        this.scene.glint(now);
      }
      if (!this.whooshed && holdT >= s.holdMs - heard) {
        this.whooshed = true;
        // With a stall the first whoosh only covers the travel before the hang.
        this.o.audio.whoosh(s.stall ? s.stall.atMs : s.swingMs, s.stall ? 0.7 : 1);
      }
      if (s.stall) {
        const pose = bladePose(s, now + lead - this.t0);
        if (this.stalled && !pose.stalled) this.scene.glint(now);
        this.stalled = pose.stalled;
        // Audio only: muffle the drone while the blade hangs.
        if (pose.stalled && !this.stallDipped) {
          this.stallDipped = true;
          this.o.audio.dip(s.stall.durMs);
        }
        if (!this.resumeWhooshed && swingT >= s.stall.atMs + s.stall.durMs - heard) {
          this.resumeWhooshed = true;
          this.o.audio.whoosh(s.swingMs - s.stall.atMs, 1.1);
        }
      }
      if (now >= this.impactAt && this.o.spar && this.index < this.o.spar.demos && !this.locked) {
        this.locked = makeResult(0);
        this.o.onResult(this.index, this.locked);
      }
      if (now >= this.impactAt && this.locked) {
        this.angle = this.layout.impactAngle;
        this.resolveFx(now);
      } else if (now >= this.impactAt + MISS_WINDOW_MS) {
        this.angle = this.currentAngle(now);
        this.locked = makeResult(null);
        this.o.onResult(this.index, this.locked);
        this.resolveFx(now);
      }
    }

    if (this.mode === "deathblow") {
      if (this.dbTapped !== null && now >= this.dbMark) this.resolveDeathblow(now);
      else if (this.dbAttempt === 0 && !this.slipSpent && this.dbTapped === null && now >= this.dbMark + DEATHBLOW_WINDOW_MS) {
        // No tap on the first mark: the slip is spent and the retry starts.
        this.spendSlip(now);
      } else if ((this.dbAttempt === 1 || this.slipSpent) && now >= this.dbMark + DEATHBLOW_LATE_MS) {
        this.resolveDeathblow(now);
      }
    }

    this.angle = this.currentAngle(this.mode === "strike" ? now + lead : now);

    // Motion trail: where the blade was ~70ms ago, only while it is moving down.
    this.history.push([now, this.angle]);
    while (this.history.length > 2 && this.history[1][0] < now - 70) this.history.shift();
    const old = this.history[0][1];
    const trailFrom = this.angle - old > 0.06 ? old : null;

    const inStrike = this.mode === "strike";
    this.scene.draw(this.ctx, this.layout, {
      now,
      angle: this.angle,
      trailFrom,
      presence: this.presence(now),
      menace: inStrike ? 1 : 0.3,
      stalled: this.stalled && inStrike,
      deathblow:
        this.mode === "deathblow"
          ? {
              t0: this.dbT0 - lead,
              mark: this.dbMark - lead,
              slipAt: this.dbSlipAt === null ? null : this.dbSlipAt - lead,
            }
          : null,
      pixelRatio: this.dpr,
    });

    this.raf = requestAnimationFrame(this.frame);
  };
}
