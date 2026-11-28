/**
 * Checks and screenshots of page.html in Chromium.
 *   page     the whole page at 320, 390, 768 and 1280, light and dark: no sideways overflow, no
 *            console error, no request, Fraunces loaded, every canvas painted.
 *   grid     every layout in the real Fit and Full width states at eight window sizes, with a short, a
 *            medium and a long entry (no image, one, three), three faces and three titles, measured
 *            against the layout's declared grid (grid.ts). Prints characters per line.
 *   look     the screenshots of the same states to look at. SHOTS_LAYOUTS and SHOTS_WIDTHS narrow it.
 *   extra    three pictures at full height, the Fraunces pairings with the large title, and a short window.
 *   contact  every layout at 390 and 1600 on one sheet.
 *   drag     a dragged accent moves CSS colours at once and redraws the pictures only when it rests.
 *   picks    five awkward accents on the derived light ground, the derived dark ground and white paper.
 * Run: CDP_PORT_OFFSET=1240 CHROME_PATH=... bun factory/experiments/themes/shots.ts [page|grid|look|extra|contact|drag|picks ...]
 * SHOTS_PAGE and SHOTS_OUT override the page and the output folder. Contact sheets need ImageMagick.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from '../../../tests/e2e/cdp.ts';
import catalog from './catalog.json';
import { MEASURE, declared, judge, type Measured } from './grid.ts';

const page = 'file://' + (process.env['SHOTS_PAGE'] ?? join(import.meta.dir, 'page.html'));
const OUT = process.env['SHOTS_OUT'] ?? join(import.meta.dir, 'shots');
mkdirSync(OUT, { recursive: true });
const wanted = process.argv.slice(2);
const runs = (name: string) => wanted.length === 0 || wanted.includes(name);
const layouts = Object.keys(catalog.layouts);
const tab = await launch(9391);
let failed = false;
const check = (name: string, ok: boolean, detail: unknown = '') => { if (!ok) { failed = true; console.log('FAIL', name, detail); } };

async function open(width: number, height: number, dpr: number, scheme: 'light' | 'dark') {
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: width < 500 });
  await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await tab.send('Page.navigate', { url: page });
  await tab.until(`typeof tonesReady !== 'undefined' && tonesReady && document.fonts.status === 'loaded'`, 'the page', 20000);
}
const apply = async (js: string) => { await tab.evaluate(`${js}; render(); true`); await Bun.sleep(250); await tab.evaluate(`render(); true`); await Bun.sleep(150); };
const overflow = () => tab.evaluate<number>(`document.documentElement.scrollWidth - innerWidth`);
async function clip(selector: string, path: string, maxHeight: number, from = 0) {
  const box = await tab.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; })()`);
  const shot = await tab.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...box, y: box.y + from, height: Math.min(box.height - from, maxHeight), scale: 1 } });
  await Bun.write(path, Buffer.from(shot.data, 'base64'));
}
function montage(files: string[], out: string, resize: string) {
  const run = Bun.spawnSync(['magick', ...files, '-resize', resize, '-bordercolor', '#808080', '-border', '8', '-background', '#808080', '-gravity', 'north', '+append', out]);
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
}

/** The windows the owner may be looking through, and the sheet states each one has. Under 900 px the mixer is one column, so Fit is Full width. */
/** 844×390 is a phone on its side: the one window short enough for the 70% height limit to hold a column-width picture. */
const VIEWPORTS = [[320, 700], [390, 844], [600, 900], [768, 1024], [844, 390], [1024, 768], [1280, 800], [1600, 900], [1920, 1080]] as const;
const sheetStates = (vw: number) => (vw >= 900 ? (['fit', 'full'] as const) : (['full'] as const));
/** The sheet's width in each state: the window less the page's 16 px margins and the frame's border, and in Fit less the controls beside it. */
const sheetWidthOf = (vw: number, sheet: 'fit' | 'full') => vw - 34 - (sheet === 'fit' && vw >= 900 ? 262 : 0);
const m_narrow = (vw: number, sheet: string) => sheetWidthOf(vw, sheet as 'fit' | 'full') <= 1000;
const ENTRIES = [['short', 0], ['medium', 1], ['long', 3]] as const;
const TYPES = ['serif', 'sans', 'mono'] as const;
const HEADINGS = ['usual', 'long', 'word'] as const;
const GROUNDS = [
  ['light', `{ ...state.mix, accent: '#8C3B2E', ground: 'auto-light', rule: 'tint', title: 'standard' }`],
  ['dark', `{ ...state.mix, accent: '#D4A012', ground: 'dusk', title: 'standard' }`],
] as const;
const HEAD = 1500;
const TAIL = 700;

try {
  await tab.send('Network.enable');

  if (runs('page')) {
    const cases: [string, number, number, 'light' | 'dark', string][] = [
      ['320-light', 320, 700, 'light', ''],
      ['390-dark', 390, 844, 'dark', `state.image = 'dither'; state.mix.ground = 'auto-dark'; state.mix.layout = 'cover'`],
      ['390-light-long', 390, 844, 'light', `state.length = 'long'; state.images = 3; state.mix.layout = 'chapbook'`],
      ['768-light', 768, 1024, 'light', `state.image = 'duotone'; state.mix = { ...PRESETS[7].look }`],
      ['768-dark-other', 768, 1024, 'dark', `state.view = 'other'; state.mix.layout = 'margin'`],
      ['1280-light', 1280, 900, 'light', `state.mix.layout = 'broadsheet'; state.sheet = 'full'`],
      ['1280-dark', 1280, 900, 'dark', `state.mix = { ...PRESETS[2].look }; state.images = 3`],
      ['1280-light-print', 1280, 900, 'light', `state.view = 'print'; state.mix.layout = 'margin'`],
      ['1280-light-today', 1280, 900, 'light', `state.view = 'other'; state.adjust = false; document.getElementById('adjust').checked = false`],
    ];
    for (const [name, w, h, scheme, setup] of cases) {
      await open(w, h, w < 500 ? 2 : 1, scheme);
      await apply(setup || 'void 0');
      check(`${name} overflow`, (await overflow()) <= 0, await overflow());
      check(`${name} Fraunces`, await tab.evaluate<boolean>(`document.fonts.check("400 20px 'Fraunces Variable'") && [...document.fonts].some((f) => f.family.includes('Fraunces') && f.status === 'loaded')`));
      check(`${name} canvases painted`, await tab.evaluate<boolean>(`[...document.querySelectorAll('.pub canvas')].every((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let lo = 765, hi = 0; for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2]; lo = Math.min(lo, v); hi = Math.max(hi, v); } return c.width > 60 && hi - lo > 60; })`));
      check(`${name} requests`, (await tab.evaluate<number>(`performance.getEntriesByType('resource').filter((e) => !e.name.startsWith('data:')).length`)) === 0);
      // No sheet may be wider than its frame, in the mixer or in a card.
      check(`${name} sheets fit`, await tab.evaluate<boolean>(`[...document.querySelectorAll('.pub')].every((p) => p.scrollWidth <= p.clientWidth)`), await tab.evaluate(`[...document.querySelectorAll('.pub')].filter((p) => p.scrollWidth > p.clientWidth).map((p) => p.dataset.layout + ' ' + p.scrollWidth + '>' + p.clientWidth)`));
      await tab.screenshot(join(OUT, `page-${name}-top.png`));
      if (w < 700) {
        // The card rows scroll sideways on a phone: capture the layouts row at three positions.
        for (const index of [3, 6, 8]) {
          await tab.evaluate(`document.getElementById('layouts').scrollIntoView({ block: 'start' }); document.querySelectorAll('#layouts .card')[${index}].scrollIntoView({ inline: 'start', block: 'nearest' }); render(); true`);
          await Bun.sleep(400);
          await tab.screenshot(join(OUT, `page-${name}-layouts-${index}.png`));
        }
        check(`${name} rows scroll inside the page`, (await overflow()) <= 0);
      } else {
        await clip('#layouts', join(OUT, `page-${name}-layouts.png`), 3000);
        await clip('#presets', join(OUT, `page-${name}-presets.png`), 3000);
      }
      console.log('page', name);
    }
  }

  if (runs('grid')) {
    // Every layout, in the real Fit and Full width states at eight window sizes, with three entries, three
    // faces and three titles, measured against its declared grid. Nothing is drawn: the pictures' boxes are CSS.
    let sheets = 0;
    const cpl = new Map<string, number[]>();
    for (const [vw, vh] of VIEWPORTS) {
      await open(vw, vh, 1, 'light');
      await tab.evaluate(`drawCanvases = false; true`);
      for (const sheet of sheetStates(vw)) for (const layout of layouts) for (const [length, images] of ENTRIES) for (const type of TYPES) for (const heading of HEADINGS) {
        await tab.evaluate(`state.sheet = '${sheet}'; state.length = '${length}'; state.images = ${images}; state.heading = '${heading}'; state.mix.type = '${type}'; state.mix.title = 'standard'; state.mix.layout = '${layout}'; render(); true`);
        const m = await tab.evaluate<Measured>(MEASURE);
        const name = `${layout} ${vw}x${vh} ${sheet} ${length}/${images} ${type} ${heading}`;
        check(`${name} sheet width`, m.W === sheetWidthOf(vw, sheet), m.W);
        const fails = judge(layout, m, length === 'short');
        check(name, fails.length === 0, fails.join('; '));
        sheets++;
        if (m.cpl !== null && length === 'long' && heading === 'usual' && declared(layout, m.W, m.F, false).full) { const key = `${layout} ${type}`; cpl.set(key, [...(cpl.get(key) ?? []), m.cpl]); }
      }
      console.log('grid', vw);
    }
    // The large title too, where it is most likely to break: the narrowest and the widest sheet.
    for (const [vw, vh] of [VIEWPORTS[0]!, VIEWPORTS.at(-1)!]) {
      await open(vw, vh, 1, 'light');
      await tab.evaluate(`drawCanvases = false; true`);
      for (const layout of layouts) for (const type of Object.keys(catalog.types)) for (const heading of HEADINGS) for (const title of ['small', 'large']) {
        await tab.evaluate(`state.sheet = 'full'; state.length = 'medium'; state.images = 1; state.heading = '${heading}'; state.mix.type = '${type}'; state.mix.title = '${title}'; state.mix.layout = '${layout}'; render(); true`);
        const fails = judge(layout, await tab.evaluate<Measured>(MEASURE), false);
        check(`${layout} ${vw} ${type} ${heading} ${title} title`, fails.length === 0, fails.join('; '));
        sheets++;
      }
    }
    console.log(`grid: ${sheets} sheets measured`);
    console.log('\nCharacters per line where the column has its whole measure (lowest to highest over the sheet widths):\n| layout | serif | sans | mono |\n| --- | --- | --- | --- |');
    for (const layout of layouts) console.log(`| ${layout} | ${TYPES.map((t) => { const v = cpl.get(`${layout} ${t}`) ?? []; return v.length ? (Math.min(...v) === Math.max(...v) ? `${v[0]}` : `${Math.min(...v)} to ${Math.max(...v)}`) : ''; }).join(' | ')} |`);
  }

  if (runs('look')) {
    // The screenshots to look at: every layout in each real sheet state, three entries each. The face, the title
    // and the ground turn with the state, so each entry length is seen in each of them somewhere.
    const only = process.env['SHOTS_LAYOUTS']?.split(',') ?? layouts;
    const widths = process.env['SHOTS_WIDTHS']?.split(',').map(Number);
    let state = 0;
    for (const [vw, vh] of VIEWPORTS) {
      if (widths && !widths.includes(vw)) { state += sheetStates(vw).length; continue; }
      await open(vw, vh, vw < 500 ? 2 : 1, 'light');
      for (const sheet of sheetStates(vw)) {
        for (const layout of only) {
          const files: string[] = [];
          for (const [index, [length, images]] of ENTRIES.entries()) {
            const type = TYPES[(index + state) % 3]!;
            const heading = HEADINGS[(index + 2 * state) % 3]!;
            const [ground, look] = GROUNDS[(index + state) % GROUNDS.length]!;
            await apply(`state.sheet = '${sheet}'; state.length = '${length}'; state.images = ${images}; state.heading = '${heading}'; state.mix = ${look}; state.mix.type = '${type}'; state.mix.layout = '${layout}'`);
            const m = await tab.evaluate<Measured>(MEASURE);
            const fails = judge(layout, m, length === 'short');
            check(`${layout} ${vw} ${sheet} ${length} ${type} ${heading}`, fails.length === 0, fails.join('; '));
            const file = join(OUT, `look-${layout}-${vw}-${sheet}-${length}-${type}-${heading}-${ground}.png`);
            const height = await tab.evaluate<number>(`document.querySelector('#mix .pub').getBoundingClientRect().height`);
            await clip('#mix .pub', file, HEAD);
            files.push(file);
            // A long sheet's end is a second picture, so the closing line is seen.
            if (height > HEAD + 200) { const tail = file.replace('.png', '-end.png'); await clip('#mix .pub', tail, TAIL, height - TAIL); files.push(tail); }
          }
          if (m_narrow(vw, sheet)) montage(files, join(OUT, `row-${layout}-${vw}-${sheet}.png`), '100%');
        }
        state++;
        console.log('look', vw, sheet);
      }
    }
  }

  if (runs('extra')) {
    // What the turning matrix of look does not show: a medium entry with all three pictures at its whole height,
    // the Fraunces pairings with the large title, and a short window where the height limit holds a picture.
    for (const [vw, vh, cases] of [
      [390, 844, [['three', `state.images = 3; state.mix.type = 'serif'; state.mix.title = 'standard'`], ['display-large', `state.images = 1; state.mix.type = 'display'; state.mix.title = 'large'`]]],
      [1600, 900, [['three', `state.images = 3; state.mix.type = 'serif'; state.mix.title = 'standard'`], ['book-large', `state.images = 1; state.mix.type = 'book'; state.mix.title = 'large'`]]],
      [844, 390, [['short-window', `state.images = 3; state.mix.type = 'serif'; state.mix.title = 'standard'`]]],
    ] as const) {
      await open(vw, vh, 1, 'light');
      for (const layout of layouts) for (const [name, setup] of cases) {
        await apply(`state.sheet = 'fit'; state.length = 'medium'; state.heading = 'usual'; state.mix = { ...PRESETS[0].look, ground: 'auto-light' }; ${setup}; state.mix.layout = '${layout}'`);
        const fails = judge(layout, await tab.evaluate<Measured>(MEASURE), false);
        check(`${layout} ${vw} ${name}`, fails.length === 0, fails.join('; '));
        await clip('#mix .pub', join(OUT, `extra-${layout}-${vw}-${name}.png`), 6000);
      }
      console.log('extra', vw);
    }
  }

  if (runs('contact')) {
    // One contact sheet per window width: every layout, the medium entry with one image, in the Fit state.
    for (const [vw, vh, resize] of [[390, 844, '100%'], [1600, 900, '50%']] as const) {
      await open(vw, vh, 1, 'light');
      const files: string[] = [];
      for (const layout of layouts) {
        await apply(`state.sheet = 'fit'; state.length = 'medium'; state.images = 1; state.heading = 'usual'; state.mix = { ...PRESETS[0].look, ground: 'auto-light' }; state.mix.layout = '${layout}'`);
        const file = join(OUT, `contact-${vw}-${layout}.png`);
        await clip('#mix .pub', file, vw < 500 ? 1700 : 1500);
        files.push(file);
      }
      if (vw < 500) montage(files, join(OUT, `contact-${vw}.png`), resize);
      else { montage(files.slice(0, 5), join(OUT, `contact-${vw}-a.png`), resize); montage(files.slice(5), join(OUT, `contact-${vw}-b.png`), resize); }
      console.log('contact', vw);
    }
  }

  if (runs('drag')) {
    // A dragged colour only moves CSS colours until it rests: the pictures keep their pixels for the frame, then are redrawn.
    await open(1280, 900, 1, 'light');
    await apply(`state.mix.accent = '#8C3B2E'; state.mix.ground = 'auto-light'`);
    const pixels = `(() => { const c = document.querySelector('#mix .pub canvas'); return [...c.getContext('2d').getImageData(0, 0, 40, 40).data].join(); })()`;
    const accent = `document.querySelector('#mix .pub').style.getPropertyValue('--pub-accent')`;
    const [before, was] = [await tab.evaluate<string>(pixels), await tab.evaluate<string>(accent)];
    await tab.evaluate(`{ const input = document.querySelector('input[aria-label="Accent colour"]'); input.value = '#1f5fa8'; input.dispatchEvent(new Event('input', { bubbles: true })); } true`);
    await Bun.sleep(60);
    check('drag: the colour follows within a frame', (await tab.evaluate<string>(accent)) !== was, await tab.evaluate(accent));
    check('drag: the pictures are not redrawn while dragging', (await tab.evaluate<string>(pixels)) === before);
    await Bun.sleep(400);
    check('drag: the pictures are redrawn at rest', (await tab.evaluate<string>(pixels)) !== before);
    console.log('drag');
  }

  if (runs('picks')) {
    await open(1280, 900, 1, 'light');
    for (const [hex, label] of catalog.hardCases as [string, string][]) {
      const files: string[] = [];
      for (const [name, setup] of [
        ['light', `state.view = 'screen'; state.mix.ground = 'auto-light'; state.mix.layout = 'chapbook'`],
        ['dark', `state.view = 'screen'; state.mix.ground = 'auto-dark'; state.mix.layout = 'cover'`],
        ['print', `state.view = 'print'; state.mix.ground = 'auto-light'; state.mix.layout = 'broadsheet'`],
      ] as const) {
        await apply(`state.sheet = 'fit'; state.length = 'medium'; state.images = 1; state.mix.accent = '${hex}'; state.mix.rule = 'tint'; state.mix.type = 'book'; ${setup}`);
        // Whatever is picked, links and small accent text reach 4.5 to 1 and marks reach 3 to 1 on the ground shown.
        const [text, mark, onFill] = await tab.evaluate<number[]>(`(() => { const r = resolve(state.mix); return [ratio(r.shades.text, r.colours.bg), ratio(r.shades.mark, r.colours.bg), ratio(r.shades.onFill, r.shades.fill)]; })()`);
        check(`${label} ${name}`, text! >= 4.5 && mark! >= 3 && onFill! >= 4.5, [text, mark, onFill]);
        const file = join(OUT, `pick-${hex.slice(1)}-${name}.png`);
        await clip('#mix > .card', file, 1900);
        files.push(file);
      }
      montage(files, join(OUT, `contact-pick-${hex.slice(1)}.png`), '60%');
      await clip('#shades', join(OUT, `shades-${hex.slice(1)}.png`), 1200);
      console.log('picks', label);
    }
  }

  check('console', tab.problems.length === 0, tab.problems);
} finally {
  tab.close();
}
if (failed) process.exit(1);
console.log('ok');
