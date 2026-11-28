/**
 * The product's CSS, unchanged in what it says, made to draw inside a phone-sized frame:
 *   - every file the ten screens load: kit.css (tokens, chrome, buttons, depth, forms), shell.css,
 *     studio.css, publication.css, the reader's reader.css, and for the public pages base.css, the docs'
 *     prose.css and Shell.astro's main rule; LookChooser.svelte's scoped rules, which Svelte scopes in
 *     the product, are copied here under `.s-look`;
 *   - the public pages' CSS is scoped to `[data-site]`, since Studio and the reader never load it;
 *   - a width media query becomes a container query on the frame (`screen`), vw, vh and dvh become
 *     cqw and cqh, and a fixed part is placed absolutely in its frame, so a 390 px frame on a 1280 px
 *     window draws as a 390 px phone does;
 *   - @property rules are lifted out, and the rest goes in `@layer product`, below every language.
 */
import { dirname, join } from 'node:path';

const root = join(import.meta.dir, '../../..');
const brand = join(root, 'packages/brand/src');

/** A stylesheet with its relative @imports written in place, each file once; package imports are dropped. */
async function inline(path: string, seen: Set<string>): Promise<string> {
  if (seen.has(path)) return '';
  seen.add(path);
  const text = await Bun.file(path).text();
  let out = '';
  let last = 0;
  for (const match of text.matchAll(/@import '([^']+)';/g)) {
    const target = match[1]!;
    out += text.slice(last, match.index);
    if (target.startsWith('./')) out += await inline(join(dirname(path), target), seen);
    last = match.index! + match[0].length;
  }
  return out + text.slice(last);
}

/** The <style> block of a Svelte or Astro component. */
async function componentStyle(path: string): Promise<string> {
  const text = await Bun.file(path).text();
  const match = text.match(/<style>([\s\S]*?)<\/style>/);
  if (!match) throw new Error(`no <style> in ${path}`);
  return match[1]!;
}

/**
 * Width media queries become container queries; viewport units become container units; and a fixed part
 * is placed absolutely in its screen, which is its window here. (WebKit lays a fixed part out inside a
 * frame with layout containment but does not paint it, nor a scroller inside it.)
 */
function toFrame(css: string): string {
  const out = css
    .replace(/position:\s*fixed\b/g, 'position: absolute')
    .replace(/@media\s*(\((?:max|min)-width:\s*[\d.]+(?:px|rem)\))\s*\{/g, '@container screen $1 {')
    .replace(/(\d)vw\b/g, '$1cqw')
    .replace(/(\d)d?vh\b/g, '$1cqh');
  const left = out.match(/@media[^{]*width[^{]*\{|\d(?:d?vh|vw)\b|position:\s*fixed/g);
  if (left) throw new Error(`a viewport rule is left in the product CSS: ${left.join(', ')}`);
  return out;
}

/** Moves every @property rule to the top level, where it must be, and returns both parts. */
function liftProperties(css: string): { properties: string; rest: string } {
  const properties: string[] = [];
  const rest = css.replace(/@property\s+--[\w-]+\s*\{[^}]*\}/g, (rule) => {
    properties.push(rule);
    return '';
  });
  return { properties: properties.join('\n'), rest };
}

export async function productCss(): Promise<string> {
  const seen = new Set<string>();
  let app = '';
  for (const file of ['kit.css', 'shell.css', 'studio.css', 'publication.css']) app += await inline(join(brand, file), seen);
  app += await Bun.file(join(root, 'packages/reader/src/reader.css')).text();

  const look = (await componentStyle(join(root, 'apps/web/src/studio/LookChooser.svelte')))
    .replace(/:global\(([^)]+)\)/g, '$1')
    .replace(/(^|\n)(\s*)\.(preview|presets|fields|colour)\b/g, '$1$2.s-look .$3');

  // The public pages' own sheets: base.css (its imports are the kit's, already in), prose.css, Shell.astro's main.
  const base = (await Bun.file(join(root, 'apps/web/src/styles/base.css')).text()).replace(/@import [^;]+;/g, '');
  const prose = await Bun.file(join(root, 'apps/web/src/docs/prose.css')).text();
  const shellMain = await componentStyle(join(root, 'apps/web/src/layouts/Shell.astro'));
  const site = `@scope ([data-site]) {\n${(base + prose + shellMain).replace(/(^|[\s,}])body\b/g, '$1:scope')}\n}`;

  if (/url\('\.\//.test(app)) throw new Error('a relative url is left in the brand CSS');
  const { properties, rest } = liftProperties(toFrame(app + look + site));
  return `${properties}\n@layer product {\n${rest}\n}`;
}
