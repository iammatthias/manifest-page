/**
 * Structural raster checks (PROTOCOL.md MP-PRO-081, CONTENT.md MP-CNT-005). Nothing here decodes
 * pixels: the container is walked against an allowlist of pixel and colour-profile structures, so
 * metadata, animation, trailing payloads and mislabelled bytes fail before any Blob URL exists.
 * It lives in the protocol package so the draft codec and the reader run one implementation.
 */
import { crc32 } from './codec';
import { LIMITS } from './limits';
import type { AssetRecord } from './records';

export type RasterProblem =
  | 'type-mismatch'
  | 'byte-length'
  | 'too-large'
  | 'dimensions'
  | 'animated'
  | 'metadata'
  | 'trailing-data'
  | 'malformed';

export type RasterResult = { ok: true; width: number; height: number } | { ok: false; problem: RasterProblem };

type MediaType = AssetRecord['mediaType'];
type Size = { width: number; height: number };

class Reject {
  constructor(readonly problem: RasterProblem) {}
}
const reject = (problem: RasterProblem): never => {
  throw new Reject(problem);
};

const u16be = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const u32be = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const u16le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u24le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
const u32le = (b: Uint8Array, at: number) => (u24le(b, at) | (b[at + 3]! << 24)) >>> 0;
const ascii = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, at + length));
const need = (b: Uint8Array, end: number) => {
  if (end > b.length) reject('malformed');
};

/** The media type the bytes announce, from their signature alone. */
export function sniffRaster(bytes: Uint8Array): MediaType | null {
  if (bytes.length >= 8 && u32be(bytes, 0) === 0x89504e47 && u32be(bytes, 4) === 0x0d0a1a0a) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
  return null;
}

// ---- PNG ----

const PNG_ALLOWED = new Set(['IHDR', 'PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'cICP', 'IDAT', 'IEND']);
const PNG_ANIMATION = new Set(['acTL', 'fcTL', 'fdAT']);
const PNG_METADATA = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

function png(b: Uint8Array): Size {
  let at = 8;
  let size: Size | null = null;
  let sawData = false;
  let dataEnded = false;
  for (;;) {
    need(b, at + 12);
    const length = u32be(b, at);
    const type = ascii(b, at + 4, 4);
    const end = at + 12 + length;
    need(b, end);
    if (crc32(b.subarray(at + 4, at + 8 + length)) !== u32be(b, at + 8 + length)) reject('malformed');
    if (PNG_ANIMATION.has(type)) reject('animated');
    if (PNG_METADATA.has(type)) reject('metadata');
    if (!PNG_ALLOWED.has(type)) reject('metadata');
    if ((size === null) !== (type === 'IHDR')) reject('malformed');
    if (type === 'IHDR') {
      if (length !== 13) reject('malformed');
      size = { width: u32be(b, at + 8), height: u32be(b, at + 12) };
    } else if (type === 'IDAT') {
      if (dataEnded) reject('malformed');
      sawData = true;
    } else if (sawData) {
      dataEnded = true;
    }
    at = end;
    if (type === 'IEND') {
      if (!sawData || length !== 0) reject('malformed');
      if (at !== b.length) reject('trailing-data');
      return size!;
    }
  }
}

// ---- JPEG ----

const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
const JPEG_TABLES = new Set([0xc4, 0xcc, 0xdb, 0xdd]);

function jpegApp(b: Uint8Array, marker: number, at: number, length: number) {
  const id = (text: string) => length - 2 >= text.length && ascii(b, at + 4, text.length) === text;
  if (marker === 0xe0 && (id('JFIF\0') || id('JFXX\0'))) return;
  if (marker === 0xe2 && id('ICC_PROFILE\0')) return;
  if (marker === 0xee && id('Adobe')) return;
  if (marker === 0xe2 && id('MPF\0')) reject('animated');
  reject('metadata');
}

function jpeg(b: Uint8Array): Size {
  let at = 2;
  let size: Size | null = null;
  for (;;) {
    need(b, at + 2);
    if (b[at] !== 0xff) reject('malformed');
    while (b[at + 1] === 0xff) at++; // fill bytes
    need(b, at + 2);
    const marker = b[at + 1]!;
    if (marker === 0xd9) {
      if (size === null) reject('malformed');
      if (at + 2 !== b.length) reject('trailing-data');
      return size!;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x00) reject('malformed');
    need(b, at + 4);
    const length = u16be(b, at + 2);
    if (length < 2) reject('malformed');
    const end = at + 2 + length;
    need(b, end);
    if (isSof(marker)) {
      if (size !== null) reject('animated');
      if (length < 8) reject('malformed');
      size = { height: u16be(b, at + 5), width: u16be(b, at + 7) };
    } else if (marker >= 0xe0 && marker <= 0xef) {
      jpegApp(b, marker, at, length);
    } else if (marker === 0xfe) {
      reject('metadata');
    } else if (marker === 0xda) {
      if (size === null) reject('malformed');
      // Entropy-coded data runs to the next marker that is neither a stuffed zero nor a restart.
      let scan = end;
      for (;;) {
        need(b, scan + 2);
        if (b[scan] === 0xff && b[scan + 1] !== 0x00 && !(b[scan + 1]! >= 0xd0 && b[scan + 1]! <= 0xd7) && b[scan + 1] !== 0xff) break;
        scan++;
      }
      at = scan;
      continue;
    } else if (!JPEG_TABLES.has(marker)) {
      reject('malformed');
    }
    at = end;
  }
}

// ---- WebP ----

function vp8(b: Uint8Array, at: number, length: number): Size {
  if (length < 10 || (b[at]! & 1) !== 0 || b[at + 3] !== 0x9d || b[at + 4] !== 0x01 || b[at + 5] !== 0x2a) reject('malformed');
  return { width: u16le(b, at + 6) & 0x3fff, height: u16le(b, at + 8) & 0x3fff };
}

function vp8l(b: Uint8Array, at: number, length: number): Size {
  if (length < 5 || b[at] !== 0x2f) reject('malformed');
  const bits = u32le(b, at + 1);
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}

const WEBP_FLAG = { animation: 0x02, xmp: 0x04, exif: 0x08, alpha: 0x10, icc: 0x20 };

function webp(b: Uint8Array): Size {
  if (u32le(b, 4) + 8 !== b.length) reject(u32le(b, 4) + 8 < b.length ? 'trailing-data' : 'malformed');
  const chunks: Array<{ type: string; at: number; length: number }> = [];
  for (let at = 12; at < b.length; ) {
    need(b, at + 8);
    const length = u32le(b, at + 4);
    const end = at + 8 + length + (length & 1);
    need(b, end);
    chunks.push({ type: ascii(b, at, 4), at: at + 8, length });
    at = end;
  }
  const [first, ...rest] = chunks;
  if (first === undefined) return reject('malformed');
  const image = (chunk: { type: string; at: number; length: number }) =>
    chunk.type === 'VP8 ' ? vp8(b, chunk.at, chunk.length) : chunk.type === 'VP8L' ? vp8l(b, chunk.at, chunk.length) : null;
  const kinds = (chunk: { type: string }) => {
    if (chunk.type === 'ANIM' || chunk.type === 'ANMF') reject('animated');
    if (chunk.type === 'EXIF' || chunk.type === 'XMP ') reject('metadata');
  };
  chunks.forEach(kinds);
  if (first.type !== 'VP8X') {
    if (rest.length > 0) reject('malformed');
    return image(first) ?? reject('malformed');
  }
  if (first.length !== 10) reject('malformed');
  const flags = b[first.at]!;
  if (flags & WEBP_FLAG.animation) reject('animated');
  if (flags & (WEBP_FLAG.xmp | WEBP_FLAG.exif)) reject('metadata');
  if (flags & ~(WEBP_FLAG.alpha | WEBP_FLAG.icc)) reject('malformed');
  const canvas = { width: u24le(b, first.at + 4) + 1, height: u24le(b, first.at + 7) + 1 };
  // VP8X then, in order: an ICCP iff flagged, an optional ALPH before lossy data, and one image.
  let index = 0;
  if (flags & WEBP_FLAG.icc) {
    if (rest[index]?.type !== 'ICCP') reject('malformed');
    index++;
  }
  if (rest[index]?.type === 'ALPH') index++;
  const bitstream = rest[index];
  if (bitstream === undefined || index !== rest.length - 1) return reject('malformed');
  if (rest[index - 1]?.type === 'ALPH' && bitstream.type !== 'VP8 ') reject('malformed');
  const size = image(bitstream) ?? reject('malformed');
  if (size.width !== canvas.width || size.height !== canvas.height) reject('malformed');
  return size;
}

const WALKERS: Record<MediaType, (bytes: Uint8Array) => Size> = { 'image/png': png, 'image/jpeg': jpeg, 'image/webp': webp };

/**
 * Checks an asset's bytes against its signed description: the declared type matches the
 * signature, the length matches byteLength and the 16 KiB cap, the container is a single still
 * image without metadata, and its stored dimensions equal the declared ones within 1,024 pixels.
 */
export function checkRaster(record: Pick<AssetRecord, 'mediaType' | 'width' | 'height' | 'byteLength'>, bytes: Uint8Array): RasterResult {
  try {
    if (sniffRaster(bytes) !== record.mediaType) reject('type-mismatch');
    if (bytes.length !== record.byteLength) reject('byte-length');
    if (bytes.length > LIMITS.assetBytes) reject('too-large');
    const walk = WALKERS[record.mediaType];
    if (walk === undefined) return reject('type-mismatch');
    const size = walk(bytes);
    const edge = (n: number) => n >= 1 && n <= LIMITS.assetMaxEdge;
    if (!edge(size.width) || !edge(size.height)) reject('too-large');
    if (size.width !== record.width || size.height !== record.height) reject('dimensions');
    return { ok: true, ...size };
  } catch (error) {
    if (error instanceof Reject) return { ok: false, problem: error.problem };
    throw error;
  }
}
