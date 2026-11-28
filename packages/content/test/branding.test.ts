import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { contrastRatio, LAYOUT_ORDER, resolveLook, TYPEFACE_ORDER, defaultBranding, PALETTE_ORDER, PALETTES, parseBranding, type Branding } from '../src';

describe('default branding (MP-CNT-007)', () => {
  // Hand vectors: SHA-256("manifest:branding:1" NUL raw publicationId) computed with Python's
  // hashlib, then read off byte by byte.
  test('fixture publication id: digest e5 74 f6 27 88 1c', async () => {
    // 0xe5 % 3 = 1 night, 0x74 % 3 = 2 mono, 0xf6 % 2 = 0 column, accent #27881C.
    expect(await defaultBranding('IlAesMKn572b6moEGl3e5XpcI33VMPwHbgWtD10SPQ0')).toEqual({
      version: 1, palette: 'night', typeface: 'mono', layout: 'column', accent: '#27881C', publisherMark: true,
    });
  });

  test('all-zero publication id: digest ad 6d 01 72 c5 95', async () => {
    // 0xad % 3 = 2 newsprint, 0x6d % 3 = 1 sans, 0x01 % 2 = 1 folio, accent #72C595.
    expect(await defaultBranding('A'.repeat(43))).toEqual({
      version: 1, palette: 'newsprint', typeface: 'sans', layout: 'folio', accent: '#72C595', publisherMark: true,
    });
  });

  test('is deterministic and always parses', async () => {
    const id = 'IlAesMKn572b6moEGl3e5XpcI33VMPwHbgWtD10SPQ0';
    const [first, second] = await Promise.all([defaultBranding(id), defaultBranding(id)]);
    expect(first).toEqual(second);
    expect(parseBranding(first)).toEqual({ ok: true, branding: first });
  });

  test('rejects an id that is not a full hash', async () => {
    await expect(defaultBranding('short')).rejects.toThrow(RangeError);
  });
});

describe('parseBranding', () => {
  const valid: Branding = { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#B53F39', publisherMark: true };

  test('accepts the conformance publication branding', () => {
    const { branding } = JSON.parse(readFileSync(new URL('../../../spec/conformance/fixtures/publication.canonical.json', import.meta.url), 'utf8'));
    expect(parseBranding(branding).ok).toBe(true);
  });

  test.each([
    ['version', { ...valid, version: 2 }],
    ['palette', { ...valid, palette: 'sepia' }],
    ['typeface', { ...valid, typeface: 'cursive' }],
    ['layout', { ...valid, layout: 'grid' }],
    ['palette', { ...valid, palette: '#f4f0e6' }],
    ['palette', { ...valid, palette: '#F4F0E' }],
    ['palette', { ...valid, palette: 'slim' }],
    ['layout', { ...valid, layout: 'plate' }],
    ['layout', { ...valid, layout: 'slim' }],
    ['accent', { ...valid, accent: 'paper' }],
    ['accent', { ...valid, accent: '#b53f39' }],
    ['accent', { ...valid, accent: 'red' }],
    ['accent', { ...valid, accent: '#B53F39; background:url(x)' }],
    ['publisherMark', { ...valid, publisherMark: 'yes' }],
    ['publisherMark', (({ publisherMark: _, ...rest }) => rest)(valid)],
    ['css', { ...valid, css: 'body{}' }],
    ['', null],
    ['', []],
  ])('rejects a bad %s', (field, value) => {
    expect(parseBranding(value)).toEqual({ ok: false, field });
  });
});

describe('the amended catalog (factory/amendments.md, 2026-11-23)', () => {
  const valid: Branding = { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#B53F39', publisherMark: true };
  test('every ground name, a ground colour, every typeface and every layout parse', () => {
    for (const palette of [...PALETTE_ORDER, '#F8EEEB' as const]) expect(parseBranding({ ...valid, palette })).toEqual({ ok: true, branding: { ...valid, palette } });
    for (const typeface of TYPEFACE_ORDER) expect(parseBranding({ ...valid, typeface }).ok).toBe(true);
    for (const layout of LAYOUT_ORDER) expect(parseBranding({ ...valid, layout }).ok).toBe(true);
    expect([PALETTE_ORDER.length, TYPEFACE_ORDER.length, LAYOUT_ORDER.length]).toEqual([10, 6, 8]);
  });
});

describe('contrast', () => {
  test('matches WCAG reference points', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
    expect(contrastRatio('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#FFFFFF', '#767676')).toBe(contrastRatio('#767676', '#FFFFFF'));
  });

  test.each(PALETTE_ORDER)('%s foreground and muted text meet 4.5:1', (palette) => {
    const { background, foreground, muted } = PALETTES[palette];
    expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(muted, background)).toBeGreaterThanOrEqual(4.5);
  });

  test('a faint default accent is signed as it is and shown in a shade that reads', async () => {
    const branding = await defaultBranding('IlAesMKn572b6moEGl3e5XpcI33VMPwHbgWtD10SPQ0');
    expect(branding.accent).toBe('#27881C');
    const { accent, ground } = resolveLook(branding);
    expect(contrastRatio(branding.accent, ground.background)).toBeCloseTo(4.017, 3);
    expect(accent.mark).toBe('#27881C');
    expect(accent.text).not.toBe('#27881C');
    expect(contrastRatio(accent.text, ground.background)).toBeGreaterThanOrEqual(4.5);
  });

  test('an accent at or above 4.5:1 colors text as picked', () => {
    expect(resolveLook({ palette: 'paper', typeface: 'serif', layout: 'column', accent: '#B53F39' }).accent.text).toBe('#B53F39');
  });
});
