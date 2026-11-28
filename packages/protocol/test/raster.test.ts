// Ported with packages/reader/test/raster.test.ts when the checker moved into this package.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { checkRaster } from '../src';

const fixture = async (name: string) => new Uint8Array(await Bun.file(join(import.meta.dir, 'fixtures', 'raster', name)).arrayBuffer());
const png = await fixture('hills.png');
const jpeg = await fixture('hills.jpeg');
const webp = await fixture('hills.webp');
const alphaWebp = await fixture('hills-alpha.webp');
const losslessWebp = await fixture('hills-lossless.webp');

const describeAs = (mediaType: 'image/png' | 'image/jpeg' | 'image/webp', bytes: Uint8Array, size = { width: 96, height: 60 }) => ({
  mediaType,
  byteLength: bytes.length,
  ...size,
});
const check = (mediaType: 'image/png' | 'image/jpeg' | 'image/webp', bytes: Uint8Array, size?: { width: number; height: number }) =>
  checkRaster(describeAs(mediaType, bytes, size), bytes);

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) out.set(part, (at += part.length) - part.length);
  return out;
};

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return ~c >>> 0;
}

function pngChunk(type: string, data: Uint8Array) {
  const body = concat(new TextEncoder().encode(type), data);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body));
  return out;
}

/** The fixture with `chunk` inserted after IHDR (which ends at byte 33). */
const pngWith = (chunk: Uint8Array) => concat(png.subarray(0, 33), chunk, png.subarray(33));

describe('raster structure', () => {
  test('accepts still images from Chromium canvas encoders', () => {
    expect(check('image/png', png)).toEqual({ ok: true, width: 96, height: 60 });
    expect(check('image/jpeg', jpeg)).toEqual({ ok: true, width: 96, height: 60 });
    expect(check('image/webp', webp)).toEqual({ ok: true, width: 96, height: 60 });
    expect(check('image/webp', alphaWebp)).toEqual({ ok: true, width: 96, height: 60 });
    expect(check('image/webp', losslessWebp)).toEqual({ ok: true, width: 96, height: 60 });
  });

  test('rejects bytes whose signature does not match the declared type', () => {
    expect(check('image/jpeg', png)).toEqual({ ok: false, problem: 'type-mismatch' });
    expect(check('image/png', webp)).toEqual({ ok: false, problem: 'type-mismatch' });
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(check('image/png', svg)).toEqual({ ok: false, problem: 'type-mismatch' });
    const broken = png.slice();
    broken[1] = 0x51;
    expect(check('image/png', broken)).toEqual({ ok: false, problem: 'type-mismatch' });
  });

  test('rejects animation in every format', () => {
    const acTL = pngChunk('acTL', new Uint8Array([0, 0, 0, 2, 0, 0, 0, 0]));
    expect(check('image/png', pngWith(acTL))).toEqual({ ok: false, problem: 'animated' });

    const animatedWebp = webp.slice();
    animatedWebp[20] = animatedWebp[20]! | 0x02; // VP8X animation flag
    expect(check('image/webp', animatedWebp)).toEqual({ ok: false, problem: 'animated' });

    const sof = jpeg.findIndex((byte, i) => byte === 0xff && jpeg[i + 1] === 0xc0);
    const length = (jpeg[sof + 2]! << 8) | jpeg[sof + 3]!;
    const secondFrame = concat(jpeg.subarray(0, sof + 2 + length), jpeg.subarray(sof, sof + 2 + length), jpeg.subarray(sof + 2 + length));
    expect(check('image/jpeg', secondFrame)).toEqual({ ok: false, problem: 'animated' });
  });

  test('rejects oversized images by bytes and by edge length', () => {
    const padded = concat(png, new Uint8Array(16_384));
    expect(check('image/png', padded)).toEqual({ ok: false, problem: 'too-large' });

    const wide = png.slice();
    new DataView(wide.buffer).setUint32(16, 2048);
    new DataView(wide.buffer).setUint32(29, crc32(wide.subarray(12, 29)));
    expect(check('image/png', wide, { width: 2048, height: 60 })).toEqual({ ok: false, problem: 'too-large' });
  });

  test('rejects declared dimensions or lengths that differ from the bytes', () => {
    expect(check('image/png', png, { width: 95, height: 60 })).toEqual({ ok: false, problem: 'dimensions' });
    expect(check('image/webp', webp, { width: 96, height: 61 })).toEqual({ ok: false, problem: 'dimensions' });
    expect(check('image/jpeg', jpeg, { width: 60, height: 96 })).toEqual({ ok: false, problem: 'dimensions' });
    expect(checkRaster({ ...describeAs('image/png', png), byteLength: png.length + 1 }, png)).toEqual({ ok: false, problem: 'byte-length' });
  });

  test('rejects metadata and trailing payloads', () => {
    expect(check('image/png', pngWith(pngChunk('tEXt', new TextEncoder().encode('Comment\0hi'))))).toEqual({ ok: false, problem: 'metadata' });
    expect(check('image/png', concat(png, new Uint8Array([1, 2, 3])))).toEqual({ ok: false, problem: 'trailing-data' });

    const exif = new Uint8Array([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
    expect(check('image/jpeg', concat(jpeg.subarray(0, 2), exif, jpeg.subarray(2)))).toEqual({ ok: false, problem: 'metadata' });
    expect(check('image/jpeg', concat(jpeg, new Uint8Array([0x3c, 0x3f])))).toEqual({ ok: false, problem: 'trailing-data' });

    const exifWebp = webp.slice();
    exifWebp[20] = exifWebp[20]! | 0x08;
    expect(check('image/webp', exifWebp)).toEqual({ ok: false, problem: 'metadata' });
  });

  test('rejects corrupted chunk checksums and truncation', () => {
    const corrupt = png.slice();
    corrupt[40] = corrupt[40]! ^ 0xff;
    expect(check('image/png', corrupt)).toEqual({ ok: false, problem: 'malformed' });
    expect(check('image/png', png.subarray(0, png.length - 12))).toEqual({ ok: false, problem: 'malformed' });
    expect(check('image/jpeg', jpeg.subarray(0, jpeg.length - 2))).toEqual({ ok: false, problem: 'malformed' });
  });
});
