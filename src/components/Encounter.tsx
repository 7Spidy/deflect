"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Lie } from "@/game/advice";
import type { GameAudio } from "@/game/audio";
import type { Boss } from "@/game/bosses";
import { FREE_VOIDS, isPhaseShift, ROUNDS_PER_RUN } from "@/game/config";
import { deathblowBeat } from "@/game/copy";
import { Engine, type HoldReason } from "@/game/engine";
import { moveFor, planDay } from "@/game/moves";
import { runScore, type StrikeResult } from "@/game/scoring";
import { roundOf, shapeFor } from "@/game/shape";
import { staggerTrack, type DeathblowResult, type StaggerState } from "@/game/stagger";
import LeaveDialog, { type BlowPaid } from "./LeaveDialog";
import RoundBar from "./RoundBar";
import StaggerBar from "./StaggerBar";
import { guardBack } from "./guardBack";
import { bindTaps } from "./tapSurface";
import { MuteToggle } from "./ui";

export interface EncounterProps {
  boss: Boss;
  seed: string;
  mode: "daily" | "practice";
  initialResults: StrikeResult[];
  /** The Deathblow, if this run already played it. */
  initialDeathblow: DeathblowResult | null;
  attempts: number[];
  /** Blows already taken back by pausing (daily only). */
  stepsBack: number;
  /** The Deathblow's slip was spent before the player left (daily only). */
  slipSpent: boolean;
  /** Still in their first few fights: explain the meter. */
  learning: boolean;
  debug: boolean;
  audio: GameAudio;
  muted: boolean;
  onToggleMute: () => void;
  onStrikeStart: (index: number) => void;
  onResult: (index: number, result: StrikeResult) => void;
  onVoid: (index: number, attempts: number[], stepsBack: number) => void;
  onDeathblow: (result: DeathblowResult) => void;
  onSlip: () => void;
  onComplete: (results: StrikeResult[], deathblow: DeathblowResult | null, attempts: number[]) => void;
  /** The player left the fight. Daily progress is already saved by onResult/onVoid. */
  onCancel: () => void;
}

interface Feedback {
  id: number;
  title: string;
  detail: string;
  tone: string;
}

interface Banner {
  id: number;
  /** The round just fought, or null when this only repeats what comes next. */
  done: { round: number; avg: number } | null;
  /** The next round's move and its rhythm: the guardian's telegraph. */
  next: { name: string; hint: string } | null;
  /** What the last round is for, or how it ended. */
  stakes: string | null;
  leaving: boolean;
}

/** The one thing the end of the fight turns on, said when it matters. */
function stakesFor(finale: boolean, roundsLeft: number, meter: StaggerState, learning: boolean): string | null {
  if (!finale) return null;
  // The bar has just dropped for the first time. Unexplained, that looks like a fault.
  if (learning && roundsLeft === ROUNDS_PER_RUN - 1) return "It catches its breath: half its stagger is gone.";
  if (roundsLeft > 1) return null;
  if (roundsLeft === 1) return "The last round moves its stagger most. End past the mark and you strike last.";
  return meter.brokeAt === null ? "It keeps its feet." : null;
}

const fallsVerb = (boss: Boss) => (boss.name.endsWith("Twins") ? "fall" : "falls");

/** Shown while the guardian turns into its second phase. */
interface PhaseCard {
  id: number;
  line: string;
  rgb: readonly [number, number, number];
  leaving: boolean;
}

/** Consecutive True deflects ending at the last entry. */
function trailingTrue(results: readonly StrikeResult[]): number {
  let n = 0;
  for (let i = results.length - 1; i >= 0 && results[i]?.score >= 95; i--) n++;
  return n;
}

function feedbackFor(result: StrikeResult, id: number, streak: number, lie: Lie = null): Feedback {
  const { offset, score } = result;
  if (offset === null) {
    return { id, title: "Unanswered", detail: "No tap", tone: "text-blood" };
  }
  const ms = Math.round(Math.abs(offset));
  const detail = ms === 0 ? "0 ms, dead on" : `${ms} ms ${offset < 0 ? "early" : "late"}`;
  if (score >= 95) {
    return {
      id,
      title: "True",
      detail: streak >= 3 ? `${detail}  x${streak}` : detail,
      tone: "text-gold-bright",
    };
  }
  if (score >= 75) return { id, title: "Clean", detail, tone: "text-moss" };
  if (score >= 40) return { id, title: "Glancing", detail, tone: "text-ember" };
  if (score > 0) return { id, title: "Grazed", detail, tone: "text-ash" };
  return { id, title: lie === "feint" ? "A false start" : lie === "stall" ? "It still hung" : offset < 0 ? "Too early" : "Too late", detail, tone: "text-blood" };
}

export default function Encounter(props: EncounterProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const debugRef = useRef<HTMLPreElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const dialogOpenRef = useRef(false);
  const heldRef = useRef(false);
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    propsRef.current = props;
  });

  const [results, setResults] = useState<StrikeResult[]>(props.initialResults);
  const [active, setActive] = useState<number | null>(null);
  const [intro, setIntro] = useState(true);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  /** A strike was taken back; the text says so. */
  const [voided, setVoided] = useState<string | null>(null);
  /** What pausing just did to the blow in flight, for the leave dialog. */
  const [paid, setPaid] = useState<BlowPaid>(null);
  const paidRef = useRef<BlowPaid>(null);
  const landedRef = useRef(false);
  const remindRef = useRef<() => void>(() => undefined);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [phaseCard, setPhaseCard] = useState<PhaseCard | null>(null);
  const [stagger, setStagger] = useState<StaggerState>(() => staggerTrack(props.initialResults, shapeFor(props.seed)));
  const [deathblow, setDeathblow] = useState<DeathblowResult | null>(props.initialDeathblow);
  const [staggered, setStaggered] = useState(false);
  /** The Deathblow ended the fight: the guardian goes down. */
  const [fallen, setFallen] = useState(false);
  const shape = shapeFor(props.seed);
  const day = useMemo(() => planDay(props.seed, props.boss), [props.seed, props.boss]);
  /** Coming back mid-fight: the move of the round being taken up again. */
  const resumed = moveFor(day.moves[Math.min(ROUNDS_PER_RUN - 1, roundOf(props.initialResults.length, shape))], shape.perRound);
  const [dialogOpen, setDialogOpen] = useState(false);
  /** Why the fight is waiting for a tap, if it is. */
  const [held, setHeld] = useState<HoldReason | null>(null);
  const [sideways, setSideways] = useState(false);

  // Hold the fight and ask. A tapped strike that is already in flight is not voided.
  const openLeave = useCallback(() => {
    if (dialogOpenRef.current) return;
    dialogOpenRef.current = true;
    paidRef.current = null;
    engineRef.current?.pause();
    setPaid(paidRef.current);
    setDialogOpen(true);
  }, []);

  const keepFighting = useCallback(() => {
    dialogOpenRef.current = false;
    setDialogOpen(false);
    remindRef.current();
    engineRef.current?.resume();
  }, []);

  const comeBack = useCallback(() => {
    propsRef.current.audio.unlock();
    heldRef.current = false;
    setHeld(null);
    remindRef.current();
    const engine = engineRef.current;
    engine?.resume("hidden");
    engine?.resume("idle");
    engine?.resume("rotate");
  }, []);

  useEffect(() => {
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    if (!surface || !canvas) return;
    const p = propsRef.current;
    const plan = planDay(p.seed, p.boss);
    const fight = shapeFor(p.seed);
    let meter = staggerTrack(p.initialResults, fight);
    const collected: StrikeResult[] = [...p.initialResults];
    let tries = [...p.attempts];
    let blow: DeathblowResult | null = p.initialDeathblow;
    let feedbackId = 0;
    let bannerId = 0;
    const timers = new Set<number>();
    let cardTimer = 0;
    const later = (fn: () => void, ms: number): number => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    };

    // Coming back at the top of a round: its telegraph was shown before the break, so show it again.
    remindRef.current = () => {
      const i = collected.length;
      if (i >= fight.total || i % fight.perRound !== 0) return;
      const round = roundOf(i, fight);
      const next = moveFor(plan.moves[round], fight.perRound);
      // Held as the guardian was turning: its line comes along, in place of the card.
      const stakes = isPhaseShift(round) ? propsRef.current.boss.phaseTwo.line : null;
      setBanner({ id: ++bannerId, done: null, next, stakes, leaving: false });
    };

    const engine = new Engine({
      canvas,
      boss: p.boss,
      seed: p.seed,
      startIndex: p.initialResults.length,
      attempts: p.attempts,
      priorTrueStreak: trailingTrue(p.initialResults),
      stagger: meter,
      deathblow: p.initialDeathblow,
      slipSpent: p.slipSpent,
      stepsBack: p.stepsBack,
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      audio: p.audio,
      onStrikeStart: (index) => {
        setIntro(false);
        setVoided(null);
        setFeedback(null);
        setActive(index);
        // The round banner fades as the next strike begins.
        setBanner((b) => (b ? { ...b, leaving: true } : b));
        setPhaseCard((c) => (c ? { ...c, leaving: true } : c));
        later(() => {
          setBanner(null);
          setPhaseCard(null);
        }, 400);
        propsRef.current.onStrikeStart(index);
      },
      onResult: (index, result, lie) => {
        collected[index] = result;
        setResults([...collected]);
        setActive(null);
        setFeedback(feedbackFor(result, ++feedbackId, trailingTrue(collected.slice(0, index + 1)), lie));
        propsRef.current.onResult(index, result);
        // Holding the fight closed this blow: it had landed already, or the free steps back are gone.
        if (dialogOpenRef.current && result.offset === null) paidRef.current = landedRef.current ? "landed" : "counted";
      },
      onLate: (index, result) => {
        collected[index] = result;
        setResults([...collected]);
        setFeedback(feedbackFor(result, ++feedbackId, 0));
        propsRef.current.onResult(index, result);
      },
      onRoundEnd: (round) => {
        const from = round * fight.perRound;
        const mine = collected.slice(from, from + fight.perRound);
        const id = ++bannerId;
        const nextRound = round + 1;
        const next = nextRound < ROUNDS_PER_RUN ? moveFor(plan.moves[nextRound], fight.perRound) : null;
        const stakes = stakesFor(fight.finale, ROUNDS_PER_RUN - nextRound, meter, p.learning);
        const shift = isPhaseShift(nextRound);
        setBanner({ id, done: { round: round + 1, avg: runScore(mine) }, next, stakes, leaving: false });
        // It stays to be read until the next blade goes up (onStrikeStart), or the phase turns.
        if (shift) later(() => setBanner((b) => (b && b.id === id ? { ...b, leaving: true } : b)), 2200);
        if (shift) {
          // The guardian turns (see PHASE_PEAK in arena.ts): its line takes the banner's place.
          const boss = propsRef.current.boss;
          cardTimer = later(() => setPhaseCard({ id, line: boss.phaseTwo.line, rgb: boss.phaseTwo.eye, leaving: false }), 2600);
        }
      },
      onVoid: (index, attempts, stepsBack) => {
        const last = dialogOpenRef.current && stepsBack >= FREE_VOIDS;
        tries = attempts;
        paidRef.current = last ? "last" : "void";
        setActive(null);
        setFeedback(null);
        setVoided(last ? "It will come again, changed. The next one you step out of counts." : "That strike is void and will come again, changed.");
        propsRef.current.onVoid(index, attempts, stepsBack);
      },
      onPause: (landed) => {
        landedRef.current = landed;
        setStaggered(false);
        // A phase card still on its way must not arrive over the next blade.
        window.clearTimeout(cardTimer);
        timers.delete(cardTimer);
        setPhaseCard(null);
      },
      onHeld: (reason) => {
        setVoided(null);
        heldRef.current = true;
        setHeld(reason);
      },
      onStagger: (st) => {
        meter = st;
        setStagger(st);
      },
      onDeathblowStart: () => {
        setIntro(false);
        setVoided(null);
        setFeedback(null);
        setBanner(null);
        setPhaseCard(null);
        setStaggered(true);
      },
      onDeathblowSlip: () => {
        setFeedback({ id: ++feedbackId, title: "Slip", detail: "One more beat", tone: "text-ash" });
        propsRef.current.onSlip();
      },
      onDeathblow: (result) => {
        blow = result;
        setStaggered(false);
        setDeathblow(result);
        const ms = result.offset === null ? null : Math.round(Math.abs(result.offset));
        setFeedback({
          id: ++feedbackId,
          title: result.landed ? "Deathblow" : "It recovers",
          detail:
            (ms === null
              ? "No tap"
              : ms === 0
                ? "0 ms, dead on"
                : `${ms} ms ${(result.offset ?? 0) < 0 ? "early" : "late"}`) + (result.slipped ? ", one slip" : ""),
          tone: result.landed ? "text-gold-bright" : "text-blood",
        });
        if (result.landed && fight.finale) later(() => setFallen(true), 1100);
        propsRef.current.onDeathblow(result);
      },
      onComplete: () => propsRef.current.onComplete([...collected], blow, tries),
    });
    engineRef.current = engine;
    engine.start();
    p.audio.startDrone();

    const unbind = bindTaps(
      surface,
      (t) => {
        propsRef.current.audio.unlock();
        engine.tap(t);
      },
      // With a dialog or the "tap when ready" cover up, Space belongs to its button.
      () => dialogOpenRef.current || heldRef.current,
    );
    const onKeyDown = (e: KeyboardEvent) => {
      // The dialog handles its own Escape; otherwise Escape asks to leave.
      if (e.key !== "Escape" || dialogOpenRef.current) return;
      e.preventDefault();
      openLeave();
    };
    window.addEventListener("keydown", onKeyDown);

    // A swipe from the edge is "back" on a phone, and a thumb does it by accident.
    // Ask before leaving, the same as the cross in the corner.
    const releaseBack = guardBack(openLeave);

    // Held sideways there is no room to swing: wait for the phone to come upright.
    let lying = false;
    const onSize = () => {
      engine.resize();
      const { width, height } = surface.getBoundingClientRect();
      const now = width > height && height < 480;
      if (now === lying) return;
      lying = now;
      heldRef.current = true;
      setSideways(now);
      if (now) engine.pause("rotate");
      else setHeld("rotate");
    };
    const observer = new ResizeObserver(onSize);
    observer.observe(canvas);

    let debugRaf = 0;
    if (p.debug) {
      const tick = () => {
        const d = engine.debug();
        const f = (v: number | null, digits = 0) => (v === null ? "-" : v.toFixed(digits));
        if (debugRef.current) {
          debugRef.current.textContent = [
            `phase     ${d.phase}`,
            `strike    ${d.strike} (attempt ${d.attempt})`,
            `hold      ${f(d.holdMs)} ms`,
            `swing     ${f(d.swingMs)} ms`,
            `feint at  ${f(d.feintAtMs)} ms`,
            `stall     ${f(d.stallAtMs)} + ${f(d.stallDurMs)} ms`,
            `impact at ${f(d.impactAt, 1)}`,
            `to impact ${f(d.toImpact)} ms`,
            `raw off   ${f(d.lastOffset, 2)} ms`,
          ].join("\n");
        }
        debugRaf = requestAnimationFrame(tick);
      };
      debugRaf = requestAnimationFrame(tick);
    }

    // A phone that sleeps mid-fight hides the page and voids the strike.
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const requestLock = async () => {
      try {
        const next = (await navigator.wakeLock?.request("screen")) ?? null;
        if (gone) void next?.release().catch(() => undefined);
        else lock = next;
      } catch {
        // unsupported, or the browser refused: the fight still works
      }
    };
    void requestLock();
    const onVisible = () => {
      if (document.visibilityState === "visible") void requestLock();
      else propsRef.current.audio.suspend();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
      timers.forEach((id) => window.clearTimeout(id));
      cancelAnimationFrame(debugRaf);
      observer.disconnect();
      window.removeEventListener("keydown", onKeyDown);
      releaseBack();
      unbind();
      engine.destroy();
      engineRef.current = null;
      p.audio.stopDrone();
    };
  }, [openLeave]);

  const { boss, mode } = props;

  const said = feedback ? `${feedback.title}, ${feedback.detail}` : "";
  // One region that is always there: readers skip a live region born with its words.
  const spoken = fallen
    ? `${boss.name} ${fallsVerb(boss)}.`
    : staggered
    ? `Staggered. Strike on the ${deathblowBeat()}.`
    : held
      ? "The fight waits. Tap when you are ready."
      : phaseCard
        ? `Phase two. ${phaseCard.line}`
        : banner
          ? `${said && banner.done ? `${said}. ` : ""}${banner.done ? `Round ${banner.done.round} of ${ROUNDS_PER_RUN}, average ${banner.done.avg}.` : ""}${banner.next ? ` Next, ${banner.next.name}: ${banner.next.hint}.` : ""}${banner.stakes ? ` ${banner.stakes}` : ""}`
          : (voided ?? said);

  return (
    <div ref={surfaceRef} className="game-surface fixed inset-0 z-10 flex justify-center bg-ink">
      <div className="relative h-dvh w-[min(100vw,50dvh)] overflow-hidden">
        <p className="sr-only" role="status" aria-live="polite">
          {spoken}
        </p>
        <div className="stage-edges absolute inset-0" data-parry role="button" tabIndex={0} aria-label="Parry: tap, or press Space, as the blade lands">
          <canvas ref={canvasRef} className="h-full w-full" aria-hidden="true" />
        </div>

        <div className="hud-scrim pointer-events-none absolute inset-x-0 top-0 flex flex-col items-center gap-2 px-14 pt-[max(env(safe-area-inset-top),0.9rem)] pb-10 [@media(max-height:700px)]:gap-1 [@media(max-height:700px)]:pt-[max(env(safe-area-inset-top),0.5rem)]">
          <RoundBar shape={shape} boss={boss} practice={mode === "practice"} results={results} active={active} opening={intro} />
          <StaggerBar shape={shape} state={stagger} deathblow={deathblow} />
          {intro && (
            <p className="fade-in mt-1 text-center text-lg leading-snug text-ash [text-shadow:0_1px_8px_rgba(0,0,0,0.9)]">
              <span className="font-display tracking-[0.14em] text-gold uppercase">{day.omen.name}</span>
              <br />
              <span className="italic">{day.omen.line}</span>
              {props.initialResults.length > 0 && props.initialResults.length < shape.total && (
                <>
                  <br />
                  <span className="text-bone">{resumed.name}</span>: <span className="italic">{resumed.hint}</span>
                </>
              )}
            </p>
          )}
        </div>

        <div className="absolute top-[max(env(safe-area-inset-top),0.5rem)] left-2" data-notap>
          <MuteToggle muted={props.muted} onToggle={props.onToggleMute} compact />
        </div>
        <div className="absolute top-[max(env(safe-area-inset-top),0.5rem)] right-2" data-notap>
          <button
            type="button"
            onClick={openLeave}
            aria-label="Leave the fight"
            className="btn btn-quiet min-h-11 min-w-11 px-3"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        {banner && (
          <div
            key={banner.id}
            className={`card-scrim pointer-events-none absolute inset-x-0 top-[40%] isolate flex flex-col items-center text-center transition-opacity duration-300 [text-shadow:0_1px_10px_rgba(0,0,0,0.95),0_0_2px_rgba(0,0,0,0.9)] ${
              banner.leaving ? "opacity-0" : "opacity-100"
            }`}
            aria-hidden="true"
          >
            {banner.done && (
              <>
                <p className="fade-in font-display text-xl tracking-[0.22em] text-gold-bright uppercase">
                  Round {banner.done.round} of {ROUNDS_PER_RUN}
                </p>
                <p className="fade-in text-xl text-bone tabular-nums">avg {banner.done.avg}</p>
              </>
            )}
            {banner.next && (
              <div className="fade-in mt-3 px-6">
                <p className="text-xl text-bone">
                  <span className="text-ash">Next:</span> {banner.next.name}
                </p>
                <p className="text-lg leading-snug text-bone/85 italic">{banner.next.hint}</p>
              </div>
            )}
            {banner.stakes && <p className="fade-in mt-3 px-6 text-xl leading-snug text-balance text-ember">{banner.stakes}</p>}
          </div>
        )}

        {staggered && (
          <div
            className="card-scrim pointer-events-none absolute inset-x-0 top-[40%] isolate flex flex-col items-center px-6 text-center [text-shadow:0_1px_10px_rgba(0,0,0,0.95)]"
            aria-hidden="true"
          >
            <p className="fade-in font-display text-3xl font-bold tracking-[0.2em] text-blood uppercase">Staggered</p>
            <p className="fade-in mt-1 text-xl text-bone italic">Strike on the {deathblowBeat()}.</p>
          </div>
        )}

        {fallen && (
          <p
            className="fade-in pointer-events-none absolute inset-x-0 top-[40%] px-6 text-center font-display text-3xl leading-snug font-bold tracking-[0.1em] text-balance text-gold-bright uppercase [text-shadow:0_1px_12px_rgba(0,0,0,0.95)]"
            aria-hidden="true"
          >
            {boss.name} {fallsVerb(boss)}
          </p>
        )}

        {phaseCard && (
          <div
            key={`phase-${phaseCard.id}`}
            className={`card-scrim pointer-events-none absolute inset-x-0 top-[40%] isolate flex flex-col items-center px-6 text-center [text-shadow:0_1px_10px_rgba(0,0,0,0.95)] transition-opacity duration-300 ${
              phaseCard.leaving ? "opacity-0" : "opacity-100"
            }`}
            aria-hidden="true"
          >
            <p className="fade-in font-display text-base tracking-[0.3em] text-ash uppercase">Phase two</p>
            <p
              className="fade-in mt-1 font-display text-2xl font-bold tracking-[0.08em] uppercase"
              style={{ color: `rgb(${phaseCard.rgb.join(",")})`, textShadow: `0 0 18px rgba(${phaseCard.rgb.join(",")},0.55)` }}
            >
              {phaseCard.line}
            </p>
          </div>
        )}

        <div
          className={`pointer-events-none absolute inset-x-0 flex flex-col items-center text-center ${
            // The Deathblow counts its beats just under the line.
            staggered ? "top-[88%]" : "top-[83%]"
          }`}
          aria-hidden="true"
        >
          {feedback && (
            <div key={feedback.id} className={`feedback-pop ${feedback.tone}`}>
              <p className="font-display text-2xl font-bold tracking-[0.2em] uppercase">
                {feedback.title}
              </p>
              <p className="text-xl text-bone tabular-nums">{feedback.detail}</p>
            </div>
          )}
          {voided && (
            <p className="fade-in px-6 text-lg text-balance text-ash italic">{voided}</p>
          )}
        </div>

        {intro && (
          <div className="fade-in pointer-events-none absolute inset-x-0 top-[81.5%] bottom-[max(env(safe-area-inset-bottom),0.25rem)] flex flex-col justify-center px-5 text-center">
            <h2 className="font-display text-2xl leading-tight font-bold tracking-[0.1em] text-gold-bright uppercase">{boss.name}</h2>
            <p className="mt-1 text-lg leading-tight text-bone italic">{boss.epitaph}</p>
          </div>
        )}

        {props.debug && (
          <pre
            ref={debugRef}
            className="pointer-events-none absolute top-24 left-2 bg-black/70 p-2 font-mono text-base leading-tight text-moss"
          />
        )}

        {(held || sideways) && (
          <button
            type="button"
            data-notap
            autoFocus
            onClick={sideways ? undefined : comeBack}
            className="fade-in absolute inset-0 z-20 flex w-full cursor-pointer flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center"
          >
            <span className="font-display text-2xl font-bold tracking-[0.14em] text-gold-bright uppercase">
              {sideways ? "Turn it upright" : held === "idle" ? "Still there?" : "The fight waits"}
            </span>
            <span className="text-xl text-bone">
              {sideways ? "The blade needs the height." : "Tap when you are ready."}
            </span>
          </button>
        )}

        {dialogOpen && (
          <LeaveDialog mode={mode} blow={paid} onKeep={keepFighting} onLeave={props.onCancel} />
        )}
      </div>
    </div>
  );
}
