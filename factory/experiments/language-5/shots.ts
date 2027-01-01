/**
 * Screenshots for the language 5 study, from the real pages of a local build (`wrangler dev`), driven
 * over CDP in Chromium with its virtual authenticator (test-only). One journey reaches each screen;
 * there the overlay (overlay.ts) is switched between the product as it is ("now") and each direction,
 * in both schemes, at 390 and 1280, so every column shows the same page in the same state. Then one
 * states strip per column (rest, hover, press, focus, disabled), light and dark.
 * Run (a build served by `wrangler dev` on BASE_PORT):
 *   BASE_PORT=8947 CDP_PORT_OFFSET=… CHROME_PATH=… bun factory/experiments/language-5/shots.ts
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, type Tab } from '../../../tests/e2e/cdp';
import * as S from '../../../tests/e2e/studio';
import { openDetails, openLink } from '../../../tests/e2e/reader';
import { COLUMNS, type Column } from './directions';
import { fontCss, overlayCss } from './overlay';

// The study shot six columns from the language 4 build. After language 5 landed, the same journey checks the build itself: L5_COLUMNS=now L5_WIDTHS=320,390,768,1280 L5_OUT=<folder>.
const OUT = process.env['L5_OUT'] ?? join(import.meta.dir, 'shots');
mkdirSync(OUT, { recursive: true });
const WIDTHS = (process.env['L5_WIDTHS'] ?? '390,1280').split(',').map(Number);
const HEIGHT: Record<number, number> = { 320: 700, 390: 844, 768: 1024, 1280: 900 };
const SHOT_COLUMNS = (process.env['L5_COLUMNS']?.split(',') as Column[] | undefined) ?? COLUMNS;
const SCHEMES = ['light', 'dark'] as const;
const css = await overlayCss();
const fonts = await fontCss();
const stripCss = await Bun.file(join(import.meta.dir, 'strip.css')).text();
const problems: string[] = [];
const only = new Set(process.argv.slice(2));
const wanted = (name: string) => only.size === 0 || only.has(name);

/** Adopts a constructed sheet, which comes last in the cascade. The faces are data: addresses, which the pages' policy refuses, so the tab runs with the policy bypassed (study only). */
const ADOPT = (text: string, id: string) => `(() => {
  if (window['${id}']) return;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(${JSON.stringify(text)});
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  window['${id}'] = sheet;
})()`;

const BUILD_ONLY = SHOT_COLUMNS.length === 1 && SHOT_COLUMNS[0] === 'now';
// The chrome is set in the system's face, and this Mac has only its own: L5_FACE="Arial, sans-serif" stands in for another system's (Arial has no 500 or 600, as Segoe UI has no 500; Verdana is the widest a system falls back to).
const FACE = process.env['L5_FACE'];

async function column(tab: Tab, key: Column) {
  // The build alone: nothing is adopted, so a face the build fails to serve shows as a fallback.
  if (BUILD_ONLY) {
    if (FACE) await tab.evaluate(ADOPT(`:root { --mp-font-body: ${FACE} !important; }`, '__l5face'));
    return void (await tab.evaluate(`document.fonts.ready.then(() => true)`));
  }
  await tab.evaluate(ADOPT(fonts, '__l5fonts'));
  await tab.evaluate(ADOPT(css, '__l5'));
  await tab.evaluate(key === 'now' ? `document.documentElement.removeAttribute('data-l5')` : `document.documentElement.setAttribute('data-l5', '${key}')`);
  await tab.evaluate(`Promise.all([document.fonts.load("500 16px 'Instrument Sans Variable'"), document.fonts.load("500 16px 'Figtree Variable'")]).then(() => document.fonts.ready).then(() => true)`);
}

const capture = async (tab: Tab, path: string, clip: { x: number; y: number; width: number; height: number }, scale = 1) => {
  const { data } = await tab.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale } });
  await Bun.write(path, Buffer.from(data, 'base64'));
};

async function shoot(tab: Tab, name: string, before?: () => Promise<void>) {
  if (!wanted(name)) return;
  for (const scheme of SCHEMES) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const width of WIDTHS) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT[width], deviceScaleFactor: 2, mobile: width < 600 });
      await Bun.sleep(400);
      for (const key of SHOT_COLUMNS) {
        await column(tab, key);
        await before?.();
        await Bun.sleep(300);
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
 * The states strip, built on Studio home (which loads kit.css, shell.css and studio.css) from the kit's
 * own classes, so it draws from the same built CSS as every screen. Each state is forced on its own
 * copy: hover and focus with CSS.forcePseudoState, press with data-pressed (what showPress sets),
 * disabled with the attribute.
 */
const STATES = ['rest', 'hover', 'press', 'focus', 'disabled'] as const;
const STRIP_MARKUP = `(() => {
  const states = ${JSON.stringify(STATES)};
  const cell = (state, html) => '<div class="sx-cell" data-state="' + state + '">' + html + '</div>';
  const disabled = (state) => (state === 'disabled' ? ' disabled' : '');
  const rows = [
    ['Primary', (s) => '<button class="mp-button mp-button-primary sx-target"' + disabled(s) + '>Sign and publish</button>'],
    ['Secondary', (s) => '<button class="mp-button sx-target"' + disabled(s) + '>Cancel</button><button class="mp-button mp-button-danger sx-target"' + disabled(s) + '>Delete</button>'],
    ['Text action', (s) => '<button class="mp-button mp-button-text sx-target"' + disabled(s) + '>New publication</button>'],
    ['Bar', (s) => '<header class="mp-shell-header sx-bar"><div class="mp-shell-inner"><div class="mp-shell-end"><button class="mp-corner-control sx-target"' + disabled(s) + '>Writing</button><button class="mp-corner-control mp-corner-primary sx-target"' + disabled(s) + '>Publish</button></div></div></header>'],
    ['Field', (s) => '<div class="mp-field"><label class="mp-label">Name</label><input class="mp-input sx-target" value="Field Notes"' + disabled(s) + '></div>'],
    ["Field's bar", (s) => '<div class="mp-inline-form sx-form"><input class="mp-input" value="example.com" aria-label="Link"' + disabled(s) + '><button class="mp-button sx-target"' + disabled(s) + '>Add</button></div>'],
    ['Segmented', (s) => '<div class="mp-segmented" role="radiogroup" aria-label="View"><label class="sx-target"><input type="radio" name="v-' + s + '"' + disabled(s) + '>Sheet</label><label><input type="radio" name="v-' + s + '" checked' + disabled(s) + '>Pages</label></div>'],
    ['Switch', (s) => '<label class="mp-switch"><span>Expires</span><input type="checkbox" role="switch" class="sx-target"' + disabled(s) + '></label><label class="mp-switch"><input type="checkbox" role="switch" checked' + disabled(s) + '></label>'],
  ];
  const strip = document.createElement('section');
  strip.id = 'sx-strip';
  strip.className = 'mp-app';
  strip.innerHTML = '<div class="sx-head"><span></span>' + states.map((s) => '<span>' + s + '</span>').join('') + '</div>' + rows.map(([label, draw]) => '<div class="sx-row"><span class="sx-label">' + label + '</span>' + states.map((s) => cell(s, draw(s))).join('') + '</div>').join('');
  document.body.prepend(strip);
  document.documentElement.classList.add('sx-strip-on');
})()`;

async function strips(tab: Tab) {
  if (!wanted('states')) return;
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 2, mobile: false });
  await tab.evaluate(ADOPT(stripCss, '__strip'));
  await tab.evaluate(STRIP_MARKUP);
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
  for (const scheme of SCHEMES) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const key of SHOT_COLUMNS) {
      await column(tab, key);
      await Bun.sleep(300);
      const r = await tab.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => { const r = document.getElementById('sx-strip').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
      await capture(tab, join(OUT, `states-${key}-${scheme}.png`), r, 1);
    }
  }
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
  await column(tab, 'now');
  await tab.evaluate(`document.getElementById('sx-strip').remove(); document.documentElement.classList.remove('sx-strip-on')`);
  console.log('shot states');
}

const tab = await launch(9000);
try {
  await tab.send('Page.setBypassCSP', { enabled: !BUILD_ONLY });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });

  await tab.send('Page.navigate', { url: S.READER + '/docs/publish' });
  await tab.until(`document.readyState === 'complete' && document.fonts.status === 'loaded'`, 'the docs');
  await shoot(tab, 'docs');

  await S.withPasskey(tab);
  await S.openGate(tab);
  await S.enter(tab);
  const LINE = 'The last boat left at six. We watched it go from the wall, and then the harbour was ours: the gulls, the ropes, the one lamp at the end of the pier. ';
  await S.writeDraft(tab, { title: 'Last boat', body: `${LINE.repeat(3).trim()}\n${LINE.repeat(4).trim()}\n${LINE.repeat(3).trim()}\n${LINE.repeat(4).trim()}` });
  const settle = async () => {
    await tab.evaluate(`document.activeElement?.blur()`);
    // The bars step back while typing and come back once the pointer travels (corner.ts).
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 200, y: 600 });
    await tab.until(`!document.querySelector('[data-receded]')`, 'the bars to come back');
    await tab.evaluate(`scrollTo(0, 0)`);
  };
  await settle();
  await shoot(tab, 'writing', settle);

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
  await tab.evaluate(`document.activeElement?.blur()`);
  await shoot(tab, 'published');
  if ((await S.closePublish(tab)) === 'writing') await S.goHome(tab);
  // A second draft, so home shows a draft beside the published issue.
  await S.newDraft(tab);
  await S.writeDraft(tab, { title: 'The pier at low tide', body: LINE.trim() });
  await S.goHome(tab);
  await tab.evaluate(`document.activeElement?.blur()`);
  await shoot(tab, 'studio-home');
  await strips(tab);
  if (wanted('account-menu')) {
    await S.pointerClick(tab, S.q('[data-part="account"]'));
    await tab.until(`${S.q('#mp-account-menu')}?.matches(':popover-open')`, 'the account menu');
    await shoot(tab, 'account-menu');
    await tab.press('Escape');
  }

  await openLink(tab, link);
  await Bun.sleep(400);
  await shoot(tab, 'read-issue');
  if (wanted('details')) {
    await openDetails(tab);
    await shoot(tab, 'details');
  }
  for (const p of tab.problems) problems.push(`console: ${p}`);
} finally {
  tab.close();
}
console.log(problems.length ? `PROBLEMS\n${problems.join('\n')}` : 'no overflow, no console problem');
await Bun.write(join(OUT, 'report.txt'), `${problems.length ? `PROBLEMS\n${problems.join('\n')}` : 'no overflow, no console problem'}\n`);
