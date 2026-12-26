import type { RunShape } from "@/game/shape";
import { STAGGER_MARK, STAGGER_MAX, type DeathblowResult, type StaggerState } from "@/game/stagger";

/**
 * The guardian's stagger meter, under the round bar. Fills from the centre out
 * (as a posture bar does), burns red when broken, and turns gold once the
 * Deathblow lands. In a fight with a finale two notches show where it must stand
 * at the end; past them the guardian is faltering.
 */
export default function StaggerBar({
  shape,
  state,
  deathblow,
}: {
  shape: RunShape;
  state: StaggerState;
  deathblow: DeathblowResult | null;
}) {
  const pct = Math.round((state.value / STAGGER_MAX) * 100);
  const broken = state.brokeAt !== null;
  const near = !broken && pct >= (shape.finale ? STAGGER_MARK : 80);
  let fill = "bg-gradient-to-r from-ember via-gold-bright to-ember";
  let label = shape.finale && near ? "Faltering" : "Stagger";
  if (broken && !deathblow) {
    fill = "bg-blood";
    label = "Staggered";
  } else if (deathblow?.landed) {
    fill = "bg-gold-bright";
    label = "Deathblow";
  } else if (deathblow) {
    fill = "bg-ash/60";
    label = "Recovered";
  }
  const notch = (STAGGER_MAX - STAGGER_MARK) / 2;
  return (
    <div
      className="flex w-full max-w-[17rem] flex-col items-center gap-1 [@media(max-height:700px)]:gap-0"
      role="meter"
      aria-label={`${label}: ${pct} of 100${shape.finale && !broken ? `, ${STAGGER_MARK} needed at the end` : ""}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <div className="relative w-full py-0.5">
        <div className="relative h-2 w-full overflow-hidden bg-ash/25">
          <div
            className={`absolute inset-y-0 left-1/2 -translate-x-1/2 transition-[width] duration-300 ease-out ${fill} ${
              near ? "motion-safe:animate-pulse shadow-[0_0_10px_rgba(243,220,154,0.8)]" : ""
            } ${broken && !deathblow ? "shadow-[0_0_12px_rgba(217,87,74,0.9)]" : ""}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        {shape.finale &&
          !broken &&
          [notch, 100 - notch].map((x) => (
            <span
              key={x}
              aria-hidden="true"
              className={`absolute inset-y-0 w-0.5 -translate-x-1/2 ${near ? "bg-gold-bright" : "bg-bone"}`}
              style={{ left: `${x}%` }}
            />
          ))}
      </div>
      <p
        className={`font-display text-base leading-none font-semibold [text-shadow:0_0_6px_rgba(0,0,0,0.95),0_1px_2px_rgba(0,0,0,0.9)] tracking-[0.16em] uppercase ${
          near && shape.finale ? "text-gold-bright" : "text-bone"
        }`}
      >
        {label}
      </p>
    </div>
  );
}
