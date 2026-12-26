"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GameAudio } from "@/game/audio";
import { BOSSES, type Boss } from "@/game/bosses";
import { ROUNDS_PER_RUN } from "@/game/config";
import { tagline, whatChanged } from "@/game/copy";
import {
  addDays,
  bossForDate,
  dailySeed,
  isValidDateString,
  playDate,
  puzzleNumber,
  toDateString,
  WEEKDAY_NAMES,
  weekdayOf,
} from "@/game/daily";
import { moveFor, planDay } from "@/game/moves";
import type { StrikeResult } from "@/game/scoring";
import { roundOf, shapeFor } from "@/game/shape";
import { runFinished, type DeathblowResult } from "@/game/stagger";
import { applyRun, emptyStats, liveStreak, type Stats } from "@/game/stats";
import {
  clearDaily,
  hasSeenFullFight,
  hasSeenHowTo,
  isUnfinished,
  loadDaily,
  loadMuted,
  loadStats,
  markFullFightSeen,
  markHowToSeen,
  pruneDaily,
  saveDaily,
  saveMuted,
  saveStats,
  settleOwed,
  type DailyRecord,
} from "@/game/storage";
import ChangedModal from "./ChangedModal";
import Encounter from "./Encounter";
import GuardianPortrait from "./GuardianPortrait";
import Results from "./Results";
import Spar from "./Spar";
import StatsModal from "./StatsModal";
import { Footer, Logo, MuteToggle } from "./ui";

/** What makes today's fight unlike last week's: the omen and the favoured move. */
function TodayCard({ boss, date }: { boss: Boss; date: string }) {
  const seed = dailySeed(date);
  const day = planDay(seed, boss);
  const move = moveFor(day.signature, shapeFor(seed).perRound);
  return (
    <div className="mt-3 flex flex-col items-center gap-1 border-y border-gold/25 px-4 py-2 text-lg">
      <p className="text-ash">
        <span className="font-display tracking-[0.16em] text-gold-bright uppercase">{day.omen.name}</span>
        {" · "}
        <span className="italic">{day.omen.line}</span>
      </p>
      <p className="text-ash">
        Favours <span className="text-bone">{move.name}</span>: <span className="italic">{move.hint}.</span>
      </p>
    </div>
  );
}

/** Any guardian but this one. */
function another(boss: Boss): Boss {
  const rest = BOSSES.filter((b) => b.id !== boss.id);
  return rest[Math.floor(Math.random() * rest.length)];
}

type Screen = "loading" | "title" | "spar" | "encounter" | "results";

interface Boot {
  /** The date being played: the local date, or the debug override. */
  date: string;
  debug: boolean;
  /** True when ?date= is overriding the real date. Such runs skip stats. */
  override: boolean;
  boss: Boss;
  puzzle: number;
  /** The warm-up has been seen, so practice makes sense. */
  taught: boolean;
  /** Yesterday's fight was begun and its time ran out. */
  lapsed: boolean;
}

interface Run {
  id: number;
  mode: "daily" | "practice";
  boss: Boss;
  seed: string;
  initialResults: StrikeResult[];
  initialDeathblow: DeathblowResult | null;
  attempts: number[];
  stepsBack: number;
  slipSpent: boolean;
}

interface Finished {
  mode: "daily" | "practice";
  boss: Boss;
  seed: string;
  results: StrikeResult[];
  deathblow: DeathblowResult | null;
  attempts: number[];
}

export default function Game() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [screen, setScreen] = useState<Screen>("loading");
  const [daily, setDaily] = useState<DailyRecord | null>(null);
  const [stats, setStats] = useState<Stats>(emptyStats);
  const [run, setRun] = useState<Run | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [muted, setMuted] = useState(false);
  const [showStats, setShowStats] = useState(false);
  /** Once, for anyone who learned the shorter fights: what is different now. */
  const [showChanged, setShowChanged] = useState(false);
  /** The warm-up was opened from the title by choice, so it returns there. */
  const [sparOnly, setSparOnly] = useState(false);

  const dailyRef = useRef<DailyRecord | null>(null);
  const audioRef = useRef<GameAudio | null>(null);
  const audio = () => (audioRef.current ??= new GameAudio(loadMuted()));

  // Everything date- and storage-dependent is client only.
  const wake = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const debug = params.get("debug") === "1";
    const requested = params.get("date");
    const override = debug && isValidDateString(requested);
    const date = override ? (requested as string) : playDate(new Date(), isUnfinished);
    const boss = bossForDate(date);
    const record = loadDaily(date);
    let lapsed = false;
    if (!override) {
      // A fight that only lacked its Deathblow when the page went away still counts.
      const owed = settleOwed(date);
      if (owed.length) saveStats(owed.reduce((s, r) => applyRun(s, r.date, r.results), loadStats()));
      lapsed = isUnfinished(addDays(date, -1));
      pruneDaily(date);
    }
    dailyRef.current = record;
    setBoot({ date, debug, override, boss, puzzle: puzzleNumber(date), taught: hasSeenHowTo(), lapsed });
    setDaily(record);
    setStats(loadStats());
    setMuted(loadMuted());
    if (record.done) {
      setFinished({
        mode: "daily",
        boss,
        seed: dailySeed(date),
        results: record.results,
        deathblow: record.deathblow ?? null,
        attempts: record.attempts,
      });
      setScreen("results");
    } else {
      setScreen("title");
    }
  }, []);
  useEffect(() => wake(), [wake]);

  // A title screen left open overnight must not offer yesterday's foe.
  const stale = screen === "title" && boot && !boot.override ? boot.date : null;
  useEffect(() => {
    if (!stale) return;
    const check = () => {
      if (!document.hidden && playDate(new Date(), isUnfinished) !== stale) wake();
    };
    document.addEventListener("visibilitychange", check);
    const id = window.setInterval(check, 15_000);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(id);
    };
  }, [stale, wake]);

  /** The records as they stood before today was counted, for as long as this page is open. */
  const uncountedRef = useRef<{ date: string; stats: Stats } | null>(null);
  const updateDaily = useCallback((fn: (rec: DailyRecord) => DailyRecord) => {
    if (!dailyRef.current) return;
    const next = fn(dailyRef.current);
    dailyRef.current = next;
    saveDaily(next);
    setDaily(next);
  }, []);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    saveMuted(next);
    audio().setMuted(next);
  };

  const showDaily = (rec: DailyRecord) => {
    if (!boot) return;
    setFinished({
      mode: "daily",
      boss: boot.boss,
      seed: dailySeed(boot.date),
      results: rec.results,
      deathblow: rec.deathblow ?? null,
      attempts: rec.attempts,
    });
    setScreen("results");
  };

  const launchDaily = () => {
    if (!boot) return;
    // The night may have ended behind an open warm-up or title.
    if (!boot.override && playDate(new Date(), isUnfinished) !== boot.date) {
      wake();
      return;
    }
    // Read it again: another tab may have fought today since this one opened.
    // With storage blocked there is nothing to read, and what this page holds is all there is.
    const held = dailyRef.current;
    const saved = loadDaily(boot.date);
    const rec = held?.date === boot.date && held.results.length > saved.results.length ? held : saved;
    dailyRef.current = rec;
    setDaily(rec);
    setStats(loadStats());
    if (rec.done) {
      showDaily(rec);
      return;
    }
    setRun({
      id: Date.now(),
      mode: "daily",
      boss: boot.boss,
      seed: dailySeed(boot.date),
      initialResults: rec.results,
      initialDeathblow: rec.deathblow ?? null,
      attempts: rec.attempts,
      stepsBack: rec.stepsBack ?? 0,
      slipSpent: rec.slipSpent === true,
    });
    setScreen("encounter");
  };

  const begin = () => {
    audio().unlock();
    if (!hasSeenHowTo()) {
      setSparOnly(false);
      setScreen("spar");
      return;
    }
    if (todaysShape().finale && !hasSeenFullFight() && !daily?.results.length) {
      setShowChanged(true);
      return;
    }
    launchDaily();
  };

  const todaysShape = () => shapeFor(dailySeed(boot?.date ?? ""));

  const openSpar = () => {
    audio().unlock();
    setSparOnly(true);
    setScreen("spar");
  };

  const endSpar = () => {
    markHowToSeen();
    if (todaysShape().finale) markFullFightSeen();
    audio().unlock();
    setBoot((b) => b && { ...b, taught: true });
    if (sparOnly) setScreen("title");
    else launchDaily();
  };

  const startPractice = (boss: Boss) => {
    if (!boot) return;
    audio().unlock();
    // Dated, so practice is fought by the same rules as today's fight.
    const seed = `practice:${boot.date}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    setRun({
      id: Date.now(),
      mode: "practice",
      boss,
      seed,
      initialResults: [],
      initialDeathblow: null,
      attempts: new Array<number>(shapeFor(seed).total).fill(0),
      stepsBack: 0,
      slipSpent: false,
    });
    setScreen("encounter");
  };

  const onStrikeStart = (index: number) => {
    if (run?.mode !== "daily") return;
    updateDaily((rec) => ({ ...rec, inProgress: index }));
  };

  // Saved the moment each strike resolves, so a refresh cannot reroll it.
  const onResult = (index: number, result: StrikeResult) => {
    if (run?.mode !== "daily" || !boot) return;
    updateDaily((rec) => {
      const results = [...rec.results.slice(0, index), result];
      return { ...rec, results, inProgress: null, done: runFinished(results, rec.deathblow, shapeFor(run.seed)) };
    });
    recordIfDone();
  };

  // The Deathblow is saved like a strike: once played it is never replayed.
  const onDeathblow = (result: DeathblowResult) => {
    if (run?.mode !== "daily" || !boot) return;
    updateDaily((rec) => ({ ...rec, deathblow: result, done: runFinished(rec.results, result, shapeFor(run.seed)) }));
    recordIfDone();
  };

  // Leaving in the middle of the count does not bring the slip back.
  const onSlip = () => {
    if (run?.mode === "daily") updateDaily((rec) => ({ ...rec, slipSpent: true }));
  };

  const recordIfDone = () => {
    const rec = dailyRef.current;
    // The debug overlay shows every impact coming, so such a run is not a record.
    if (rec?.done && boot && !boot.debug) {
      // A tap that only reached us late can still better a day already counted: count it afresh.
      const saved = loadStats();
      const again = saved.lastCompleted === boot.date && uncountedRef.current?.date === boot.date;
      const base = again && uncountedRef.current ? uncountedRef.current.stats : saved;
      if (saved.lastCompleted !== boot.date) uncountedRef.current = { date: boot.date, stats: saved };
      const next = applyRun(base, boot.date, rec.results, rec.deathblow?.landed === true);
      saveStats(next);
      setStats(next);
    }
  };

  const onVoid = (_index: number, attempts: number[], stepsBack: number) => {
    if (run?.mode !== "daily") return;
    updateDaily((rec) => ({ ...rec, attempts, stepsBack, inProgress: null }));
  };

  const onComplete = (results: StrikeResult[], deathblow: DeathblowResult | null, attempts: number[]) => {
    if (!run) return;
    setFinished({ mode: run.mode, boss: run.boss, seed: run.seed, results, deathblow, attempts });
    setRun(null);
    setScreen("results");
  };

  // Leaving a fight. Daily progress was already saved by onResult/onVoid, so the
  // title screen shows Continue at the right round. Practice just goes home.
  const onCancel = () => {
    const rec = dailyRef.current;
    setRun(null);
    if (boot && rec?.done) {
      // Today is already fought: either practice was left, or the last strike
      // landed while the dialog was open. There is nothing to continue.
      showDaily(rec);
      return;
    }
    setScreen("title");
  };

  if (!boot || screen === "loading") {
    return (
      <>
        <div className="fog" aria-hidden="true" />
        <main className="relative z-[1] flex min-h-dvh items-center justify-center opacity-40">
          <Logo />
        </main>
      </>
    );
  }

  const lastTime = boot.override ? undefined : stats.foes[boot.boss.id]?.last;
  const partial = (daily?.results.length ?? 0) > 0;
  const streak = boot.override ? 0 : liveStreak(stats, boot.date);
  const lastNight = !boot.override && boot.date !== toDateString(new Date());
  const todayShape = shapeFor(dailySeed(boot.date));

  return (
    <>
      <div className="fog" aria-hidden="true" />

      {screen === "title" && (
        <main className="relative z-[1] mx-auto flex min-h-dvh w-full max-w-[32rem] flex-col overflow-x-clip px-5 pt-[max(env(safe-area-inset-top),1.5rem)]">
          <div className="rise-in flex flex-1 flex-col items-center justify-center gap-[clamp(1rem,4dvh,2.25rem)] text-center">
            <Logo />
            <p className="-mt-3 text-xl text-balance text-ash italic [@media(max-height:620px)]:hidden">{tagline()}</p>

            <section aria-label="Today's foe" className="relative isolate flex flex-col items-center gap-1">
              {boot.boss.art && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-[-6rem] left-1/2 -z-10 h-[26rem] w-[22rem] -translate-x-1/2 overflow-hidden opacity-40 [mask-image:radial-gradient(ellipse_50%_50%_at_50%_44%,black_58%,transparent_100%)]"
                >
                  <GuardianPortrait
                    boss={boot.boss}
                    seed={dailySeed(boot.date)}
                    className="h-[39rem] w-[22rem]"
                  />
                </div>
              )}
              <p className="font-display text-base tracking-[0.24em] text-ash uppercase">
                No. {boot.puzzle} · {WEEKDAY_NAMES[weekdayOf(boot.date)]}
              </p>
              <h2 className="font-display text-3xl font-bold tracking-[0.1em] text-bone uppercase">
                {boot.boss.name}
              </h2>
              <p className="text-xl text-balance text-ash italic">{boot.boss.epitaph}</p>
              <TodayCard boss={boot.boss} date={boot.date} />
            </section>

            <div className="relative flex flex-col items-center gap-3">
              <button type="button" className="btn btn-primary" onClick={begin}>
                {partial ? "Continue" : "Begin"}
              </button>
              {partial && (
                <p className="text-lg text-ash">
                  {(daily?.results.length ?? 0) >= todayShape.total
                    ? "The guardian is staggered. The Deathblow awaits."
                    : `Round ${roundOf(daily?.results.length ?? 0, todayShape) + 1} of ${ROUNDS_PER_RUN} awaits.`}
                  {lastNight && " Last night's fight still counts until 3 AM."}
                </p>
              )}
              {boot.lapsed && !partial && (
                <p className="text-lg text-balance text-ash">Last night&apos;s fight was left unfinished, and its time is up.</p>
              )}
              {lastTime !== undefined && !partial && (
                <p className="text-lg text-ash">
                  Last time against it: <span className="text-bone tabular-nums">{lastTime}</span>
                </p>
              )}
              {streak > 0 && (
                <p className="text-lg text-bone">
                  <span className="text-gold-bright tabular-nums">{streak}</span> day streak. Fight today to keep it.
                </p>
              )}
              <div className="flex flex-wrap justify-center gap-x-1">
                <button type="button" className="btn btn-quiet" onClick={openSpar}>
                  Warm up
                </button>
                {boot.taught && (
                  <button type="button" className="btn btn-quiet" onClick={() => startPractice(boot.boss)}>
                    Practice
                  </button>
                )}
                <button type="button" className="btn btn-quiet" onClick={() => setShowStats(true)}>
                  Records
                </button>
                <MuteToggle muted={muted} onToggle={toggleMute} />
              </div>
            </div>

            {boot.debug && <DebugPanel date={boot.date} override={boot.override} />}
          </div>
          <Footer />
        </main>
      )}

      {screen === "spar" && (
        <Spar
          boss={boot.boss}
          seed={dailySeed(boot.date)}
          audio={audio()}
          muted={muted}
          onToggleMute={toggleMute}
          doneLabel={sparOnly ? "Done" : "Stand ready"}
          onDone={endSpar}
          onLeave={() => setScreen("title")}
        />
      )}

      {screen === "encounter" && run && (
        <Encounter
          key={run.id}
          boss={run.boss}
          seed={run.seed}
          mode={run.mode}
          initialResults={run.initialResults}
          initialDeathblow={run.initialDeathblow}
          attempts={run.attempts}
          stepsBack={run.stepsBack}
          slipSpent={run.slipSpent}
          learning={stats.played < 3}
          debug={boot.debug}
          audio={audio()}
          muted={muted}
          onToggleMute={toggleMute}
          onStrikeStart={onStrikeStart}
          onResult={onResult}
          onVoid={onVoid}
          onDeathblow={onDeathblow}
          onSlip={onSlip}
          onComplete={onComplete}
          onCancel={onCancel}
        />
      )}

      {screen === "results" && finished && (
        <Results
          mode={finished.mode}
          boss={finished.boss}
          seed={finished.seed}
          stats={boot.override ? null : stats}
          puzzle={boot.puzzle}
          date={boot.date}
          results={finished.results}
          deathblow={finished.deathblow}
          attempts={finished.attempts}
          hasDailyResult={daily?.done ?? false}
          onPractice={() => startPractice(finished.boss)}
          onPracticeOther={() => startPractice(another(finished.boss))}
          onShowDaily={() => {
            if (daily?.done) showDaily(daily);
          }}
          onTonight={() => {
            window.scrollTo(0, 0);
            setScreen("title");
          }}
          onStats={() => setShowStats(true)}
        />
      )}

      {showChanged && (
        <ChangedModal
          lines={whatChanged(todayShape)}
          onFight={() => {
            markFullFightSeen();
            setShowChanged(false);
            launchDaily();
          }}
          onWarmUp={() => {
            setShowChanged(false);
            setSparOnly(false);
            setScreen("spar");
          }}
        />
      )}

      {showStats && (
        <StatsModal stats={stats} today={boot.date} onClose={() => setShowStats(false)} />
      )}
    </>
  );
}

function DebugPanel({ date, override }: { date: string; override: boolean }) {
  const [value, setValue] = useState(date);
  const go = (next: string | null) => {
    const params = new URLSearchParams({ debug: "1" });
    if (next) params.set("date", next);
    window.location.assign(`${window.location.pathname}?${params}`);
  };
  return (
    <form
      className="flex flex-col items-center gap-2 border border-moss/40 p-3 font-mono text-base text-moss"
      onSubmit={(e) => {
        e.preventDefault();
        if (isValidDateString(value)) go(value);
      }}
    >
      <label className="flex items-center gap-2">
        debug date
        <input
          type="date"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="border border-moss/40 bg-black px-2 py-1 text-base text-bone"
        />
      </label>
      <div className="flex flex-wrap justify-center gap-3">
        <button type="submit" className="underline">go</button>
        {override && (
          <button type="button" className="underline" onClick={() => go(null)}>
            real date
          </button>
        )}
        <button
          type="button"
          className="underline"
          onClick={() => {
            clearDaily(date);
            window.location.reload();
          }}
        >
          reset this day
        </button>
      </div>
    </form>
  );
}
