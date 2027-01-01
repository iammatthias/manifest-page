// One content column and one button shape on every page (owner, 2026-11-23: "different widths and
// different CTAs"). At four widths and in both schemes this loads the public pages, /read with nothing
// to open, and Studio's gate, naming screen, home and locked gate. On each it measures the left edge of
// the header's lockup and of the content, which must be one edge; the left edge of the header's start
// bar, which must stand out past the column; the middle of the footer's bar, which fits its links and
// must sit in the middle of the column (owner, 2026-11-24, "3"; 2026-11-25, a bar fits what it holds:
// "lets split this and fit them (home) | (writing / publish)"); and the corner radius of every boxed button,
// which must be one radius. Whatever starts a line of content (a
// heading, a paragraph, a button, a text action) starts at that edge. The writing page is listed but
// not held to the edge: its canvas is centred (design-direction.md). A publication's own page and the
// print page's sheet are not columns of the site and are not loaded here.
//
//   CDP_PORT_OFFSET=796 CHROME_PATH=... bun tests/e2e/edges.ts [directory for screenshots]
//
// The passkey is Chromium's virtual authenticator: test-only evidence.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';
import { READER, STUDIO, enter, lockStudio, openGate, goHome, withPasskey } from './studio';

const WIDTHS = [320, 390, 768, 1280];
const SCHEMES = ['light', 'dark'] as const;
const PUBLIC = ['/', '/docs', '/docs/publish', '/about', '/privacy', '/contact', '/not-a-page', '/read', '/print'];
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });

interface Measured {
  lockup: number | null;
  /** A group's label and lines beside its panel, and where the panel's rows' text starts. */
  panelText: Array<{ what: string; left: number }>;
  panelEdge: number | null;
  /** The left edge of the header's start bar; the middles of the footer's bar and of the column it sits under. */
  bar: number | null;
  footer: number | null;
  column: number | null;
  /** Each thing that starts a line of the page's content: its left edge, and what it is. */
  leading: Array<{ what: string; left: number }>;
  /** Every boxed button in the document, dialogs and notices included. */
  boxed: Array<{ label: string; radius: string }>;
}

// A thing's edge is its words' left edge, or the left edge of the box it is drawn in (a button, a
// field, a code block, a publication's strip, a notice with its icon). It leads its line when nothing else is to its left
// on the same line. Bullets and quotations are indented on purpose, the docs' Next link ends its line, and
// an icon button has no words. A group on Studio's home is a panel at the column's edge (language 3): its
// label and its lines outside the panel start where the panel's rows' text does, and are held to that.
const MEASURE = `(() => {
  const visible = (element) => {
    const box = element.getBoundingClientRect();
    return box.width > 1 && box.height > 1 && getComputedStyle(element).visibility !== 'hidden' && !element.closest('.mp-visually-hidden, [hidden], dialog:not([open])');
  };
  const left = (selector) => { const e = [...document.querySelectorAll(selector)].find(visible); return e ? e.getBoundingClientRect().left : null; };
  const main = document.querySelector('main, [data-reader]');
  const clear = (color) => /^rgba\\(.*, 0\\)$/.test(color) || color === 'transparent';
  const drawn = (e) => { const s = getComputedStyle(e); return !clear(s.backgroundColor) || (parseFloat(s.borderLeftWidth) > 0 && !clear(s.borderLeftColor)); };
  const words = (e) => { const r = document.createRange(); r.selectNodeContents(e); const rects = [...r.getClientRects()].filter((x) => x.width > 0); return rects.length ? { left: Math.min(...rects.map((x) => x.left)), top: Math.min(...rects.map((x) => x.top)), bottom: Math.max(...rects.map((x) => x.bottom)) } : null; };
  const name = (e) => e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).trim().split(/\\s+/).join('.') : '') + ' "' + e.textContent.trim().slice(0, 20) + '"';
  const items = [];
  const panelText = [];
  if (main) for (const e of main.querySelectorAll('*')) {
    if (visible(e) && e.matches('.mp-shelf-group > :is(.mp-section-label, p)') && e.textContent.trim()) {
      const at = words(e);
      if (at) panelText.push({ what: name(e), left: at.left });
      continue;
    }
    if (e.closest('.mp-shelf-group > :is(.mp-section-label, p)')) continue;
    if (!visible(e) || e.closest('dialog, [popover], .mp-icon-button, .mp-corner-button, li li, .prose li, .mp-prose li, blockquote, td + td, th + th, .doc-pager-next')) continue;
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    // A column beside another (the docs text beside the docs tree) starts where its own column does.
    let beside = false;
    for (let up = e; up && up !== main && !beside; up = up.parentElement) {
      const own = up.getBoundingClientRect();
      for (let before = up.previousElementSibling; before && !beside; before = before.previousElementSibling) {
        const box = before.getBoundingClientRect();
        beside = visible(before) && before.textContent.trim() !== '' && box.right <= own.left + 1 && box.bottom > own.top + 2;
      }
    }
    if (beside) continue;
    let box = e.closest('summary, .mp-notice');
    for (let up = e; up && up !== main; up = up.parentElement) if (drawn(up)) box = up;
    const at = box ? box.getBoundingClientRect() : words(e);
    if (at) items.push({ what: name(box ?? e), left: at.left, top: at.top, bottom: at.bottom });
  }
  const leading = items.filter((item) => !items.some((other) => other.left < item.left - 0.5 && other.top < item.bottom - 2 && other.bottom > item.top + 2));
  // A button in a field's bar takes the bar's inner corner (README, Fields), so it is not one of these.
  const boxed = [...document.querySelectorAll('.mp-button, a.button')].filter((e) => !e.closest('.mp-inline-form') && visible(e) && drawn(e)).map((e) => ({ label: e.textContent.trim().slice(0, 24), radius: getComputedStyle(e).borderTopLeftRadius }));
  const middle = (selector) => { const e = document.querySelector(selector); if (!e || !visible(e)) return null; const r = e.getBoundingClientRect(); return r.left + r.width / 2; };
  const row = [...document.querySelectorAll('.mp-list .mp-list-title')].find(visible);
  return { panelText, panelEdge: row ? words(row)?.left ?? null : null, lockup: left('.mp-shell-header .mp-lockup'), bar: left('.mp-shell-header .mp-shell-start'), footer: middle('.mp-shell-footer > .mp-shell-inner'), column: middle('.mp-shell-footer'), leading: leading.map(({ what, left }) => ({ what, left })), boxed };
})()`;

let failures = 0;
const radii = new Set<string>();

async function measure(tab: Tab, name: string, width: number, scheme: string, held: boolean) {
  await Bun.sleep(250);
  const m = await tab.evaluate<Measured>(MEASURE);
  const round = (n: number | null) => (n === null ? 'none' : String(Math.round(n * 10) / 10));
  for (const b of m.boxed) radii.add(b.radius);
  const edge = m.lockup;
  const lefts = m.leading.map((item) => item.left);
  const bars = m.column !== null && m.footer !== null && Math.abs(m.footer - m.column) > 0.6 ? [{ what: "the footer's bar off the column's middle", left: m.footer }] : [];
  const outside = m.bar !== null && edge !== null && m.bar >= edge ? [{ what: "the header's bar", left: m.bar }] : [];
  const panel = m.panelEdge === null ? [] : m.panelText.filter((item) => Math.abs(item.left - m.panelEdge!) > 0.6).map((item) => ({ ...item, what: `${item.what} (off its panel's text)` }));
  const off = edge === null ? [] : [...bars, ...outside, ...panel, ...m.leading.filter((item) => Math.abs(item.left - edge) > 0.6)];
  const bad = held && (edge === null || m.leading.length === 0 || off.length > 0);
  if (bad) failures++;
  const content = lefts.length ? `${round(Math.min(...lefts))}${Math.max(...lefts) - Math.min(...lefts) > 0.6 ? ' to ' + round(Math.max(...lefts)) : ''}` : 'none';
  const buttons = [...new Set(m.boxed.map((b) => b.radius))].join('/');
  console.log(`${bad ? 'FAIL' : held ? 'ok  ' : 'note'} ${name} ${width} ${scheme}: lockup ${round(m.lockup)} content ${content} start bar ${round(m.bar)} footer middle ${round(m.footer)}/${round(m.column)}${buttons ? ' | button radius ' + buttons : ''}${off.length ? ' | off the edge: ' + off.slice(0, 3).map((item) => `${item.what} @${round(item.left)}`).join('; ') : ''}`);
  if (shots && (scheme === 'dark' || width === 1280 || width === 390)) await tab.screenshot(join(shots, `${name}-${width}-${scheme}.png`));
}

const tab = await launch(9348);
try {
  for (const scheme of SCHEMES) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const width of WIDTHS) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
      for (const path of PUBLIC) {
        await tab.send('Page.navigate', { url: READER + path });
        await tab.until(`document.readyState === 'complete' && document.querySelector('.mp-shell-header .mp-lockup')`, `${path} to load`);
        await measure(tab, path === '/' ? 'home' : path.slice(1).replace(/\W+/g, '-'), width, scheme, true);
      }
      await openGate(tab);
      await measure(tab, 'gate-first', width, scheme, true);
    }
  }

  // Studio past the gate, in one browser: the naming screen, the writing page, home, then locked.
  await withPasskey(tab);
  for (const scheme of SCHEMES) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    const first = scheme === SCHEMES[0];
    for (const width of WIDTHS) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
      if (first && width === WIDTHS[0]) {
        await openGate(tab);
        if ((await enter(tab, { publication: null })) === 'naming') {
          for (const w of WIDTHS) {
            await tab.send('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 1, mobile: w < 600 });
            await measure(tab, 'studio-naming', w, scheme, true);
          }
          await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
          await enter(tab);
        }
      } else if ((await openGate(tab)) === 'gate') await enter(tab);
      if (await tab.evaluate<boolean>(`!!document.querySelector('main.mp-page[data-save]')`)) {
        await measure(tab, 'studio-writing', width, scheme, false);
        await goHome(tab);
      }
      await measure(tab, 'studio-home', width, scheme, true);
    }
  }
  await lockStudio(tab);
  for (const scheme of SCHEMES) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const width of WIDTHS) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
      await openGate(tab);
      await measure(tab, 'gate-locked', width, scheme, true);
    }
  }
  const expected = (problem: string) => problem.includes('/not-a-page');
  for (const problem of tab.problems.filter((p) => !expected(p))) {
    failures++;
    console.log(`FAIL ${problem}`);
  }
} finally {
  tab.close();
}

console.log(`boxed button radii seen: ${[...radii].join(', ')}`);
if (radii.size > 1) failures++;
if (failures) {
  console.log(`FAIL ${failures} problem(s)`);
  process.exit(1);
}
console.log('ok   one left edge and one button radius on every page');
