"use client";

import { useEffect, useRef, useState } from "react";
import type { GameAudio } from "@/game/audio";
import type { Boss } from "@/game/bosses";
import { rulesInBrief } from "@/game/copy";
import { Engine } from "@/game/engine";
import { newCourse, SPAR_DEMOS, SPAR_GOAL, SPAR_GOOD, sparNote, sparStep, sparStrike, type Lesson } from "@/game/spar";
import { shapeFor } from "@/game/shape";
import { emptyStagger } from "@/game/stagger";
import { guardBack } from "./guardBack";
import { bindTaps } from "./tapSurface";

/**
 * The first lesson, on the real blade: one blow shown, then slow ones until two
 * parries hold, then one that lies. Nothing counts. The rest fits in three lines.
 */
export default function Spar({
  boss,
  seed,
  audio,
  doneLabel,
  onDone,
  onLeave,
}: {
  boss: Boss;
  seed: string;
  audio: GameAudio;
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
  const leaveRef = useRef(onLeave);
  useEffect(() => {
    leaveRef.current = onLeave;
  });

  useEffect(() => {
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    if (!surface || !canvas) return;
    let course = newCourse();
    let ended = false;
    let timer = 0;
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
      spar: { next: (i) => sparStrike(course, i), demos: SPAR_DEMOS },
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
        const well = was === "lie" ? r.score > 0 : r.score >= SPAR_GOOD;
        setNote({ id: i, text: sparNote(r.offset, r.score, was), ms, good: well });
        if (course.over) timer = window.setTimeout(finish, 1500);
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
      () => ended,
    );
    const observer = new ResizeObserver(() => engine.resize());
    observer.observe(canvas);
    const releaseBack = guardBack(() => leaveRef.current());
    return () => {
      window.clearTimeout(timer);
      releaseBack();
      unbind();
      observer.disconnect();
      engine.destroy();
    };
  }, [boss, seed, audio]);

  return (
    <div ref={surfaceRef} className="game-surface fixed inset-0 z-10 flex justify-center bg-ink">
      <div className="relative h-dvh w-[min(100vw,50dvh)] overflow-hidden">
        <div className="stage-edges absolute inset-0">
          <canvas ref={canvasRef} className="h-full w-full" aria-hidden="true" />
        </div>
        <div className="hud-scrim absolute inset-x-0 top-0 px-4 pt-[max(env(safe-area-inset-top),0.5rem)] pb-12">
          <div className="flex min-h-12 items-center justify-between">
            <p className="font-display text-base tracking-[0.16em] text-ash uppercase">Warm-up</p>
            {!learned && lesson === "parry" && (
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
              {lesson === "watch" && "Watch the blade fall."}
              {lesson === "parry" && (
                <>
                  Tap the instant it meets the <span className="text-gold-bright">gold line</span>.
                </>
              )}
              {lesson === "lie" && (
                <>
                  This one lies first. Wait until the edge <span className="text-gold-bright">flashes</span>.
                </>
              )}
            </p>
          )}
        </div>

        {!learned && note && (
          <div
            key={note.id}
            className={`feedback-pop pointer-events-none absolute inset-x-0 top-[82%] px-5 text-center ${note.good ? "text-gold-bright" : "text-ember"}`}
            aria-live="polite"
          >
            {note.ms && <p className="font-display text-2xl leading-tight font-bold tracking-[0.08em] tabular-nums">{note.ms}</p>}
            <p className="text-xl leading-snug text-bone">{note.text}</p>
          </div>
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
