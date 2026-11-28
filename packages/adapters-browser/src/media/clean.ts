/**
 * What a browser's encoder writes, cut down to what an AssetRecord may hold (protocol raster.ts),
 * before anything checks it. An encoder may add segments the check refuses as metadata though they
 * hold nothing of the writer's: Safari's ImageIO writes an Exif block into a canvas JPEG and Apple's
 * iDOT and pHYs chunks into a canvas PNG. They are dropped here, so a picture the browser decoded is
 * never refused for its own encoder's output. The pixels are untouched.
 */
import { checkRaster, LIMITS } from '@manifest/protocol';
import { readSourceHeader } from './source';
import type { StillType } from './types';

const u16be = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const u32be = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const ascii = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, Math.min(b.length, at + length)));

/** The JPEG with every APPn other than JFIF, an ICC profile and Adobe, and every comment, left out. */
export function cleanJpeg(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const marker = b[at + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const end = at + 2 + u16be(b, at + 2);
    if (end > b.length) break;
    const id = (text: string) => ascii(b, at + 4, text.length) === text;
    const keep = marker >= 0xe0 && marker <= 0xef ? (marker === 0xe0 && (id('JFIF\0') || id('JFXX\0'))) || (marker === 0xe2 && id('ICC_PROFILE\0')) || (marker === 0xee && id('Adobe')) : marker !== 0xfe;
    if (keep) parts.push(b.subarray(at, end));
    at = end;
  }
  parts.push(b.subarray(at));
  return join(parts);
}

const PNG_KEPT = new Set(['IHDR', 'PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'cICP', 'IDAT', 'IEND']);

/** The PNG with every chunk the raster check does not allow left out (Apple's iDOT, pHYs, text, time). */
export function cleanPng(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  for (let at = 8; at + 12 <= b.length; ) {
    const end = at + 12 + u32be(b, at);
    if (end > b.length) break;
    if (PNG_KEPT.has(ascii(b, at + 4, 4))) parts.push(b.subarray(at, end));
    at = end;
  }
  return join(parts);
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The facts of an encoder's output, for a refusal line: type, size, bytes and the rule it failed. */
export type OutputCheck = { ok: true; bytes: Uint8Array; width: number; height: number } | { ok: false; problem: string; facts: string };

/**
 * The encoder's output, cleaned, and the size its own header states: the size the record will
 * declare, whatever was asked of the canvas. Not ok only when the cleaned bytes still fail.
 */
export function cleanOutput(bytes: Uint8Array, mediaType: StillType): OutputCheck {
  const cleaned = mediaType === 'image/jpeg' ? cleanJpeg(bytes) : mediaType === 'image/png' ? cleanPng(bytes) : bytes;
  const header = readSourceHeader(cleaned, cleaned.length);
  const size = typeof header === 'string' || !header.width || !header.height ? { width: 0, height: 0 } : { width: header.width, height: header.height };
  // An encode over the image limit is a step of the size search, not a record: it is not checked yet.
  if (cleaned.length > LIMITS.assetBytes && size.width > 0) return { ok: true, bytes: cleaned, ...size };
  const verdict = checkRaster({ mediaType, ...size, byteLength: cleaned.length }, cleaned);
  if (verdict.ok) return { ok: true, bytes: cleaned, width: verdict.width, height: verdict.height };
  return { ok: false, problem: verdict.problem, facts: `${mediaType} ${size.width} × ${size.height} ${cleaned.length} B, ${firstMarkers(cleaned, mediaType)}` };
}

/** The first few segment names, so a phone's report says what its encoder wrote. */
function firstMarkers(b: Uint8Array, mediaType: StillType): string {
  const names: string[] = [];
  if (mediaType === 'image/jpeg') {
    for (let at = 2; at + 4 <= b.length && b[at] === 0xff && names.length < 6; at += 2 + u16be(b, at + 2)) {
      const m = b[at + 1]!;
      names.push(m >= 0xe0 && m <= 0xef ? `APP${m - 0xe0}` : `FF${m.toString(16).toUpperCase()}`);
      if (m === 0xda) break;
    }
  } else if (mediaType === 'image/png') {
    for (let at = 8; at + 12 <= b.length && names.length < 6; at += 12 + u32be(b, at)) names.push(ascii(b, at + 4, 4));
  }
  return names.join(' ') || 'none';
}
