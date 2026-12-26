import type { Boss } from "@/game/bosses";
import { ROUNDS_PER_RUN } from "@/game/config";
import { runScore, type StrikeResult } from "@/game/scoring";
import { roundOf, type RunShape } from "@/game/shape";

/** Cell colour for one score. Active cells glow. */
export function pipClass(score: number | null, active: boolean): string {
  if (score === null) {
    return active
      ? "border-gold-bright bg-gold/30 shadow-[0_0_10px_rgba(243,220,154,0.7)]"
      : "border-ash/70 bg-transparent";
  }
  if (score >= 95) return "border-gold-bright bg-gold-bright";
  if (score >= 75) return "border-moss bg-moss";
  if (score >= 40) return "border-ember bg-ember";
  return "border-blood/80 bg-blood/40";
}

/**
 * Where the fight stands. The round being fought opens into one cell per strike;
 * the rounds behind it close into one block each, coloured by their average, the
 * same ten marks the share row will show.
 */
export default function RoundBar({
  shape,
  boss,
  practice,
  results,
  active,
  opening,
}: {
  shape: RunShape;
  boss: Boss;
  practice: boolean;
  results: StrikeResult[];
  active: number | null;
  /** No strike has begun yet, so the bar shows the round about to open. */
  opening: boolean;
}) {
  // Between rounds the one just fought stays open, so its last blow is seen.
  const cursor = active ?? Math.min(shape.total - 1, Math.max(0, results.length - (opening ? 0 : 1)));
  const now = roundOf(cursor, shape);
  return (
    <div className="flex w-full flex-col items-center gap-1.5 [@media(max-height:700px)]:gap-0.5">
      <p className="text-center font-display text-base font-semibold tracking-[0.16em] whitespace-nowrap text-bone uppercase">
        Round {now + 1} of {ROUNDS_PER_RUN}
        <span className="sr-only">
          {practice ? ", practice," : ""} against {boss.name}
        </span>
      </p>
      <ol className="flex h-4 w-full max-w-[17rem] items-center gap-1" aria-label="Rounds">
        {Array.from({ length: ROUNDS_PER_RUN }, (_, r) => {
          const from = r * shape.perRound;
          if (r !== now) {
            const avg = r < now ? runScore(results.slice(from, from + shape.perRound)) : null;
            return (
              <li
                key={r}
                aria-label={`Round ${r + 1}${avg === null ? "" : `: ${avg}`}`}
                className={`min-w-0 flex-1 border ${avg === null ? "h-1.5 opacity-60" : "h-2.5"} ${pipClass(avg, false)}`}
              />
            );
          }
          return (
            <li key={r} aria-label={`Round ${r + 1}, now`} className="mx-0.5 flex flex-[5] gap-0.5">
              {Array.from({ length: shape.perRound }, (_, k) => {
                const result = results[from + k];
                return (
                  <span
                    key={k}
                    role="img"
                    aria-label={`Strike ${k + 1}${result ? `: ${result.score}` : ""}`}
                    className={`h-4 min-w-0 flex-1 border transition-colors ${pipClass(result?.score ?? null, active === from + k)}`}
                  />
                );
              })}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
