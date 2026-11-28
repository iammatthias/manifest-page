// The grayscale PNG writer: the bytes decode to the same levels, pass the protocol's raster check,
// and a two-tone dither at 1 bit is far smaller than at 8.
import { expect, test } from 'bun:test';
import { inflateSync } from 'node:zlib';
import { checkRaster } from '@manifest/protocol';
import { grayPng } from '../src/media/png';

const levels = (width: number, height: number, tones: number) => {
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(((((i * 7) ^ (i >> 5)) % tones) * 255) / (tones - 1));
  return { width, height, data };
};

/** The rows of an unfiltered PNG, unpacked back to levels. */
function unpack(png: Uint8Array, width: number, height: number, bits: number): number[] {
  const idat = png.subarray(8 + 25 + 8, png.length - 12 - 4);
  const raw = inflateSync(idat);
  const stride = Math.ceil((width * bits) / 8);
  const out: number[] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const bit = x * bits;
      out.push((raw[y * (stride + 1) + 1 + (bit >> 3)]! >> (8 - bits - (bit & 7))) & ((1 << bits) - 1));
    }
  return out;
}

test('1, 2 and 8 bits per pixel round-trip and pass the raster check', async () => {
  for (const [bits, tones] of [[1, 2], [2, 4], [8, 256]] as const) {
    const gray = levels(37, 11, tones);
    const png = await grayPng(gray, bits);
    expect(checkRaster({ mediaType: 'image/png', width: 37, height: 11, byteLength: png.length }, png)).toEqual({ ok: true, width: 37, height: 11 });
    const top = (1 << bits) - 1;
    expect(unpack(png, 37, 11, bits)).toEqual([...gray.data].map((v) => (bits === 8 ? v : Math.round((v / 255) * top))));
  }
});

test('a two-tone image is much smaller at 1 bit than at 8', async () => {
  const gray = levels(720, 480, 2);
  expect((await grayPng(gray, 1)).length * 3).toBeLessThan((await grayPng(gray, 8)).length);
});
