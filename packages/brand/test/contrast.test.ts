// Design language 4, "Paper" (README, "Access"): every pair people depend on seeing, computed from
// tokens.css in both colour schemes. Values are read from the stylesheet, so a token edit is measured
// without touching this test. tests/e2e/surfaces.ts reads the same rules from a browser's computed styles.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contrast, parseColor, read, readTokens, SRC, type Rgba, type Scheme } from './support/css';

const tokens = readTokens();
const value = (name: string, scheme: Scheme) => {
  const found = tokens[scheme].get(name);
  if (found === undefined) throw new Error(`--${name} has no ${scheme} value`);
  return found;
};
/** A token's colour; one with alpha lies on `under` (a token), the ground unless named. */
const colour = (name: string, scheme: Scheme, under = 'mp-ground'): Rgba => {
  const base = name === under ? parseColor(value(name, scheme)) : parseColor(value(under, scheme));
  return parseColor(value(name, scheme), base);
};
const ratio = (fg: string, bg: string, scheme: Scheme, under?: string) => {
  const back = colour(bg, scheme, under);
  return contrast(parseColor(value(fg, scheme), back), back);
};
const luminance = ({ r, g, b }: Rgba) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Every fill text sits on that is not ink. */
const PAPER = ['mp-ground', 'mp-sunken', 'mp-paper', 'mp-paper-foot', 'mp-paper-sheet', 'mp-paper-hover', 'mp-paper-hover-foot', 'mp-paper-pressed', 'mp-paper-pressed-foot', 'mp-field'];
/** The primary's fills, and a chosen view's, under its label in the ground's colour. */
const INK = ['mp-ink-paper', 'mp-ink-paper-foot', 'mp-ink-paper-hover', 'mp-ink-paper-hover-foot', 'mp-ink-flat-hover', 'mp-ink-flat-pressed', 'mp-ink'];

for (const scheme of ['light', 'dark'] as const) {
  describe(`${scheme} scheme: text is at least 4.5:1 on every fill it sits on`, () => {
    for (const fill of PAPER) {
      for (const ink of ['mp-ink', 'mp-ink-muted', 'mp-danger', 'mp-success']) {
        test(`--${ink} on --${fill}`, () => expect(ratio(ink, fill, scheme)).toBeGreaterThanOrEqual(4.5));
      }
    }
    // What a bar holds is flat: a tint over the bar's paper, at its top and its foot.
    for (const tint of ['mp-tint', 'mp-tint-strong']) {
      for (const under of ['mp-paper', 'mp-paper-foot', 'mp-paper-sheet']) {
        test(`--mp-ink on --${tint} over --${under}`, () => expect(ratio('mp-ink', tint, scheme, under)).toBeGreaterThanOrEqual(4.5));
      }
    }
    for (const fill of INK) {
      test(`a primary's or a chosen view's label (--mp-ground) on --${fill}`, () => expect(ratio('mp-ground', fill, scheme)).toBeGreaterThanOrEqual(4.5));
    }
  });

  describe(`${scheme} scheme: edges with meaning are at least 3:1`, () => {
    // A field's edge on what a field sits on, and on its own fill.
    for (const under of ['mp-ground', 'mp-sunken', 'mp-paper', 'mp-paper-sheet', 'mp-field']) {
      test(`a field's edge (--mp-field-edge) on --${under}`, () => expect(ratio('mp-field-edge', under, scheme)).toBeGreaterThanOrEqual(3));
      test(`a focused field's edge (--mp-ink) on --${under}`, () => expect(ratio('mp-ink', under, scheme)).toBeGreaterThanOrEqual(3));
      test(`an invalid field's edge (--mp-danger) on --${under}`, () => expect(ratio('mp-danger', under, scheme)).toBeGreaterThanOrEqual(3));
    }
    // The ring is drawn 2px off a part, on what the part sits on: the page, a panel, a sheet; and inside an icon control, on its bar.
    for (const under of ['mp-ground', 'mp-sunken', 'mp-paper', 'mp-paper-foot', 'mp-paper-sheet', 'mp-field']) {
      test(`the focus ring (--mp-focus) on --${under}`, () => expect(ratio('mp-focus', under, scheme)).toBeGreaterThanOrEqual(3));
      test(`a disabled part's dashed edge (--mp-edge) on --${under}`, () => expect(ratio('mp-edge', under, scheme)).toBeGreaterThanOrEqual(3));
    }
    test("a chosen choice's 2px ink edge on pressed paper", () => {
      for (const under of ['mp-paper-pressed', 'mp-paper-pressed-foot']) expect(ratio('mp-ink', under, scheme)).toBeGreaterThanOrEqual(3);
    });
    test("an ink fill (the primary at rest and a chosen view) stands from the ground as text does", () => {
      for (const fill of ['mp-ink-paper', 'mp-ink-paper-foot', 'mp-ink']) expect(ratio(fill, 'mp-ground', scheme)).toBeGreaterThanOrEqual(4.5);
    });
  });

  describe(`${scheme} scheme: the states move one way`, () => {
    const c = (name: string) => colour(name, scheme);
    test('under the pointer paper brightens, top and foot', () => {
      expect(luminance(c('mp-paper-hover'))).toBeGreaterThan(luminance(c('mp-paper')));
      expect(luminance(c('mp-paper-hover-foot'))).toBeGreaterThan(luminance(c('mp-paper-foot')));
    });
    test('paper is lighter at its top than its foot, and pressed it turns over', () => {
      expect(luminance(c('mp-paper'))).toBeGreaterThan(luminance(c('mp-paper-foot')));
      expect(luminance(c('mp-paper-pressed'))).toBeLessThan(luminance(c('mp-paper-pressed-foot')));
    });
    test("a sheet's paper is flatter than a button's", () => {
      expect(contrast(c('mp-paper'), c('mp-paper-sheet'))).toBeLessThan(contrast(c('mp-paper'), c('mp-paper-foot')));
    });
    test('under the pointer ink moves toward the ground, and a press in a bar moves it further', () => {
      const toward = (name: string) => contrast(c(name), c('mp-ground'));
      expect(toward('mp-ink-paper-hover')).toBeLessThan(toward('mp-ink-paper'));
      expect(toward('mp-ink-flat-hover')).toBeLessThan(toward('mp-ink-paper-foot'));
      expect(toward('mp-ink-flat-pressed')).toBeLessThan(toward('mp-ink-flat-hover'));
    });
    test("a bar's pressed tint is stronger than its hover tint", () => {
      expect(contrast(c('mp-tint-strong'), c('mp-ground'))).toBeGreaterThan(contrast(c('mp-tint'), c('mp-ground')));
    });
    // Reported, not required: a button's outline is its paper's shadow; its label says it is a button.
    test("a button's contact line against the ground is faint, under 1.6:1", () => {
      expect(ratio('mp-contact', 'mp-ground', scheme)).toBeLessThan(1.6);
    });
  });
}

// Language 4 keeps one shadow recipe: no brand stylesheet but depth.css draws a shadow, and depth.css draws only the recipe's tokens.
test('depth.css draws every shadow there is, and only from the recipe', () => {
  for (const file of ['buttons.css', 'chrome.css', 'forms.css', 'kit.css', 'shell.css', 'studio.css']) {
    const shadows = [...read(file).matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(shadows.filter((v) => v !== 'none')).toEqual([]);
  }
  const drawn = [...read('depth.css').matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1]!.trim());
  for (const shadow of drawn) expect(shadow).toMatch(/^(none|var\(--mp-(face-shadow|lift|lift-float)\)|inset 0 1px 2px var\(--mp-dent\))$/);
  expect(read('depth.css')).toMatch(/--mp-face-shadow: inset 0 0 0 2px var\(--mp-ink\);/);
});

test('every gradient is interpolated in oklab, with an empty preamble where a browser cannot', () => {
  for (const file of ['depth.css', 'buttons.css', 'forms.css', 'kit.css', 'shell.css', 'studio.css']) {
    for (const [gradient] of read(file).matchAll(/linear-gradient\([^;]*/g)) {
      if (/transparent calc/.test(gradient)) continue; // a select's chevron: two hard stops, no interpolation to see
      expect(gradient).toMatch(/^linear-gradient\(to bottom var\(--mp-in-oklab\), /);
    }
  }
  const css = read('tokens.css');
  expect(css).toMatch(/--mp-in-oklab: ;/);
  expect(css).toMatch(/@supports \(background: linear-gradient\(in oklab, white, black\)\) \{\s*:root \{\s*--mp-in-oklab: in oklab;/);
});

test('nothing draws a texture: no stylesheet loads an image', () => {
  for (const file of ['depth.css', 'buttons.css', 'forms.css', 'kit.css', 'shell.css', 'studio.css']) expect(read(file)).not.toMatch(/url\(|image-set\(/);
});

// Browsers resolve light-dark() against the element's colour scheme. A colour token declared only on :root
// would stay in the root's scheme inside a [data-theme] area, so every one must sit in the shared block.
test('every light-dark() token, and the shadow recipe built from them, is declared again on [data-theme] elements', () => {
  const css = readFileSync(join(SRC, 'tokens.css'), 'utf8');
  const shared = /:root,\s*\[data-theme\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  const all = [...css.matchAll(/--(mp-[\w-]+):\s*light-dark\(/g)].map((match) => match[1]);
  const inShared = [...shared.matchAll(/--(mp-[\w-]+):\s*light-dark\(/g)].map((match) => match[1]);
  expect(all.length).toBeGreaterThan(20);
  expect(inShared).toEqual(all);
  for (const recipe of ['mp-lift', 'mp-lift-float', 'mp-lift-ink', 'mp-dent-shadow', 'mp-ink-dent']) expect(shared).toContain(`--${recipe}: `);
  expect(css).toMatch(/\[data-theme='dark'\] \{\s*color-scheme: dark;/);
});

test('the reader of this test is reading real values', () => {
  expect(value('mp-ink', 'light')).toBe('#2a2520');
  expect(value('mp-ink', 'dark')).toBe('#f5f3f0');
  expect(value('mp-paper', 'light')).toBe('#fdfcfa');
});
