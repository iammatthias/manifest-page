/**
 * The overlay: common.css and each direction's file, each nested under :root[data-surface="…"], as one
 * stylesheet. shots.ts adopts it on the real pages (a constructed sheet, so the pages' CSP is
 * untouched) and switches directions by setting data-surface on <html>; with no attribute the page
 * draws the product as it is ("now").
 */
import { join } from 'node:path';

export const DIRECTIONS = ['a', 'b', 'c'] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const COLUMNS = ['now', ...DIRECTIONS] as const;
export type Column = (typeof COLUMNS)[number];

/** A file whose braces or brackets do not balance would swallow the next direction's block whole. */
async function read(path: string): Promise<string> {
  const text = await Bun.file(path).text();
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [open, close] of ['{}', '()', '[]'])
    if (code.split(open!).length !== code.split(close!).length) throw new Error(`${path}: unbalanced ${open}${close}`);
  return text;
}

export async function overlayCss(): Promise<string> {
  const here = import.meta.dir;
  let css = `:root[data-surface] {\n${await read(join(here, 'common.css'))}\n}\n`;
  for (const key of DIRECTIONS) css += `:root[data-surface="${key}"] {\n${await read(join(here, `${key}.css`))}\n}\n`;
  return css;
}
