// publication.css against the branding v1 catalog in the spec (CONTENT.md MP-CNT-006), read from the spec itself.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { applyPublicationLook, arrangeSheet, LAYOUTS, PALETTE_SCHEME, PALETTES, TYPEFACES } from '../src';
import { contrast, parseColor, read, readTokens } from './support/css';

const spec = readFileSync(join(import.meta.dir, '..', '..', '..', 'spec', 'CONTENT.md'), 'utf8');
const css = read('publication.css');
const rule = (selector: string) => {
  const match = new RegExp(`\\.mp-pub\\[${selector}\\]\\s*\\{([^}]*)\\}`).exec(css);
  if (!match) throw new Error(`no rule for ${selector}`);
  return match[1]!;
};
const property = (body: string, name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(body)?.[1]?.trim();

const table = [...spec.matchAll(/^\| (paper|night|newsprint) \| (#\w{6}) \| (#\w{6}) \| (#\w{6}) \| (#\w{6}) \|$/gm)].map((row) => ({
  palette: row[1]!,
  background: row[2]!,
  foreground: row[3]!,
  muted: row[4]!,
  border: row[5]!,
}));

// The catalog is wider than the spec's (factory/amendments.md, 2026-11-23): the spec's three grounds lead it, value for value.
test('the spec table\'s palettes lead the grounds the kit knows', () => {
  expect(table.map((row) => row.palette)).toEqual(PALETTES.slice(0, 3));
  expect(PALETTES).toHaveLength(10);
});

for (const row of table) {
  test(`the ${row.palette} palette is the spec's, value for value`, () => {
    const body = rule(`data-palette='${row.palette}'`);
    expect(property(body, 'look-bg')).toBe(row.background);
    expect(property(body, 'look-fg')).toBe(row.foreground);
    expect(property(body, 'look-muted')).toBe(row.muted);
    expect(property(body, 'look-border')).toBe(row.border);
  });

  // Kit parts inside a sheet (a focus ring, a Details disclosure) take the palette's scheme through data-theme.
  test(`kit ink and focus in the ${row.palette} palette's scheme read on its background`, () => {
    const tokens = readTokens()[PALETTE_SCHEME[row.palette as keyof typeof PALETTE_SCHEME]];
    const back = parseColor(row.background);
    for (const ink of ['mp-ink', 'mp-ink-muted']) expect(contrast(parseColor(tokens.get(ink)!), back)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(parseColor(tokens.get('mp-focus')!), back)).toBeGreaterThanOrEqual(3);
  });

  test(`${row.palette} text and muted text are at least 4.5:1 on its background`, () => {
    const back = parseColor(row.background);
    expect(contrast(parseColor(row.foreground), back)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(parseColor(row.muted), back)).toBeGreaterThanOrEqual(4.5);
  });
}

// Every named ground: its scheme in the kit, and text that reads on it.
for (const name of PALETTES) {
  test(`the ${name} ground has a rule, a scheme, and text of at least 4.5:1`, () => {
    const body = rule(`data-palette='${name}'`);
    const back = parseColor(property(body, 'look-bg')!);
    expect(contrast(parseColor(property(body, 'look-fg')!), back)).toBeGreaterThanOrEqual(7);
    expect(contrast(parseColor(property(body, 'look-muted')!), back)).toBeGreaterThanOrEqual(4.5);
    const tokens = readTokens()[PALETTE_SCHEME[name]];
    for (const ink of ['mp-ink', 'mp-ink-muted']) expect(contrast(parseColor(tokens.get(ink)!), back)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(parseColor(tokens.get('mp-focus')!), back)).toBeGreaterThanOrEqual(3);
  });
}

test('the spec\'s typefaces are its platform stacks; the three pairings add only the face the site serves itself', () => {
  expect(TYPEFACES).toEqual(['serif', 'sans', 'mono', 'display', 'book', 'gazette']);
  expect(spec).toContain('Typeface serif uses Georgia, Times New Roman, serif; sans uses system-ui, sans-serif; mono uses ui-monospace, monospace.');
  expect(property(rule("data-typeface='serif'"), 'pub-font')).toBe("Georgia, 'Times New Roman', serif");
  expect(property(rule("data-typeface='sans'"), 'pub-font')).toBe('system-ui, sans-serif');
  expect(property(rule("data-typeface='mono'"), 'pub-font')).toBe('ui-monospace, monospace');
  for (const name of ['serif', 'sans', 'mono']) expect(property(rule(`data-typeface='${name}'`), 'pub-head')).toBe(property(rule(`data-typeface='${name}'`), 'pub-font'));
  expect([property(rule("data-typeface='display'"), 'pub-head'), property(rule("data-typeface='display'"), 'pub-font')]).toEqual(["'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif", 'system-ui, sans-serif']);
  expect([property(rule("data-typeface='book'"), 'pub-head'), property(rule("data-typeface='book'"), 'pub-font')]).toEqual(["'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif", "Georgia, 'Times New Roman', serif"]);
  expect([property(rule("data-typeface='gazette'"), 'pub-head'), property(rule("data-typeface='gazette'"), 'pub-font')]).toEqual(['system-ui, sans-serif', "Georgia, 'Times New Roman', serif"]);
  // The stylesheet names the face; it never declares or fetches one.
  expect(css).not.toMatch(/@font-face|url\(/);
});

test('every layout declares its measure in em, its leading and where its head sits', () => {
  expect(LAYOUTS).toEqual(['column', 'folio', 'broadsheet', 'margin', 'cover', 'chapbook', 'card', 'letter']);
  // The spec's 68ch and 76ch held 97 and 103 characters in Georgia; the amended measures are in em (factory/research/themes.md).
  const declared = Object.fromEntries(LAYOUTS.map((name) => { const body = rule(`data-layout='${name}'`); return [name, [property(body, 'pub-measure'), property(body, 'pub-leading'), property(body, 'pub-align')]]; }));
  expect(declared).toEqual({
    column: ['30', '1.65', 'start'], folio: ['32', '1.6', 'center'], broadsheet: ['31', '1.55', 'start'], margin: ['31', '1.65', 'start'],
    cover: ['31', '1.65', 'start'], chapbook: ['30', '1.6', 'center'], card: ['30', '1.6', 'start'], letter: ['31', '1.7', 'start'],
  });
  expect(css).toMatch(/\.mp-pub\[data-layout='folio'\] \.mp-pub-page \.mp-pub-masthead \{[^}]*border-bottom: 1px solid/);
  // Switches are in em of the sheet, so larger text gets the narrow form sooner.
  expect([...css.matchAll(/@container \(min-width: ([^)]+)\)/g)].map((m) => m[1])).toEqual(['64em', '48em', '36em', '26em']);
});

test('links and the entry\'s number take the accent as text shows it, and links are always underlined', () => {
  expect(css).toMatch(/\.mp-pub \{[^}]*--pub-accent: var\(--look-accent, var\(--pub-fg\)\);[^}]*--pub-link: var\(--pub-accent\);/);
  expect(css).toMatch(/\.mp-pub-number \{[^}]*color: var\(--pub-accent\);/);
  expect(css).toMatch(/\.mp-pub-body a \{[^}]*text-decoration: underline;/);
});

test('the reader\'s contrast choice and the system\'s settings override every colour a look sets', () => {
  const names = ['muted', 'border', 'accent', 'mark', 'fill', 'on-fill'];
  const high = /\.mp-pub\[data-contrast='high'\] \{([^}]*)\}/.exec(css)![1]!;
  const more = /@media \(prefers-contrast: more\) \{\s*\.mp-pub \{([^}]*)\}/.exec(css)![1]!;
  const forced = /@media \(forced-colors: active\) \{\s*\.mp-pub \{([^}]*)\}/.exec(css)![1]!;
  for (const name of names) for (const block of [high, more, forced]) expect(block).toContain(`--pub-${name}:`);
  // A look's colours arrive as --look-* on the element; nothing sets a --pub-* token there, where no rule could override it.
  expect(css).not.toMatch(/\[data-palette[^\]]*\]\s*\{[^}]*--pub-(bg|fg|muted|border)/);
});

const look = {
  ground: { name: 'night', scheme: 'dark', background: '#121615', foreground: '#ECEFE9', muted: '#B4BDB6', border: '#647268' },
  typeface: 'mono', layout: 'folio', accent: { text: '#C76D5F', mark: '#C76D5F', fill: '#9E3B2F', onFill: '#ECEFE9' },
} as const;

test('applying a look sets the attributes, and colours only through the CSSOM', () => {
  const doc = new Window().document as unknown as Document;
  const sheet = doc.createElement('article');
  applyPublicationLook(sheet, look);
  expect([sheet.dataset['palette'], sheet.dataset['theme'], sheet.dataset['typeface'], sheet.dataset['layout']]).toEqual(['night', 'dark', 'mono', 'folio']);
  expect(['bg', 'fg', 'muted', 'border', 'accent', 'mark', 'fill', 'on-fill'].map((name) => sheet.style.getPropertyValue(`--look-${name}`))).toEqual(['#121615', '#ECEFE9', '#B4BDB6', '#647268', '#C76D5F', '#C76D5F', '#9E3B2F', '#ECEFE9']);
  applyPublicationLook(sheet, { ...look, ground: { ...look.ground, name: null, background: '#1B1413' }, accent: null });
  expect([sheet.dataset['palette'], sheet.style.getPropertyValue('--look-bg'), sheet.style.getPropertyValue('--look-accent')]).toEqual(['own', '#1B1413', '']);
});

test('a colour that is not #RRGGBB is never applied', () => {
  const doc = new Window().document as unknown as Document;
  const sheet = doc.createElement('article');
  applyPublicationLook(sheet, look);
  for (const colour of ['red', '#9e3b2f', '#9E3B2F; color: red', 'url(x)']) {
    applyPublicationLook(sheet, { ...look, ground: { ...look.ground, background: colour }, accent: { ...look.accent, text: colour } });
    expect(sheet.style.getPropertyValue('--look-accent')).toBe('');
    expect(sheet.style.getPropertyValue('--look-bg')).toBe('');
  }
});

test('arranging a sheet marks a long title and a short entry, and groups a broadsheet body into runs between headings', () => {
  const doc = new Window().document as unknown as Document;
  const sheet = doc.createElement('article');
  const body = doc.createElement('div');
  const long = Array.from({ length: 400 }, () => 'word').join(' ');
  body.innerHTML = `<p>one</p><p>two</p><h2>First</h2><p>three</p><ul><li>four</li></ul><h3>Second</h3><h2>Third</h2><p>${long}</p>`;
  const order = (root: Element) => [...root.querySelectorAll('p, h2, h3, ul')].map((el) => `${el.tagName}:${el.textContent!.slice(0, 5)}`);
  const before = order(body);

  arrangeSheet(sheet, body, { title: 'A short title', runs: true });
  expect([sheet.hasAttribute('data-title'), sheet.hasAttribute('data-short')]).toEqual([false, false]);
  expect([...body.children].map((el) => (el.className === 'mp-pub-run' ? `run(${el.children.length})` : el.tagName))).toEqual(['run(2)', 'H2', 'run(2)', 'H3', 'H2', 'run(1)']);
  // Reading order is source order: nothing moved past anything else.
  expect(order(body)).toEqual(before);
  // A run too long to read down one column and back up the next stays in one.
  expect([...body.querySelectorAll('.mp-pub-run')].map((run) => run.hasAttribute('data-long'))).toEqual([false, false, true]);

  // Another layout: the same blocks, ungrouped, as they were.
  arrangeSheet(sheet, body, { title: 'x'.repeat(61), runs: false });
  expect(body.querySelector('.mp-pub-run')).toBeNull();
  expect(order(body)).toEqual(before);
  expect(sheet.getAttribute('data-title')).toBe('long');

  body.innerHTML = '<p>A few words only.</p>';
  arrangeSheet(sheet, body, { title: 'Short', runs: true });
  expect([sheet.hasAttribute('data-title'), sheet.hasAttribute('data-short')]).toEqual([false, true]);
});
