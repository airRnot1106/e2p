import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import type { TargetPixelRect } from "./golden.ts";

export type BandedOptions = {
  readonly band: number;
  readonly shift: number;
  readonly threshold: number;
};

export const BANDED_DEFAULTS: BandedOptions = { band: 128, shift: 4, threshold: 0.1 };

export type BandedResult = {
  readonly overall: number;
  readonly worstBand: number;
};

function crop(img: PNG, x: number, y: number, w: number, h: number): PNG {
  const out = new PNG({ width: w, height: h });
  PNG.bitblt(img, out, x, y, w, h, 0, 0);
  return out;
}

function buildMask(w: number, h: number, shift: number, rects: readonly TargetPixelRect[]): Uint8Array {
  const mask = new Uint8Array(w * h);
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x) - shift);
    const y0 = Math.max(0, Math.floor(r.y) - shift);
    const x1 = Math.min(w, Math.ceil(r.x + r.width) - shift);
    const y1 = Math.min(h, Math.ceil(r.y + r.height) - shift);
    for (let y = y0; y < y1; y++) mask.fill(1, y * w + x0, y * w + Math.max(x0, x1));
  }
  return mask;
}

export function compareBanded(ref: PNG, got: PNG, ignore: readonly TargetPixelRect[], opts: BandedOptions = BANDED_DEFAULTS): BandedResult {
  const { band, shift, threshold } = opts;
  const w = Math.min(ref.width, got.width) - 2 * shift;
  const fullH = Math.min(ref.height, got.height) - 2 * shift;
  if (w <= 0 || fullH <= 0) return { overall: 1, worstBand: 1 };
  const mask = buildMask(w, fullH, shift, ignore);
  let differing = 0;
  let area = 0;
  let worstBand = 0;
  for (let y0 = 0; y0 < fullH; y0 += band) {
    const h = Math.min(band, fullH - y0);
    const a = crop(ref, shift, shift + y0, w, h);
    const bandMask = mask.subarray(y0 * w, (y0 + h) * w);
    const masked: number[] = [];
    bandMask.forEach((m, i) => m && masked.push(i));
    const bandArea = w * h - masked.length;
    if (bandArea === 0) continue;
    let best = Number.POSITIVE_INFINITY;
    for (let dy = -shift; dy <= shift && best > 0; dy++) {
      for (let dx = -shift; dx <= shift && best > 0; dx++) {
        const b = crop(got, shift + dx, shift + y0 + dy, w, h);
        for (const i of masked) b.data.set(a.data.subarray(i * 4, i * 4 + 4), i * 4);
        best = Math.min(best, pixelmatch(a.data, b.data, null, w, h, { threshold }));
      }
    }
    differing += best;
    area += bandArea;
    worstBand = Math.max(worstBand, best / bandArea);
  }
  return { overall: area ? differing / area : 0, worstBand };
}
