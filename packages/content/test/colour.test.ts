import { describe, expect, test } from 'bun:test';
import fixtures from './fixtures/colour.json';
import {
  accentOnPaper, adjust, contrastRatio, counterpartOf, deriveGround, fromOklch, groundFromColour, groundOf, groundShown, LAYOUT_ORDER, PALETTE_ORDER, PALETTES, PRESETS,
  resolveLook, shadesFor, tonesFor, toOklch, type Accent, type Ground, type Palette,
} from '../src/reader';

const tokens = ({ scheme, background, foreground, muted, border }: Ground) => ({ scheme, background, foreground, muted, border });
const hex = (n: number) => `#${n.toString(16).toUpperCase().padStart(6, '0')}` as Accent;
/** 4,096 colours: every channel in steps of 17. */
const SWEEP = Array.from({ length: 4096 }, (_, i) => hex((((i >> 8) & 15) * 17 << 16) | (((i >> 4) & 15) * 17 << 8) | ((i & 15) * 17)));
const WHITE = { background: '#FFFFFF', foreground: '#000000' } as const;

describe('the frozen fixtures (generated from the study, not from this port)', () => {
  test.each(fixtures.cases as unknown as { colour: Accent }[])('$colour', (row) => {
    const c = row as unknown as (typeof fixtures.cases)[number] & { colour: Accent };
    const light = deriveGround(c.colour, 'light'), dark = deriveGround(c.colour, 'dark'), own = groundFromColour(c.colour);
    expect(tokens(tonesFor(c.colour))).toEqual(c.tones as never);
    expect(tokens(light)).toEqual(c.light as never);
    expect(tokens(dark)).toEqual(c.dark as never);
    expect(tokens(own)).toEqual(c.own as never);
    expect(tokens(counterpartOf(own))).toEqual(c.counterpart as never);
    expect(shadesFor(c.colour, light)).toEqual(c.onLight as never);
    expect(shadesFor(c.colour, dark)).toEqual(c.onDark as never);
    expect(shadesFor(c.colour, WHITE)).toEqual(c.onWhite as never);
  });
});

describe('values the research note records (factory/research/themes.md)', () => {
  test.each([
    ['#8C3B2E', '#F8EEEB', '#1B1413'], ['#D4A012', '#F4F0E7', '#191610'], ['#1F5FA8', '#EAF1F9', '#12161B'], ['#2F5D3F', '#EDF2EE', '#141715'], ['#753A66', '#F5EEF2', '#191418'],
  ] as [Accent, Accent, Accent][])('Tint of %s is %s and %s', (accent, light, dark) => {
    expect(deriveGround(accent, 'light').background).toBe(light);
    expect(deriveGround(accent, 'dark').background).toBe(dark);
  });
  test('the awkward picks: pure yellow, pale grey, near black, saturated blue', () => {
    expect(shadesFor('#FFFF00', deriveGround('#FFFF00', 'light')).text).toBe('#727100');
    expect(shadesFor('#C8C8C8', deriveGround('#C8C8C8', 'light')).text).toBe('#6D6D6D');
    expect(shadesFor('#0A0A0A', deriveGround('#0A0A0A', 'dark')).text).toBe('#7F7F7F');
    expect(shadesFor('#0038FF', deriveGround('#0038FF', 'dark')).text).toBe('#3C76FF');
    expect(accentOnPaper('#FFFF00')).toBe('#7B7A00');
    expect(accentOnPaper('#0038FF')).toBe('#0038FF');
  });
  test('an own colour that cannot carry 7:1 text moves in lightness', () => {
    expect(groundFromColour('#FF0000').background).toBe('#FF6352');
  });
});

describe('every hex survives OKLCH and back', () => {
  test('4,096 colours', () => {
    for (const colour of SWEEP) expect(fromOklch(toOklch(colour))).toBe(colour);
  });
});

describe('contrast over 4,096 accents and 4,096 grounds', () => {
  const judge = (accent: Accent, ground: Ground) => {
    const s = shadesFor(accent, ground);
    return Math.min(contrastRatio(s.text, ground.background) / 4.5, contrastRatio(s.mark, ground.background) / 3, contrastRatio(s.onFill, s.fill) / 4.5);
  };
  test('a derived ground carries 7:1 ink and 6:1 small text, and every accent shade reads on it', () => {
    for (const accent of SWEEP) for (const scheme of ['light', 'dark'] as const) {
      const ground = deriveGround(accent, scheme);
      expect(ground.scheme).toBe(scheme);
      if (contrastRatio(ground.foreground, ground.background) < 7 || contrastRatio(ground.muted, ground.background) < 6 || judge(accent, ground) < 1) throw new Error(`${accent} on its ${scheme} ground ${ground.background}`);
    }
  });
  test('every accent reads on every named ground and on white paper', () => {
    const grounds = [...PALETTE_ORDER.map((name) => groundOf(name)), { ...WHITE, muted: '#000000', border: '#000000', scheme: 'light' } as Ground];
    for (const accent of SWEEP) for (const ground of grounds) if (judge(accent, ground) < 1) throw new Error(`${accent} on ${ground.background}`);
    for (const accent of SWEEP) expect(contrastRatio(accentOnPaper(accent), '#FFFFFF')).toBeGreaterThanOrEqual(3);
  });
  test('an own ground carries 7:1 ink; so does its counterpart, in the other scheme', () => {
    for (const colour of SWEEP) {
      const own = groundFromColour(colour), other = counterpartOf(own);
      if (contrastRatio(own.foreground, own.background) < 7 || contrastRatio(own.muted, own.background) < 4.5) throw new Error(`own ${colour} -> ${own.background}`);
      if (other.scheme === own.scheme || contrastRatio(other.foreground, other.background) < 7) throw new Error(`counterpart of ${own.background}`);
    }
  });
  test('any signed colour at all, mid-tones included, gets ink of at least 4.5:1', () => {
    for (const colour of SWEEP) {
      const ground = tonesFor(colour);
      if (contrastRatio(ground.foreground, colour) < 4.5 || contrastRatio(ground.muted, colour) < 4.5) throw new Error(colour);
      for (const accent of ['#8C3B2E', '#FFFF00', '#0A0A0A'] as Accent[]) if (judge(accent, ground) < 1) throw new Error(`${accent} on ${colour}`);
    }
  });
});

describe('what Studio signs is a fixed point', () => {
  test('a ground Studio emits is shown as signed and stays put when chosen again', () => {
    for (const colour of SWEEP) {
      const emitted = [deriveGround(colour, 'light'), deriveGround(colour, 'dark'), groundFromColour(colour)];
      for (const ground of emitted) {
        expect(tokens(groundOf(ground.background))).toEqual(tokens(ground));
        expect(groundFromColour(ground.background).background).toBe(ground.background);
      }
    }
  });
});

describe('the ground in front of the reader', () => {
  test('a named ground moves to its named counterpart, and only when the reader asks for the other scheme', () => {
    for (const name of PALETTE_ORDER) {
      const { scheme, counterpart } = PALETTES[name];
      expect(PALETTES[counterpart].scheme).not.toBe(scheme);
      expect(groundShown(name, scheme).name).toBe(name);
      expect(groundShown(name, 'publication').name).toBe(name);
      expect(groundShown(name, scheme === 'light' ? 'dark' : 'light').name).toBe(counterpart);
    }
  });
  test('a signed colour keeps its hue in the other scheme', () => {
    const own = groundShown('#F8EEEB', 'publication');
    expect([own.name, own.background, own.scheme]).toEqual([null, '#F8EEEB', 'light']);
    const dark = groundShown('#F8EEEB', 'dark');
    expect(dark.scheme).toBe('dark');
    expect(Math.abs(toOklch(dark.background).h - toOklch('#F8EEEB').h)).toBeLessThan(8);
  });
  test('the accent that vanished: a dark publication\'s accent on white, a light one\'s on dark', () => {
    expect(contrastRatio('#E0A458', '#FFFFFF')).toBeLessThan(3);
    expect(contrastRatio(accentOnPaper('#E0A458'), '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    const look = resolveLook({ palette: 'paper', typeface: 'serif', layout: 'column', accent: '#8C3B2E' }, 'dark');
    expect(look.ground.name).toBe('night');
    expect(contrastRatio(look.accent.text, look.ground.background)).toBeGreaterThanOrEqual(4.5);
    expect(toOklch(look.accent.text).c).toBeGreaterThan(0.05);
    expect(resolveLook({ palette: 'paper', typeface: 'serif', layout: 'column', accent: '#8C3B2E' }).accent.text).toBe('#8C3B2E');
  });
  test('adjust leaves a colour that already reads alone', () => {
    expect(adjust('#8C3B2E', '#F4F0E6', 4.5)).toBe('#8C3B2E');
  });
});

describe('presets', () => {
  test('one per named ground and Plain, each accent shown as picked on its ground, and every layout offered', () => {
    expect(PRESETS.map((preset) => preset.palette).sort()).toEqual((['#FFFFFF', ...PALETTE_ORDER] satisfies Palette[]).sort());
    for (const preset of PRESETS) expect(resolveLook(preset).accent).toMatchObject({ text: preset.accent, mark: preset.accent });
    expect(new Set(PRESETS.map((preset) => preset.layout))).toEqual(new Set(LAYOUT_ORDER));
  });
});
