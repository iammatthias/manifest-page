/**
 * Shapes of the image optimizer (PROTOCOL.md MP-PRO-081, CONTENT.md MP-CNT-005). A source is
 * what a person chose; an optimized image is what an edition may carry. Both are plain data, so
 * they cross the Worker boundary unchanged.
 */

import { SOURCE_IMAGE_LIMITS } from '@manifest/protocol';

/** The source bounds (protocol source-limits.ts); a large source is decoded at a reduced size off the page thread (canvas.ts). */
export const SOURCE_LIMITS = SOURCE_IMAGE_LIMITS;

/** The still codecs an AssetRecord may use. */
export type StillType = 'image/png' | 'image/jpeg' | 'image/webp';

/** What the optimizer accepts as input. HEIC decodes only where the browser can. */
export type SourceType = StillType | 'image/heic';

/** Why a source or its optimization was refused. Each has a sentence in `REFUSALS`. */
export type ImageProblem =
  | 'svg'
  | 'gif'
  | 'animated'
  | 'unsupported'
  | 'malformed'
  | 'undecodable'
  | 'over-budget'
  | 'bad-output';

/** What the source header says before anything is decoded. Dimensions are null when the header does not carry them. */
export type SourceHeader = { type: SourceType; width: number | null; height: number | null };

/** One encode the search ran. */
export type Attempt = { mediaType: StillType; width: number; height: number; qualityPercent: number; bytes: number };

export type Optimized = {
  kind: 'optimized';
  bytes: Uint8Array;
  mediaType: StillType;
  width: number;
  height: number;
  /** 100 for PNG, else the lossy quality used. */
  qualityPercent: number;
  /** Every encode the search ran, in order; the last is the kept one. */
  attempts: Attempt[];
};

export type Refused = { kind: 'refused'; problem: ImageProblem; message: string; attempts: Attempt[] };

export type OptimizeOutcome = Optimized | Refused;

export type OptimizeRequest = {
  bytes: Uint8Array;
  declaredMediaType: SourceType;
  /** The largest output accepted, at most 16,384. */
  targetBytes: number;
  /** The lossy codec tried first, which also wins a near tie (see search.ts). */
  preferredMediaType: StillType;
};

/** The sentences a writer sees. Short and literal (design direction rule 9). */
export const REFUSALS: Readonly<Record<ImageProblem, string>> = {
  svg: 'SVG images cannot be added. Use a PNG, JPEG or WebP.',
  gif: 'GIF images cannot be added. Use a PNG, JPEG or WebP.',
  animated: 'Moving images cannot be added. Use a still image.',
  unsupported: 'This file is not an image Studio can add. Use a PNG, JPEG or WebP.',
  malformed: 'This image file is damaged. Use another file.',
  undecodable: 'This browser cannot open this image. Save it as a JPEG or PNG and try again.',
  'over-budget': 'This image cannot be made small enough for an issue. Crop it or use a simpler image.',
  'bad-output': 'This browser made an image Studio cannot use. Try another browser.',
};

export const refuse = (problem: ImageProblem, attempts: Attempt[] = []): Refused => ({ kind: 'refused', problem, message: REFUSALS[problem], attempts });
