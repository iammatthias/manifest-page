// Real still PNGs for asset tests, built the way test/draft.test.ts builds them.
import { deflateSync } from 'node:zlib';
import { crc32 } from '../../src/codec';
import { encodeBase64Url } from '../../src/base64url';
import type { AssetRecord } from '../../src/records';

function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** An AssetRecord holding a real still RGB PNG of one colour; `declared` overrides the stated size. */
export async function png(width: number, height: number, fill: number, declared: { width?: number; height?: number } = {}): Promise<AssetRecord> {
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) rows.fill(fill, y * (width * 3 + 1) + 1, (y + 1) * (width * 3 + 1));
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', new Uint8Array(deflateSync(rows))), chunk('IEND', new Uint8Array())];
  const data = new Uint8Array(parts.flatMap((part) => [...part]));
  return { v: 1, kind: 'asset', mediaType: 'image/png', width: declared.width ?? width, height: declared.height ?? height, byteLength: data.length, data: encodeBase64Url(data) };
}
