"use client";

import { useEffect, useRef, useState } from "react";
import type { GameAudio } from "@/game/audio";
import type { Boss } from "@/game/bosses";
import { rulesInBrief } from "@/game/copy";
import { Engine } from "@/game/engine";
import { SPAR_DEMOS, SPAR_GOAL, SPAR_GOOD, SPAR_STRIKES, sparNote } from "@/game/spar";
import { emptyStagger } from "@/game/stagger";
import { bindTaps } from "./tapSurface";

/**
 * The first lesson, on the real blade: one blow shown, then slow ones until two
 * parries hold. Nothing counts. The rules that are left fit in three lines.
 */
export default function Spar({
  boss,
  seed,
  audio,
  doneLabel,
  onDone,
}: {
  boss: Boss;
  seed: string;
  audio: GameAudio;
  doneLabel: string;
  onDone: () => void;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [lesson, setLesson] = useState<"watch" | "try">("watch");
  const [note, setNote] = useState<{ id: number; text: string; ms: string; good: boolean } | null>(null);
  const [good, setGood] = useState(0);
  const [learned, setLearned] = useState(false);

  useEffect(() => {
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    if (!surface || !canvas) return;
    let hits = 0;
    let ended = false;
    const finish = () => {
      if (ended) return;
      ended = true;
      engine.pause();
      setLearned(true);
    };
    const timers: number[] = [];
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
      spar: { strikes: SPAR_STRIKES, demos: SPAR_DEMOS },
      onStrikeStart: (i) => {
        setLesson(i < SPAR_DEMOS ? "watch" : "try");
        setNote(null);
      },
      onResult: (i, r) => {
        if (i < SPAR_DEMOS) {
          setNote({ id: i, text: "There. That instant.", ms: "", good: true });
          return;
        }
        const held = r.score >= SPAR_GOOD;
        if (held) {
          hits += 1;
          setGood(hits);
        }
        const ms = r.offset === null ? "" : `${Math.round(Math.abs(r.offset))} ms ${r.offset < 0 ? "early" : "late"}`;
        setNote({ id: i, text: sparNote(r.offset, r.score), ms, good: held });
        if (hits >= SPAR_GOAL) timers.push(window.setTimeout(finish, 1300));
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
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      unbind();
      observer.disconnect();
      engine.destroy();
    };
  }, [boss, seed, audio]);

  return (
    <div ref={surfaceRef} className="game-surface fixed inset-0 z-10 flex justify-center bg-ink">
      <div className="relative h-dvh w-[min(100vw,50dvh)] overflow-hidden">
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
        <div className="hud-scrim absolute inset-x-0 top-0 px-6 pt-[max(env(safe-area-inset-top),1rem)] pb-12 text-center">
          <p className="font-display text-base tracking-[0.2em] text-ash uppercase">First, a warm-up</p>
          {!learned && (
            <p className="mt-2 text-2xl leading-snug text-bone" aria-live="polite">
              {lesson === "watch" ? (
                "Watch the blade fall."
              ) : (
                <>
                  Tap the instant it meets the <span className="text-gold-bright">gold line</span>.
                </>
              )}
            </p>
          )}
          {!learned && lesson === "try" && (
            <p className="mt-2 flex justify-center gap-2" role="img" aria-label={`${good} of ${SPAR_GOAL} parries`}>
              {Array.from({ length: SPAR_GOAL }, (_, i) => (
                <span
                  key={i}
                  className={`h-3 w-3 rotate-45 border ${i < good ? "border-gold-bright bg-gold-bright" : "border-ash/70"}`}
                />
              ))}
            </p>
          )}
        </div>

        {!learned && note && (
          <div
            key={note.id}
            className={`feedback-pop pointer-events-none absolute inset-x-0 top-[83%] px-5 text-center ${note.good ? "text-gold-bright" : "text-ember"}`}
            aria-live="polite"
          >
            {note.ms && <p className="font-display text-2xl font-bold tracking-[0.08em] tabular-nums">{note.ms}</p>}
            <p className="text-xl leading-snug text-bone">{note.text}</p>
          </div>
        )}

        {!learned && (
          <div className="absolute inset-x-0 bottom-[max(env(safe-area-inset-bottom),0.25rem)] flex justify-center" data-notap>
            <button type="button" className="btn btn-quiet" onClick={onDone}>
              Skip
            </button>
          </div>
        )}

        {learned && (
          <div data-notap className="fade-in absolute inset-0 z-20 flex cursor-default flex-col items-center justify-center gap-7 bg-black/80 px-7 text-center">
            <h2 className="font-display text-3xl font-bold tracking-[0.12em] text-gold-bright uppercase">
              {good >= SPAR_GOAL ? "You have it" : "That is the idea"}
            </h2>
            <ul className="flex flex-col gap-4 text-xl leading-snug text-bone">
              {rulesInBrief().map((line) => (
                <li key={line}>{line}</li>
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
