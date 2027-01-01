/**
 * Builds index.html, the study's comparison page, from the screenshots shots.ts took, the directions'
 * rules (directions.ts) and their measured contrast (contrast.ts). The page has no script: a radio for
 * the scheme and one for the width switch which pictures show, with :has().
 * Run (after shots.ts and contrast.ts): bun factory/experiments/language-5/build.ts
 */
import { join } from 'node:path';
import { COLUMNS, DIRECTIONS, type Column } from './directions';
import type { Measured } from './contrast';

const here = import.meta.dir;
const shots = join(here, 'shots');
const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SCREENS = [
  ['studio-home', 'Studio home'],
  ['writing', 'The writing page'],
  ['settings', 'A publication’s settings'],
  ['publish', 'The publish sheet'],
  ['read-issue', 'The reader, with an issue'],
  ['docs', 'The docs'],
] as const;
const SCHEMES = ['light', 'dark'] as const;
const WIDTHS = [390, 1280] as const;
const shown = COLUMNS.filter((key) => key === 'now' || DIRECTIONS.some((d) => d.key === key));

for (const [screen] of SCREENS)
  for (const scheme of SCHEMES)
    for (const width of WIDTHS)
      for (const key of shown)
        if (!(await Bun.file(join(shots, `${screen}-${key}-${scheme}-${width}.png`)).exists())) throw new Error(`missing ${screen}-${key}-${scheme}-${width}.png: run shots.ts`);

const name = (key: Column) => (key === 'now' ? 'Now' : DIRECTIONS.find((d) => d.key === key)!.name);
const img = (file: string, alt: string, attrs: string) => `<a href="shots/${file}" ${attrs.replace(/ ?(width|height)="[^"]*"/g, '')}><img src="shots/${file}" alt="${esc(alt)}" loading="lazy" ${attrs}></a>`;

const heads = `<div class="head"><h2>Now</h2><p>Language 4, “Paper”, as it is on staging: gradient paper with a highlight and a shadow, the system face with Fraunces for titles, a warm ground.</p></div>${DIRECTIONS.map(
  (d) => `<div class="head"><h2>${esc(d.name)}</h2><p>${esc(d.idea)}</p><dl><dt>Type</dt><dd>${esc(d.type)}</dd><dt>Buttons and controls</dt><dd>${esc(d.controls)}</dd><dt>Themes</dt><dd>${esc(d.themes)}</dd><dt>Font cost</dt><dd>${esc(d.cost)}</dd><dt>Drawn by</dt><dd>${esc(d.by)}</dd></dl></div>`,
).join('')}`;

const screenRows = SCREENS.map(
  ([screen, label]) =>
    `<h3>${label}</h3><div class="grid">${shown
      .map(
        (key) =>
          `<figure>${SCHEMES.flatMap((scheme) => WIDTHS.map((width) => img(`${screen}-${key}-${scheme}-${width}.png`, `${label}, ${name(key)}, ${scheme}, ${width}`, `data-scheme="${scheme}" data-width="${width}" width="${width}" height="${width === 390 ? 844 : 900}"`))).join('')}<figcaption>${esc(name(key))}</figcaption></figure>`,
      )
      .join('')}</div>`,
).join('\n');

const states = `<h3>Every control at rest, under the pointer, pressed, with keyboard focus and disabled</h3>${shown
  .map((key) => `<figure class="strip">${SCHEMES.map((scheme) => img(`states-${key}-${scheme}.png`, `States, ${name(key)}, ${scheme}`, `data-scheme="${scheme}"`)).join('')}<figcaption>${esc(name(key))}</figcaption></figure>`)
  .join('')}`;

const measured = JSON.parse(await Bun.file(join(shots, 'contrast.json')).text()) as Record<string, Measured[]>;
const cell = (value: number, need: number) => `<td${value < need ? ' class="fail"' : ''}>${value.toFixed(1)}</td>`;
const contrast = `<table><thead><tr><th>Pair</th><th>Needs</th>${DIRECTIONS.map((d) => `<th colspan="2">${esc(d.name)}</th>`).join('')}</tr><tr><th></th><th></th>${DIRECTIONS.map(() => '<th>Light</th><th>Dark</th>').join('')}</tr></thead><tbody>${measured[DIRECTIONS[0]!.key]!
  .map((row, i) => `<tr><th>${esc(row.what)}</th><td>${row.need}</td>${DIRECTIONS.map((d) => cell(measured[d.key]![i]!.light, row.need) + cell(measured[d.key]![i]!.dark, row.need)).join('')}</tr>`)
  .join('')}</tbody></table>`;

const notes = await Bun.file(join(here, 'notes.html')).text().catch(() => '');
const columns = shown.length;

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Language 5 study</title>
<style>
:root { color-scheme: light; --bg: #f4f4f3; --ink: #1c1c1a; --muted: #5b5b57; --panel: #e9e9e7; --line: rgb(28 28 26 / 0.16); }
body:has(#dark:checked) { color-scheme: dark; --bg: #161616; --ink: #f1f1ee; --muted: #a8a8a2; --panel: #0d0d0c; --line: rgb(255 255 255 / 0.16); }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px 64px; background: var(--bg); color: var(--ink); font: 15px/1.5 system-ui, sans-serif; }
main { max-width: ${columns * 420}px; margin: 0 auto; }
h1 { margin: 0 0 4px; font-size: 28px; font-weight: 600; letter-spacing: -0.02em; }
h2 { margin: 0 0 4px; font-size: 17px; font-weight: 600; }
h3 { margin: 40px 0 12px; font-size: 17px; font-weight: 600; }
p { margin: 0 0 8px; max-width: 72ch; }
.lede { color: var(--muted); }
.pick { margin: 16px 0 0; padding: 16px; border-radius: 12px; background: var(--panel); }
.pick > :last-child { margin-bottom: 0; }
.pick ul { margin: 0 0 8px; padding-left: 20px; max-width: 80ch; }
.switches { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: 8px 24px; margin: 16px -16px 0; padding: 10px 16px; background: var(--bg); border-bottom: 1px solid var(--line); }
.switches fieldset { display: flex; gap: 12px; margin: 0; padding: 0; border: 0; }
.switches legend { float: left; margin-right: 12px; padding: 0; color: var(--muted); }
.switches label { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; }
.grid, .heads { display: grid; grid-template-columns: repeat(${columns}, minmax(0, 1fr)); gap: 12px; }
.heads { margin-top: 24px; }
.head p { color: var(--muted); }
.head dl { margin: 8px 0 0; }
.head dt { margin-top: 8px; font-size: 13px; font-weight: 600; }
.head dd { margin: 0; color: var(--muted); font-size: 14px; }
figure { margin: 0; min-width: 0; }
figure img { display: block; width: 100%; height: auto; border-radius: 6px; outline: 1px solid var(--line); }
figcaption { margin-top: 6px; color: var(--muted); font-size: 13px; }
.strip { margin-bottom: 16px; max-width: 1340px; }
body:has(#light:checked) [data-scheme='dark'], body:has(#dark:checked) [data-scheme='light'] { display: none; }
body:has(#w390:checked) [data-width='1280'], body:has(#w1280:checked) [data-width='390'] { display: none; }
body:has(#w390:checked) .grid figure img { max-width: 390px; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
th, td { padding: 4px 10px; border-bottom: 1px solid var(--line); text-align: right; white-space: nowrap; }
tbody th, thead th:first-child { text-align: left; font-weight: 400; }
thead th { font-weight: 600; }
td.fail { color: #c0392b; font-weight: 700; }
@media (max-width: 900px) { .grid, .heads { grid-template-columns: repeat(${columns}, minmax(280px, 1fr)); overflow-x: auto; } }
</style>
</head>
<body>
<main>
<h1>Language 5 study</h1>
<p class="lede">The same real screens drawn five ways: the product today, then four directions for its typography, buttons and themes. The arch, its sun and the wordmark are the same in every column. A publication’s own look is the writer’s and does not change.</p>
${notes}
<div class="switches">
<fieldset><legend>Theme</legend><label><input type="radio" name="scheme" id="light" checked> Light</label><label><input type="radio" name="scheme" id="dark"> Dark</label></fieldset>
<fieldset><legend>Width</legend><label><input type="radio" name="width" id="w390" checked> 390</label><label><input type="radio" name="width" id="w1280"> 1280</label></fieldset>
</div>
<div class="heads">${heads}</div>
${screenRows}
${states}
<h3>Contrast, computed from each direction’s colours</h3>
<p class="lede">Text needs 4.5 to 1. An edge a person must see needs 3 to 1. A figure in red falls short.</p>
<div class="scroll">${contrast}</div>
</main>
</body>
</html>
`;
await Bun.write(join(here, 'index.html'), page);
console.log('index.html', page.length, 'bytes');
