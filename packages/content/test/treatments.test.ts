// Image treatments (DESIGN.md section 25): the encoders Studio runs and the drawing the reader, print
// and the plotter share. Each test checks what a person would see: the right number of gray levels,
// the right average tone, and dots that sit on whole device pixels.
import { describe, expect, test } from 'bun:test';
import {
  DITHERS,
  dotCell,
  dotCentres,
  levelled,
  lightnessOf,
  markColor,
  quantize,
  resizeGray,
  screenCoverage,
  suggestTreatment,
  type Gray,
  paint,
  rgbOf,
  hexOf,
} from '../src/treatments';

/** A horizontal ramp from black to white. */
function ramp(width: number, height: number): Gray {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = Math.round((x / (width - 1)) * 255);
  return { width, height, data };
}
const flat = (width: number, height: number, value: number): Gray => ({ width, height, data: new Uint8Array(width * height).fill(value) });
const mean = (values: ArrayLike<number>) => Array.from(values).reduce((a, b) => a + b, 0) / values.length;
const levels = (g: Gray) => new Set(g.data).size;

describe('encode', () => {
  test('lightness composites transparency over white and levels the range', () => {
    const rgba = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0, 100, 100, 100, 255]);
    const g = lightnessOf(rgba, 2, 2);
    expect([...g.data]).toEqual([0, 255, 255, 100]);
    const dull = { width: 4, height: 1, data: Uint8Array.from([100, 110, 120, 130]) };
    expect([...levelled(dull).data]).toEqual([0, 85, 170, 255]);
  });

  test('area resize keeps the average tone', () => {
    const big = ramp(640, 10);
    const small = resizeGray(big, 64, 1);
    expect(small.width).toBe(64);
    expect(Math.abs(mean(small.data) - mean(big.data))).toBeLessThan(1);
  });

  for (const [method, dither] of Object.entries(DITHERS)) {
    for (const tones of [2, 4] as const) {
      test(`${method}, ${tones} tones: only ${tones} levels, and a mid gray stays mid gray`, () => {
        const out = dither(ramp(96, 96), tones);
        expect(levels(out)).toBeLessThanOrEqual(tones);
        if (method === 'threshold') return;
        const gray = dither(flat(96, 96, 128), tones);
        expect(Math.abs(mean(gray.data) - 128)).toBeLessThan(method.startsWith('screen') ? 24 : 12);
      });
    }
  }

  test('threshold splits at the middle', () => {
    const out = DITHERS.threshold(ramp(256, 1), 2);
    expect(out.data[100]).toBe(0);
    expect(out.data[200]).toBe(255);
  });

  test('drawings and screenshots get line; photos and flat illustrations get dots', () => {
    const page = flat(128, 96, 250);
    for (let y = 10; y < 90; y += 6) page.data.fill(10, y * 128 + 10, y * 128 + 110);
    expect(suggestTreatment(page)).toBe('line');
    expect(suggestTreatment(ramp(128, 96))).toBe('dots');
    const poster = flat(128, 96, 200);
    poster.data.fill(90, 0, 128 * 40);
    poster.data.fill(150, 128 * 60);
    expect(suggestTreatment(poster)).toBe('dots');
  });
});

describe('draw', () => {
  test('the dot cell is whole device pixels: 120 rows across, at least 2 pixels', () => {
    expect(dotCell(720)).toBe(6);
    expect(dotCell(1080)).toBe(9);
    expect(dotCell(100)).toBe(2);
  });

  test('the screen covers as much as the tone is dark, at any size', () => {
    for (const [width, tone] of [[300, 64], [301, 128], [777, 200]] as const) {
      const cover = screenCoverage(flat(16, 16, tone), width, 200, dotCell(width));
      expect(cover.length).toBe(width * 200);
      expect(Math.abs(mean(cover) / 255 - (1 - tone / 255))).toBeLessThan(0.04);
    }
  });

  test('white draws nothing and black covers everything', () => {
    expect(mean(screenCoverage(flat(8, 8, 255), 120, 120, 6))).toBe(0);
    expect(mean(screenCoverage(flat(8, 8, 0), 120, 120, 6))).toBe(255);
  });

  test('dots sit on the pixel grid: the screen repeats every two cells exactly', () => {
    const cell = 6;
    const cover = screenCoverage(flat(8, 8, 160), 120, 120, cell);
    for (let y = 0; y < 120 - 2 * cell; y += 7) for (let x = 0; x < 120 - 2 * cell; x += 5) expect(cover[(y + 2 * cell) * 120 + x]).toBe(cover[y * 120 + x]!);
  });

  test('quantize redraws a smoothed bitmap as its levels', () => {
    const smooth = Uint8Array.from([3, 60, 130, 200, 250]);
    expect([...quantize({ width: 5, height: 1, data: smooth }, 2).data]).toEqual([0, 0, 255, 255, 255]);
    expect([...quantize({ width: 5, height: 1, data: smooth }, 4).data]).toEqual([0, 85, 170, 170, 255]);
  });

  test('the plotter gets one dot per lit cell, sized by tone', () => {
    const dots = dotCentres(ramp(64, 8), 64, 8, 4);
    expect(dots.length).toBeGreaterThan(0);
    const left = dots.filter((d) => d.x < 16);
    const right = dots.filter((d) => d.x > 48);
    expect(mean(left.map((d) => d.cover))).toBeGreaterThan(mean(right.map((d) => d.cover)));
    for (const d of dots) expect(d.cover).toBeGreaterThan(0);
  });
});

describe('colour', () => {
  test('the accent marks when it has 3:1 against the ground, else ink', () => {
    expect(markColor({ accent: '#B53F39', ground: '#F4F0E6', ink: '#1C1B18' })).toBe('#B53F39');
    expect(markColor({ accent: '#E3B58A', ground: '#F4F0E6', ink: '#1C1B18' })).toBe('#1C1B18');
    expect(markColor({ accent: '#B53F39', ground: '#F4F0E6', ink: '#1C1B18', moreContrast: true })).toBe('#1C1B18');
  });
});

describe('paint', () => {
  const ink = { mark: [181, 63, 57] as const, ground: [244, 240, 230] as const };
  const pixel = (rgba: Uint8ClampedArray, i: number) => [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2], rgba[i * 4 + 3]];
  test('only the mark colour, the ground, and mixes of the two come out, all opaque', () => {
    for (const drawable of [{ kind: 'dots' }, { kind: 'dither', tones: 2 }, { kind: 'duotone' }] as const) {
      const rgba = paint(drawable, ramp(64, 16), 200, 50, ink);
      for (let i = 0; i < 200 * 50; i++) {
        const [r, g, b, a] = pixel(rgba, i);
        expect(a).toBe(255);
        const t = (244 - r!) / (244 - 181);
        expect(Math.abs(g! - (240 - t * (240 - 63)))).toBeLessThanOrEqual(2);
        expect(Math.abs(b! - (230 - t * (230 - 57)))).toBeLessThanOrEqual(2);
      }
    }
  });
  test('a two-tone dither stays two colours at any size, and black is the mark', () => {
    const rgba = paint({ kind: 'dither', tones: 2 }, DITHERS.atkinson(ramp(64, 16), 2), 333, 83, ink);
    const colours = new Set<string>();
    for (let i = 0; i < 333 * 83; i++) colours.add(pixel(rgba, i).join());
    expect([...colours].sort()).toEqual(['181,63,57,255', '244,240,230,255']);
  });
  test('on a ground darker than the mark the picture stays positive: light tone is marked, dark is ground', () => {
    const night = { mark: [236, 239, 233] as const, ground: [18, 22, 21] as const };
    const rgba = paint({ kind: 'duotone' }, ramp(64, 1), 64, 1, night);
    expect([rgba[0], rgba[1], rgba[2]]).toEqual([18, 22, 21]);
    expect([rgba[63 * 4], rgba[63 * 4 + 1], rgba[63 * 4 + 2]]).toEqual([236, 239, 233]);
  });

  test('computed colours parse', () => {
    expect(rgbOf('rgb(18, 22, 21)')).toEqual([18, 22, 21]);
    expect(rgbOf('#B53F39')).toEqual([181, 63, 57]);
    expect(hexOf([181, 63, 57])).toBe('#B53F39');
    expect(rgbOf('color(srgb 1 0 0)')).toBeNull();
  });
});
