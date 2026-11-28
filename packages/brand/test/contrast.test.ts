// Measures the token pairings in tokens.css that people depend on seeing, in both color schemes.
// Values are read from the stylesheet, so a token edit is measured without touching this test.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contrast, parseColor, read, readTokens, SRC, type Rgba, type Scheme } from './support/css';
import { PLACES, behindText, edgeContrast, type Place } from './support/depth';

const tokens = readTokens();
const value = (name: string, scheme: Scheme) => {
  const found = tokens[scheme].get(name);
  if (found === undefined) throw new Error(`--${name} has no ${scheme} value`);
  return found;
};

const GROUNDS = ['mp-ground', 'mp-sunken'];
const TEXT = ['mp-ink', 'mp-ink-muted', 'mp-success', 'mp-danger'];
const EDGES = ['mp-edge', 'mp-focus'];

for (const scheme of ['light', 'dark'] as const) {
  describe(`${scheme} scheme`, () => {
    for (const ground of GROUNDS) {
      const back = parseColor(value(ground, scheme));
      for (const ink of TEXT) {
        test(`--${ink} on --${ground} is at least 4.5:1`, () => {
          expect(contrast(parseColor(value(ink, scheme), back), back)).toBeGreaterThanOrEqual(4.5);
        });
      }
      for (const edge of EDGES) {
        test(`--${edge} on --${ground} is at least 3:1`, () => {
          expect(contrast(parseColor(value(edge, scheme), back), back)).toBeGreaterThanOrEqual(3);
        });
      }
    }
  });
}

/*
 * Depth (src/depth.css). A control is the colour of its surface and has no line: its edge is light at
 * the top left and shadow at the bottom right, outside it while it stands and inside it while it is
 * pushed in. test/support/depth.ts computes the colour each half of that edge reaches beside the
 * control; `bun scripts/depth.ts` prints every figure. The figures are a model of the blur, and
 * `bun scripts/depth-measure.ts` reads the same edges from Chromium's pixels: measured, a shadow runs
 * up to a sixth weaker than computed at 1x, and a light a little stronger. The owner's ruling (2026-11-24, "the shadows
 * are the border") is that no line is added where a figure is low, so these tests hold the figures
 * where they are and state plainly which half carries the edge.
 */
/** What a control stands on and takes the colour of: the ground, and a panel's sunken ground (language 3, 2026-11-25). */
const SURFACES = ['mp-ground', 'mp-sunken'];
/** A button's label starts this far inside its edge: its border and its block padding. */
const LABEL_INSET = 13;
/** A field's bar holds its parts this far inside its shadows: its padding, --mp-space-1. */
const BAR_PAD = 4;
/**
 * What a hovered button's carrying half is computed at, at least (B: it settles toward flat), on each
 * surface. On the dark panel it is 1.66:1, the lowest figure of any hovered button: stated, not tuned.
 */
const HOVER_FLOOR = { light: { 'mp-ground': 1.8, 'mp-sunken': 1.8 }, dark: { 'mp-ground': 1.7, 'mp-sunken': 1.6 } } as const;
const depthCss = read('depth.css');

test('depth.css gives each part the depth the figures are computed for', () => {
  const states = (selector: string) => [...depthCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, head]) => head!.includes(selector)).map(([, , body]) => /--mp-depth: (-?[\d.]+);/.exec(body!)?.[1]).filter(Boolean).map(Number);
  expect(states('.mp-button,')).toContain(PLACES['secondary, rest'].depth);
  expect(states('.mp-button, .mp-corner-button, .mp-corner-control, .mp-choice')).toContain(PLACES['secondary, hover'].depth);
  expect(states(".mp-button, .mp-corner-button, .mp-corner-control):is(:active, [data-pressed], [aria-expanded='true'], [aria-pressed='true']),")).toContain(PLACES['secondary, pressed or on'].depth);
  expect(states('.mp-button-primary,\n.mp-corner-primary')).toEqual([PLACES['primary, rest'].depth]);
  expect(states('.mp-button-primary:hover')).toEqual([PLACES['primary, hover'].depth]);
  expect(states('.mp-button-primary:is(:active')).toEqual([PLACES['primary, pressed'].depth]);
  expect(states('.mp-input,\n.mp-switch > input')).toEqual([PLACES['field'].depth]);
  expect(states('\n.mp-input:focus')).toEqual([PLACES['field, focused'].depth]);
  expect(states('.mp-tool, .mp-icon-button, .mp-pill-button):hover')).toEqual([PLACES['icon control, hover'].depth]);
  expect(states('.mp-tool, .mp-icon-button, .mp-pill-button):is(:active')).toEqual([PLACES['icon control, pressed or on'].depth]);
  expect(states('.mp-shell-footer > .mp-shell-inner,\n.mp-segmented')).toEqual([PLACES['bar'].depth]);
  expect(states('\n.mp-inline-form')).toContain(PLACES["field's bar"].depth);
  expect(states('.mp-inline-form:has(> .mp-input:focus)')).toEqual([PLACES["field's bar, focused"].depth]);
});

// B (owner, 2026-11-24): under the pointer a standing control settles toward flat, never further out, so hover and press travel one way.
test('hover settles a standing control toward flat', () => {
  for (const name of ['secondary', 'primary'] as const) {
    expect(PLACES[`${name}, hover`].depth).toBeGreaterThan(0);
    expect(PLACES[`${name}, hover`].depth).toBeLessThan(PLACES[`${name}, rest`].depth);
  }
});

// One treatment for every bar (owner, 2026-11-27: "it looks weird having the headers and the footer with different treatments"):
// a bar stands; only a field's bar, the field's slot, is pushed in.
test('every bar is raised at one depth, and only a field\'s bar is carved', () => {
  const css = depthCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, head, body]) => ({ parts: head!.split(/,\n/).map((s) => s.trim()), depth: /--mp-depth: (-?[\d.]+);/.exec(body!)?.[1] }));
  const depthOf = (part: string) => rules.filter((r) => r.depth !== undefined && r.parts.includes(part)).map((r) => Number(r.depth));
  for (const bar of ['.mp-shell-header :is(.mp-shell-start, .mp-shell-end)', '.mp-shell-footer > .mp-shell-inner', '.mp-segmented']) expect(depthOf(bar)).toEqual([1]);
  expect(depthOf('.mp-inline-form')).toEqual([-1]);
});

// 3 (owner, 2026-11-24): what a bar holds is flat, and sinks into the bar when pressed or open. Under the pointer it lifts as
// every flat control does (an icon control, a tool in the tool pill), so an icon-only control in a bar shows the pointer too.
test("a bar's controls are flat at rest, lift as a flat control does under the pointer, and are pushed in when pressed, open or chosen", () => {
  for (const inBar of [':is(.mp-shell-start, .mp-shell-end) > :is(.mp-corner-button, .mp-corner-control)', '.mp-segmented > label']) {
    const bodies = [...depthCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, head]) => head!.includes(inBar) && !/:is\(:disabled|input:disabled/.test(head!)).map(([, head, body]) => [head!.trim(), /--mp-depth: (-?[\d.]+);/.exec(body!)?.[1]] as const).filter(([, depth]) => depth !== undefined);
    expect(bodies.map(([, depth]) => Number(depth))).toEqual([0, PLACES['icon control, hover'].depth, PLACES['icon control, pressed or on'].depth]);
  }
});

// :is() takes the weight of its heaviest argument, so a label inside one made hover outweigh pressed on every button.
test('no :is() list in depth.css holds a selector with an element in it', () => {
  expect(depthCss).not.toMatch(/:is\([^)]*\blabel\b/);
});

test('no control draws a line at rest, under the pointer or pressed: its border is transparent', () => {
  expect(/\.mp-button \{([^}]*)\}/.exec(read('buttons.css'))?.[1]).toMatch(/border: 1px solid transparent;/);
  expect(/\n\.mp-input \{([^}]*)\}/.exec(read('forms.css'))?.[1]).toMatch(/border: 1px solid transparent;/);
  expect(/\n\.mp-choice \{([^}]*)\}/.exec(read('forms.css'))?.[1]).toMatch(/border: 1px solid transparent;/);
  expect(/\n\.mp-segmented > label \{([^}]*)\}/.exec(read('forms.css'))?.[1]).toMatch(/border: 1px solid transparent;/);
  expect(/\.mp-corner-button::before,\n\.mp-corner-control::before \{([^}]*)\}/.exec(read('kit.css'))?.[1]).toMatch(/border: 1px solid transparent;/);
  for (const file of ['buttons.css', 'forms.css', 'kit.css', 'shell.css']) expect(read(file)).not.toMatch(/--mp-(edge-soft|ring|rim)\b/);
});

for (const scheme of ['light', 'dark'] as const) {
  describe(`${scheme} scheme, a control on its own surface`, () => {
    // On a near-white surface white cannot show, so the shadow is the edge; on a near-black one the light is.
    const carries = scheme === 'light' ? 'shade' : 'lit';
    const other = scheme === 'light' ? 'lit' : 'shade';

    for (const surface of SURFACES) {
      const face = parseColor(value(surface, scheme));

      for (const name of ['secondary, rest', 'secondary, pressed or on', 'primary, rest', 'primary, pressed', 'field', 'field, focused', 'icon control, pressed or on', 'bar', "field's bar", "field's bar, focused"] as const) {
        test(`${name} on --${surface}: the ${carries === 'shade' ? 'shaded' : 'lit'} half of its edge is at least 3:1`, () => {
          expect(edgeContrast(scheme, PLACES[name], face)[carries]).toBeGreaterThanOrEqual(3);
        });
      }

      // A standing button in a field's bar: its edge falls on the bar's floor, where the bar's own shadow
      // (top left) and light (bottom right) lie 4px inside the bar's edge. Each makes the half drawn over it stronger.
      for (const bar of ["field's bar", "field's bar, focused"] as const) {
        test(`a button in a ${bar} on --${surface}: the ${carries === 'shade' ? 'shaded' : 'lit'} half of its edge is at least 3:1`, () => {
          const floor = behindText(scheme, PLACES[bar], face, BAR_PAD);
          expect(edgeContrast(scheme, PLACES['primary, rest'], carries === 'shade' ? floor.lit : floor.shaded)[carries]).toBeGreaterThanOrEqual(3);
        });
      }

      // Stated, not fixed: the other half of every edge, and the lightest parts, whose whole edge is near or under 3:1.
      // Under the pointer a button settles toward flat (B), so its edge is drawn faintly while the pointer
      // is on it; its label and the pointer say where it is.
      test(`on --${surface} the other half of an edge is under 1.3:1, a hovered button is under 3:1, and a hovered icon control and a switch's knob are 2.8:1 or more`, () => {
        for (const place of Object.values(PLACES)) expect(edgeContrast(scheme, place, face)[other]).toBeLessThan(1.3);
        for (const name of ['secondary, hover', 'primary, hover'] as const) {
          const hovered = edgeContrast(scheme, PLACES[name], face)[carries];
          expect(hovered).toBeGreaterThanOrEqual(HOVER_FLOOR[scheme][surface as keyof (typeof HOVER_FLOOR)['light']]);
          expect(hovered).toBeLessThan(3);
        }
        for (const name of ['icon control, hover', "switch's knob"] as const) expect(edgeContrast(scheme, PLACES[name], face)[carries]).toBeGreaterThanOrEqual(2.8);
      });

      // A primary stands as far out as a secondary (owner, 2026-11-24: "To many weights"); only its label is heavier (buttons.css).
      test(`a primary on --${surface} stands as far out as a secondary`, () => {
        expect<number>(PLACES['primary, rest'].depth).toBe(PLACES['secondary, rest'].depth);
        expect(read('buttons.css')).toMatch(/\.mp-button-primary \{\s*font-weight: 650;/);
      });

      // What a pushed-in part draws behind its text: the shadow's tail at the top left and the light's at the bottom right.
      for (const [part, place, inset, inks] of [
        ['a pressed primary', PLACES['primary, pressed'], LABEL_INSET, ['mp-ink', 'mp-danger']],
        ['a focused field', PLACES['field, focused'], 9, ['mp-ink', 'mp-ink-muted']],
        ["a field in its focused bar", PLACES["field's bar, focused"], BAR_PAD + 12, ['mp-ink', 'mp-ink-muted']],
        ['an icon control that is on', PLACES['icon control, pressed or on'], 7, ['mp-ink']],
      ] as const) {
        const behind = behindText(scheme, place, face, inset);
        for (const ink of inks) {
          test(`--${ink} text in ${part} on --${surface} is at least 4.5:1`, () => {
            const text = parseColor(value(ink, scheme));
            for (const ground of [behind.shaded, behind.lit]) expect(contrast(text, ground)).toBeGreaterThanOrEqual(4.5);
          });
        }
      }
    }
  });
}

/*
 * A control that floats over content it does not know: the reader's menu over a publication's ground
 * or a cover in its accent, Studio's corners over scrolled text and over a palette in Preview. It takes
 * the stronger pair (--mp-float-*). Its boundary is whichever is strongest of three: its face against
 * the ground, the shaded half of its edge, the lit half. On every ground one of them reaches 3:1; on a
 * ground near the control's own colour that is one half of the edge only.
 */
test('a corner control, the bare bar and every sheet take the floating pair, and a part in a bar or a sheet its own', () => {
  expect(depthCss).toMatch(/\.mp-corner-button,\n\.mp-corner-control \{\s*--mp-well-lit: var\(--mp-corner-lit, var\(--mp-float-lit\)\);\s*--mp-well-lit-edge: var\(--mp-corner-lit-edge, var\(--mp-float-lit-edge\)\);\s*--mp-well-shade-edge: var\(--mp-corner-shade-edge, var\(--mp-float-shade-edge\)\);/);
  expect(depthCss).toMatch(/\.mp-shell-header\[data-bare\] :is\(\.mp-shell-start, \.mp-shell-end\) \{\s*--mp-well-lit: var\(--mp-float-lit\);\s*--mp-well-lit-edge: var\(--mp-float-lit-edge\);\s*--mp-well-shade-edge: var\(--mp-float-shade-edge\);/);
  const sheets = '.mp-dialog, .mp-menu, .mp-popover, .mp-note, .mp-corner-note, .mp-pill, .mp-pill-note, .mp-pub-notes, .mp-shell-notice';
  const rule = (head: string) => [...depthCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, h]) => h!.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim() === head)?.[2] ?? '';
  expect(rule(`${sheets}, .mp-paper`)).toMatch(/--mp-depth: 1;\s*--mp-well-lit: var\(--mp-float-lit\);\s*--mp-well-lit-edge: var\(--mp-float-lit-edge\);\s*--mp-well-shade-edge: var\(--mp-float-shade-edge\);/);
  expect(rule(`.mp-inline-form > *, :is(.mp-shell-start, .mp-shell-end) > *, :is(${sheets}) > *`)).toMatch(/--mp-well-lit: initial;\s*--mp-well-lit-edge: initial;\s*--mp-well-shade-edge: initial;/);
  expect(rule(".mp-dialog[data-size='full']")).toMatch(/--mp-depth: 0;/);
});

// Language 3 (2026-11-25): one shadow recipe. Nothing but depth.css writes a box-shadow, and no token holds another.
test('the eight shadows of depth.css are the only shadow any stylesheet draws', () => {
  for (const file of ['tokens.css', 'buttons.css', 'chrome.css', 'forms.css', 'kit.css', 'shell.css', 'studio.css']) {
    const shadows = [...read(file).matchAll(/box-shadow:\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(shadows.filter((v) => v !== 'none')).toEqual([]);
  }
  expect(read('tokens.css')).not.toMatch(/--mp-shadow|--mp-raised/);
});

// A chip and a panel are flat: the tint groups, not a shadow (language 3).
test('a chip is a flat pill of the other ground: sunken on the page, the ground on a panel', () => {
  expect(depthCss).not.toMatch(/\.mp-chip\s*[,{]/);
  expect(/\.mp-chip \{([^}]*)\}/.exec(read('kit.css'))?.[1]).toMatch(/background: var\(--mp-sunken\);/);
  expect(/\.mp-list-row \.mp-chip \{([^}]*)\}/.exec(read('studio.css'))?.[1]).toMatch(/background: var\(--mp-ground\);/);
  expect(/\n\.mp-list,\n\.mp-look-presets \{([^}]*)\}/.exec(read('studio.css'))?.[1]).toMatch(/--mp-surface: var\(--mp-sunken\);[\s\S]*background: var\(--mp-sunken\);/);
});

const lookGrounds = [...read('publication.css').matchAll(/\[data-palette='(\w+)'\] \{ --look-bg: (#[0-9A-Fa-f]{6});/g)].map((match) => [match[1]!, match[2]!] as const);
// Saturated accents a cover can be filled with, and the brand's gold.
const ACCENTS = ['#D4301A', '#0038FF', '#00A651', '#FFD400', '#B5179E', '#FF6A00', '#D4A012'];

test('the catalog has ten grounds to float over', () => {
  expect(lookGrounds.map(([name]) => name).sort()).toEqual(['clay', 'deep', 'dusk', 'ember', 'mist', 'newsprint', 'night', 'paper', 'sage', 'wheat']);
});

for (const scheme of ['light', 'dark'] as const) {
  describe(`${scheme} scheme, a floating control`, () => {
    const face = parseColor(value('mp-ground', scheme));
    const boundary = (place: Place, ground: Rgba) => {
      const halves = edgeContrast(scheme, place, ground, 'float');
      return Math.max(contrast(face, ground), halves.lit, halves.shade);
    };

    for (const [what, place] of [['a secondary', PLACES['secondary, rest']], ['a primary', PLACES['primary, rest']]] as const) {
      for (const [name, hex] of lookGrounds) {
        test(`${what}: the boundary on the ${name} ground is at least 3:1`, () => {
          expect(boundary(place, parseColor(hex))).toBeGreaterThanOrEqual(3);
        });
      }

      test(`${what}: the boundary on a saturated accent is at least 3:1`, () => {
        for (const accent of ACCENTS) expect(boundary(place, parseColor(accent))).toBeGreaterThanOrEqual(3);
      });

      // Every eighteenth step of each channel, and every grey: the worst ground is one midway between light and shadow.
      test(`${what}: the boundary on any colour is at least 3:1`, () => {
        let worst = Infinity;
        for (let level = 0; level <= 255; level++) worst = Math.min(worst, boundary(place, { r: level, g: level, b: level, a: 1 }));
        for (let r = 0; r <= 255; r += 15) for (let g = 0; g <= 255; g += 15) for (let b = 0; b <= 255; b += 15) worst = Math.min(worst, boundary(place, { r, g, b, a: 1 }));
        expect(worst).toBeGreaterThanOrEqual(3);
      });
    }

    test('pressed, its edge is drawn on its own face, so it does not depend on the ground', () => {
      const halves = edgeContrast(scheme, PLACES['secondary, pressed or on'], face, 'float');
      expect(Math.max(halves.lit, halves.shade)).toBeGreaterThanOrEqual(4.5);
    });
  });
}

test('a button keeps its label clear of a pressed shadow: 12px of block padding inside a 1px border', () => {
  const button = /\.mp-button \{([^}]*)\}/.exec(read('buttons.css'))?.[1] ?? '';
  expect(button).toMatch(/padding: var\(--mp-space-3\) /);
  expect(button).toMatch(/border: 1px solid/);
  expect(LABEL_INSET).toBe(0.75 * 16 + 1);
});

test('nothing draws a texture: no stylesheet loads an image', () => {
  for (const file of ['depth.css', 'buttons.css', 'forms.css', 'kit.css', 'shell.css', 'studio.css']) expect(read(file)).not.toMatch(/url\(|image-set\(/);
});

test("a field's bar holds its field and button 4px inside its edge", () => {
  const bar = /\n\.mp-inline-form \{([^}]*)\}/.exec(read('forms.css'))?.[1] ?? '';
  expect(bar).toMatch(/padding: var\(--mp-space-1\);/);
  expect(bar).toMatch(/border: 1px solid transparent;/);
  expect(BAR_PAD).toBe(4);
});

// Browsers resolve light-dark() where a custom property is declared. A color token declared only on :root
// would stay in the root's scheme inside a [data-theme] area, so every one must sit in the shared block.
test('every light-dark() token is declared again on [data-theme] elements', () => {
  const css = readFileSync(join(SRC, 'tokens.css'), 'utf8');
  const shared = /:root,\s*\[data-theme\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  const all = [...css.matchAll(/--(mp-[\w-]+):\s*light-dark\(/g)].map((match) => match[1]);
  const inShared = [...shared.matchAll(/--(mp-[\w-]+):\s*light-dark\(/g)].map((match) => match[1]);
  expect(all.length).toBeGreaterThan(10);
  expect(inShared).toEqual(all);
  expect(css).toMatch(/\[data-theme='dark'\] \{\s*color-scheme: dark;/);
});

test('the reader of this test is reading real values', () => {
  expect(value('mp-ink', 'light')).toBe('#2a2520');
  expect(value('mp-ink', 'dark')).toBe('#f5f3f0');
});
