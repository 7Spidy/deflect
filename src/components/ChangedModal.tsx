"use client";

import { useEffect, useRef } from "react";

/** Shown once, before the first longer fight, to anyone who already knew the shorter ones. */
export default function ChangedModal({
  lines,
  onFight,
  onWarmUp,
}: {
  lines: string[];
  onFight: () => void;
  onWarmUp: () => void;
}) {
  const fightRef = useRef<HTMLButtonElement>(null);
  const warmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    fightRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      // Two buttons: keep focus on them.
      e.preventDefault();
      (document.activeElement === fightRef.current ? warmRef : fightRef).current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="fade-in fixed inset-0 z-30 flex items-center justify-center bg-black/85 p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="changed-title"
        className="w-full max-w-sm border border-gold/40 bg-pitch p-6 text-center"
      >
        <h2 id="changed-title" className="font-display text-2xl font-bold tracking-[0.14em] text-gold-bright uppercase">
          The fight has grown
        </h2>
        <ul className="mt-4 flex flex-col gap-3 text-xl leading-snug text-bone">
          {lines.map((line) => (
            <li key={line} className="text-balance">
              {line}
            </li>
          ))}
        </ul>
        <div className="mt-6 flex flex-col items-center gap-2">
          <button ref={fightRef} type="button" className="btn btn-primary" onClick={onFight}>
            Fight
          </button>
          <button ref={warmRef} type="button" className="btn btn-quiet" onClick={onWarmUp}>
            Warm up first
          </button>
        </div>
      </div>
    </div>
  );
}
