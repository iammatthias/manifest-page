// Design language 5, "Daylight" (README, "Access"): every pair people depend on seeing, computed from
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
/** A token's colour; one with alpha lies on `under`, an opaque token. */
const colour = (name: string, scheme: Scheme, under = 'mp-ground'): Rgba => parseColor(value(name, scheme), parseColor(value(under, scheme)));
const ratio = (fg: string, bg: string, scheme: Scheme, under?: string) => {
  const back = colour(bg, scheme, under);
  return contrast(parseColor(value(fg, scheme), back), back);
};

/** The opaque fills: the page, a panel, what floats, a field. */
const FILLS = ['mp-ground', 'mp-sunken', 'mp-raised', 'mp-field'];
/** What a plate, or a tint a bar's part takes, lies on. */
const UNDER = ['mp-ground', 'mp-sunken', 'mp-raised'];
const PLATES = ['mp-plate', 'mp-plate-hover', 'mp-plate-pressed', 'mp-tint', 'mp-tint-strong'];
const TEXT = ['mp-ink', 'mp-ink-muted', 'mp-danger', 'mp-success'];

for (const scheme of ['light', 'dark'] as const) {
  describe(`${scheme} scheme: text is at least 4.5:1 on every fill it sits on`, () => {
    for (const fill of FILLS) {
      for (const ink of TEXT) test(`--${ink} on --${fill}`, () => expect(ratio(ink, fill, scheme)).toBeGreaterThanOrEqual(4.5));
    }
    // A plate is a tint of ink, so it is measured on each fill it can lie on. A chosen card holds muted text; a danger button is a plate too.
    for (const plate of PLATES) {
      for (const under of UNDER) {
        for (const ink of ['mp-ink', 'mp-ink-muted', 'mp-danger']) {
          test(`--${ink} on --${plate} over --${under}`, () => expect(ratio(ink, plate, scheme, under)).toBeGreaterThanOrEqual(4.5));
        }
      }
    }
    for (const fill of ['mp-primary', 'mp-primary-hover', 'mp-primary-pressed']) {
      test(`the primary's label (--mp-primary-ink) on --${fill}`, () => expect(ratio('mp-primary-ink', fill, scheme)).toBeGreaterThanOrEqual(4.5));
    }
    test("a chosen view's label (--mp-ground) on --mp-ink", () => expect(ratio('mp-ground', 'mp-ink', scheme)).toBeGreaterThanOrEqual(4.5));
  });

  describe(`${scheme} scheme: edges with meaning are at least 3:1`, () => {
    for (const under of FILLS) {
      test(`a field's edge (--mp-field-edge) on --${under}`, () => expect(ratio('mp-field-edge', under, scheme)).toBeGreaterThanOrEqual(3));
      test(`a focused field's edge (--mp-ink) on --${under}`, () => expect(ratio('mp-ink', under, scheme)).toBeGreaterThanOrEqual(3));
      test(`an invalid field's edge (--mp-danger) on --${under}`, () => expect(ratio('mp-danger', under, scheme)).toBeGreaterThanOrEqual(3));
      // The ring is drawn 2px off a part, on what the part sits on.
      test(`the focus ring (--mp-focus) on --${under}`, () => expect(ratio('mp-focus', under, scheme)).toBeGreaterThanOrEqual(3));
      test(`a disabled part's dashed edge (--mp-edge) on --${under}`, () => expect(ratio('mp-edge', under, scheme)).toBeGreaterThanOrEqual(3));
    }
    // Gold alone is 2:1 on the day's ground, so the primary is held by its edge.
    for (const under of UNDER) {
      test(`the primary's edge (--mp-primary-edge) on --${under}`, () => expect(ratio('mp-primary-edge', under, scheme)).toBeGreaterThanOrEqual(3));
    }
    test("a chosen choice's 2px ink edge on its plate", () => {
      for (const under of UNDER) expect(ratio('mp-ink', 'mp-plate-pressed', scheme, under)).toBeGreaterThanOrEqual(3);
    });
    test('a chosen view (--mp-ink) stands from its track as text does', () => {
      for (const under of UNDER) expect(ratio('mp-ink', 'mp-plate', scheme, under)).toBeGreaterThanOrEqual(4.5);
    });
  });

  describe(`${scheme} scheme: the states move one way`, () => {
    const away = (name: string, under: string) => contrast(colour(name, scheme, under), colour(under, scheme));
    test('a plate deepens under the pointer and again when pressed, on every fill', () => {
      for (const under of UNDER) {
        expect(away('mp-plate-hover', under)).toBeGreaterThan(away('mp-plate', under));
        expect(away('mp-plate-pressed', under)).toBeGreaterThan(away('mp-plate-hover', under));
      }
    });
    test("a bar's pressed tint is stronger than its hover tint", () => {
      for (const under of UNDER) expect(away('mp-tint-strong', under)).toBeGreaterThan(away('mp-tint', under));
    });
    test('gold brightens under the pointer and deepens when pressed', () => {
      const light = (name: string) => contrast(colour(name, scheme), { r: 0, g: 0, b: 0, a: 1 });
      expect(light('mp-primary-hover')).toBeGreaterThan(light('mp-primary'));
      expect(light('mp-primary-pressed')).toBeLessThan(light('mp-primary'));
    });
    // Reported, not required: a plate has no edge; its label says it is a button.
    test('a plate against what it lies on is faint, under 1.35:1', () => {
      for (const under of UNDER) expect(away('mp-plate', under)).toBeLessThan(1.35);
    });
  });
}

// Language 5 has one shadow: no brand stylesheet but depth.css draws one, and depth.css draws only the float, an edge in the primary's deeper gold, and a chosen card's ink edge.
test('depth.css draws every shadow there is, and only the float and two edges', () => {
  for (const file of ['buttons.css', 'chrome.css', 'forms.css', 'kit.css', 'shell.css', 'studio.css']) {
    const shadows = [...read(file).matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(shadows.filter((v) => v !== 'none')).toEqual([]);
  }
  const drawn = [...read('depth.css').matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1]!.trim());
  expect(drawn.length).toBeGreaterThan(3);
  for (const shadow of drawn) expect(shadow).toMatch(/^(none|var\(--mp-lift-float\)|inset 0 0 0 1px var\(--mp-primary-edge\)(, var\(--mp-lift-float\))?|inset 0 0 0 2px var\(--mp-ink\))$/);
});

test('no part is shaded: the one gradient is a flat tint laid over a floating corner control', () => {
  for (const file of ['depth.css', 'buttons.css', 'forms.css', 'kit.css', 'shell.css', 'studio.css']) {
    for (const [gradient] of read(file).matchAll(/linear-gradient\([^;]*/g)) {
      if (/transparent calc/.test(gradient)) continue; // a select's chevron: two hard stops
      expect(gradient.startsWith('linear-gradient(var(--mp-held), var(--mp-held))')).toBe(true);
    }
  }
});

test('nothing draws a texture: no stylesheet loads an image', () => {
  for (const file of ['depth.css', 'buttons.css', 'forms.css', 'kit.css', 'shell.css', 'studio.css']) expect(read(file)).not.toMatch(/url\(|image-set\(/);
});

// Browsers resolve light-dark() against the element's colour scheme. A colour token declared only on :root
// would stay in the root's scheme inside a [data-theme] area, so every one must sit in the shared block.
test('every light-dark() token, and the shadow built from them, is declared again on [data-theme] elements', () => {
  const css = readFileSync(join(SRC, 'tokens.css'), 'utf8');
  const shared = /:root,\s*\[data-theme\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  const all = [...css.matchAll(/--(mp-[\w-]+):\s*light-dark\(/g)].map((match) => match[1]);
  const inShared = [...shared.matchAll(/--(mp-[\w-]+):\s*light-dark\(/g)].map((match) => match[1]);
  expect(all.length).toBeGreaterThan(20);
  expect(inShared).toEqual(all);
  expect(shared).toContain('--mp-lift-float: ');
  expect(css).toMatch(/\[data-theme='dark'\] \{\s*color-scheme: dark;/);
});

test('the reader of this test is reading real values', () => {
  expect(value('mp-ink', 'light')).toBe('#181b22');
  expect(value('mp-ink', 'dark')).toBe('#eef1f5');
  expect(value('mp-primary', 'light')).toBe('#dba917');
});
