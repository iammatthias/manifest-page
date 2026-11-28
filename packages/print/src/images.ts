/**
 * Image placement and resolution (MP-PRT-013, MP-PRT-014) in exact integer arithmetic.
 *
 * For a W×H source and a w×h slot, contain scales by min(w/W, h/H) and cover by max(w/W, h/H),
 * each times the zoom. The painted rectangle is the scaled image clipped to the slot; the
 * retained crop is the matching source fraction, centred on the focal point and clamped inside
 * the source. The painted box is then derived from the rounded crop's aspect, so retained pixels
 * and painted box agree within one micrometre per dimension. Cover always fills its slot: when
 * the rounded crop cannot match the allocated slot exactly, the slot shrinks to the painted box.
 */
import { PRINT_POLICY } from './policy';
import type { CropRect, Fit, ImageQuality, Rect } from './types';

export type PlacementSettings = { fit: Fit; focalXMillionths: number; focalYMillionths: number; zoomMillionths: number };

export const DEFAULT_PLACEMENT: PlacementSettings = {
  fit: 'contain',
  focalXMillionths: 500_000,
  focalYMillionths: 500_000,
  zoomMillionths: 1_000_000,
};

export type ResolvedImage = { slotBox: Rect; box: Rect; sourceCrop: CropRect };

const M = 1_000_000n;

/** Round a non-negative rational n/d to the nearest integer, halves up. */
const round = (n: bigint, d: bigint) => (2n * n + d) / (2n * d);
const clamp = (v: bigint, lo: bigint, hi: bigint) => (v < lo ? lo : v > hi ? hi : v);

export function placeImage(widthPx: number, heightPx: number, slot: Rect, settings: PlacementSettings): ResolvedImage {
  const W = BigInt(widthPx);
  const H = BigInt(heightPx);
  const w = BigInt(slot.widthUm);
  const h = BigInt(slot.heightUm);
  const z = BigInt(settings.zoomMillionths);
  // Scale s = (z / 1e6) × (w / W) when width governs, else (z / 1e6) × (h / H).
  // Width governs contain when w/W <= h/H, i.e. w·H <= h·W; cover is the opposite choice.
  const widthGoverns = settings.fit === 'contain' ? w * H <= h * W : w * H >= h * W;
  const [sN, sD] = widthGoverns ? [z * w, M * W] : [z * h, M * H];
  // Full painted size W·s by H·s, as fractions over sD.
  const fullW = W * sN; // over sD
  const fullH = H * sN; // over sD
  // Visible painted size: min(full, slot).
  const visW = fullW < w * sD ? fullW : w * sD; // over sD
  const visH = fullH < h * sD ? fullH : h * sD; // over sD
  // Retained fraction = visible / full, in millionths.
  const cw = clamp(round(M * visW, fullW), 1n, M);
  const ch = clamp(round(M * visH, fullH), 1n, M);
  const fx = BigInt(settings.focalXMillionths);
  const fy = BigInt(settings.focalYMillionths);
  const cx = clamp(fx - cw / 2n, 0n, M - cw);
  const cy = clamp(fy - ch / 2n, 0n, M - ch);
  const sourceCrop: CropRect = {
    xMillionths: Number(cx),
    yMillionths: Number(cy),
    widthMillionths: Number(cw),
    heightMillionths: Number(ch),
  };

  // Painted box from the retained aspect (W·cw : H·ch), fitted to the visible size.
  const rw = W * cw;
  const rh = H * ch;
  const targetW = clamp(round(visW, sD), 1n, w);
  const targetH = clamp(round(visH, sD), 1n, h);
  let boxW = targetW;
  let boxH = clamp(round(boxW * rh, rw), 1n, 1n << 60n);
  if (boxH > h) {
    boxH = targetH;
    boxW = clamp(round(boxH * rw, rh), 1n, w);
  }
  const box: Rect = {
    xUm: slot.xUm + Number((w - boxW) / 2n),
    yUm: slot.yUm + Number((h - boxH) / 2n),
    widthUm: Number(boxW),
    heightUm: Number(boxH),
  };
  return { slotBox: settings.fit === 'cover' ? box : slot, box, sourceCrop };
}

/** Effective resolution in milli-ppi on the limiting axis: retained pixels over printed inches, floored once. */
export function effectivePpiMilli(widthPx: number, heightPx: number, crop: CropRect, box: { widthUm: number; heightUm: number }): number {
  const across = (BigInt(widthPx) * BigInt(crop.widthMillionths) * 25_400n) / (1000n * BigInt(box.widthUm));
  const down = (BigInt(heightPx) * BigInt(crop.heightMillionths) * 25_400n) / (1000n * BigInt(box.heightUm));
  return Number(across < down ? across : down);
}

export function imageQuality(ppiMilli: number): ImageQuality {
  if (ppiMilli < PRINT_POLICY.imageSevereWarningPpi * 1000) return 'severe';
  if (ppiMilli < PRINT_POLICY.imageWarningPpi * 1000) return 'warning';
  return 'normal';
}

/** Pixels across a treated image drawn for paper: 300 per inch over 203 mm (DESIGN.md MP2-171). The print page draws at this size. */
export const PRINT_TREATED_WIDTH = 2400;

/**
 * The pixels an image prints with. A photo prints its own; a treated image is drawn for paper
 * (apps/web/src/print/treated.ts): dots and duotone at PRINT_TREATED_WIDTH, a bitmap at a whole
 * number of print pixels per stored pixel. So a 128 pixel tone map is not a 50 ppi photo.
 */
export function printedSize(asset: { width: number; height: number } & ({ v: 1 } | { v: 2; treatment: { kind: string } })): { width: number; height: number } {
  const kind = asset.v === 2 ? asset.treatment.kind : 'photo';
  if (kind === 'photo') return { width: asset.width, height: asset.height };
  const width = kind === 'dither' ? asset.width * Math.max(1, Math.round(PRINT_TREATED_WIDTH / asset.width)) : PRINT_TREATED_WIDTH;
  return { width, height: Math.max(1, Math.round((width * asset.height) / asset.width)) };
}
