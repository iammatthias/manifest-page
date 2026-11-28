/**
 * Builds page.html from page.src.html: the feel study (button states, and one rule for every screen).
 * It inlines the product's own brand CSS (kit.css with its imports, shell.css, studio.css), Fraunces
 * (the file the site serves), the real press.ts, and icons and the mark drawn by the brand package.
 * The page carries no product code change. page.html is the study as the owner judged it (2026-11-24),
 * when the brand CSS still had the grain and the hover lift; the brand has since taken B and 3, so a
 * rebuild draws "Now" as the product after that ruling.
 * Run: bun factory/experiments/feel/build.ts
 */
import { dirname, join } from 'node:path';
import { screens, states } from './screens';

const here = import.meta.dir;
const root = join(here, '../../..');
const brand = join(root, 'packages/brand/src');
const b64 = async (path: string) => Buffer.from(await Bun.file(path).arrayBuffer()).toString('base64');

/** A stylesheet with its relative @imports written in place, each file once. */
async function inline(path: string, seen = new Set<string>()): Promise<string> {
  if (seen.has(path)) return '';
  seen.add(path);
  const text = await Bun.file(path).text();
  let out = '';
  let last = 0;
  for (const match of text.matchAll(/@import '(\.\/[^']+)';/g)) {
    out += text.slice(last, match.index) + (await inline(join(dirname(path), match[1]!), seen));
    last = match.index! + match[0].length;
  }
  return out + text.slice(last);
}

const seen = new Set<string>();
let css = '';
for (const file of ['kit.css', 'shell.css', 'studio.css']) css += await inline(join(brand, file), seen);
if (/url\('\.\//.test(css)) throw new Error('a relative url is left in the brand CSS');

const fraunces = await b64(join(root, 'apps/web/node_modules/@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2'));

const built = await Bun.build({ entrypoints: [join(here, 'feel.entry.ts')], format: 'iife', minify: true, target: 'browser' });
if (!built.success) throw new AggregateError(built.logs, 'bundle failed');
const script = await built.outputs[0]!.text();
if (script.includes('</script')) throw new Error('the script would close its element');

const page = (await Bun.file(join(here, 'page.src.html')).text())
  .replace('__BRAND_CSS__', () => css)
  .replace('__FRAUNCES__', () => fraunces)
  .replace('__SCRIPT__', () => script)
  .replace('__STATES__', () => states)
  .replace('__SCREENS__', () => screens);
if (/__[A-Z_]+__/.test(page)) throw new Error('a placeholder was not filled');
await Bun.write(process.env['FEEL_OUT'] ?? join(here, 'page.html'), page);
console.log('page.html', page.length, 'bytes; css', css.length, 'script', script.length, 'font', fraunces.length);
