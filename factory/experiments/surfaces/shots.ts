/**
 * Screenshots for the surface study, from the real pages of a local build (`wrangler dev`), driven over
 * CDP in Chromium with its virtual authenticator (test-only). One journey reaches each screen; there,
 * the overlay (overlay.ts) is switched between the product as it is ("now") and the three directions,
 * in both schemes, at 390 and 1280, so every column shows the same page in the same state. Then:
 *   - the hovered Publish in the writing page's end bar, cropped at 2x (the production case);
 *   - one states strip per column: a primary, a secondary, a bar with its controls and a field at rest,
 *     hover, press, focus and disabled, light, dark and forced colors;
 *   - the doubled-edge check: nothing a bar holds may draw a shadow or a visible border, at rest,
 *     hovered or pressed.
 * Run (a build served by `wrangler dev` on BASE_PORT):
 *   BASE_PORT=8947 CDP_PORT_OFFSET=… CHROME_PATH=… bun factory/experiments/surfaces/shots.ts
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, type Tab } from '../../../tests/e2e/cdp';
import * as S from '../../../tests/e2e/studio';
import { openLink } from '../../../tests/e2e/reader';
import { COLUMNS, overlayCss, type Column } from './overlay';

const OUT = join(import.meta.dir, 'shots');
mkdirSync(OUT, { recursive: true });
const WIDTHS = [390, 1280] as const;
const HEIGHT: Record<number, number> = { 390: 844, 1280: 900 };
const SCHEMES = ['light', 'dark'] as const;
const css = await overlayCss();
const stripCss = await Bun.file(join(import.meta.dir, 'strip.css')).text();
const problems: string[] = [];
const report: string[] = [];

/** Adopts the overlay (a constructed sheet: the page's CSP allows it, and it comes last in the cascade). */
const ADOPT = (text: string, id: string) => `(() => {
  if (window['${id}']) return;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(${JSON.stringify(text)});
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  window['${id}'] = sheet;
})()`;

async function column(tab: Tab, key: Column) {
  await tab.evaluate(ADOPT(css, '__surfaces'));
  await tab.evaluate(key === 'now' ? `document.documentElement.removeAttribute('data-surface')` : `document.documentElement.setAttribute('data-surface', '${key}')`);
}

const capture = async (tab: Tab, path: string, clip: { x: number; y: number; width: number; height: number }, scale = 1) => {
  const { data } = await tab.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale } });
  await Bun.write(path, Buffer.from(data, 'base64'));
};

async function shoot(tab: Tab, name: string, before?: () => Promise<void>) {
  for (const scheme of SCHEMES) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const width of WIDTHS) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT[width], deviceScaleFactor: 2, mobile: width < 600 });
      await Bun.sleep(400);
      await before?.();
      for (const key of COLUMNS) {
        await column(tab, key);
        await Bun.sleep(250);
        const wide = await tab.evaluate<number>('document.documentElement.scrollWidth - innerWidth');
        if (wide > 0) problems.push(`${name} ${key} ${scheme} ${width}: ${wide}px wider than the window`);
        // A clip is in page coordinates, so a scrolled page is clipped at its scroll offset: the window as a person sees it.
        await capture(tab, join(OUT, `${name}-${key}-${scheme}-${width}.png`), { x: 0, y: await tab.evaluate<number>('scrollY'), width, height: HEIGHT[width]! });
      }
    }
  }
  await column(tab, 'now');
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
  console.log(`shot ${name}`);
}

/**
 * Every part a bar holds, and its ::before, must draw no shadow and no visible border: the bar owns the
 * one edge. Returns the offenders.
 */
const DOUBLED = `(() => {
  const visible = (cs, side) => cs['border' + side + 'Style'] !== 'none' && parseFloat(cs['border' + side + 'Width']) > 0 && !/rgba\\([^)]*, 0\\)$|transparent/.test(cs['border' + side + 'Color']);
  const out = [];
  for (const bar of document.querySelectorAll('.mp-shell-start, .mp-shell-end, .mp-shell-footer > .mp-shell-inner, .mp-segmented, .mp-pill, .mp-inline-form')) {
    if (!bar.getClientRects().length) continue;
    for (const el of bar.querySelectorAll('button, a, label, input')) {
      // A field in its bar is the bar's own slot; a disabled part's dashed edge is the one line it may draw.
      if (el.matches('.mp-inline-form > .mp-input, :disabled, [aria-disabled="true"], label:has(> input:disabled)')) continue;
      for (const pseudo of [null, '::before']) {
        const cs = getComputedStyle(el, pseudo);
        const edge = ['Top', 'Right', 'Bottom', 'Left'].some((s) => visible(cs, s));
        const drawn = cs.boxShadow !== 'none' && cs.boxShadow.split(/,(?![^(]*\\))/).some((one) => !/rgba\\([^)]*, 0\\)|transparent/.test(one) && /[1-9]/.test(one.replace(/rgba?\\([^)]*\\)/, '')));
        if (drawn || edge) out.push((el.getAttribute('aria-label') || el.textContent.trim() || el.className).slice(0, 24) + (pseudo ?? '') + (edge ? ' border' : ' shadow'));
      }
    }
  }
  return [...new Set(out)];
})()`;

/** Every kind of bar: the header's two, the footer's, a segmented view, the tool pill, a field's bar. */
const BAR_PARTS = ':is(.mp-shell-start, .mp-shell-end, .mp-shell-footer > .mp-shell-inner, .mp-segmented, .mp-pill, .mp-inline-form) :is(button, a, label)';

async function doubledCheck(tab: Tab, where: string) {
  await tab.send('DOM.enable');
  await tab.send('CSS.enable');
  const { root } = await tab.send('DOM.getDocument', { depth: -1 });
  const { nodeIds } = await tab.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: BAR_PARTS });
  for (const key of COLUMNS) {
    await column(tab, key);
    const found: string[] = [];
    for (const state of ['rest', 'hover', 'pressed'] as const) {
      if (state === 'hover') for (const nodeId of nodeIds) await tab.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
      if (state === 'pressed') await tab.evaluate(`document.querySelectorAll(${JSON.stringify(BAR_PARTS)}).forEach((e) => e.setAttribute('data-pressed', ''))`);
      await Bun.sleep(250);
      for (const offender of await tab.evaluate<string[]>(DOUBLED)) found.push(`${state}: ${offender}`);
      for (const nodeId of nodeIds) await tab.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
      await tab.evaluate(`document.querySelectorAll('[data-pressed]').forEach((e) => e.removeAttribute('data-pressed'))`);
    }
    report.push(`doubled-edge check, ${where}, ${key}: ${found.length ? `${found.length} parts in a bar draw an edge (${found.slice(0, 6).join('; ')})` : 'none'}`);
  }
  await column(tab, 'now');
}

/** The production case: the mouse on Publish in the writing page's end bar, at 2x, light and dark. */
async function publishHover(tab: Tab) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
  await Bun.sleep(300);
  for (const scheme of SCHEMES) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const key of COLUMNS) {
      await column(tab, key);
      const r = await tab.evaluate<{ x: number; y: number; width: number; height: number; px: number; py: number }>(`(() => { const bar = document.querySelector('.mp-shell-header[data-bare] .mp-shell-end').getBoundingClientRect(); const p = document.querySelector('.mp-shell-end .mp-corner-primary').getBoundingClientRect(); return { x: bar.x - 16, y: bar.y + scrollY - 12, width: bar.width + 32, height: bar.height + 24, px: p.x + p.width / 2, py: p.y + p.height / 2 }; })()`);
      for (const state of ['rest', 'hover'] as const) {
        await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: state === 'hover' ? r.px : 640, y: state === 'hover' ? r.py : 500 });
        await Bun.sleep(350);
        await capture(tab, join(OUT, `publish-${state}-${key}-${scheme}.png`), r, 1);
      }
    }
  }
  await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 500 });
  await column(tab, 'now');
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
}

/**
 * The states strip, built on Studio home (which loads kit.css, shell.css and studio.css) from the kit's
 * own classes, so it draws from the same built CSS as every screen. Each state is forced on its own copy: hover and focus with
 * CSS.forcePseudoState, press with data-pressed (what showPress sets), disabled with the attribute.
 */
const STATES = ['rest', 'hover', 'press', 'focus', 'disabled'] as const;
const STRIP_MARKUP = `(() => {
  const states = ${JSON.stringify(STATES)};
  const cell = (state, html) => '<div class="sx-cell" data-state="' + state + '">' + html + '</div>';
  const disabled = (state) => (state === 'disabled' ? ' disabled' : '');
  const rows = [
    ['Primary', (s) => '<button class="mp-button mp-button-primary sx-target"' + disabled(s) + '>Publish</button>'],
    ['Secondary', (s) => '<button class="mp-button sx-target"' + disabled(s) + '>Cancel</button>'],
    ['Bar', (s) => '<header class="mp-shell-header sx-bar"><div class="mp-shell-inner"><div class="mp-shell-end"><button class="mp-corner-control sx-target"' + disabled(s) + '>Writing</button><button class="mp-corner-control mp-corner-primary sx-target"' + disabled(s) + '>Publish</button></div></div></header>'],
    ['Field', (s) => '<input class="mp-input sx-target" value="Field Notes" aria-label="Name"' + disabled(s) + '>'],
    ["Field's bar", (s) => '<div class="mp-inline-form sx-form"><input class="mp-input" value="example.com" aria-label="Link"' + disabled(s) + '><button class="mp-button sx-target"' + disabled(s) + '>Add</button><button class="mp-button mp-button-primary sx-target"' + disabled(s) + '>Open</button></div>'],
    ['Segmented', (s) => '<div class="mp-segmented" role="radiogroup" aria-label="View"><label class="sx-target"><input type="radio" name="v-' + s + '"' + disabled(s) + '>Sheet</label><label><input type="radio" name="v-' + s + '" checked' + disabled(s) + '>Pages</label><label class="sx-target"><input type="radio" name="v-' + s + '"' + disabled(s) + '>Plot</label></div>'],
  ];
  const strip = document.createElement('section');
  strip.id = 'sx-strip';
  strip.className = 'mp-app';
  strip.innerHTML = '<div class="sx-head"><span></span>' + states.map((s) => '<span>' + s + '</span>').join('') + '</div>' + rows.map(([label, draw]) => '<div class="sx-row"><span class="sx-label">' + label + '</span>' + states.map((s) => cell(s, draw(s))).join('') + '</div>').join('');
  document.body.prepend(strip);
  document.documentElement.classList.add('sx-strip-on');
})()`;

async function strips(tab: Tab) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 2, mobile: false });
  await tab.send('Page.reload');
  await tab.until(`document.readyState === 'complete' && document.fonts.status === 'loaded' && document.querySelector('[data-part="home"]')?.getAttribute('aria-busy') === 'false'`, 'Studio home');
  await tab.evaluate(ADOPT(stripCss, '__strip'));
  await tab.evaluate(STRIP_MARKUP);
  await doubledCheck(tab, 'the states strip (every kind of bar)');
  await tab.send('DOM.enable');
  await tab.send('CSS.enable');
  const { root } = await tab.send('DOM.getDocument', { depth: -1 });
  const force = async (state: string, pseudo: string[]) => {
    const { nodeIds } = await tab.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: `#sx-strip .sx-cell[data-state="${state}"] .sx-target` });
    for (const nodeId of nodeIds) await tab.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: pseudo });
  };
  await force('hover', ['hover']);
  await force('focus', ['focus', 'focus-visible']);
  await tab.evaluate(`document.querySelectorAll('#sx-strip [data-state="press"] .sx-target').forEach((e) => e.setAttribute('data-pressed', ''))`);
  // Where each part at rest lies in the strip's picture (CSS px from the strip's corner), for contrast.ts.
  const rects = await tab.evaluate<Record<string, { x: number; y: number; width: number; height: number }>>(`(() => {
    const o = document.getElementById('sx-strip').getBoundingClientRect();
    const out = {};
    document.querySelectorAll('#sx-strip .sx-row').forEach((row) => {
      const t = row.querySelector('[data-state="rest"] .sx-target');
      const bar = t.closest('.mp-shell-end');
      const r = (bar ?? t).getBoundingClientRect();
      out[row.querySelector('.sx-label').textContent] = { x: r.x - o.x, y: r.y - o.y, width: r.width, height: r.height };
    });
    return out;
  })()`);
  await Bun.write(join(OUT, 'strip-rects.json'), JSON.stringify(rects, null, 1));
  for (const mode of ['light', 'dark', 'forced'] as const) {
    await tab.send('Emulation.setEmulatedMedia', { features: mode === 'forced' ? [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'forced-colors', value: 'active' }] : [{ name: 'prefers-color-scheme', value: mode }, { name: 'forced-colors', value: 'none' }] });
    for (const key of COLUMNS) {
      await column(tab, key);
      await Bun.sleep(300);
      const r = await tab.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.getElementById('sx-strip').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
      await capture(tab, join(OUT, `states-${key}-${mode}.png`), r, 1);
    }
  }
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
  await column(tab, 'now');
  console.log('shot states');
}

const tab = await launch(9000);
try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
  await tab.send('Page.navigate', { url: S.READER + '/' });
  await tab.until(`document.readyState === 'complete' && document.fonts.status === 'loaded'`, 'reader home');
  await shoot(tab, 'reader-home');

  await S.withPasskey(tab);
  await S.openGate(tab);
  await shoot(tab, 'gate');
  await S.enter(tab);
  // Long enough that the writing runs under the tool pill, and scrolled so it passes under the header's bars: what floats is seen over text.
  const LINE = 'The last boat left at six. We watched it go from the wall, and then the harbour was ours: the gulls, the ropes, the one lamp at the end of the pier. ';
  await S.writeDraft(tab, { title: 'Last boat', body: LINE.repeat(24).trim() });
  const settle = async () => {
    await tab.evaluate(`document.activeElement?.blur()`);
    // The bars step back while typing and come back once the pointer travels (corner.ts).
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 200, y: 600 });
    await tab.until(`!document.querySelector('[data-receded]')`, 'the bars to come back');
    await tab.evaluate(`scrollTo(0, 0); (document.scrollingElement.scrollHeight > innerHeight + 200) && scrollTo(0, 120)`);
  };
  await settle();
  await shoot(tab, 'writing', settle);
  await doubledCheck(tab, 'writing page');
  await publishHover(tab);

  await S.openLook(tab);
  await shoot(tab, 'settings');
  await tab.press('Escape');
  await tab.until(`!${S.q('dialog[aria-labelledby="mp-settings-title"]')}?.open`, 'the settings sheet to close');

  const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
  await S.pressPublish(tab);
  const sign = S.byText(PUBLISH, 'Sign and publish');
  const readFirst = S.byText(PUBLISH, 'Check passkey');
  await tab.until(`(${sign} && !${sign}.disabled) || (${readFirst} && !${readFirst}.disabled)`, 'the publish sheet', 20_000);
  if (await tab.evaluate<boolean>(`!!${readFirst}`)) {
    await S.pointerClick(tab, readFirst);
    await tab.until(`${sign} && !${sign}.disabled`, '"Sign and publish"', 20_000);
  }
  await tab.evaluate(`document.activeElement?.blur()`);
  await shoot(tab, 'publish');
  await S.pointerClick(tab, sign);
  await tab.until(`${S.q(`${PUBLISH} [data-part="copy-status"]`)} || ${S.q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  const link = await tab.evaluate<string>(`${S.byText(PUBLISH, 'Copy link')}?.dataset.link ?? ''`);
  if (!link) throw new Error('no link after publishing');
  await S.closePublish(tab);

  // The menu is placed when it opens, so it is opened again at each width; it keeps the focus it opened with.
  const openMenu = async () => {
    if (await tab.evaluate<boolean>(`!!${S.q('#mp-account-menu')}?.matches(':popover-open')`)) {
      await tab.press('Escape');
      await tab.until(`!${S.q('#mp-account-menu')}?.matches(':popover-open')`, 'the account menu to close');
    }
    await S.pointerClick(tab, S.q('[data-part="account"]'));
    await tab.until(`${S.q('#mp-account-menu')}?.matches(':popover-open')`, 'the account menu');
    await Bun.sleep(400);
    const r = await tab.evaluate<string>(`JSON.stringify(${S.q('#mp-account-menu')}.getBoundingClientRect())`);
    if (!/"width":[1-9]/.test(r)) problems.push(`the account menu has no box: ${r}`);
  };
  await shoot(tab, 'studio-home-menu', openMenu);
  await tab.press('Escape');
  await doubledCheck(tab, 'Studio home');
  await strips(tab);

  await openLink(tab, link);
  await Bun.sleep(400);
  await shoot(tab, 'read-issue');
  for (const p of tab.problems) problems.push(`console: ${p}`);
} finally {
  tab.close();
}
console.log(report.join('\n'));
console.log(problems.length ? `PROBLEMS\n${problems.join('\n')}` : 'no overflow, no console problem');
await Bun.write(join(OUT, 'report.txt'), `${report.join('\n')}\n${problems.length ? `PROBLEMS\n${problems.join('\n')}` : 'no overflow, no console problem'}\n`);
