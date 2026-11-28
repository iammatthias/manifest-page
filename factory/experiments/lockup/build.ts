/**
 * The lockup study (owner, 2026-11-28: "i want to iterate on this lockup"). Builds a stage page from the
 * brand's own CSS and code (stage.entry.ts: createShellHeader, createLockup, the real mark), with each
 * variant's CSS from variants.ts over it, and photographs it in Chromium over CDP:
 *   - the header on Studio, the reader and the docs, light and dark, at a 390 and a 1280 window
 *     (real windows, so the brand's width media queries apply as on a phone);
 *   - the lockup on its own for each, magnified 2x.
 * Then it writes index.html (served at /lockup/ by factory/experiments/publication-keys/serve.ts) and
 * one PNG montage per scheme. Nothing in the product changes.
 * Run: CHROME_PATH=… CDP_PORT_OFFSET=… bun factory/experiments/lockup/build.ts
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { launch, type Tab } from '../../../tests/e2e/cdp';
import { CONTEXTS, COVERAGE, VARIANTS, type Key } from './variants';

const here = import.meta.dir;
const root = join(here, '../../..');
const brand = join(root, 'packages/brand/src');
const SHOTS = join(here, 'shots');
const MONTAGES = join(here, 'montages');
rmSync(SHOTS, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });
mkdirSync(MONTAGES, { recursive: true });
const SCHEMES = ['light', 'dark'] as const;
const WIDTHS = [390, 1280] as const;
const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

for (const [option, keys] of COVERAGE) {
  if (!keys.length) throw new Error(`no variant shows ${option}`);
  for (const key of keys) if (!VARIANTS.some((v) => v.key === key)) throw new Error(`${option}: no variant ${key}`);
}
if (VARIANTS.length < 9 || VARIANTS.length > 13) throw new Error(`${VARIANTS.length} variants; the brief asks for 8 to 12 and Now`);

/** A stylesheet with its relative @imports written in place, each file once. */
async function inline(path: string, seen = new Set<string>()): Promise<string> {
  if (seen.has(path)) return '';
  seen.add(path);
  const text = await Bun.file(path).text();
  return (await Promise.all(text.split(/(@import '[^']+';)/).map(async (part) => {
    const target = part.match(/^@import '(\.\/[^']+)';$/)?.[1];
    return target ? inline(join(dirname(path), target), seen) : part.startsWith('@import') ? '' : part;
  }))).join('');
}

// ---------- the stage ----------
const seen = new Set<string>();
const brandCss = (await inline(join(brand, 'kit.css'), seen)) + (await inline(join(brand, 'shell.css'), seen));
const fraunces = Buffer.from(await Bun.file(join(root, 'apps/web/node_modules/@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2')).arrayBuffer()).toString('base64');
const built = await Bun.build({ entrypoints: [join(here, 'stage.entry.ts')], format: 'iife', target: 'browser' });
if (!built.success) throw new AggregateError(built.logs, 'bundle failed');
const script = await built.outputs[0]!.text();
const stage = `<!doctype html>
<html lang="en" data-variant="now">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Lockup stage</title>
<style>
@font-face { font-family: 'Fraunces Variable'; font-style: normal; font-weight: 100 900; src: url(data:font/woff2;base64,${fraunces}) format('woff2-variations'); }
${brandCss}
${VARIANTS.map((v) => v.css).join('\n')}
body { margin: 0; padding-bottom: 24px; background: var(--mp-ground); color: var(--mp-ink); font-family: var(--mp-font-body); }
.mp-shell-header { margin-bottom: 12px; }
.solo { display: flex; width: max-content; padding: 16px 20px; }
</style></head>
<body><script>${script}</script></body></html>`;
const stageDir = mkdtempSync(join(tmpdir(), 'lockup-stage-'));
await Bun.write(join(stageDir, 'stage.html'), stage);

// ---------- the photographs ----------
const tab: Tab = await launch(9300);
const problems: string[] = [];
const metrics: string[] = [];
try {
  await tab.send('Page.enable');
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
  await tab.send('Page.navigate', { url: `file://${join(stageDir, 'stage.html')}` });
  await tab.until(`document.readyState === 'complete' && document.querySelectorAll('.mp-shell-header').length === 3`, 'stage');
  await tab.evaluate(`document.fonts.load('650 20px "Fraunces Variable"').then(() => document.fonts.ready)`);
  if (!(await tab.evaluate<boolean>(`document.fonts.check('500 20px "Fraunces Variable"') && [...document.fonts].some((f) => f.family.includes('Fraunces') && f.status === 'loaded')`)))
    throw new Error('Fraunces did not load; a Georgia fallback would look plausible');

  // The first column draws the brand's own values: nothing of the study's CSS reaches it.
  const now = await tab.evaluate<Record<string, string>>(`(() => {
    const w = getComputedStyle(document.querySelector('[data-context="studio"] .mp-wordmark'));
    const l = getComputedStyle(document.querySelector('[data-context="studio"] .mp-lockup'));
    const t = getComputedStyle(document.querySelector('[data-context="studio"] .mp-wordmark-tld'));
    const s = getComputedStyle(document.querySelector('[data-context="studio"] .mp-surface'));
    return { family: w.fontFamily, size: w.fontSize, weight: w.fontWeight, tracking: w.letterSpacing, gap: l.columnGap, tld: t.color, label: s.fontSize + ' ' + s.textTransform + ' ' + s.letterSpacing };
  })()`);
  const expect = { size: '20px', weight: '500', tracking: '-0.4px', gap: '12px', label: '13px uppercase 1.3px' };
  for (const [k, v] of Object.entries(expect)) if (now[k] !== v) throw new Error(`Now's ${k} is ${now[k]}, the brand's is ${v}`);
  if (!now['family']!.startsWith('system-ui')) throw new Error(`Now's family is ${now['family']}`);

  const clip = (selector: string, pad: { x: number; y: number }) => tab.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const parts = el.matches('.mp-shell-header') ? [...el.querySelectorAll('.mp-shell-start, .mp-shell-end')] : [el];
    const rs = parts.map((p) => p.getBoundingClientRect());
    const x = Math.max(0, Math.min(...rs.map((r) => r.left)) - ${pad.x});
    const right = Math.min(innerWidth, Math.max(...rs.map((r) => r.right)) + ${pad.x});
    const top = Math.min(...rs.map((r) => r.top)) + scrollY - ${pad.y};
    const bottom = Math.max(...rs.map((r) => r.bottom)) + scrollY + ${pad.y};
    return { x: Math.round(x), y: Math.round(top), width: Math.round(right - x), height: Math.round(bottom - top) };
  })()`);
  const shoot = async (file: string, box: { x: number; y: number; width: number; height: number }, scale = 1) => {
    const { data } = await tab.send('Page.captureScreenshot', { format: 'webp', quality: 92, captureBeyondViewport: true, clip: { ...box, scale } });
    await Bun.write(join(SHOTS, file), Buffer.from(data, 'base64'));
  };

  for (const v of VARIANTS) {
    await tab.evaluate(`document.documentElement.dataset.variant = ${JSON.stringify(v.key)}`);
    for (const scheme of SCHEMES) {
      await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      for (const width of WIDTHS) {
        await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: width < 600 });
        await Bun.sleep(150);
        // The header's row must fit the window: the start bar may not run into the end bar or out of the window.
        const fit = await tab.evaluate<string[]>(`[...document.querySelectorAll('.mp-shell-header')].flatMap((h) => {
          const s = h.querySelector('.mp-shell-start').getBoundingClientRect(), e = h.querySelector('.mp-shell-end').getBoundingClientRect(), l = h.querySelector('.mp-lockup');
          const out = [];
          if (document.documentElement.scrollWidth > innerWidth) out.push('page wider than the window');
          if (s.right > e.left - 4) out.push(h.dataset.context + ': start bar meets the end bar');
          // The start bar shrinks and the lockup does not, so a lockup too long spills past the bar's padding.
          const pad = parseFloat(getComputedStyle(h.querySelector('.mp-shell-start')).paddingRight);
          const over = l.getBoundingClientRect().right - (s.right - pad);
          if (over > 0.5) out.push(h.dataset.context + ': lockup runs ' + Math.round(over) + ' px past its bar');
          return out;
        })`);
        for (const f of fit) problems.push(`${v.key} ${scheme} ${width}: ${f}`);
        for (const c of CONTEXTS) await shoot(`${v.key}-${c.key}-${scheme}-${width}.webp`, await clip(`.mp-shell-header[data-context="${c.key}"]`, { x: width === 390 ? 20 : 16, y: 10 }));
        if (width === 1280) for (const c of CONTEXTS) await shoot(`${v.key}-${c.key}-${scheme}-solo.webp`, await clip(`.solo[data-context="${c.key}"]`, { x: 0, y: 0 }), 2);
      }
    }
    // What the rules come to, measured in the 1280 light Studio header.
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
    await Bun.sleep(100);
    metrics.push(`${v.key}: ` + (await tab.evaluate<string>(`(() => {
      const h = document.querySelector('.mp-shell-header[data-context="studio"]');
      const bar = h.querySelector('.mp-shell-start').getBoundingClientRect();
      const m = h.querySelector('.mp-mark').getBoundingClientRect();
      const word = h.querySelector('.mp-wordmark');
      const label = h.querySelector('.mp-surface');
      const arch = { left: m.left + 0.175 * m.width, right: m.left + 0.825 * m.width, top: m.top + 0.075 * m.height, foot: m.top + 0.905 * m.height };
      const probe = document.createElement('span');
      probe.style.cssText = 'display:inline-block;width:0;height:0';
      word.insertBefore(probe, word.firstChild);
      const baseline = probe.getBoundingClientRect().bottom;
      probe.remove();
      const cs = getComputedStyle(word);
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      const cap = ctx.measureText('H').actualBoundingBoxAscent;
      const first = word.firstChild.nodeType === 3 ? word.firstChild : word.childNodes[1];
      const r = document.createRange(); r.setStart(first, 0); r.setEnd(first, 1);
      const m0 = ctx.measureText('m');
      const ink = r.getBoundingClientRect().left - m0.actualBoundingBoxLeft;
      const tldR = word.querySelector('.mp-wordmark-tld').getBoundingClientRect();
      const lr = label && getComputedStyle(label).display !== 'none' ? label.getBoundingClientRect() : null;
      const f = (n) => (Math.round(n * 10) / 10) + '';
      return 'bar edge to drawn arch ' + f(arch.left - bar.left) + ' px; arch to first letter ' + f(ink - arch.right) + ' px; '
        + (lr ? '“.page” to label ' + f(lr.left - tldR.right) + ' px (box); ' : 'no label; ')
        + 'arch foot ' + f(arch.foot - baseline) + ' px from the baseline; arch crown ' + f(baseline - arch.top) + ' px over it, cap height ' + f(cap) + ' px; '
        + 'room above the arch ' + f(arch.top - bar.top) + ' px, below ' + f(bar.bottom - arch.foot) + ' px; lockup ' + f(h.querySelector('.mp-lockup').getBoundingClientRect().width) + ' px wide';
    })()`)));
    console.log('shot', v.key);
  }
  for (const p of tab.problems) problems.push(p);
} finally {
  tab.close();
  rmSync(stageDir, { recursive: true, force: true });
}
await Bun.write(join(SHOTS, 'checks.txt'), [`Checks: ${problems.length ? problems.join('\n') : 'every header fits its window at 390 and 1280; no console error.'}`, '', 'Measured (1280, light, Studio header):', ...metrics].join('\n') + '\n');

// ---------- the page ----------
const metricFor = (key: Key) => metrics.find((m) => m.startsWith(key + ': '))!.slice(key.length + 2);
const pic = (file: string, alt: string, attrs: string, width?: number) => `<img src="shots/${file}" alt="${esc(alt)}" ${attrs}${width ? ` style="width:${width}px"` : ''}>`;
const size = async (file: string) => {
  const p = Bun.spawn(['magick', 'identify', '-format', '%w %h', join(SHOTS, file)], { stdout: 'pipe' });
  const [w, h] = (await new Response(p.stdout).text()).split(' ').map(Number);
  return { w: w!, h: h! };
};
const rows: string[] = [];
for (const [i, v] of VARIANTS.entries()) {
  const heads: string[] = [];
  for (const c of CONTEXTS)
    for (const scheme of SCHEMES)
      for (const width of WIDTHS) {
        const file = `${v.key}-${c.key}-${scheme}-${width}.webp`;
        heads.push(`<figure data-scheme="${scheme}" data-width="${width}">${pic(file, `${v.name}, ${c.name} header, ${scheme}, ${width}`, 'loading="lazy"', (await size(file)).w / 2)}<figcaption>${c.name}</figcaption></figure>`);
      }
  const solos: string[] = [];
  for (const c of CONTEXTS)
    for (const scheme of SCHEMES) {
      const file = `${v.key}-${c.key}-${scheme}-solo.webp`;
      solos.push(`<figure data-scheme="${scheme}">${pic(file, `${v.name}, ${c.name} lockup at 2x, ${scheme}`, 'loading="lazy"', (await size(file)).w / 2)}<figcaption>${c.name}, 2x</figcaption></figure>`);
    }
  rows.push(`<section class="variant" id="${v.key}">
<h2><span class="n">${i + 1}</span> ${esc(v.name)}</h2>
<dl><dt>Wordmark</dt><dd>${esc(v.wordmark)}</dd><dt>Label</dt><dd>${esc(v.label)}</dd><dt>Spacing</dt><dd>${esc(v.spacing)}</dd>${v.breaks ? `<dt>Breaks</dt><dd>${esc(v.breaks)}</dd>` : ''}<dt>Measured</dt><dd class="m">${esc(metricFor(v.key))}</dd></dl>
<div class="solos">${solos.join('')}</div>
<div class="heads">${heads.join('')}</div>
</section>`);
}
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lockup study</title>
<style>
:root { color-scheme: light; --bg: #f5f3f0; --ink: #2a2520; --muted: #5c564e; --panel: #ebe7e0; --line: rgb(42 37 32 / 0.16); }
body:has(#dark:checked) { color-scheme: dark; --bg: #1a1815; --ink: #f5f3f0; --muted: #b8b1a7; --panel: #12100e; --line: rgb(245 243 240 / 0.16); }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px 64px; background: var(--bg); color: var(--ink); font: 15px/1.5 system-ui, sans-serif; }
main { max-width: 1320px; margin: 0 auto; }
h1 { margin: 0 0 4px; font-size: 28px; font-weight: 600; }
h2 { margin: 0 0 8px; font-size: 17px; }
.n { display: inline-block; min-width: 1.6em; color: var(--muted); }
p { margin: 0 0 8px; max-width: 72ch; }
.controls { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; gap: 8px 24px; padding: 8px 0; background: var(--bg); }
.controls fieldset { display: flex; gap: 12px; margin: 0; padding: 0; border: 0; }
.controls legend { float: left; margin-right: 8px; color: var(--muted); }
.variant { margin: 24px 0; padding: 16px; border-radius: 12px; background: var(--panel); }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; margin: 0 0 12px; font-size: 13px; }
dt { color: var(--muted); }
dd { margin: 0; }
dd.m { color: var(--muted); }
.solos, .heads { display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: flex-end; margin-bottom: 12px; }
figure { margin: 0; max-width: 100%; }
figure img { display: block; max-width: 100%; height: auto; border-radius: 8px; outline: 1px solid var(--line); }
figcaption { font-size: 13px; color: var(--muted); }
body:has(#light:checked) figure[data-scheme='dark'],
body:has(#dark:checked) figure[data-scheme='light'],
body:has(#w390:checked) figure[data-width='1280'],
body:has(#w1280:checked) figure[data-width='390'] { display: none; }
ul { font-size: 13px; }
pre { overflow-x: auto; padding: 12px; border-radius: 12px; background: var(--panel); font-size: 12px; white-space: pre-wrap; }
</style>
</head>
<body>
<main>
<h1>Lockup study</h1>
<p>The owner, 2026-11-28, on Studio’s header: “i want to iterate on this lockup”, on the wordmark, the STUDIO label, and spacing and balance. The mark stays. ${VARIANTS.length - 1} variants after the lockup as it is, each drawn by the brand’s own code (createShellHeader, createLockup and the real mark) inside the real paper header bar, with the variant’s CSS over the brand’s. Each shows the lockup on its own at 2x, then the header on Studio, on the reader (no label) and on the docs (how a label reads there). Nothing in the product changed.</p>
<div class="controls">
<fieldset><legend>Scheme</legend><label><input type="radio" name="scheme" id="light" checked> Light</label><label><input type="radio" name="scheme" id="dark"> Dark</label></fieldset>
<fieldset><legend>Header width</legend><label><input type="radio" name="width" id="w390" checked> 390</label><label><input type="radio" name="width" id="w1280"> 1280</label></fieldset>
</div>
${rows.join('\n')}
<h2>What each option is shown by</h2>
<ul>${COVERAGE.map(([option, keys]) => `<li>${esc(option)}: ${keys.map((k) => `<a href="#${k}">${VARIANTS.findIndex((v) => v.key === k) + 1}</a>`).join(', ')}</li>`).join('')}</ul>
<h2>Checks</h2>
<pre>${esc(await Bun.file(join(SHOTS, 'checks.txt')).text())}</pre>
<p>Chromium only (headless shell over CDP), at a real 390 and 1280 window. System UI is San Francisco on this Mac; on Windows and Android it is another face, so the body-face variants will look different there. Not seen in Safari or on an iPhone.</p>
</main>
</body>
</html>
`;
await Bun.write(join(here, 'index.html'), page);

// ---------- the montages: one row per variant, the three lockups at 2x and the Studio header at 390 ----------
const FONT = '/System/Library/Fonts/Helvetica.ttc';
for (const scheme of SCHEMES) {
  const tiles = VARIANTS.flatMap((v, i) => [
    ...CONTEXTS.map((c) => ({ file: `${v.key}-${c.key}-${scheme}-solo.webp`, label: `${i + 1} ${v.name}: ${c.name}` })),
    { file: `${v.key}-studio-${scheme}-390.webp`, label: `${i + 1} ${v.name}: Studio header, 390` },
  ]);
  const args = ['montage', '-font', FONT, '-pointsize', '22', ...tiles.flatMap((t) => ['-label', t.label, join(SHOTS, t.file)]), '-tile', '4x', '-geometry', '+16+12', '-background', scheme === 'light' ? '#d8d4cd' : '#3a3632', '-fill', scheme === 'light' ? '#2a2520' : '#f5f3f0', '-depth', '8', '-colors', '256', join(MONTAGES, `lockup-${scheme}.png`)];
  const p = Bun.spawn(['magick', ...args], { stderr: 'pipe' });
  if ((await p.exited) !== 0) throw new Error(`magick failed: ${await new Response(p.stderr).text()}`);
}
console.log(problems.length ? `PROBLEMS:\n${problems.join('\n')}` : 'all headers fit', '\n' + metrics.join('\n'));
