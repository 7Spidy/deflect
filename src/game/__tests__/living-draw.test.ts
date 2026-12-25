/** The guardian is redrawn half at a time on calm frames: no row of it may ever go missing. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOSSES } from "../bosses";
import { LivingPortrait } from "../living";

interface Draw {
  y0: number;
  y1: number;
}

function canvasOf(log: Draw[]) {
  let clip: [number, number] = [0, Infinity];
  let rect: [number, number] = [0, Infinity];
  const stack: Array<[number, number]> = [];
  const known: Record<string, unknown> = {
    save: () => stack.push(clip),
    restore: () => (clip = stack.pop() ?? clip),
    rect: (_x: number, y: number, _w: number, h: number) => (rect = [y, y + h]),
    clip: () => (clip = rect),
    drawImage: (...a: number[]) => {
      if (a.length === 9) log.push({ y0: Math.max(a[6], clip[0]), y1: Math.min(a[6] + a[8], clip[1]) });
    },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createPattern: () => ({}),
  };
  const ctx = new Proxy(known, { get: (o, k) => o[k as string] ?? (() => undefined), set: () => true });
  return { width: 0, height: 0, getContext: () => ctx };
}

describe("the living portrait", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("covers itself from head to foot in any two calm frames, slumped or not", () => {
    const log: Draw[] = [];
    vi.stubGlobal("document", { hidden: false, createElement: () => canvasOf(log) });
    const target = canvasOf([]).getContext() as unknown as CanvasRenderingContext2D;
    for (const boss of BOSSES) {
      const p = new LivingPortrait({ seed: "t", motion: boss.art?.motion, neckY: boss.art?.neckY, reducedMotion: false });
      p.setArt({ width: 900, height: 1600 } as HTMLImageElement);
      const H = 700;
      let now = 1000;
      const frame = () => {
        log.length = 0;
        p.draw(target, { x: 0, y: 0, w: 390, h: H }, (now += 17), 1, 1);
        return log.map((d) => ({ ...d }));
      };
      for (const kick of ["release", "stagger", "true"] as const) {
        p.kick(kick, now);
        let before = frame();
        for (let n = 0; n < 160; n++) {
          const mine = frame();
          const rows = [...before, ...mine].filter((d) => d.y1 > d.y0).sort((a, b) => a.y0 - b.y0);
          let reach = rows[0].y0;
          for (const d of rows) {
            expect(d.y0, `${boss.id} ${kick} frame ${n}`).toBeLessThanOrEqual(reach + 0.5);
            reach = Math.max(reach, d.y1);
          }
          before = mine;
        }
      }
    }
  });
});
