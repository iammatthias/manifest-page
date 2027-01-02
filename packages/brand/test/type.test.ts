// Type (README, "Type"): a size, a leading or a weight of its own on one screen is how the scale grew
// before, so every stylesheet of the app takes them from the tokens.
import { expect, test } from 'bun:test';
import { join } from 'node:path';

const root = join(import.meta.dir, '../../..');
// publication.css is a publication's own look and is not ruled here.
const SHEETS = [
  ...['buttons', 'chrome', 'depth', 'forms', 'kit', 'shell', 'studio'].map((name) => `packages/brand/src/${name}.css`),
  'packages/reader/src/reader.css',
  ...['docs/prose', 'styles/base', 'print/print-page', 'brand-page/brand-page', 'probe/probe', 'reader/reader-page'].map((name) => `apps/web/src/${name}.css`),
];
/** What may stay off the scale: the line drawn on every published issue, and the lockup's own box. */
const KEPT = ['.mp-published-with', '.mp-shell-header .mp-lockup', '.mp-shell-header .mp-wordmark'];

const RULES: Record<string, RegExp> = {
  'font-size': /^(var\(--mp-text-(title|heading|body|small|label|mark)\)|inherit)$/,
  'line-height': /^(var\(--mp-leading(-tight|-read)?\)|inherit)$/,
  'font-weight': /^(400|500|600|inherit|var\(--pub-title-weight\))$/,
  font: /^(inherit|(400|500|600) var\(--mp-text-(title|heading|body|small|label)\) \/ var\(--mp-leading(-tight|-read)?\) var\(--mp-font-(body|mono)\))$/,
};

test.each(SHEETS)('%s takes its type from the tokens', async (path) => {
  const css = (await Bun.file(join(root, path)).text()).replace(/\/\*[\s\S]*?\*\//g, '');
  const off: string[] = [];
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (KEPT.includes(selector!.trim())) continue;
    for (const [, property, value] of body!.matchAll(/(?:^|;)\s*(font-size|line-height|font-weight|font)\s*:\s*([^;]+)/g)) {
      if (!RULES[property!]!.test(value!.trim())) off.push(`${selector!.trim()} { ${property}: ${value!.trim()} }`);
    }
  }
  expect(off).toEqual([]);
});
