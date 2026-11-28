import { describe, expect, test } from 'bun:test';
import { effectivePpiMilli, imageQuality, placeImage, type PlacementSettings } from '../src/images';
import type { Rect } from '../src/types';
import * as oracle from './oracle';
import { schemaErrors } from './schema';

const FULL = { xMillionths: 0, yMillionths: 0, widthMillionths: 1_000_000, heightMillionths: 1_000_000 };
const contain: PlacementSettings = { fit: 'contain', focalXMillionths: 500_000, focalYMillionths: 500_000, zoomMillionths: 1_000_000 };
const cover: PlacementSettings = { ...contain, fit: 'cover' };
const slot: Rect = { xUm: 1000, yUm: 1000, widthUm: 100_000, heightUm: 100_000 };

describe('hand-computed placements', () => {
  test('contain letterboxes a 2:1 image in a square slot (PC-075)', () => {
    // scale = min(100000/600, 100000/300) = 166.67 µm/px → 100000 × 50000, centred: y = 1000 + 25000.
    expect(placeImage(600, 300, slot, contain)).toEqual({ slotBox: slot, box: { xUm: 1000, yUm: 26000, widthUm: 100_000, heightUm: 50_000 }, sourceCrop: FULL });
  });
  test('cover keeps the centre half of a 2:1 image (PC-078)', () => {
    // scale = max(...) = 333.33 µm/px → full width 200000; retained 100000/200000 = 0.5, centred at 0.25.
    expect(placeImage(600, 300, slot, cover)).toEqual({
      slotBox: slot,
      box: slot,
      sourceCrop: { xMillionths: 250_000, yMillionths: 0, widthMillionths: 500_000, heightMillionths: 1_000_000 },
    });
  });
  test('the focal point moves the crop and clamps at the edges', () => {
    expect(placeImage(600, 300, slot, { ...cover, focalXMillionths: 0 }).sourceCrop.xMillionths).toBe(0);
    expect(placeImage(600, 300, slot, { ...cover, focalXMillionths: 1_000_000 }).sourceCrop.xMillionths).toBe(500_000);
    expect(placeImage(600, 300, slot, { ...cover, focalXMillionths: 400_000 }).sourceCrop.xMillionths).toBe(150_000);
  });
  test('cover at 4x zoom retains an eighth by a quarter', () => {
    const r = placeImage(600, 300, slot, { ...cover, zoomMillionths: 4_000_000 });
    expect(r.sourceCrop).toEqual({ xMillionths: 437_500, yMillionths: 375_000, widthMillionths: 125_000, heightMillionths: 250_000 });
    expect(r.box).toEqual(slot);
  });
  test('zoomed contain clips at the slot and records the retained crop', () => {
    // contain scale 166.67 × 2 = 333.33 µm/px → 200000 × 100000 painted, clipped to 100000 × 100000.
    const r = placeImage(600, 300, slot, { ...contain, zoomMillionths: 2_000_000 });
    expect(r.box).toEqual(slot);
    expect(r.sourceCrop).toEqual({ xMillionths: 250_000, yMillionths: 0, widthMillionths: 500_000, heightMillionths: 1_000_000 });
    expect(r.slotBox).toEqual(slot);
  });
});

describe('effective resolution (PC-071 to PC-083)', () => {
  test('600 px over 76.2 mm is 200 ppi; a half-width crop halves it', () => {
    expect(effectivePpiMilli(600, 600, FULL, { widthUm: 76_200, heightUm: 76_200 })).toBe(200_000);
    expect(effectivePpiMilli(600, 600, { ...FULL, widthMillionths: 500_000 }, { widthUm: 76_200, heightUm: 76_200 })).toBe(100_000);
  });
  test('resolution uses the painted box, not the slot', () => {
    expect(effectivePpiMilli(600, 300, FULL, { widthUm: 100_000, heightUm: 50_000 })).toBe(152_400);
  });
  test('thresholds', () => {
    expect([200_000, 199_999, 150_000, 149_999].map(imageQuality)).toEqual(['normal', 'warning', 'warning', 'severe']);
  });
  test('1024 px across 180 mm is about 144.5 ppi', () => {
    expect(effectivePpiMilli(1024, 1024, FULL, { widthUm: 180_000, heightUm: 180_000 })).toBe(144_497);
  });
});

describe('fuzz against the reference raster checks', () => {
  test('5000 random placements keep the crop inside the source and the aspect within 1 µm', () => {
    let x = 7;
    const rand = (n: number) => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return x % n;
    };
    for (let i = 0; i < 5000; i++) {
      const W = 1 + rand(1024);
      const H = 1 + (i % 7 === 0 ? rand(4) : rand(1024));
      const s: Rect = { xUm: rand(1000), yUm: rand(1000), widthUm: 1 + rand(300_000), heightUm: 1 + rand(300_000) };
      const settings: PlacementSettings = {
        fit: rand(2) === 0 ? 'contain' : 'cover',
        focalXMillionths: rand(1_000_001),
        focalYMillionths: rand(1_000_001),
        zoomMillionths: 1_000_000 + rand(3_000_001),
      };
      if (i % 5 === 0) settings.zoomMillionths = 1_000_000;
      const r = placeImage(W, H, s, settings);
      const raster = { kind: 'raster', occurrenceId: 0, assetHash: 'A'.repeat(43), ...r, rotation: 0 };
      const context = JSON.stringify({ W, H, s, settings, r });
      expect(schemaErrors('print', 'RasterBox', raster), context).toBeNull();
      expect(() => oracle.validate_raster(raster, W, H, settings.fit, settings.zoomMillionths), context).not.toThrow();
      // The slot never grows past the allocation.
      expect(r.slotBox.xUm >= s.xUm && r.slotBox.xUm + r.slotBox.widthUm <= s.xUm + s.widthUm, context).toBe(true);
      expect(effectivePpiMilli(W, H, r.sourceCrop, r.box)).toBe(oracle.effective_ppi_milli(W, H, r.sourceCrop, r.box.widthUm, r.box.heightUm));
    }
  });
});

describe('treated images on paper (DESIGN.md MP2-171)', () => {
  test('a tone map prints at the drawn width, a bitmap at whole print pixels per pixel, a photo at its own', async () => {
    const { printedSize } = await import('../src/images');
    expect(printedSize({ v: 2, treatment: { kind: 'dots' }, width: 128, height: 85 })).toEqual({ width: 2400, height: 1594 });
    expect(printedSize({ v: 2, treatment: { kind: 'dither' }, width: 720, height: 480 })).toEqual({ width: 2160, height: 1440 });
    expect(printedSize({ v: 2, treatment: { kind: 'photo' }, width: 332, height: 221 })).toEqual({ width: 332, height: 221 });
    expect(printedSize({ v: 1, width: 332, height: 221 })).toEqual({ width: 332, height: 221 });
  });
});
