/**
 * Reads a source image's header before anything decodes it (MP-CNT-005: "decode format and
 * dimensions before processing where the codec permits"). It is tolerant on purpose: a camera
 * JPEG carries EXIF and maker notes that a published raster may not, so `checkRaster` is the wrong
 * check here. Only the type, the stored size and animation matter before decoding.
 */
import type { ImageProblem, SourceHeader } from './types';

const u16be = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const u32be = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const u24le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
const u16le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const ascii = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, Math.min(b.length, at + length)));

type Read = SourceHeader | ImageProblem;

function png(b: Uint8Array): Read {
  if (b.length < 33 || ascii(b, 12, 4) !== 'IHDR') return 'malformed';
  const header: SourceHeader = { type: 'image/png', width: u32be(b, 16), height: u32be(b, 20) };
  // An APNG announces itself with acTL before the first IDAT.
  for (let at = 8; at + 8 <= b.length; ) {
    const type = ascii(b, at + 4, 4);
    if (type === 'acTL') return 'animated';
    if (type === 'IDAT' || type === 'IEND') break;
    at += 12 + u32be(b, at);
  }
  return header;
}

function jpeg(b: Uint8Array): Read {
  for (let at = 2; at + 4 <= b.length; ) {
    if (b[at] !== 0xff) return 'malformed';
    const marker = b[at + 1]!;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const length = u16be(b, at + 2);
    const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (sof) return at + 9 <= b.length ? { type: 'image/jpeg', height: u16be(b, at + 5), width: u16be(b, at + 7) } : 'malformed';
    at += 2 + length;
  }
  return 'malformed';
}

function webp(b: Uint8Array): Read {
  const chunk = ascii(b, 12, 4);
  const at = 20;
  if (chunk === 'VP8X') {
    if (b.length < at + 10) return 'malformed';
    if (b[at]! & 0x02) return 'animated';
    return { type: 'image/webp', width: u24le(b, at + 4) + 1, height: u24le(b, at + 7) + 1 };
  }
  if (chunk === 'VP8 ' && b.length >= at + 10) return { type: 'image/webp', width: u16le(b, at + 6) & 0x3fff, height: u16le(b, at + 8) & 0x3fff };
  if (chunk === 'VP8L' && b.length >= at + 5) {
    const bits = (u24le(b, at + 1) | (b[at + 4]! << 24)) >>> 0;
    return { type: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return 'malformed';
}

const HEIF_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

/** An ISO-BMFF `ftyp` box whose brands name HEIF. The size lives in `ispe`, which the browser reads when it decodes. */
function heif(b: Uint8Array): Read | null {
  if (b.length < 16 || ascii(b, 4, 4) !== 'ftyp') return null;
  const size = Math.min(u32be(b, 0), b.length);
  const brands = [ascii(b, 8, 4)];
  for (let at = 16; at + 4 <= size; at += 4) brands.push(ascii(b, at, 4));
  if (brands.includes('avif') || brands.includes('avis')) return 'unsupported';
  if (brands.includes('msf1') || brands.includes('heis') || brands.includes('hevs')) return 'animated';
  if (!brands.some((brand) => HEIF_BRANDS.has(brand))) return null;
  const extents = largestIspe(b);
  return { type: 'image/heic', width: extents?.width ?? null, height: extents?.height ?? null };
}

/**
 * The largest `ispe` (image spatial extents) property in the header: the primary image, not a
 * thumbnail. Only a size hint for a reduced decode; the decoder still reads the real size.
 */
function largestIspe(b: Uint8Array): { width: number; height: number } | null {
  let best: { width: number; height: number } | null = null;
  for (let at = 4; at + 16 <= b.length; at++) {
    if (b[at] !== 0x69 || ascii(b, at, 4) !== 'ispe') continue;
    const width = u32be(b, at + 8);
    const height = u32be(b, at + 12);
    if (width > 0 && height > 0 && (!best || width * height > best.width * best.height)) best = { width, height };
  }
  return best;
}

/** Whether the start of the file is markup that claims to be SVG. */
function isSvg(b: Uint8Array): boolean {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(b.subarray(0, 1024)).replace(/^﻿/, '').trimStart().toLowerCase();
  return text.startsWith('<') && /<svg[\s>]/.test(text);
}

/**
 * The source's type and stored size from its first bytes, or the reason it is refused. A file is
 * never refused for its size or pixel count: it is decoded at a reduced size (canvas.ts).
 */
export function readSourceHeader(head: Uint8Array, byteLength: number): Read {
  if (byteLength === 0) return 'malformed';
  let read: Read;
  if (head.length >= 8 && u32be(head, 0) === 0x89504e47 && u32be(head, 4) === 0x0d0a1a0a) read = png(head);
  else if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) read = jpeg(head);
  else if (head.length >= 16 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') read = webp(head);
  else if (ascii(head, 0, 4) === 'GIF8') read = 'gif';
  else read = heif(head) ?? (isSvg(head) ? 'svg' : 'unsupported');
  if (typeof read === 'string') return read;
  if (read.width !== null && read.height !== null && (read.width < 1 || read.height < 1)) return 'malformed';
  return read;
}

/** The EXIF orientation of a JPEG (1 to 8), from its first APP1 segment; 1 when it has none. */
export function exifOrientation(jpeg: Uint8Array): number {
  const view = new DataView(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength);
  for (let at = 2; at + 4 <= jpeg.length && jpeg[at] === 0xff; at += 2 + view.getUint16(at + 2)) {
    if (jpeg[at + 1] === 0xda) break;
    if (jpeg[at + 1] !== 0xe1 || view.getUint32(at + 4) !== 0x45786966) continue;
    const tiff = at + 10;
    if (tiff + 8 > jpeg.length) return 1;
    const little = view.getUint16(tiff) === 0x4949;
    const ifd = tiff + view.getUint32(tiff + 4, little);
    if (ifd + 2 > jpeg.length) return 1;
    for (let i = 0, n = view.getUint16(ifd, little); i < n && ifd + 14 + i * 12 <= jpeg.length; i++) {
      const entry = ifd + 2 + i * 12;
      if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
    }
    return 1;
  }
  return 1;
}
