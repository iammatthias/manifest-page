// The publication's page in headless Chromium against a built Worker.
//
// 1. Studio (through tests/e2e/studio.ts) publishes a publication with twelve editions, and a second
//    browser publishes one with a single edition.
// 2. The page is the publication's (title largest, no site header, one footer line); its text can be
//    selected, copied and found, the accessibility tree and tab order hold, controls are 44 px.
// 3. One entry: the masthead is the publication's name as plain text, and nothing on the page lists,
//    counts or searches the publication's other editions.
// 4. An older-format link built by the version 1 engine (software key, never a passkey): the reader
//    refuses it with one line and shows nothing of the entry (DESIGN 29.10).
// Sideways overflow at 320, 390, 768 and 1280. Fails on any console error, uncaught exception or CSP violation.
//
//   BASE_PORT=8804 CDP_PORT_OFFSET=804 CHROME_PATH=... bun tests/e2e/edition.ts
//   SCREENSHOTS=dir saves the page at each width, light and dark.
import { join } from 'node:path';
import { press, urlOf } from '../../packages/rss/test/fixture';
import { launch, type Tab } from './cdp';
import { openLink, useControl } from './reader';
import { appendText, check, closePublish, openStudio, publish, READER, setLook, STUDIO, typeTitle, waitSaved, withPasskey, writeDraft } from './studio';

const SHOTS = process.env['SCREENSHOTS'];
const WIDTHS = [320, 390, 768, 1280];
const LOCAL_PROFILE = { origin: STUDIO, rpId: new URL(STUDIO).hostname };
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;

async function size(tab: Tab, width: number, height = 844) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
}

/** Elements wider than the viewport, at each width. */
async function overflowAtWidths(tab: Tab, name: string): Promise<string[]> {
  const failures: string[] = [];
  for (const width of WIDTHS) {
    await size(tab, width);
    await Bun.sleep(250);
    const { wide, client, widest } = await tab.evaluate<{ wide: number; client: number; widest: string }>(`(() => {
      const root = document.documentElement;
      let widest = '';
      let edge = root.clientWidth;
      for (const element of document.querySelectorAll('body *')) {
        if (!element.getClientRects().length) continue;
        const right = element.getBoundingClientRect().right;
        if (right > edge + 0.5) { edge = right; widest = element.tagName.toLowerCase() + '.' + element.className; }
      }
      return { wide: root.scrollWidth, client: root.clientWidth, widest };
    })()`);
    if (wide > client) failures.push(`${name} at ${width}px is ${wide}px wide (widest: ${widest})`);
  }
  await size(tab, 1280, 900);
  return failures;
}

/** Visible controls under `selector` smaller than 44 by 44 CSS pixels. */
const smallTargets = (tab: Tab, selector: string) =>
  tab.evaluate<string[]>(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => e.getClientRects().length > 0).map((e) => {
    const r = e.getBoundingClientRect();
    return r.width < 44 || r.height < 44 ? (e.textContent.trim() || e.getAttribute('aria-label') || e.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) : null;
  }).filter(Boolean)`);

/** Screenshots at every width, light and dark (the dark scheme only changes the site's look and the controls). */
async function shots(tab: Tab, name: string, widths = WIDTHS) {
  if (!SHOTS) return;
  for (const scheme of ['light', 'dark']) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    for (const width of widths) {
      await size(tab, width);
      await Bun.sleep(200);
      await tab.screenshot(join(SHOTS, `${name}-${scheme}-${width}.png`));
    }
  }
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
  await size(tab, 1280, 900);
}

const LONG = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}. We walked the hedgerow and wrote down what we heard before what we saw, then turned for home along the river.`).join('\n\n');

/** Publishes `count` editions of one new publication from one browser and returns every link, oldest first. */
async function publishEditions(tab: Tab, name: string, count: number, palette?: 'paper' | 'night' | 'newsprint'): Promise<string[]> {
  await withPasskey(tab);
  await openStudio(tab, '/', { publication: name });
  if (palette) await setLook(tab, palette);
  await writeDraft(tab, { title: `${name} 1`, body: LONG });
  const links = [await publish(tab)];
  await closePublish(tab);
  for (let i = 2; i <= count; i++) {
    await openStudio(tab, '/write');
    await typeTitle(tab, `${name} ${i}`);
    await appendText(tab, `Entry ${i}.`);
    await waitSaved(tab);
    links.push(await publish(tab));
    await closePublish(tab);
  }
  return links;
}

const tab = await launch(9371);
const other = await launch(9372);
const js = <T>(expression: string) => tab.evaluate<T>(expression);
const textOf = (selector: string) => js<string>(`${q(selector)}?.textContent.replace(/\\s+/g, ' ').trim() ?? ''`);
const failures: string[] = [];

try {
  // ---- 1. Publishing in Studio ----
  await size(tab, 1280, 900);
  const links = await publishEditions(tab, 'Field notes', 12, 'night');
  check(links.length === 12 && links.every((link) => link.startsWith(`${READER}/read#v=2&p=`)), 'Studio publishes twelve editions, each a link on this build');
  const [single] = await publishEditions(other, 'Single', 1);
  if (SHOTS) await Bun.write(join(SHOTS, 'links.txt'), `${links.at(-1)}\n${single}\n`);

  // ---- 2. The publication's page ----
  check((await openLink(tab, links.at(-1)!)).status.startsWith('Signature valid'), 'the newest link verifies');
  check((await js<number>('scrollY')) === 0, 'a link opens at the top of the page');
  check((await textOf('h1.mr-title')) === 'Field notes 12', 'the edition title is the page heading');
  const sizes = await js<{ title: number; largest: number; nameplate: number }>(`(() => {
    const px = (e) => parseFloat(getComputedStyle(e).fontSize);
    const all = [...document.querySelectorAll('.mr-sheet > .mp-pub-page *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
    return { title: px(document.querySelector('.mr-title')), largest: Math.max(...all.map(px)), nameplate: px(document.querySelector('.mr-masthead .mp-pub-name')) };
  })()`);
  check(sizes.title === sizes.largest && sizes.nameplate < sizes.title / 2, `the title is the largest text and the masthead is small (${sizes.title}px, masthead ${sizes.nameplate}px)`);
  check(await js<boolean>(`getComputedStyle(document.querySelector('.mp-shell-header')).display === 'none'`), 'a publication page has no site header');
  check((await textOf('.mp-pub-footer')) === 'Published with manifest.page', 'manifest.page is one footer line');
  check(await js<boolean>(`!document.body.textContent.match(/More from|All editions|Not here|Search titles/) && !document.querySelector('.mr-masthead button, .mr-masthead a:not(.mp-pub-home), .mp-pub-name a, .mr-all, dialog.mr-index')`), 'the page lists no other editions and has no index: the masthead’s name is plain text');
  check((await textOf('.mr-masthead .mp-pub-name')) === 'Field notes', 'the masthead is the publication’s name');
  await shots(tab, 'page-top');

  // The article is ordinary document content: select, copy, find, keyboard and the accessibility tree.
  await tab.send('Browser.grantPermissions', { origin: READER, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await openLink(tab, links[0]!);
  const gesture = async <T>(expression: string) => (await tab.send('Runtime.evaluate', { expression, userGesture: true, awaitPromise: true, returnByValue: true })).result.value as T;
  const selected = await gesture<string>(`(() => { const p = document.querySelector('.mr-body p'); const r = document.createRange(); r.selectNodeContents(p); getSelection().removeAllRanges(); getSelection().addRange(r); return getSelection().toString(); })()`);
  check(selected.startsWith('Paragraph 1. We walked the hedgerow'), 'article text can be selected');
  const pasted = await gesture<string>(`(async () => { document.execCommand('copy'); return navigator.clipboard.readText(); })()`);
  check(pasted === selected, 'selected article text is copied as shown');
  check(await js<boolean>(`(() => { getSelection().removeAllRanges(); return window.find('Paragraph 12.'); })()`), 'find in page finds article text');
  check((await js<number>(`document.querySelectorAll('iframe, object, embed, frame').length`)) === 0, 'reading needs no iframe');
  await js(`document.querySelector('h1.mr-title').focus()`);
  await tab.press('Tab');
  check(await js<boolean>(`document.activeElement.matches('.mr-fingerprint')`), 'Tab from the title reaches the next control in reading order');
  const tree = (await tab.send('Accessibility.getFullAXTree')) as { nodes: { role?: { value: string }; name?: { value: string }; properties?: { name: string; value: { value: unknown } }[] }[] };
  const heading = tree.nodes.find((n) => n.role?.value === 'heading' && n.name?.value === 'Field notes 1');
  check(heading?.properties?.find((p) => p.name === 'level')?.value.value === 1, 'assistive technology sees the edition title as a level 1 heading');
  check(tree.nodes.some((n) => n.role?.value === 'StaticText' && n.name?.value.startsWith('Paragraph 40.')), 'assistive technology reads the article text');

  for (const width of [390, 1280]) {
    await size(tab, width);
    await tab.send('Emulation.setTouchEmulationEnabled', width < 600 ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    await Bun.sleep(200);
    const page = await smallTargets(tab, '.mr-actions > button, .mr-fingerprint');
    await useControl(tab, 'Display');
    await tab.until(`${q('dialog.mr-prefs')}.open`, 'Display');
    const display = await smallTargets(tab, width < 600 ? 'dialog.mr-prefs .mp-check, dialog.mr-prefs .mp-range input, dialog.mr-prefs button' : 'dialog.mr-prefs .mp-check, dialog.mr-prefs .mp-range input');
    await tab.press('Escape');
    await js(`${q('.mr-fingerprint')}.click()`);
    await tab.until(`${q('dialog.mr-details')}.open`, 'Signature details');
    await js(`${q('details.mr-technical')}.open = true`);
    const details = await smallTargets(tab, 'dialog.mr-details button');
    await tab.press('Escape');
    const small = [...page, ...display, ...details];
    check(small.length === 0, `primary reader controls are at least 44 by 44 at ${width}px, with Display and Signature details${small.length ? `: ${small.join(', ')}` : ''}`);
  }
  await tab.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await size(tab, 1280, 900);
  await shots(tab, 'page-twelve');
  failures.push(...(await overflowAtWidths(tab, 'reading')));

  // One edition: the same page.
  check((await openLink(tab, single!)).status.startsWith('Signature valid'), 'the single-edition link verifies');
  check(await js<boolean>(`!document.querySelector('.mr-all, dialog.mr-index, .mr-masthead button')`), 'one edition: no index control either');

  // ---- 4. An older-format link, signed with a software key ----
  const engine = await press(LOCAL_PROFILE);
  const zine = await engine.publication('Zine', false);
  const issue = await engine.issue(zine, 'Zine 1', 'Zine issue 1.');
  const older = await urlOf(await engine.bundle([{ publication: zine, editions: [issue] }]), READER);
  await openLink(tab, older);
  check((await js<string>(`${q('.mr-reader')}.dataset.readerState`)) === 'rejected', 'an older-format link is refused');
  check((await textOf('h1')) === 'This link uses an older format' && (await textOf('.mr-action')) === 'Ask the publisher for a new link.', 'the refusal is one line and what to do');
  check(!(await js<boolean>(`/Zine/.test(document.body.textContent) || !!document.querySelector('.mr-body, .mr-sheet')`)), 'nothing of the entry is shown');
  await shots(tab, 'older');
  failures.push(...(await overflowAtWidths(tab, 'older')));

  if (failures.length) throw new Error(`FAIL sideways overflow:\n${failures.join('\n')}`);
  check(true, 'no view is wider than its viewport at 320, 390, 768 or 1280');
  const problems = [...tab.problems, ...other.problems];
  if (problems.length > 0) throw new Error(`FAIL console errors, exceptions or CSP violations:\n${problems.join('\n')}`);
  check(true, 'no console errors, uncaught exceptions or CSP violations');
} finally {
  tab.close();
  other.close();
}
