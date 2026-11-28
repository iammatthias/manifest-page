/**
 * The size search (MP-CNT-005): at most 12 encodes, then a kept image at or under the target or a
 * refusal. It is pure over a `Picture`, so the same decoded pixels and settings always take the
 * same steps and keep the same bytes.
 *
 * The codec rule:
 * 1. Lossless first. PNG at the largest allowed size, unless the source is a JPEG (a photo already
 *    lossy, which PNG would only enlarge). A drawing, a screenshot or flat art that fits keeps
 *    every pixel.
 * 2. Otherwise both lossy codecs at the same size and quality 80. A picture with transparency
 *    skips JPEG, which would lose it. The smaller output picks the codec for the rest of the
 *    search; the preferred codec wins when it is within 10% of the other.
 * 3. Then shrink: lower quality in steps of 15 down to 50 while the output is within 1.6 times the
 *    target, else scale the edge by the square root of target over size (bytes track pixel
 *    count), with 5% headroom. With no lossy codec available, PNG shrinks by edge alone.
 * 4. Down to a 320-pixel longest edge only the edge shrinks while quality stays at 50 or above.
 *    Past that the search keeps going, lower quality to 30 and then the edge again, down to 32
 *    pixels, so every picture fits (owner, 2026-11-23: Studio never refuses an image for its size
 *    or detail). A transparent picture where WebP cannot be written (Safari) is flattened on white
 *    and goes JPEG.
 * 5. A kept image under 80% of the target, with a larger size that overflowed, grows halfway back
 *    toward it while encodes remain, so the picture is as large as the budget allows.
 */
import type { Attempt, OptimizeOutcome, StillType } from './types';
import { refuse, SOURCE_LIMITS as SOURCE_IMAGE_LIMITS } from './types';

/** Decoded, oriented pixels that can be encoded at a size. Implemented by canvas.ts. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  readonly hasAlpha: boolean;
  /** Encodes at this size. `type` is what the encoder actually produced, which may differ from the request. */
  encode(width: number, height: number, mediaType: StillType, quality: number): Promise<{ type: string; bytes: Uint8Array; width?: number; height?: number; failed?: string }>;
}

type Encoded = { attempt: Attempt; bytes: Uint8Array };

export const MAX_EDGE = 1024;
export const MIN_EDGE = 320;
const START_QUALITY = 80;
const MIN_QUALITY = 50;
/** Past the readable floor: the lowest quality and edge the search goes to so that everything fits. */
const LAST_QUALITY = 30;
const LAST_EDGE = 32;
/** The encodes the search may run. policy.json says 12; the owner's rule that every picture fits needs room below the floor. */
export const MAX_ATTEMPTS = 2 * SOURCE_IMAGE_LIMITS.attempts;
const QUALITY_STEP = 15;
const CLOSE = 1.6;
const TIE = 1.1;
const GROW = 0.8;
const GROW_STEP = 16;

/** The size whose longest edge is `edge`, keeping the aspect ratio. Never upscales. */
export function sizeAt(width: number, height: number, edge: number): { width: number; height: number } {
  const scale = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type SearchOptions = {
  targetBytes: number;
  preferred: StillType;
  /** The source's codec, which decides whether lossless is tried. */
  sourceType: StillType | 'image/heic';
  signal?: AbortSignal;
};

/** A refusal's message with what the encoder wrote, so a report from a phone names the rule. */
const withFacts = (refused: OptimizeOutcome, failures: string[]): OptimizeOutcome => (refused.kind === 'refused' && failures.length ? { ...refused, message: `${refused.message} (${failures.join('; ')})` } : refused);

export async function search(picture: Picture, options: SearchOptions): Promise<OptimizeOutcome> {
  const attempts: Attempt[] = [];
  const failures: string[] = [];
  const longest = Math.max(picture.width, picture.height);
  const floor = Math.min(MIN_EDGE, longest);
  let edge = Math.min(MAX_EDGE, longest);

  const encode = async (mediaType: StillType, quality: number) => {
    options.signal?.throwIfAborted();
    const size = sizeAt(picture.width, picture.height, edge);
    const out = await picture.encode(size.width, size.height, mediaType, quality / 100);
    // A canvas that cannot write the requested type silently writes PNG instead.
    if (out.type !== mediaType) return null;
    // Output the raster check refuses even after cleaning: try the other codec, and say what it was if none is left.
    if (out.failed) {
      failures.push(`${mediaType}: ${out.failed}`);
      return null;
    }
    const attempt: Attempt = { mediaType, width: out.width ?? size.width, height: out.height ?? size.height, qualityPercent: mediaType === 'image/png' ? 100 : quality, bytes: out.bytes.length };
    attempts.push(attempt);
    return { attempt, bytes: out.bytes } satisfies Encoded;
  };
  const fits = (out: { attempt: Attempt } | null) => out !== null && out.attempt.bytes <= options.targetBytes;
  const done = (out: Encoded): OptimizeOutcome => ({
    kind: 'optimized',
    bytes: out.bytes,
    mediaType: out.attempt.mediaType,
    width: out.attempt.width,
    height: out.attempt.height,
    qualityPercent: out.attempt.qualityPercent,
    attempts,
  });

  let lossless: Encoded | null = null;
  if (options.sourceType !== 'image/jpeg') {
    lossless = await encode('image/png', 100);
    if (lossless && fits(lossless)) return done(lossless);
  }

  const first: StillType = options.preferred === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
  const second: StillType = first === 'image/jpeg' ? 'image/webp' : 'image/jpeg';
  let quality = START_QUALITY;
  const webp = await encode('image/webp', quality);
  const jpegOk = !picture.hasAlpha || webp === null;
  const a = first === 'image/webp' ? webp : jpegOk ? await encode(first, quality) : null;
  const b = second === 'image/webp' ? webp : jpegOk ? await encode(second, quality) : null;
  // With no usable lossy codec (a transparent picture where WebP cannot be written), PNG shrinks instead.
  let kept = a && b ? (a.attempt.bytes <= b.attempt.bytes * TIE ? a : b) : (a ?? b ?? lossless);
  if (kept === null) return withFacts(refuse('bad-output', attempts), failures);
  const codec = kept.attempt.mediaType;
  const lossy = codec !== 'image/png';

  // The smallest longest edge that overflowed at the current quality, for growing back in step 5.
  let over: number | null = fits(kept) ? null : edge;
  while (!fits(kept)) {
    if (attempts.length >= MAX_ATTEMPTS) return refuse('over-budget', attempts);
    const ratio = kept.attempt.bytes / options.targetBytes;
    const lowest = edge <= floor ? LAST_QUALITY : MIN_QUALITY;
    const smallest = quality <= LAST_QUALITY || !lossy ? Math.min(LAST_EDGE, longest) : floor;
    if (lossy && quality > lowest && (ratio < CLOSE || edge <= floor)) {
      quality = Math.max(lowest, quality - QUALITY_STEP);
      over = null;
    } else if (edge > smallest) edge = Math.max(smallest, Math.floor(edge * Math.sqrt(1 / ratio) * 0.95));
    else return refuse('over-budget', attempts);
    const out = await encode(codec, quality);
    if (!out) return withFacts(refuse('bad-output', attempts), failures);
    kept = out;
    if (!fits(kept)) over = edge;
  }
  // 5. Grow back: a shrink that left much of the target unused halves the gap to the size that overflowed.
  while (over !== null && attempts.length < MAX_ATTEMPTS && kept.attempt.bytes < options.targetBytes * GROW && over - edge > GROW_STEP) {
    const fitted = edge;
    edge = Math.floor((edge + over) / 2);
    const out = await encode(codec, quality);
    if (out && fits(out)) kept = out;
    else {
      over = edge;
      edge = fitted;
    }
  }
  return done(kept);
}
