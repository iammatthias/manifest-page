// Saves release-review finding R1: external image bytes whose hash matches are drawn without checking their type and size against the signed record. Synthetic PNG bytes, served by a stub fetch.
import { beforeAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { readSourceHeader } from '@manifest/adapters-browser/media/source';
import { loadExternal, type ExternalResult } from '../src/external';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const chunk = (type: string, data: Uint8Array) => {
  const body = new Uint8Array([...new TextEncoder().encode(type), ...data]);
  return [...u32(data.length), ...body, ...u32(crc32(body))];
};

/** A valid grey PNG of `width` x `height`; `shade` makes each one's bytes, and so its hash, distinct. */
function png(width: number, height: number, shade: number): Uint8Array {
  const rows = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) rows.fill(shade, y * (width + 1) + 1, (y + 1) * (width + 1));
  const header = new Uint8Array([...u32(width), ...u32(height), 8, 0, 0, 0, 0]);
  return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', header), ...chunk('IDAT', deflateSync(rows)), ...chunk('IEND', new Uint8Array())]);
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('base64url');
const served = (b: Uint8Array) => (async () => new Response(b as Uint8Array<ArrayBuffer>)) as unknown as typeof fetch;
const signed = (url: string, b: Uint8Array, claim: { mediaType: 'image/png' | 'image/jpeg'; width: number; height: number }) => ({ url, sha256: sha256(b), byteLength: b.length, ...claim });

const honest = png(4, 3, 10);
const larger = png(64, 64, 20);
const relabelled = png(5, 5, 30);
const results: Record<string, ExternalResult['kind']> = {};

beforeAll(async () => {
  results['honest'] = (await loadExternal(signed('https://images.example.com/honest.png', honest, { mediaType: 'image/png', width: 4, height: 3 }), { fetch: served(honest) })).kind;
  // Signed as 2 x 2: the header the hash covers says 64 x 64.
  results['larger'] = (await loadExternal(signed('https://images.example.com/larger.png', larger, { mediaType: 'image/png', width: 2, height: 2 }), { fetch: served(larger) })).kind;
  results['relabelled'] = (await loadExternal(signed('https://images.example.com/relabelled.png', relabelled, { mediaType: 'image/jpeg', width: 5, height: 5 }), { fetch: served(relabelled) })).kind;
});

test('R1: PNG bytes whose hash, type and size all match the signed record are verified', () => {
  expect(results['honest']).toBe('verified');
});

test('R1: bytes whose hash matches but whose header is larger than the signed width and height are not drawn', () => {
  expect(results['larger']).not.toBe('verified');
});

test('R1: bytes whose hash matches but whose header is another type than the signed one are not drawn', () => {
  expect(results['relabelled']).not.toBe('verified');
});

/** `jpeg` with an EXIF segment saying it is turned on its side (orientation 6), as a phone stores a portrait photo. */
function turned(jpeg: Uint8Array): Uint8Array {
  const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body, ...jpeg.subarray(2)]);
}

test('R1: a turned JPEG signed with its upright size, as Studio signs it, is verified', async () => {
  const jpeg = turned(new Uint8Array(await Bun.file(new URL('./fixtures/hills.jpeg', import.meta.url)).arrayBuffer()));
  const header = readSourceHeader(jpeg, jpeg.length);
  if (typeof header === 'string' || header.width === header.height) throw new Error('fixture: a JPEG whose sides differ');
  const record = signed('https://images.example.com/portrait.jpg', jpeg, { mediaType: 'image/jpeg', width: header.height!, height: header.width! });
  expect((await loadExternal(record, { fetch: served(jpeg) })).kind).toBe('verified');
});
