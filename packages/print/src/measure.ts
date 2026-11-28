/**
 * The injected text measurer (MP-PRT-008). The browser supplies one backed by the bundled
 * fonts and a real shaper; tests use `createFixtureMeasurer`. The engine never measures text
 * any other way, so a plan's geometry is exactly what this interface reported.
 */
import { invalid } from './errors';
import type { Direction, FontRef, Hash } from './types';

export type FontFace = FontRef & {
  /** Design units per em, used to scale advances. */
  unitsPerEm: number;
  /** Ascent and descent above and below the baseline, in design units, both positive. */
  ascent: number;
  descent: number;
};

export type ShapedGlyph = {
  glyphId: number;
  /** Horizontal advance in design units. */
  advance: number;
  /** UTF-16 offsets into the shaped string; a cluster maps one or more glyphs to the text it draws. */
  clusterStart: number;
  clusterEnd: number;
  /** Mark positioning from the shaper, in design units, y pointing up. Absent means zero. */
  xOffset?: number;
  yOffset?: number;
};

export type ShapeResult = {
  /**
   * In logical (cluster) order, clusters contiguous and covering the whole string. A shaper
   * that emits right-to-left runs in visual order (HarfBuzz does) must reverse them first.
   */
  glyphs: ShapedGlyph[];
  /** UTF-16 offsets of clusters the font has no glyph for. Any entry blocks the plan. */
  missing: number[];
};

export interface TextMeasurer {
  /** Digest over every font file and the shaping engine version. */
  readonly bundleDigest: Hash;
  readonly faces: readonly FontFace[];
  /**
   * Font IDs tried in order for a character the requested face has no glyph for, such as
   * Hebrew or Han inside a Latin face. Each run is shaped in one face, so a glyph run names
   * the font file that actually draws it. Used only together with `hasGlyph`.
   */
  readonly fallbacks?: readonly string[];
  hasGlyph?(fontId: string, codePoint: number): boolean;
  shape(text: string, fontId: string, direction: Direction): ShapeResult;
}

const BIG_72000 = 72_000n;
const BIG_25400 = 25_400n;

/** Design units at a size to micrometres: units × milliPt × 25400 / (unitsPerEm × 72000), floored once. */
export function unitsToUm(units: number, sizeMilliPt: number, unitsPerEm: number): number {
  return Number((BigInt(units) * BigInt(sizeMilliPt) * BIG_25400) / (BigInt(unitsPerEm) * BIG_72000));
}

/** A milli-point length in micrometres, floored: 1 pt = 25400/72 µm. */
export function milliPtToUm(milliPt: number): number {
  return Number((BigInt(milliPt) * BIG_25400) / BIG_72000);
}

/** Line pitch for a size and a line-height ratio in millionths. */
export function linePitchUm(sizeMilliPt: number, lineHeightMillionths: number): number {
  return Number((BigInt(sizeMilliPt) * BigInt(lineHeightMillionths) * BIG_25400) / (BIG_72000 * 1_000_000n));
}

/** Measurers are external code: check the shape contract before trusting any number from one. */
export function checkShape(result: ShapeResult, text: string): ShapeResult {
  let start = -1;
  let end = 0;
  for (const g of result.glyphs) {
    const sameCluster = g.clusterStart === start && g.clusterEnd === end;
    const nextCluster = g.clusterStart === end && g.clusterEnd > g.clusterStart && g.clusterEnd <= text.length;
    const ok =
      Number.isSafeInteger(g.glyphId) &&
      g.glyphId >= 0 &&
      g.glyphId <= 65_535 &&
      Number.isSafeInteger(g.advance) &&
      g.advance >= 0 &&
      g.advance <= 1_000_000 &&
      [g.xOffset ?? 0, g.yOffset ?? 0].every((o) => Number.isSafeInteger(o) && Math.abs(o) <= 1_000_000) &&
      (sameCluster || nextCluster);
    if (!ok) invalid('MEASURER_CONTRACT', 'the text measurer returned glyphs outside its contract');
    start = g.clusterStart;
    end = g.clusterEnd;
  }
  if (end !== text.length) invalid('MEASURER_CONTRACT', 'the text measurer did not cover the whole string');
  return result;
}
