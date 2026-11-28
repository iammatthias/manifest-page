// Real PNG files made in the test, and a SYNTHETIC media port. Decoding and re-encoding needs a
// browser (packages/adapters-browser/src/media, tested in Chromium by tests/e2e/images.ts), so the
// port here hands back a PNG it builds from the requested settings, never from the input pixels.
import { deflateSync } from 'node:zlib';
import { encodeBase64Url, recordHash, type AssetRecord } from '@manifest/protocol';
import type { MediaOutcome, MediaPort, MediaRequest } from '../src/ports/asset';

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return ~c >>> 0;
}

export function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) out.set(part, (at += part.length) - part.length);
  return out;
}

export function pngChunk(type: string, data: Uint8Array) {
  const body = concat(new TextEncoder().encode(type), data);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body));
  return out;
}

/** An 8-bit RGB PNG whose pixel (x, y) is `paint(x, y)`, with only IHDR, IDAT and IEND. */
export function png(width: number, height: number, paint: (x: number, y: number) => [number, number, number] = (x, y) => [x * 4, y * 4, 128]) {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const rows = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3);
    for (let x = 0; x < width; x++) rows.set(paint(x, y).map((v) => v & 255), row + 1 + x * 3);
  }
  const signature = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  return concat(signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', new Uint8Array(deflateSync(rows))), pngChunk('IEND', new Uint8Array()));
}

export const assetOf = (bytes: Uint8Array, width: number, height: number, mediaType: AssetRecord['mediaType'] = 'image/png'): AssetRecord => ({
  v: 1,
  kind: 'asset',
  mediaType,
  width,
  height,
  byteLength: bytes.length,
  data: encodeBase64Url(bytes),
});

/** An asset record of a real PNG, and its hash. */
export async function pngAsset(width: number, height: number, paint?: Parameters<typeof png>[2]) {
  const asset = assetOf(png(width, height, paint), width, height);
  return { asset, hash: await recordHash(asset) };
}

/**
 * SYNTHETIC: "optimizes" any accepted request to a PNG whose size and colours come from the
 * request's target, so fixtures repeat byte for byte. A target under 512 bytes is refused as over
 * budget, as a real photo would be.
 */
export function syntheticMedia(): MediaPort & { requests: MediaRequest[] } {
  const requests: MediaRequest[] = [];
  return {
    requests,
    async optimize(request): Promise<MediaOutcome> {
      requests.push(request);
      if (request.targetBytes < 512) {
        return { kind: 'refused', problem: 'over-budget', message: 'This image cannot be made small enough for an issue. Crop it or use a simpler image.', attempts: [{ bytes: 900 }] };
      }
      const bytes = png(40, 30, (x, y) => [x * 6, y * 8, request.targetBytes & 255]);
      return { kind: 'optimized', bytes, mediaType: 'image/png', width: 40, height: 30, qualityPercent: 100, attempts: [{ bytes: bytes.length }] };
    },
  };
}
