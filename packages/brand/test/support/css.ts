// Reads the kit's stylesheets for tests: token values per color scheme, and WCAG contrast.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Scheme = 'light' | 'dark';
export type Rgba = { r: number; g: number; b: number; a: number };

export const SRC = join(import.meta.dir, '..', '..', 'src');
export const read = (file: string) => readFileSync(join(SRC, file), 'utf8');

function declarations(body: string): Array<[string, string]> {
  return [...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]);
}

/** Token values in each scheme, with light-dark() pairs split. Every color token is a light-dark() pair. */
export function readTokens(): Record<Scheme, Map<string, string>> {
  const css = read('tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const light = new Map<string, string>();
  const dark = new Map<string, string>();
  // Every declaration before the first @media: the color block (:root, [data-theme]) and the rest (:root).
  for (const [name, raw] of declarations(css.slice(0, css.indexOf('@media')))) {
    const pair = /^light-dark\((.+),\s*((?:#|rgb).+)\)$/.exec(raw);
    light.set(name, pair ? pair[1]!.trim() : raw);
    dark.set(name, pair ? pair[2]!.trim() : raw);
  }
  return { light, dark };
}

/** Parses #rrggbb or rgb(r g b / a), composited over `under` when it has alpha. */
export function parseColor(text: string, under?: Rgba): Rgba {
  let color: Rgba;
  const hex = /^#([0-9a-f]{6})$/i.exec(text);
  const rgb = /^rgb\((\d+)\s+(\d+)\s+(\d+)(?:\s*\/\s*([\d.]+))?\)$/.exec(text);
  if (hex) {
    const n = Number.parseInt(hex[1]!, 16);
    color = { r: n >> 16, g: (n >> 8) & 255, b: n & 255, a: 1 };
  } else if (rgb) {
    color = { r: +rgb[1]!, g: +rgb[2]!, b: +rgb[3]!, a: rgb[4] === undefined ? 1 : +rgb[4] };
  } else {
    throw new Error(`cannot parse color ${text}`);
  }
  if (color.a === 1 || !under) return color;
  const mix = (top: number, bottom: number) => top * color.a + bottom * (1 - color.a);
  return { r: mix(color.r, under.r), g: mix(color.g, under.g), b: mix(color.b, under.b), a: 1 };
}

function luminance({ r, g, b }: Rgba): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2 contrast ratio, from 1 to 21. */
export function contrast(a: Rgba, b: Rgba): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}
