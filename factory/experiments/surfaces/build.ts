/**
 * Builds index.html (served at /surfaces/ by factory/experiments/publication-keys/serve.ts) and the PNG
 * montages in montages/, from the screenshots shots.ts took. The page has no script: a radio for the
 * scheme and one for the width switch which pictures show, and the page's own colours, with :has().
 * Run (after shots.ts and contrast.ts): bun factory/experiments/surfaces/build.ts
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DIRECTION_TEXT, ROWS } from './directions';
import { COLUMNS } from './overlay';

const here = import.meta.dir;
const shots = join(here, 'shots');
const montages = join(here, 'montages');
mkdirSync(montages, { recursive: true });
const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const SCREENS = [
  ['reader-home', 'Reader home'],
  ['gate', 'Studio gate'],
  ['studio-home-menu', 'Studio home, menu open'],
  ['writing', 'Writing page'],
  ['publish', 'Publish sheet'],
  ['settings', 'Settings sheet'],
  ['read-issue', 'A read issue'],
] as const;
const SCHEMES = ['light', 'dark'] as const;
const WIDTHS = [390, 1280] as const;

for (const [screen] of SCREENS)
  for (const scheme of SCHEMES)
    for (const width of WIDTHS)
      for (const key of COLUMNS)
        if (!(await Bun.file(join(shots, `${screen}-${key}-${scheme}-${width}.png`)).exists())) throw new Error(`missing ${screen}-${key}-${scheme}-${width}.png: run shots.ts`);

/** A picture, linked to its full-size file. The link carries the picture's scheme and width, so the radios hide both. */
const img = (file: string, alt: string, attrs: string) => `<a href="shots/${file}" ${attrs.replace(/ ?(width|height|class)="[^"]*"/g, '')}><img src="shots/${file}" alt="${esc(alt)}" loading="lazy" ${attrs}></a>`;
const name = (key: string) => DIRECTION_TEXT.find((d) => d.key === key)!.name;

const heads = DIRECTION_TEXT.map(
  (d) => `<div class="head"><h2>${esc(d.name)}</h2><p>${esc(d.idea)}</p>${
    d.rules
      ? `<details><summary>Rules</summary><dl>${ROWS.map(([k, label]) => `<dt>${label}</dt><dd>${esc(d.rules![k])}</dd>`).join('')}</dl></details>`
      : ''
  }</div>`,
).join('');

const screenRows = SCREENS.map(
  ([screen, label]) =>
    `<h3>${label}</h3><div class="grid">${COLUMNS.map(
      (key) =>
        `<figure>${SCHEMES.flatMap((scheme) => WIDTHS.map((width) => img(`${screen}-${key}-${scheme}-${width}.png`, `${label}, ${name(key)}, ${scheme}, ${width}`, `data-scheme="${scheme}" data-width="${width}" width="${width}" height="${width === 390 ? 844 : 900}"`))).join('')}<figcaption>${esc(name(key))}</figcaption></figure>`,
    ).join('')}</div>`,
).join('\n');

const hover = `<h3>Publish under the pointer, in the writing page’s bar (2x)</h3><div class="grid">${COLUMNS.map(
  (key) => `<figure>${SCHEMES.map((scheme) => img(`publish-hover-${key}-${scheme}.png`, `Publish hovered, ${name(key)}, ${scheme}`, `data-scheme="${scheme}" class="crop"`)).join('')}<figcaption>${esc(name(key))}</figcaption></figure>`,
).join('')}</div>`;

const states = `<h3>States: rest, hover, press, focus, disabled</h3>${COLUMNS.map(
  (key) => `<figure class="strip">${SCHEMES.map((scheme) => img(`states-${key}-${scheme}.png`, `States, ${name(key)}, ${scheme}`, `data-scheme="${scheme}"`)).join('')}<figcaption>${esc(name(key))}</figcaption></figure>`,
).join('')}<h3>States in forced colors</h3>${COLUMNS.map((key) => `<figure class="strip">${img(`states-${key}-forced.png`, `States, ${name(key)}, forced colors`, '')}<figcaption>${esc(name(key))}</figcaption></figure>`).join('')}`;

const contrast = await Bun.file(join(shots, 'contrast.txt')).text().catch(() => 'Run contrast.ts.');
const report = await Bun.file(join(shots, 'report.txt')).text().catch(() => '');

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Surface study</title>
<style>
:root { color-scheme: light; --bg: #f5f3f0; --ink: #2a2520; --muted: #5c564e; --panel: #ebe7e0; --line: rgb(42 37 32 / 0.16); }
body:has(#dark:checked) { color-scheme: dark; --bg: #1a1815; --ink: #f5f3f0; --muted: #b8b1a7; --panel: #12100e; --line: rgb(245 243 240 / 0.16); }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px 64px; background: var(--bg); color: var(--ink); font: 15px/1.5 system-ui, sans-serif; }
main { max-width: 1680px; margin: 0 auto; }
h1 { margin: 0 0 4px; font-size: 28px; font-weight: 600; }
h2 { margin: 0 0 4px; font-size: 17px; }
h3 { margin: 32px 0 8px; font-size: 15px; font-weight: 600; }
p { margin: 0 0 8px; max-width: 72ch; }
.controls { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: 8px 24px; padding: 8px 0; background: var(--bg); }
.controls fieldset { display: flex; gap: 12px; margin: 0; padding: 0; border: 0; }
.controls legend { float: left; margin-right: 8px; color: var(--muted); }
.scroll { overflow-x: auto; }
.grid { display: grid; grid-template-columns: repeat(4, minmax(220px, 1fr)); gap: 12px; min-width: 920px; }
.heads { display: grid; grid-template-columns: repeat(4, minmax(220px, 1fr)); gap: 12px; min-width: 920px; }
.head { padding: 12px; border-radius: 12px; background: var(--panel); }
.head p { font-size: 13px; color: var(--muted); }
dl { margin: 8px 0 0; font-size: 13px; }
dt { font-weight: 600; margin-top: 8px; }
dd { margin: 0; }
figure { margin: 0; }
figure a { display: none; }
figure img { display: block; width: 100%; height: auto; border-radius: 8px; outline: 1px solid var(--line); }
figcaption { font-size: 13px; color: var(--muted); }
.strip { margin-bottom: 12px; }
pre { overflow-x: auto; padding: 12px; border-radius: 12px; background: var(--panel); font-size: 12px; }
body:has(#light:checked) a[data-scheme='light'],
body:has(#dark:checked) a[data-scheme='dark'],
figure a:not([data-scheme]) { display: block; }
body:has(#w390:checked) a[data-width='1280'],
body:has(#w1280:checked) a[data-width='390'] { display: none; }
figure img[data-width='390'] { max-width: 390px; }
</style>
</head>
<body>
<main>
<h1>Surface study</h1>
<p>The owner, 2026-11-28: “this neumorphism was a mistake. i like the idea of using shadows and gradients for the edges, but we need to polish and refine this considerably.” Three directions that keep shadows and gradients for edges and drop same-colour raised controls, each drawn over the real pages of a local build. Nothing in the product changed.</p>
<div class="controls">
<fieldset><legend>Scheme</legend><label><input type="radio" name="scheme" id="light" checked> Light</label><label><input type="radio" name="scheme" id="dark"> Dark</label></fieldset>
<fieldset><legend>Width</legend><label><input type="radio" name="width" id="w390" checked> 390</label><label><input type="radio" name="width" id="w1280"> 1280</label></fieldset>
</div>
<div class="scroll"><div class="heads">${heads}</div>
${hover}
${screenRows}
</div>
${states}
<h3>Contrast</h3>
<pre>${esc(contrast)}</pre>
<h3>Checks</h3>
<pre>${esc(report)}</pre>
<p>Chromium only (headless shell over CDP, its virtual authenticator for the passkey). Not seen in Safari or on an iPhone.</p>
</main>
</body>
</html>
`;
await Bun.write(join(here, 'index.html'), page);

// PNG montages: screens as rows, columns Now, A, B, C; one per scheme and width. Then states and the hovered Publish.
const FONT = '/System/Library/Fonts/Helvetica.ttc';
const run = async (args: string[]) => {
  const p = Bun.spawn(['magick', ...args], { stderr: 'pipe' });
  if ((await p.exited) !== 0) throw new Error(`magick failed: ${await new Response(p.stderr).text()}`);
};
for (const scheme of SCHEMES) {
  for (const width of WIDTHS) {
    const tile = width === 390 ? '390x844' : '640x450';
    const files = SCREENS.flatMap(([screen]) => COLUMNS.map((key) => join(shots, `${screen}-${key}-${scheme}-${width}.png`)));
    const labels = SCREENS.flatMap(([, label]) => COLUMNS.map((key) => `${label}: ${name(key)}`));
    await run(['montage', '-font', FONT, '-pointsize', '16', ...files.flatMap((f, i) => ['-label', labels[i]!, f]), '-tile', '4x', '-geometry', `${tile}+10+10`, '-background', scheme === 'light' ? '#d8d4cd' : '#3a3632', '-fill', scheme === 'light' ? '#2a2520' : '#f5f3f0', '-depth', '8', join(montages, `screens-${scheme}-${width}.png`)]);
  }
  await run(['montage', '-font', FONT, '-pointsize', '18', ...COLUMNS.flatMap((key) => ['-label', name(key), join(shots, `states-${key}-${scheme}.png`)]), '-tile', '1x', '-geometry', '1488x+10+10', '-background', scheme === 'light' ? '#d8d4cd' : '#3a3632', '-fill', scheme === 'light' ? '#2a2520' : '#f5f3f0', '-depth', '8', join(montages, `states-${scheme}.png`)]);
  await run(['montage', '-font', FONT, '-pointsize', '16', ...COLUMNS.flatMap((key) => ['-label', name(key), join(shots, `publish-hover-${key}-${scheme}.png`)]), '-tile', '4x', '-geometry', '+10+10', '-background', scheme === 'light' ? '#d8d4cd' : '#3a3632', '-fill', scheme === 'light' ? '#2a2520' : '#f5f3f0', '-depth', '8', join(montages, `publish-hover-${scheme}.png`)]);
}
await run(['montage', '-font', FONT, '-pointsize', '18', ...COLUMNS.flatMap((key) => ['-label', name(key), join(shots, `states-${key}-forced.png`)]), '-tile', '1x', '-geometry', '1488x+10+10', '-background', '#d8d4cd', '-depth', '8', join(montages, 'states-forced.png')]);
console.log('index.html', page.length, 'bytes; montages in', montages);
