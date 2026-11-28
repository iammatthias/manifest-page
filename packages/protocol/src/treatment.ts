/**
 * Image treatments (factory/protocol-v2/DESIGN.md section 25). An AssetRecord of version 2 says how
 * its stored raster is drawn, so the bytes and the instruction travel together and are signed
 * together through the edition's assetHashes. The reader draws four kinds; everything else is a
 * parameter, so a new dither is one entry in DITHER_METHODS.
 *
 * - dots: `data` is a small grayscale tone map. The reader draws a 45 degree dot screen from it at
 *   display size, in the mark colour on the ground.
 * - dither: `data` is a bitmap of `tones` gray levels made by `method`. The reader draws it pixel
 *   for pixel (nearest neighbour), level 0 in the mark colour and the top level as the ground.
 * - duotone: `data` is grayscale. The reader maps black to the mark colour and white to the ground.
 * - photo: `data` is drawn as it is.
 *
 * An external image (`external` not null) is always `dots`: `data` is its in-link placeholder.
 */
import type { Digest } from './records';

/** How a stored bitmap was dithered. `screen-n` is a 45 degree dot screen with dot centres n pixels apart on each axis. */
export const DITHER_METHODS = ['threshold', 'bayer-4', 'bayer-8', 'floyd-steinberg', 'atkinson', 'blue-noise', 'screen-3', 'screen-4', 'screen-6'] as const;
export type DitherMethod = (typeof DITHER_METHODS)[number];

export type Treatment =
  | { kind: 'dots' }
  | { kind: 'dither'; method: DitherMethod; tones: 2 | 4 }
  | { kind: 'duotone' }
  | { kind: 'photo' };
export type TreatmentKind = Treatment['kind'];

export type StillMediaType = 'image/png' | 'image/jpeg' | 'image/webp';

/** An image on another site: the signed address and the SHA-256 of the exact bytes it served. */
export type ExternalImage = {
  url: string;
  /** SHA-256 of the bytes, unpadded Base64url, no domain prefix: what `sha256sum` computes. */
  sha256: Digest;
  mediaType: StillMediaType;
  width: number;
  height: number;
  byteLength: number;
};

export type AssetRecord2 = {
  v: 2;
  kind: 'asset';
  treatment: Treatment;
  mediaType: StillMediaType;
  width: number;
  height: number;
  byteLength: number;
  data: string;
  external: ExternalImage | null;
};

/** Bounds of section 25 that the parser enforces. */
export const TREATMENT_LIMITS = {
  /** The longest edge of a dots tone map. */
  dotsMaxEdge: 384,
  /** The longest edge of an external image's placeholder. */
  placeholderMaxEdge: 128,
  urlCharacters: 2_048,
  /** The external image's own bounds: the source image limits. */
  externalBytes: 20_971_520,
  externalPixels: 50_000_000,
} as const;

/** The treatment of any asset: a version 1 asset is a photo. */
export const treatmentOf = (asset: { v: 1 } | { v: 2; treatment: Treatment }): Treatment => (asset.v === 1 ? { kind: 'photo' } : asset.treatment);

/**
 * Whether `url` is an address an external image may have: absolute https, a host, no user or
 * password, no fragment, at most 2,048 characters, and already in the form URL parsing gives it.
 */
export function isExternalImageUrl(url: string): boolean {
  if (url.length > TREATMENT_LIMITS.urlCharacters) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === 'https:' && parsed.hostname !== '' && parsed.username === '' && parsed.password === '' && parsed.hash === '' && !url.includes('#') && parsed.href === url;
}
