// The reader page draws a publication only through the brand's publication part. These check that the
// stylesheet it loads holds the branding v1 catalog, and that the reader's own layer adds no look of its own.
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { FONT_STACKS, LAYOUTS, PALETTES, TYPEFACES } from '@manifest/content/reader';

const brand = join(import.meta.dir, '../../brand/src');
const publication = await Bun.file(join(brand, 'publication.css')).text();
const chrome = await Bun.file(join(brand, 'chrome.css')).text();
const reader = await Bun.file(join(import.meta.dir, '../src/reader.css')).text();

test('the stylesheet ground tokens equal the branding catalog', () => {
  for (const [name, tokens] of Object.entries(PALETTES)) {
    const rule = new RegExp(`\\.mp-pub\\[data-palette='${name}'\\] \\{([^}]*)\\}`).exec(publication)?.[1] ?? '';
    expect(rule).toContain(`--look-bg: ${tokens.background};`);
    expect(rule).toContain(`--look-fg: ${tokens.foreground};`);
    expect(rule).toContain(`--look-muted: ${tokens.muted};`);
    expect(rule).toContain(`--look-border: ${tokens.border};`);
  }
  // The reader's own layer never defines a palette.
  expect(reader).not.toMatch(/data-palette|--pub-bg|#[0-9a-fA-F]{3,6}\b/);
});

test('the stylesheet type pairings and layouts equal the branding catalog', () => {
  const quoted = (stack: string) => stack.split(', ').map((family) => (family.includes(' ') ? `'${family}'` : family)).join(', ');
  for (const [name, { heading, body, titleWeight }] of Object.entries(TYPEFACES)) {
    expect(publication).toContain(`.mp-pub[data-typeface='${name}'] { --pub-head: ${quoted(FONT_STACKS[heading])}; --pub-font: ${quoted(FONT_STACKS[body])}; --pub-title-weight: ${titleWeight}; }`);
  }
  for (const [name, { measure, lineHeight, align }] of Object.entries(LAYOUTS)) {
    expect(publication).toContain(`.mp-pub[data-layout='${name}'] { --pub-measure: ${measure}; --pub-leading: ${lineHeight}; --pub-align: ${align}; }`);
  }
  expect(reader).not.toMatch(/font-family:\s*[^v\s]/);
});

test('the stylesheet never imports or loads remote resources', () => {
  for (const css of [publication, reader]) expect(css).not.toMatch(/@import|url\(/);
});

test('the publisher mark draws in the sheet foreground colour', () => {
  expect(publication).toMatch(/\.mp-pub-masthead \.mp-mark,\n\.mp-pub-signoff \.mp-mark \{[^}]*color: var\(--pub-fg\);/);
  expect(chrome).toMatch(/\.mp-mark-frame \{[^}]*stroke: currentColor;/);
  expect(chrome).toMatch(/\.mp-mark-hills \{[^}]*fill: currentColor;/);
});
