// Looks at the kit page the way the review needs it, against a running app (dev server or built Worker).
//   bun scripts/look.ts measure    the page layout at the north star's window size (1512x803 @2x), in CSS px
//   bun scripts/look.ts shots      Chromium and Ladybird screenshots, 4 widths x light/dark x page/kit
//   bun scripts/look.ts overflow   no sideways overflow and no console errors or CSP violations, 8 widths
// BRAND_URL (default http://manifest.localhost:4391) and CHROME_PATH come from the environment.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, type Tab } from '../../../tests/e2e/cdp';

const BASE = process.env['BRAND_URL'] ?? 'http://manifest.localhost:4391';
const OUT = join(import.meta.dir, '..', 'screenshots');
const REVIEW_WIDTHS = [320, 390, 768, 1280];
const ALL_WIDTHS = [320, 360, 390, 430, 600, 768, 1024, 1280];
const THEMES = ['light', 'dark'] as const;
const VIEWS = ['page', 'kit'] as const;
const height = (width: number) => (width < 600 ? 844 : width < 1024 ? 1024 : 800);
const url = (view: (typeof VIEWS)[number], theme: string) => `${BASE}/brand?${view === 'page' ? 'view=page&' : ''}theme=${theme}`;

async function open(tab: Tab, address: string, width: number, h = height(width), scale = 1) {
  const phone = width < 600;
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height: h, deviceScaleFactor: scale, mobile: phone });
  await tab.send('Emulation.setTouchEmulationEnabled', phone ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await tab.send('Page.navigate', { url: address });
  await tab.until(`document.readyState === 'complete' && document.fonts.status === 'loaded'`, `${address} to load`);
  await Bun.sleep(300);
}

const MEASURE = `(() => {
  const box = (element) => { const b = element.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
  const q = (selector) => document.querySelector(selector);
  const px = (element, property) => getComputedStyle(element).getPropertyValue(property);
  const drawn = (element) => { const b = box(element); const spill = (b.height - parseFloat(getComputedStyle(element, '::before').height)) / 2; return { left: b.left + spill, top: b.top + spill, right: b.right - spill, bottom: b.bottom - spill, width: b.width - 2 * spill, height: b.height - 2 * spill }; };
  const title = q('.mp-page-title'), byline = q('.mp-page-byline'), first = q('.mp-prose p'), second = q('.mp-prose p + p');
  const corner = q('.mp-corner-start .mp-corner-button'), mode = q('.mp-corner-end .mp-corner-control'), pill = q('.mp-pill');
  const tools = [...document.querySelectorAll('.mp-pill .mp-tool')].map(box);
  const glyphs = document.createRange(); glyphs.selectNodeContents(title);
  const icon = q('.mp-pill .mp-tool .mp-icon');
  return {
    viewport: { width: innerWidth, height: innerHeight },
    column: { left: box(first).left, width: box(first).width },
    title: { top: box(title).top, fontSize: px(title, 'font-size'), weight: px(title, 'font-weight'), lineHeight: px(title, 'line-height'), family: px(title, 'font-family') },
    byline: { top: box(byline).top, fontSize: px(byline, 'font-size'), gapAfterTitle: box(byline).top - box(title).bottom },
    body: { top: box(first).top, fontSize: px(first, 'font-size'), lineHeight: px(first, 'line-height'), paragraphGap: box(second).top - box(first).bottom },
    corner: { drawn: drawn(corner), radius: px(corner, 'border-top-left-radius'), target: box(corner) },
    mode: { drawn: drawn(mode), fontSize: px(mode, 'font-size') },
    pill: { box: box(pill), fromBottom: innerHeight - box(pill).bottom, radius: px(pill, 'border-top-left-radius'), toolPitch: tools.length > 2 ? tools[2].left - tools[1].left : 0, icon: icon ? box(icon).width : 0, tools: tools.length },
  };
})()`;

const mode = process.argv[2] ?? 'shots';
mkdirSync(OUT, { recursive: true });
const tab = await launch(9341);
let failures = 0;
try {
  await tab.send('Page.enable');
  if (mode === 'measure') {
    await open(tab, url('page', 'light'), 1512, 803, 2);
    console.log(JSON.stringify(await tab.evaluate(MEASURE), null, 1));
    await tab.screenshot(join(OUT, 'page-1512-light-chromium.png'));
  }

  if (mode === 'interact') {
    const check = (what: string, ok: boolean) => {
      if (!ok) failures++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
    };
    const center = async (selector: string) => tab.evaluate<{ x: number; y: number }>(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    const click = async (x: number, y: number) => {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      await Bun.sleep(150);
    };
    const press = async (selector: string) => {
      const { x, y } = await center(selector);
      await click(x, y);
    };
    const active = () => tab.evaluate<string>(`document.activeElement?.textContent?.trim() ?? ''`);

    for (const theme of THEMES) {
      await open(tab, url('page', theme), 1280);
      await press('.mp-corner-end .mp-corner-control');
      check('the mode menu opens as a popover next to its control', await tab.evaluate<boolean>(`document.getElementById('page-mode').matches(':popover-open')`));
      check('focus is on the checked item', (await active()) === 'Writing');
      await tab.screenshot(join(OUT, `menu-1280-${theme}-chromium.png`));
      await tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
      check('ArrowDown moves to the next item', (await active()) === 'Preview');
      await tab.press('Escape');
      await Bun.sleep(150);
      check('Escape closes the menu and focus returns to its control', !(await tab.evaluate<boolean>(`document.getElementById('page-mode').matches(':popover-open')`)) && (await active()).startsWith('Writing'));
      await press('.mp-corner-end .mp-corner-control');
      await press('.mp-corner-end .mp-corner-control');
      check('pressing the control again closes the menu', !(await tab.evaluate<boolean>(`document.getElementById('page-mode').matches(':popover-open')`)));
      await press('.mp-pill .mp-tool');
      check('the text style menu opens above the pill, inside the window', await tab.evaluate<boolean>(`(() => { const m = document.getElementById('page-style'), t = document.querySelector('.mp-pill .mp-tool'); const b = m.getBoundingClientRect(); return m.matches(':popover-open') && b.bottom <= t.getBoundingClientRect().top && b.top >= 0; })()`));
      await click(640, 300);
      check('a click outside closes it', !(await tab.evaluate<boolean>(`document.getElementById('page-style').matches(':popover-open')`)));

      await press('[data-writing] p');
      await tab.type('More words. ');
      await Bun.sleep(400);
      const faded = await tab.evaluate<string[]>(`[...document.querySelectorAll('.mp-corner-start, .mp-corner-end, .mp-pill-dock')].map((e) => getComputedStyle(e).opacity)`);
      check(`typing steps the controls back (opacity ${faded.join(', ')})`, faded.every((value) => value === '0'));
      await tab.screenshot(join(OUT, `page-typing-1280-${theme}-chromium.png`));
      await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 500 });
      await Bun.sleep(400);
      const back = await tab.evaluate<string[]>(`[...document.querySelectorAll('.mp-corner-start, .mp-corner-end, .mp-pill-dock')].map((e) => getComputedStyle(e).opacity)`);
      check('moving the pointer brings them back', back.every((value) => value === '1'));

      for (const width of [1280, 390]) {
        await open(tab, url('kit', theme), width);
        await tab.evaluate(`document.querySelector('[data-dialog="kit-dialog"]').scrollIntoView({ block: 'center' })`);
        await press('[data-dialog="kit-dialog"]');
        check(`${width}: the dialog opens modal`, await tab.evaluate<boolean>(`document.getElementById('kit-dialog').matches(':modal')`));
        const sheet = await tab.evaluate<{ bottom: number; height: number; width: number }>(`(() => { const b = document.getElementById('kit-dialog').getBoundingClientRect(); return { bottom: b.bottom, height: innerHeight, width: b.width }; })()`);
        if (width < 600) check('on a phone it is a sheet on the bottom edge, full width', Math.abs(sheet.bottom - sheet.height) < 1 && sheet.width === width);
        else check('on a wide screen it is a centred card', sheet.bottom < sheet.height - 100 && sheet.width <= 480);
        await tab.screenshot(join(OUT, `dialog-${width}-${theme}-chromium.png`));
        await tab.press('Escape');
        await Bun.sleep(150);
        check(`${width}: Escape closes it and focus returns to its button`, !(await tab.evaluate<boolean>(`document.getElementById('kit-dialog').open`)) && (await active()) === 'Open dialog');
        await press('[data-dialog="kit-dialog"]');
        await press('#kit-dialog .mp-button-primary');
        check(`${width}: a button in the dialog's form closes it with its value`, await tab.evaluate<boolean>(`!document.getElementById('kit-dialog').open && document.getElementById('kit-dialog').returnValue === 'publish'`));
      }
      await open(tab, url('kit', theme), 1280);
      await tab.evaluate(`document.querySelector('[data-dialog="kit-preview"]').scrollIntoView({ block: 'center' })`);
      await press('[data-dialog="kit-preview"]');
      check('the full-screen takeover covers the window', await tab.evaluate<boolean>(`(() => { const b = document.getElementById('kit-preview').getBoundingClientRect(); return b.width === innerWidth && b.height === innerHeight; })()`));
      await tab.screenshot(join(OUT, `takeover-1280-${theme}-chromium.png`));
    }
    for (const problem of tab.problems) {
      failures++;
      console.log(`FAIL ${problem}`);
    }
  }

  if (mode === 'shots') {
    for (const view of VIEWS) {
      for (const theme of THEMES) {
        for (const width of REVIEW_WIDTHS) {
          const name = `${view}-${width}-${theme}`;
          await open(tab, url(view, theme), width);
          if (view === 'kit') {
            const { height: full } = await tab.evaluate<{ height: number }>(`({ height: document.documentElement.scrollHeight })`);
            const { data } = await tab.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: full, scale: 1 } });
            await Bun.write(join(OUT, `${name}-chromium.png`), Buffer.from(data, 'base64'));
          } else {
            await tab.screenshot(join(OUT, `${name}-chromium.png`));
          }
          const ladybird = Bun.spawn(
            ['ladybird', '--headless=screenshot', '--temporary-profile', `--window-width=${width}`, `--window-height=${height(width)}`, '--screenshot-delay=4', `--screenshot-path=${join(OUT, `${name}-ladybird.png`)}`, url(view, theme)],
            { stdout: 'ignore', stderr: 'ignore' },
          );
          await ladybird.exited;
          console.log(`shot ${name}`);
        }
      }
    }
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    for (const view of VIEWS) {
      for (const width of [390, 1280]) {
        await open(tab, url(view, 'light'), width);
        await tab.screenshot(join(OUT, `${view}-${width}-forced-chromium.png`));
      }
    }
    await tab.send('Emulation.setEmulatedMedia', { features: [] });
  }

  if (mode === 'overflow') {
    for (const view of VIEWS) {
      for (const width of ALL_WIDTHS) {
        await open(tab, url(view, 'light'), width);
        const { scroll, client, widest } = await tab.evaluate<{ scroll: number; client: number; widest: string }>(`(() => {
          const root = document.documentElement;
          let widest = '', edge = root.clientWidth;
          for (const element of document.querySelectorAll('body *')) {
            const right = element.getBoundingClientRect().right;
            if (right > edge + 0.5 && !element.closest('.mp-pill, .bp-window, [popover], dialog')) { edge = right; widest = element.tagName.toLowerCase() + '.' + element.className; }
          }
          return { scroll: root.scrollWidth, client: root.clientWidth, widest };
        })()`);
        if (scroll > client) {
          failures++;
          console.log(`FAIL ${view} at ${width}px is ${scroll}px wide (widest: ${widest})`);
        }
      }
      console.log(`checked ${view} at ${ALL_WIDTHS.length} widths`);
    }
    for (const problem of tab.problems) {
      failures++;
      console.log(`FAIL ${problem}`);
    }
  }
} finally {
  tab.close();
}
if (failures) process.exit(1);
