/**
 * The language as built: every surface colour, radius, shadow, line, type size and weight, spacing step
 * and icon or mark size declared in the built CSS (apps/web/dist/client/_astro, the preview's build), with
 * design tokens resolved, plus the mark sizes the components pass to createMark and Mark.astro.
 * Run: bun factory/experiments/language/audit.ts          (markdown tables)
 *      bun factory/experiments/language/audit.ts --json   (the same, as data)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postcss from '../../../node_modules/.bun/postcss@8.5.33/node_modules/postcss/lib/postcss.js';

const root = join(import.meta.dir, '../../..');
const built = join(root, 'apps/web/dist/client/_astro');

/** Which built files are the app's chrome, which are a publication's own look, and which are left out. */
const GROUPS: Array<[RegExp, 'app' | 'publication' | 'skip']> = [
  [/^publication\./, 'publication'],
  [/^(brand|print|ProbePage)\./, 'skip'],
  [/\.css$/, 'app'],
];
const group = (file: string) => GROUPS.find(([pattern]) => pattern.test(file))![1];

type Decl = { file: string; selector: string; prop: string; value: string; media: string };

const decls: Decl[] = [];
for (const file of readdirSync(built).filter((name) => name.endsWith('.css'))) {
  if (group(file) === 'skip') continue;
  postcss.parse(readFileSync(join(built, file), 'utf8')).walkDecls((decl) => {
    const rule = decl.parent as { selector?: string; parent?: unknown };
    const media: string[] = [];
    for (let at = decl.parent as { type?: string; name?: string; params?: string; parent?: unknown } | undefined; at; at = at.parent as typeof at) {
      if (at.type === 'atrule') media.push(`@${at.name} ${at.params}`);
    }
    if (media.some((m) => m.startsWith('@font-face') || m.includes('forced-colors') || m.startsWith('@property'))) return;
    decls.push({ file, selector: rule.selector ?? '', prop: decl.prop, value: decl.value, media: media.join(' ') });
  });
}

// ---------- tokens: the first declaration of each custom property, light value and dark value ----------

const tokens = new Map<string, string>();
for (const d of decls) if (d.prop.startsWith('--') && !tokens.has(d.prop) && !d.media.includes('prefers-color-scheme') && !d.media.includes('pointer')) tokens.set(d.prop, d.value);

/** Pick one side of every light-dark(a, b) whose arguments hold no nested comma-split parentheses. */
function side(value: string, scheme: 'light' | 'dark'): string {
  let out = value;
  for (let guard = 0; out.includes('light-dark(') && guard < 20; guard++) {
    const start = out.indexOf('light-dark(');
    let depth = 0;
    let comma = -1;
    let end = -1;
    for (let i = start + 'light-dark('.length; i < out.length; i++) {
      const c = out[i];
      if (c === '(') depth++;
      else if (c === ')') {
        if (depth === 0) {
          end = i;
          break;
        }
        depth--;
      } else if (c === ',' && depth === 0 && comma < 0) comma = i;
    }
    const a = out.slice(start + 'light-dark('.length, comma).trim();
    const b = out.slice(comma + 1, end).trim();
    out = out.slice(0, start) + (scheme === 'light' ? a : b) + out.slice(end + 1);
  }
  return out;
}

/** Replace var(--x, fallback) with the token's value, recursively. */
function resolve(value: string, scheme: 'light' | 'dark' = 'light', guard = 0): string {
  if (guard > 12) return value;
  // Lightning CSS writes light-dark(a, b) as var(--lightningcss-light, a)var(--lightningcss-dark, b).
  const picked = value.replace(/var\(--lightningcss-(light|dark),\s*([^()]*(?:\([^()]*\)[^()]*)*)\)/g, (_, which: string, inner: string) => (which === scheme ? inner : ''));
  const out = picked.replace(/var\((--[\w-]+)(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g, (_, name: string, fallback?: string) => tokens.get(name) ?? fallback ?? `var(${name})`);
  const sided = side(out, scheme);
  return sided === value ? sided : resolve(sided, scheme, guard + 1);
}

const short = (s: string) => s.replace(/\s+/g, ' ').trim();

function tally<T extends string>(items: Array<{ key: T; selector: string }>) {
  const map = new Map<T, Set<string>>();
  for (const { key, selector } of items) {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(short(selector));
  }
  return [...map.entries()].map(([key, selectors]) => ({ key, uses: selectors.size, selectors: [...selectors] })).sort((a, b) => b.uses - a.uses);
}

const app = decls.filter((d) => group(d.file) === 'app');
const pub = decls.filter((d) => group(d.file) === 'publication');

// ---------- surfaces ----------
const SURFACE_SKIP = /^(none|transparent|inherit|initial|unset|currentcolor|0 0|canvas|field|buttonface)$/i;
const surfaces = (list: Decl[]) =>
  tally(
    list
      .filter((d) => /^background(-color)?$/.test(d.prop))
      .map((d) => ({ key: `${short(resolve(d.value, 'light'))}  |  ${short(resolve(d.value, 'dark'))}`, selector: d.selector, raw: d.value }))
      .filter(({ key }) => !SURFACE_SKIP.test(key.split('  |  ')[0]!) && !/url\(/.test(key)),
  );

// ---------- radii ----------
const radii = (list: Decl[]) => tally(list.filter((d) => /radius/.test(d.prop) && !d.prop.startsWith('--')).map((d) => ({ key: short(resolve(d.value)), selector: d.selector })));

// ---------- shadows and depth ----------
const shadows = (list: Decl[]) => tally(list.filter((d) => d.prop === 'box-shadow' || d.prop === 'filter' || d.prop === 'text-shadow').filter((d) => d.value !== 'none').map((d) => ({ key: `${d.prop}: ${short(d.value)}`, selector: d.selector })));
const depths = (list: Decl[]) => tally(list.filter((d) => d.prop === '--mp-depth').map((d) => ({ key: d.value, selector: d.selector })));

// ---------- lines ----------
const lines = (list: Decl[]) =>
  tally(
    list
      .filter((d) => /^(border|border-(top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end)|outline|border-width|border-style|text-decoration(-line|-thickness)?|column-rule)$/.test(d.prop))
      .filter((d) => !/^(none|0|0 none|transparent|0 0)$/.test(d.value.trim()))
      .map((d) => ({ key: `${d.prop}: ${short(resolve(d.value))}`, selector: d.selector })),
  );

// ---------- type ----------
const sizes = (list: Decl[]) =>
  tally(
    list.flatMap((d) => {
      if (d.prop === 'font-size') return [{ key: short(resolve(d.value)), selector: d.selector }];
      if (d.prop === 'font') {
        const m = resolve(d.value).match(/(?:^|\s)((?:\d*\.)?\d+(?:px|rem|em)|clamp\([^)]*\)|calc\([^)]*\))\s*(?:\/|\s)/);
        return m ? [{ key: short(m[1]!), selector: d.selector }] : [];
      }
      return [];
    }),
  );
const weights = (list: Decl[]) =>
  tally(
    list.flatMap((d) => {
      if (d.prop === 'font-weight') return [{ key: short(resolve(d.value)), selector: d.selector }];
      if (d.prop === 'font') {
        const m = resolve(d.value).match(/^(\d{3})\s/);
        return m ? [{ key: m[1]!, selector: d.selector }] : [];
      }
      return [];
    }),
  );
const families = (list: Decl[]) => tally(list.filter((d) => d.prop === 'font-family').map((d) => ({ key: short(resolve(d.value)).split(',')[0]!, selector: d.selector })));
const tracking = (list: Decl[]) => tally(list.filter((d) => d.prop === 'letter-spacing' || d.prop === 'text-transform').map((d) => ({ key: `${d.prop}: ${short(resolve(d.value))}`, selector: d.selector })));

// ---------- spacing ----------
function splitTop(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const c of value) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ' ' && depth === 0) {
      if (current) parts.push(current);
      current = '';
    } else current += c;
  }
  if (current) parts.push(current);
  return parts;
}
const spacing = (list: Decl[]) =>
  tally(
    list
      .filter((d) => /^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left|block|inline|block-start|block-end|inline-start|inline-end))?$/.test(d.prop))
      .flatMap((d) => splitTop(resolve(d.value)).map((v) => ({ key: v, selector: d.selector })))
      .filter(({ key }) => !/^(0|auto|0px|inherit|-?0)$/.test(key)),
  );

// ---------- icons and marks ----------
const iconSizes = (list: Decl[]) =>
  tally(
    list
      .filter((d) => /mp-icon|mp-mark|svg|\.mp-dot/.test(d.selector) && /^(width|height|inline-size|block-size|--mp-icon|stroke-width)$/.test(d.prop))
      .map((d) => ({ key: `${d.prop}: ${short(resolve(d.value))}`, selector: d.selector })),
  );

/** The sizes the components pass when they draw a mark (createMark's third argument, Mark.astro's size). */
function markCalls() {
  const rows: Array<{ where: string; size: number; what: string }> = [];
  const files = ['apps/web/src/studio/Home.svelte', 'apps/web/src/studio/EditionCard.svelte', 'apps/web/src/studio/Gate.svelte', 'apps/web/src/studio/StudioPage.astro', 'apps/web/src/layouts/Shell.astro', 'apps/web/src/reader/ReaderPage.astro', 'packages/brand/src/lockup.ts', 'packages/editor/src/components/PreviewView.svelte', 'apps/web/src/print/page.ts'];
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8');
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/createMark\(.*,\s*(?:size === 'mini' \? (\d+) : (\d+)|(\d+))\)|<Mark[^>]*size=\{(\d+)\}/g)) {
        for (const n of [m[1], m[2], m[3], m[4]].filter(Boolean)) rows.push({ where: `${file}:${i + 1}`, size: Number(n), what: line.trim().slice(0, 90) });
      }
    });
  }
  return rows;
}

const report = {
  files: [...new Set(decls.map((d) => `${d.file} (${group(d.file)})`))],
  surfaces: surfaces(app),
  radii: radii(app),
  radiiPublication: radii(pub),
  shadows: shadows(app),
  depths: depths(app),
  lines: lines(app),
  linesPublication: lines(pub),
  sizes: sizes(app),
  weights: weights(app),
  families: families(app),
  tracking: tracking(app),
  spacing: spacing(app),
  iconSizes: iconSizes(app),
  marks: markCalls(),
};

export type Audit = typeof report;
export const audit = report;

if (import.meta.main) {
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const table = (title: string, rows: Array<{ key: string; uses: number; selectors: string[] }>, limit = 60) => {
      console.log(`\n### ${title} (${rows.length} distinct)\n\n| value | rules | first selectors |\n| --- | --- | --- |`);
      for (const r of rows.slice(0, limit)) console.log(`| \`${r.key.replace(/\|/g, '/')}\` | ${r.uses} | ${r.selectors.slice(0, 3).join(' ; ').replace(/\|/g, '/').slice(0, 120)} |`);
    };
    console.log('files:', report.files.join(', '));
    table('Surfaces (light | dark)', report.surfaces);
    table('Radii', report.radii);
    table('Radii, publication.css', report.radiiPublication);
    table('Shadows', report.shadows);
    table('Depth values', report.depths);
    table('Lines', report.lines);
    table('Lines, publication.css', report.linesPublication, 20);
    table('Font sizes', report.sizes);
    table('Font weights', report.weights);
    table('Font families', report.families);
    table('Tracking and case', report.tracking);
    table('Spacing values', report.spacing, 80);
    table('Icon and mark sizes in CSS', report.iconSizes);
    console.log('\n### Mark sizes passed by components\n\n| size | where |\n| --- | --- |');
    for (const m of report.marks) console.log(`| ${m.size} | ${m.where} |`);
  }
}
