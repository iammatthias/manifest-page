/**
 * The overlay the study's screenshots are taken with: directions.ts's tokens and common.css, then each
 * direction's own file, each nested under :root[data-l5="…"], as one stylesheet. shots.ts adopts it on
 * the product's real pages and switches directions by setting data-l5 on <html>; with no attribute the
 * page draws the product as it is ("now"). The faces two directions bring are a second, top-level sheet,
 * since @font-face cannot be nested.
 */
import { join } from 'node:path';
import { DIRECTIONS, KEYS, type Direction } from './directions';

const here = import.meta.dir;

/** A file whose braces or brackets do not balance would swallow the next direction's block whole. */
async function read(path: string): Promise<string> {
  const text = await Bun.file(path).text();
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [open, close] of ['{}', '()', '[]'])
    if (code.split(open!).length !== code.split(close!).length) throw new Error(`${path}: unbalanced ${open}${close}`);
  return text;
}

/** light-dark() resolves where a property is declared, so the tokens are declared again on every [data-theme]. */
export function tokenCss(d: Direction): string {
  const colours = Object.entries(d.colours).map(([name, [light, dark]]) => `  ${name}: light-dark(${light}, ${dark});`);
  const values = Object.entries(d.values).map(([name, value]) => `  ${name}: ${value};`);
  return `&,\n& [data-theme] {\n${[...colours, `  --l5-primary-label: light-dark(${d.primaryLabel[0]}, ${d.primaryLabel[1]});`, ...values].join('\n')}\n}\n`;
}

export async function overlayCss(): Promise<string> {
  let css = `:root[data-l5] {\n${await read(join(here, 'common.css'))}\n}\n`;
  for (const key of KEYS) css += `:root[data-l5="${key}"] {\n${tokenCss(DIRECTIONS.find((d) => d.key === key)!)}\n${await read(join(here, `${key}.css`))}\n}\n`;
  return css;
}

const FACES = [
  ['Instrument Sans Variable', 'instrument-sans-latin-wght-normal.woff2', '400 700'],
  ['Figtree Variable', 'figtree-latin-wght-normal.woff2', '300 900'],
] as const;

export async function fontCss(): Promise<string> {
  let css = '';
  for (const [family, file, weight] of FACES) {
    const data = Buffer.from(await Bun.file(join(here, 'fonts', file)).arrayBuffer()).toString('base64');
    css += `@font-face { font-family: '${family}'; font-style: normal; font-display: block; font-weight: ${weight}; src: url(data:font/woff2;base64,${data}) format('woff2-variations'); }\n`;
  }
  return css;
}
