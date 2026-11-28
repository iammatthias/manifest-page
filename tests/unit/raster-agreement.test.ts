// The three places an asset's bytes are judged must agree on every file: the reader's check, which
// is inspectLink's step 8 (packages/protocol/src/v2/inspect.ts), core's self-inspection before signing
// (packages/core/src/content-policy.ts) and core's asset.attach check (checkAsset). The compiler
// sees only hashes, never bytes, so it is not one of them. Valid files are Chromium canvas output
// and PNGs made here; invalid ones are those files changed in one way each.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { checkRaster, decodeBase64Url, encodeBase64Url, recordHash, type AssetRecord, type ContentPolicyInput } from '../../packages/protocol/src/index';
import { inertContentPolicy } from '../../packages/core/src/content-policy';
import { checkAsset } from '../../packages/core/src/assets';
import { concat, png, pngChunk } from '../../packages/core/test/images';

const fixture = async (name: string) => new Uint8Array(await Bun.file(join(import.meta.dir, '../../packages/reader/test/fixtures', name)).arrayBuffer());
const hillsPng = await fixture('hills.png');
const hillsJpeg = await fixture('hills.jpeg');
const hillsWebp = await fixture('hills.webp');
const HILLS = { width: 96, height: 60 };

type Case = { name: string; mediaType: AssetRecord['mediaType']; bytes: Uint8Array; width: number; height: number; byteLength?: number };

const insertAfter = (bytes: Uint8Array, at: number, part: Uint8Array) => concat(bytes.subarray(0, at), part, bytes.subarray(at));
const jpegSegment = (marker: number, body: Uint8Array) => concat(Uint8Array.of(0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255), body);
const riff = (chunks: Uint8Array[]) => {
  const body = concat(new TextEncoder().encode('WEBP'), ...chunks);
  const head = new Uint8Array(8);
  head.set(new TextEncoder().encode('RIFF'));
  new DataView(head.buffer).setUint32(4, body.length, true);
  return concat(head, body);
};
const webpChunk = (type: string, data: Uint8Array) => {
  const head = new Uint8Array(8);
  head.set(new TextEncoder().encode(type));
  new DataView(head.buffer).setUint32(4, data.length, true);
  return concat(head, data, data.length & 1 ? new Uint8Array(1) : new Uint8Array());
};
// hills.webp is VP8X, ICCP and VP8; the cases below reuse its VP8 chunk.
const vp8 = hillsWebp.subarray(Buffer.from(hillsWebp).indexOf('VP8 '));
const vp8x = (flags: number) => {
  const data = new Uint8Array(10);
  data[0] = flags;
  data.set([HILLS.width - 1, 0, 0, HILLS.height - 1, 0, 0], 4);
  return webpChunk('VP8X', data);
};
let seed = 3;
const noise = (): [number, number, number] => [(seed = (seed * 1103515245 + 12345) >>> 0) >>> 24, seed >>> 16, seed >>> 8];

const valid: Case[] = [
  { name: 'Chromium PNG', mediaType: 'image/png', bytes: hillsPng, ...HILLS },
  { name: 'Chromium JPEG', mediaType: 'image/jpeg', bytes: hillsJpeg, ...HILLS },
  { name: 'Chromium WebP', mediaType: 'image/webp', bytes: hillsWebp, ...HILLS },
  { name: 'Chromium WebP with alpha', mediaType: 'image/webp', bytes: await fixture('hills-alpha.webp'), ...HILLS },
  { name: 'lossless WebP', mediaType: 'image/webp', bytes: await fixture('hills-lossless.webp'), ...HILLS },
  { name: 'PNG made here', mediaType: 'image/png', bytes: png(1024, 4), width: 1024, height: 4 },
  { name: 'WebP rebuilt from its VP8 chunk', mediaType: 'image/webp', bytes: riff([vp8x(0), vp8]), ...HILLS },
  { name: 'PNG with an sRGB chunk', mediaType: 'image/png', bytes: insertAfter(hillsPng, 33, pngChunk('sRGB', Uint8Array.of(0))), ...HILLS },
];

const invalid: Case[] = [
  { name: 'PNG declared as JPEG', mediaType: 'image/jpeg', bytes: hillsPng, ...HILLS },
  { name: 'JPEG declared as WebP', mediaType: 'image/webp', bytes: hillsJpeg, ...HILLS },
  { name: 'wrong width', mediaType: 'image/png', bytes: hillsPng, width: 95, height: 60 },
  { name: 'wrong byteLength', mediaType: 'image/png', bytes: hillsPng, ...HILLS, byteLength: hillsPng.length + 1 },
  { name: 'PNG with a text comment', mediaType: 'image/png', bytes: insertAfter(hillsPng, 33, pngChunk('tEXt', new TextEncoder().encode('Comment\0hi'))), ...HILLS },
  { name: 'PNG with EXIF', mediaType: 'image/png', bytes: insertAfter(hillsPng, 33, pngChunk('eXIf', Uint8Array.of(0x4d, 0x4d, 0, 42))), ...HILLS },
  { name: 'animated PNG', mediaType: 'image/png', bytes: insertAfter(hillsPng, 33, pngChunk('acTL', Uint8Array.of(0, 0, 0, 2, 0, 0, 0, 0))), ...HILLS },
  { name: 'PNG with trailing bytes', mediaType: 'image/png', bytes: concat(hillsPng, Uint8Array.of(1, 2, 3)), ...HILLS },
  { name: 'truncated PNG', mediaType: 'image/png', bytes: hillsPng.subarray(0, hillsPng.length - 20), ...HILLS },
  { name: 'PNG with a bad CRC', mediaType: 'image/png', bytes: hillsPng.map((b, i) => (i === 30 ? b ^ 1 : b)), ...HILLS },
  { name: 'PNG over 16 KiB', mediaType: 'image/png', bytes: png(80, 80, noise), width: 80, height: 80 },
  { name: 'PNG over 1,024 pixels wide', mediaType: 'image/png', bytes: png(1025, 1), width: 1025, height: 1 },
  { name: 'PNG IDAT that is not zlib', mediaType: 'image/png', bytes: concat(hillsPng.subarray(0, 33), pngChunk('zzzz', new Uint8Array(deflateSync(Uint8Array.of(1)))), hillsPng.subarray(33)), ...HILLS },
  { name: 'JPEG with EXIF', mediaType: 'image/jpeg', bytes: insertAfter(hillsJpeg, 2, jpegSegment(0xe1, new TextEncoder().encode('Exif\0\0MM'))), ...HILLS },
  { name: 'JPEG with a comment', mediaType: 'image/jpeg', bytes: insertAfter(hillsJpeg, 2, jpegSegment(0xfe, new TextEncoder().encode('hello'))), ...HILLS },
  { name: 'JPEG with XMP', mediaType: 'image/jpeg', bytes: insertAfter(hillsJpeg, 2, jpegSegment(0xe1, new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0<x/>'))), ...HILLS },
  { name: 'JPEG with trailing bytes', mediaType: 'image/jpeg', bytes: concat(hillsJpeg, Uint8Array.of(0, 1)), ...HILLS },
  { name: 'animated WebP flag', mediaType: 'image/webp', bytes: riff([vp8x(0x02), vp8]), ...HILLS },
  { name: 'WebP with EXIF', mediaType: 'image/webp', bytes: riff([vp8x(0x08), vp8, webpChunk('EXIF', Uint8Array.of(1, 2))]), ...HILLS },
  { name: 'WebP animation frame', mediaType: 'image/webp', bytes: riff([vp8x(0), webpChunk('ANMF', new Uint8Array(16)), vp8]), ...HILLS },
  { name: 'GIF declared as PNG', mediaType: 'image/png', bytes: new TextEncoder().encode('GIF89a\x01\0\x01\0'), width: 1, height: 1 },
  { name: 'SVG declared as PNG', mediaType: 'image/png', bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), width: 1, height: 1 },
];

const recordOf = (c: Case): AssetRecord => ({
  v: 1,
  kind: 'asset',
  mediaType: c.mediaType,
  width: c.width,
  height: c.height,
  byteLength: c.byteLength ?? c.bytes.length,
  data: encodeBase64Url(c.bytes),
});

async function verdicts(c: Case) {
  const record = recordOf(c);
  const input = { hash: await recordHash(record), record, editions: [], manifest: { publications: [] } } as unknown as ContentPolicyInput;
  const reader = checkRaster(record, decodeBase64Url(record.data));
  const core = await inertContentPolicy(input);
  return { reader: reader.ok, selfInspection: core.ok, attach: checkAsset(record).ok };
}

describe('the raster checks agree', () => {
  test.each(valid)('$name is accepted by all three', async (c) => {
    expect(await verdicts(c)).toEqual({ reader: true, selfInspection: true, attach: true });
  });
  test.each(invalid)('$name is refused by all three', async (c) => {
    expect(await verdicts(c)).toEqual({ reader: false, selfInspection: false, attach: false });
  });
});
