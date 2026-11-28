/**
 * A grayscale PNG of 1, 2 or 8 bits per pixel, written here rather than by the canvas, which only
 * writes 8-bit colour: a two-tone dither as 1 bit per pixel is several times smaller, and every
 * browser makes the same bytes. Safari, which cannot write WebP, depends on it (DESIGN.md MP2-171).
 * Only IHDR, IDAT and IEND, so the raster check passes it.
 */
import { crc32 } from '@manifest/protocol';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

async function zlib(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** `gray` holds one level per pixel (0..255); with `bits` below 8 each value is reduced to its level (0, 255; or 0, 85, 170, 255). */
export async function grayPng(gray: { width: number; height: number; data: Uint8Array }, bits: 1 | 2 | 8): Promise<Uint8Array> {
  const { width, height, data } = gray;
  const top = (1 << bits) - 1;
  const stride = Math.ceil((width * bits) / 8);
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1; // filter byte 0: none
    for (let x = 0; x < width; x++) {
      const level = bits === 8 ? data[y * width + x]! : Math.round((data[y * width + x]! / 255) * top);
      const bit = x * bits;
      raw[row + (bit >> 3)]! |= level << (8 - bits - (bit & 7));
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([bits, 0, 0, 0, 0], 8);
  const parts = [Uint8Array.from(SIGNATURE), chunk('IHDR', header), chunk('IDAT', await zlib(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
