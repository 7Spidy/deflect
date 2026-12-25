"use client";

import { useEffect, useRef, useState } from "react";
import type { GameAudio } from "@/game/audio";
import type { Boss } from "@/game/bosses";
import { deathblowBeat, rulesInBrief } from "@/game/copy";
import { Engine } from "@/game/engine";
import { planDay } from "@/game/moves";
import { newCourse, SPAR_DEMOS, SPAR_GOAL, SPAR_GOOD, SPAR_LIE_GOOD, sparNote, sparStep, sparStrike, type Lesson } from "@/game/spar";
import { shapeFor } from "@/game/shape";
import { emptyStagger } from "@/game/stagger";
import { guardBack } from "./guardBack";
import { bindTaps } from "./tapSurface";
import { MuteToggle } from "./ui";

/**
 * The first lesson, on the real blade: one blow shown, then slow ones until two
 * parries hold, then one that lies. Nothing counts. The rest fits in three lines.
 */
export default function Spar({
  boss,
  seed,
  audio,
  muted,
  onToggleMute,
  doneLabel,
  onDone,
  onLeave,
}: {
  boss: Boss;
  seed: string;
  audio: GameAudio;
  muted: boolean;
  onToggleMute: () => void;
  doneLabel: string;
  onDone: () => void;
  /** The phone's back gesture: to the title, not off the site. */
  onLeave: () => void;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [lesson, setLesson] = useState<Lesson>("watch");
  const [note, setNote] = useState<{ id: number; text: string; ms: string; good: boolean } | null>(null);
  const [good, setGood] = useState(0);
  const [learned, setLearned] = useState(false);
  /** The closing Deathblow: its count is on, or how it went. */
  const [blow, setBlow] = useState<"count" | "over" | null>(null);
  const [sideways, setSideways] = useState(false);
  const [held, setHeld] = useState(false);
  const comeBackRef = useRef<() => void>(() => undefined);
  const leaveRef = useRef(onLeave);
  useEffect(() => {
    leaveRef.current = onLeave;
  });

  useEffect(() => {
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    if (!surface || !canvas) return;
    // Tonight's own hang, so the lesson is tonight's lesson.
    const hang = planDay(seed, boss).hangMs ?? undefined;
    let course = newCourse();
    let ended = false;
    /** The page came back: wait for a tap, the same as a fight. */
    let waiting = false;
    comeBackRef.current = () => {
      waiting = false;
      setHeld(false);
      audio.unlock();
      engine.resume("hidden");
    };
    const finish = () => {
      if (ended) return;
      ended = true;
      engine.pause();
      setLearned(true);
    };
    const engine = new Engine({
      canvas,
      boss,
      seed,
      startIndex: 0,
      attempts: [],
      stagger: emptyStagger(),
      deathblow: null,
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      audio,
      spar: { next: (i) => sparStrike(course, i, hang), demos: SPAR_DEMOS, deathblow: true },
      onStrikeStart: () => {
        setLesson(course.lesson);
        setNote(null);
      },
      onResult: (i, r) => {
        const { lesson: was } = course;
        course = sparStep(course, r.score);
        setGood(course.held);
        if (was === "watch") {
          setNote({ id: i, text: "There. That instant.", ms: "", good: true });
          return;
        }
        const ms = r.offset === null ? "" : `${Math.round(Math.abs(r.offset))} ms ${r.offset < 0 ? "early" : "late"}`;
        const well = was === "lie" || was === "hang" ? r.score >= SPAR_LIE_GOOD : r.score >= SPAR_GOOD;
        setNote({ id: i, text: sparNote(r.offset, r.score, was), ms, good: well });
      },
      onLate: (i, r) => {
        setNote({ id: i + 0.5, text: "Too late. Go as it lands, not after.", ms: `${Math.round(r.offset ?? 0)} ms late`, good: false });
      },
      onPause: () => setBlow(null),
      onHeld: () => {
        waiting = true;
        setHeld(true);
      },
      onDeathblowStart: () => {
        setNote(null);
        setBlow("count");
      },
      onDeathblowSlip: () => setNote({ id: -1, text: "Once more. One more beat.", ms: "", good: false }),
      onDeathblow: (r) => {
        setBlow("over");
        setNote({
          id: -2,
          text: r.landed ? "That is how a fight ends." : "It recovers. In a fight, that beat is yours to take.",
          ms: "",
          good: r.landed,
        });
      },
      onVoid: () => undefined,
      onComplete: finish,
    });
    engine.start();
    const unbind = bindTaps(
      surface,
      (t) => {
        audio.unlock();
        engine.tap(t);
      },
      () => ended || lying || waiting,
    );
    // Held sideways there is no room to swing, the same as in a fight.
    let lying = false;
    const observer = new ResizeObserver(() => {
      engine.resize();
      const { width, height } = surface.getBoundingClientRect();
      const now = width > height && height < 480;
      if (now === lying) return;
      lying = now;
      setSideways(now);
      if (now) engine.pause("rotate");
      else engine.resume("rotate");
    });
    observer.observe(canvas);
    const releaseBack = guardBack(() => leaveRef.current());
    return () => {
      releaseBack();
      unbind();
      observer.disconnect();
      engine.destroy();
    };
  }, [boss, seed, audio]);

  return (
    <div ref={surfaceRef} className="game-surface fixed inset-0 z-10 flex justify-center bg-ink">
      <div className="relative h-dvh w-[min(100vw,50dvh)] overflow-hidden">
        <div className="stage-edges absolute inset-0" data-parry role="button" tabIndex={0} aria-label="Parry: tap, or press Space, as the blade lands">
          <canvas ref={canvasRef} className="h-full w-full" aria-hidden="true" />
        </div>
        <div className="hud-scrim absolute inset-x-0 top-0 px-4 pt-[max(env(safe-area-inset-top),0.5rem)] pb-12">
          <div className="flex min-h-12 items-center justify-between">
            <div className="-ml-2 flex items-center" data-notap>
              <MuteToggle muted={muted} onToggle={onToggleMute} compact />
              <p className="font-display text-base tracking-[0.16em] text-ash uppercase">Warm-up</p>
            </div>
            {!learned && !blow && lesson === "parry" && (
              <p className="flex justify-center gap-3" role="img" aria-label={`${good} of ${SPAR_GOAL} parries`}>
                {Array.from({ length: SPAR_GOAL }, (_, i) => (
                  <span
                    key={i}
                    className={`h-3 w-3 rotate-45 border ${i < good ? "border-gold-bright bg-gold-bright" : "border-ash"}`}
                  />
                ))}
              </p>
            )}
            {!learned && (
              <button type="button" className="btn btn-quiet -mr-2 px-3" onClick={onDone} data-notap>
                Skip
              </button>
            )}
          </div>
          {!learned && (
            <p className="mt-1 text-center text-2xl leading-snug text-balance text-bone" aria-live="polite">
              {blow && (
                <>
                  Parry well and it <span className="text-blood">staggers</span>. Strike on the {deathblowBeat()}.
                </>
              )}
              {!blow && lesson === "watch" && "Watch the blade fall."}
              {!blow && lesson === "parry" && (
                <>
                  Tap the instant it meets the <span className="text-gold-bright">gold line</span>.
                </>
              )}
              {!blow && lesson === "hang" && (
                <>
                  This one <span className="text-gold-bright">hangs</span> halfway. Wait until it moves again.
                </>
              )}
              {!blow && lesson === "lie" && (
                <>
                  This one lies first. The edge <span className="text-gold-bright">flashes</span> when it is real.
                </>
              )}
            </p>
          )}
        </div>

        <p className="sr-only" role="status" aria-live="polite">
          {!learned && note ? `${note.ms} ${note.text}` : ""}
        </p>
        {!learned && note && (
          <div
            key={note.id}
            className={`feedback-pop pointer-events-none absolute inset-x-0 top-[82%] px-5 text-center ${note.good ? "text-gold-bright" : "text-ember"}`}
            aria-hidden="true"
          >
            {note.ms && <p className="font-display text-2xl leading-tight font-bold tracking-[0.08em] tabular-nums">{note.ms}</p>}
            <p className="text-xl leading-snug text-bone">{note.text}</p>
          </div>
        )}

        {sideways && (
          <div className="fade-in absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center">
            <p className="font-display text-2xl font-bold tracking-[0.14em] text-gold-bright uppercase">Turn it upright</p>
            <p className="text-xl text-bone">The blade needs the height.</p>
          </div>
        )}

        {held && !sideways && !learned && (
          <button
            type="button"
            data-notap
            autoFocus
            onClick={() => comeBackRef.current()}
            className="fade-in absolute inset-0 z-20 flex w-full cursor-pointer flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center"
          >
            <span className="font-display text-2xl font-bold tracking-[0.14em] text-gold-bright uppercase">The lesson waits</span>
            <span className="text-xl text-bone">Tap when you are ready.</span>
          </button>
        )}

        {learned && (
          <div data-notap className="fade-in absolute inset-0 z-20 flex cursor-default flex-col items-center justify-center gap-7 bg-black/80 px-7 text-center">
            <h2 className="font-display text-3xl font-bold tracking-[0.12em] text-gold-bright uppercase">
              {good >= SPAR_GOAL ? "You have it" : "That is the idea"}
            </h2>
            <ul className="flex flex-col gap-4 text-xl leading-snug text-bone">
              {rulesInBrief(shapeFor(seed)).map((line) => (
                <li key={line} className="text-balance">
                  {line}
                </li>
              ))}
            </ul>
            <button type="button" className="btn btn-primary" onClick={onDone} autoFocus>
              {doneLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
