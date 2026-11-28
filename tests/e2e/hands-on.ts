// Studio used the way a person uses it, key by key, at one width: a first-time writer writes an
// article with every block the dialect has, reloads, switches modes, starts a publication with a
// cancelled passkey at each prompt and a reload in the middle, publishes, reads the link, starts a
// second draft, publishes again and opens the older edition from home; then returns as a writer
// with things stored. Along the way it checks that nothing floats over the writing, nothing draws a
// box around it, every control shows focus, and every control is a 44 px target. With SHOTS set it
// saves each screen at 320, 390, 768 and 1280, light and dark, as the Studio screenshot set.
//
// The passkey is Chromium's virtual authenticator: test-only evidence, never a real passkey ceremony.
//
//   BASE_PORT=8801 CDP_PORT_OFFSET=801 CHROME_PATH=... WIDTH=390 bun tests/e2e/hands-on.ts
//   SHOTS=apps/web/screenshots/studio also writes the screenshot set.
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './cdp';
import { editionText, editionTitle, openLink } from './reader';
import {
  READER,
  back,
  byText,
  check,
  chooseMode,
  closePublish,
  createPasskey,
  editionAction,
  editionLinkOnHome,
  goHome,
  homeEditions,
  newDraft,
  openStudio,
  pointerClick,
  pressPublish,
  publish,
  q,
  newPublication,
  enter,
  lockStudio,
  openGate,
  studioPage,
  textOf,
  waitSaved,
  withPasskey,
} from './studio';

const WIDTH = Number(process.env['WIDTH'] ?? 390);
const HEIGHT = WIDTH < 600 ? 844 : 900;
const SHOTS = process.env['SHOTS'];
const START = 'dialog[aria-labelledby="mp-start-title"]';
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const PREVIEW = 'dialog[aria-label="Preview"]';
const tab = await launch(9390 + (WIDTH < 600 ? 0 : 1));
const js = <T>(expression: string) => tab.evaluate<T>(expression);
/** Things a person would stop at, as found. */
const notes: string[] = [];

async function size(width: number, height: number, scheme: 'light' | 'dark' = 'light') {
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await tab.send('Emulation.setTouchEmulationEnabled', width < 600 ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
}

/** Saves the screen as it is at each width and scheme, then returns to the working size. */
async function shoot(name: string, reopen?: () => Promise<void>) {
  if (!SHOTS) return;
  for (const width of [320, 390, 768, 1280]) {
    for (const scheme of ['light', 'dark'] as const) {
      await size(width, width < 600 ? 844 : 900, scheme);
      await Bun.sleep(200);
      // A resize closes open menus, as it does for a person; open it again for the picture.
      if (reopen) await reopen();
      const { data } = await tab.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
      await Bun.write(join(SHOTS, `${name}-${width}-${scheme}.jpg`), Buffer.from(data, 'base64'));
    }
  }
  await size(WIDTH, HEIGHT);
  await Bun.sleep(150);
}

// ---- Typing as a keyboard does ----

const KEY = { Enter: 13, Backspace: 8 } as const;
async function key(name: keyof typeof KEY, modifiers = 0) {
  const base = { key: name, code: name, windowsVirtualKeyCode: KEY[name], modifiers };
  await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(name === 'Enter' ? { text: '\r' } : {}) });
  await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
const SHIFT = 8;
/** Types `text` one key at a time; `\n` is Enter. */
async function keys(text: string) {
  for (const ch of text) {
    if (ch === '\n') await key('Enter');
    else {
      await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
      await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
    }
  }
}

/** What the writing view shows, as structure, so two moments can be compared. */
const shape = () =>
  js<string>(`(() => {
    const e = ${q('.ProseMirror')};
    return JSON.stringify({
      title: ${q('.mp-title-field')}.value,
      h2: [...e.querySelectorAll('h2')].map((h) => h.textContent),
      li: [...e.querySelectorAll('ul > li')].map((li) => li.textContent),
      quote: [...e.querySelectorAll('blockquote')].map((b) => b.textContent),
      strong: [...e.querySelectorAll('strong')].map((s) => s.textContent),
      links: [...e.querySelectorAll('a')].map((a) => a.textContent + ' ' + a.getAttribute('href')),
      hr: e.querySelectorAll('hr').length,
      br: e.querySelectorAll('br:not(.ProseMirror-trailingBreak)').length,
      text: e.innerText.replace(/\\s+/g, ' ').trim(),
    });
  })()`);

/** Puts the caret at the end of the last block. */
const caretToEnd = () =>
  js(`(() => { const e = ${q('.ProseMirror')}; e.focus(); const r = document.createRange(); r.selectNodeContents(e.lastElementChild ?? e); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);

/** Pastes plain text, as the clipboard hands it to the page. */
const paste = (text: string) =>
  js(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(text)}); ${q('.ProseMirror')}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);

// ---- What a person sees ----

/** Visible controls under `scope` smaller than 44 by 44. */
const smallTargets = (scope: string) =>
  js<string[]>(`[...document.querySelectorAll(${JSON.stringify(`${scope} :is(button, a[href], summary, label.mp-choice, select)`)})]
    .filter((e) => e.getClientRects().length > 0 && !e.closest('.ProseMirror, [inert], [aria-hidden="true"]') && getComputedStyle(e).visibility !== 'hidden')
    .map((e) => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44 ? (e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30)) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) : null; })
    .filter(Boolean)`);

/** Controls reached by Tab under `scope` that show no focus ring (outline or box-shadow on the element or its ::before). */
async function unfocusedControls(scope: string, steps = 40): Promise<string[]> {
  const missing = new Set<string>();
  let visited = 0;
  await js(`document.activeElement?.blur()`);
  for (let i = 0; i < steps; i++) {
    await tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    const found = await js<string | null>(`(() => {
      const e = document.activeElement;
      if (!e || e === document.body || !e.closest(${JSON.stringify(scope)}) || e.matches('.ProseMirror, .mp-title-field, #mp-source')) return null;
      const ring = (s) => (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none');
      return ring(getComputedStyle(e)) || ring(getComputedStyle(e, '::before')) ? '' : (e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30) || e.tagName);
    })()`);
    if (found === null) continue;
    visited++;
    if (found) missing.add(found);
  }
  // A check that reached no control proves nothing.
  if (visited === 0) return [`Tab reached no control under ${scope}`];
  return [...missing];
}

/** Floating controls that overlap the writing column's text while it sits at the top. */
const overlaps = () =>
  js<string[]>(`(() => {
    scrollTo(0, 0);
    const text = [${q('.mp-title-field')}, ...document.querySelectorAll('.ProseMirror > *')].map((e) => e.getBoundingClientRect()).filter((r) => r.bottom > 0 && r.top < innerHeight);
    const floating = [...document.querySelectorAll('.mp-corner-start > *, .mp-corner-end > *:not(.mp-corner-note)')].filter((e) => e.getClientRects().length > 0);
    return floating.filter((f) => { const a = f.getBoundingClientRect(); return text.some((r) => a.left < r.right && a.right > r.left && a.top < r.bottom && a.bottom > r.top); }).map((f) => f.getAttribute('aria-label') || f.textContent.trim());
  })()`);

/** Any border, outline or box-shadow drawn by the writing area or its ancestors while it has focus. */
const boxes = () =>
  js<string[]>(`(() => {
    const found = [];
    for (const target of [${q('.mp-title-field')}, ${q('.ProseMirror')}]) {
      target.focus();
      for (let e = target; e && e !== document.body; e = e.parentElement) {
        const s = getComputedStyle(e);
        const drawn = ['Top', 'Right', 'Bottom', 'Left'].some((side) => s['border' + side + 'Style'] !== 'none' && parseFloat(s['border' + side + 'Width']) > 0) || (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none';
        if (drawn) found.push(e.tagName.toLowerCase() + '.' + [...e.classList].join('.'));
      }
    }
    return found;
  })()`);

async function lookAtWriting(when: string) {
  check((await overlaps()).length === 0, `${when}: nothing floats over the writing at the top of the page`);
  const drawn = await boxes();
  check(drawn.length === 0, `${when}: nothing draws a border, outline or shadow around the writing${drawn.length ? `: ${drawn.join(', ')}` : ''}`);
  const small = await smallTargets('body');
  check(small.length === 0, `${when}: every control is a 44 px target${small.length ? `: ${small.join(', ')}` : ''}`);
}

try {
  await size(WIDTH, HEIGHT);
  const { authenticatorId } = await withPasskey(tab);
  // Counts passkey prompts, and can turn the Nth prompt into a cancel.
  await tab.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => { if (!navigator.credentials) return; window.__prompts = 0; window.__cancelAt = 0;
      const wrap = (f) => (o) => { window.__prompts++; if (window.__prompts === window.__cancelAt) return Promise.reject(new DOMException('cancelled', 'NotAllowedError')); return f(o); };
      navigator.credentials.create = wrap(navigator.credentials.create.bind(navigator.credentials));
      navigator.credentials.get = wrap(navigator.credentials.get.bind(navigator.credentials)); })();`,
  });

  // ---- First visit: the passkey gate, a cancel at its one prompt, then a blank writing page ----
  check((await openGate(tab, '/')) === 'gate', 'a first visit opens on the passkey gate');
  await shoot('11-gate');
  const gateSmall = await smallTargets('[data-part="gate"]');
  check(gateSmall.length === 0, `the gate: every control is a 44 px target${gateSmall.length ? `: ${gateSmall.join(', ')}` : ''}`);
  for (const [at, which] of [[1, 'the create prompt']] as const) {
    await js(`window.__prompts = 0; window.__cancelAt = ${at}`);
    await createPasskey(tab);
    await tab.until(`${q('[data-part="gate"] [role="alert"]')}`, `the cancelled ${which}`, 20_000);
    const said = await textOf(tab, '[data-part="gate"] [role="alert"]');
    check(/cancelled|Nothing was saved/i.test(said) && (await js<boolean>(`!!${q('[data-part="gate"] [data-part="create-continue"]')} && ${q('[data-part="gate"] [data-part="publisher-name"]')}.value !== ''`)), `a cancel at ${which} says so and keeps the name and its button: ${said}`);
    if (at === 1) await shoot('12-gate-cancelled');
  }
  await js('window.__prompts = 0; window.__cancelAt = 0');
  check((await enter(tab, { publication: 'Weir Notes' })) === 'writing', 'creating a passkey, then naming the first publication, opens a first draft');
  check((await js<number>('window.__prompts')) === 1, 'after a cancel, trying again makes the passkey with one prompt');
  await tab.until(`document.activeElement === ${q('.mp-title-field')}`, 'the caret in the title', 5000).catch(() => {});
  check(await js<boolean>(`document.activeElement === ${q('.mp-title-field')}`), 'the caret starts in the title');
  await shoot('01-writing-first-visit');

  // ---- Key by key ----
  await keys('Field notes from the weir\n');
  await keys('We left before the light and walked the long way round.\n');
  await keys('The path ');
  await key('Enter', SHIFT);
  await keys('was wet, ');
  await key('Enter', SHIFT);
  await keys('and the gate was open.\n');
  await keys('## What we took\n');
  await keys('- A flask of tea\nThe small camera\nA map\n\n');
  await keys('> The chair was still there.\n\n');
  await keys('It was **cold** by then. See the map for the route.\n');
  await keys('---\n');
  await keys('After the rule, the walk home.');
  // A link pasted over a selected word.
  await js(`(() => {
    const p = [...document.querySelectorAll('.ProseMirror p')].find((e) => e.textContent.includes('See the map'));
    const node = [...p.childNodes].find((n) => n.nodeType === 3 && n.textContent.includes('the map'));
    const at = node.textContent.indexOf('map for');
    const r = document.createRange(); r.setStart(node, at); r.setEnd(node, at + 3);
    getSelection().removeAllRanges(); getSelection().addRange(r);
  })()`);
  // The editor reads a selection change a moment after it happens, as it would from a person.
  await Bun.sleep(100);
  await paste('https://example.com/route');
  await caretToEnd();
  await Bun.sleep(100);
  await key('Enter');
  await paste('### Notes\n\n1. Low water at noon\n2. Two herons\n\nThe *end*.\n');
  await waitSaved(tab);
  const typed = await shape();
  const parsed = JSON.parse(typed) as { h2: string[]; li: string[]; quote: string[]; strong: string[]; links: string[]; hr: number; br: number; text: string };
  check(parsed.h2.includes('What we took'), 'typing ## and a space makes a heading');
  check(parsed.li.join('|') === 'A flask of tea|The small camera|A map', `typing - and a space makes a list, Enter adds items, Enter twice leaves it: ${parsed.li.join('|')}`);
  check(parsed.quote.some((t) => t.includes('The chair was still there.')), 'typing > and a space makes a quote');
  check(parsed.strong.includes('cold'), 'typing **cold** makes bold');
  check(parsed.links.includes('map https://example.com/route'), `a link pasted over a selected word links the word: ${parsed.links.join(', ')}`);
  check(parsed.hr === 1, 'typing --- and Enter makes a rule');
  check(parsed.br === 2, `Shift+Enter makes line breaks (${parsed.br})`);
  check(parsed.text.includes('The path was wet, and the gate was open.') || parsed.text.includes('The path\nwas wet'), `a space typed before Shift+Enter is kept: ${parsed.text.slice(0, 160)}`);
  check(!/(^|\s)(##|\*\*|> |---|- A flask)/.test(parsed.text), 'no Markdown symbols are left in the writing view');
  check(await js<boolean>(`!!${q('.ProseMirror h3')} && ${q('.ProseMirror ol')}?.children.length === 2`), 'pasted Markdown arrives formatted');
  await lookAtWriting('writing');
  await js('scrollTo(0, 0)');
  await shoot('02-writing-article');
  if (SHOTS) {
    await size(1512, 982);
    await js('document.activeElement?.blur(); scrollTo(0, 0)');
    // The controls step back after typing and return when the pointer moves: show them.
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 500 });
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 760, y: 520 });
    await Bun.sleep(600);
    const { data } = await tab.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
    await Bun.write(join(SHOTS, '00-writing-north-star-1512-light.jpg'), Buffer.from(data, 'base64'));
    await size(WIDTH, HEIGHT);
  }

  await tab.send('Page.reload');
  await tab.until(`${q('.ProseMirror')}?.textContent.includes('After the rule')`, 'the draft after reload');
  check((await shape()) === typed, 'a reload shows exactly the same writing: nothing lost, nothing turned into raw Markdown');

  // ---- Menus and modes ----
  /** Opens a menu fresh at the current size, so it is placed for this width. */
  const openMenu = (button: string, menu: string) => async () => {
    await js(`${q(menu)}.matches(':popover-open') && ${q(menu)}.hidePopover()`);
    await Bun.sleep(100);
    await js(`${q(button)}.click()`);
    await tab.until(`${q(menu)}?.matches(':popover-open')`, menu);
    await Bun.sleep(100);
  };
  await openMenu('.mp-corner-end .mp-corner-control:not(.mp-corner-primary)', '#mp-mode-menu')();
  await shoot('03-mode-menu', openMenu('.mp-corner-end .mp-corner-control:not(.mp-corner-primary)', '#mp-mode-menu'));
  await js(`${q('#mp-mode-menu')}.hidePopover()`);
  await caretToEnd();
  await openMenu('.mp-pill [aria-label^="Text style"]', '#mp-style-menu')();
  await shoot('04-style-menu', openMenu('.mp-pill [aria-label^="Text style"]', '#mp-style-menu'));
  await js(`${q('#mp-style-menu')}.hidePopover()`);
  await openMenu('.mp-pill [aria-label="More"]', '#mp-more-menu')();
  await shoot('05-more-menu', openMenu('.mp-pill [aria-label="More"]', '#mp-more-menu'));
  await js(`${q('#mp-more-menu')}.hidePopover()`);
  const openLinkField = async () => {
    await js(`${q('#mp-link-popover')}.matches(':popover-open') && ${q('#mp-link-popover')}.hidePopover()`);
    await js(`(() => { const a = ${q('.ProseMirror a')}; const r = document.createRange(); r.selectNodeContents(a); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await Bun.sleep(100);
    await js(`${q('.mp-pill [aria-label="Link"]')}.click()`);
    await tab.until(`${q('#mp-link-popover')}?.matches(':popover-open')`, 'the link field');
    await Bun.sleep(100);
  };
  await openLinkField();
  await shoot('06-link', openLinkField);
  await js(`${q('#mp-link-popover')}.hidePopover()`);

  await chooseMode(tab, 'Markdown');
  const source = await js<string>(`${q('#mp-source')}.value`);
  check(['## What we took', '- A flask of tea', '> The chair was still there.', '**cold**', '[map](https://example.com/route)', '### Notes'].every((s) => source.includes(s)) && /\n(\*\*\*|---)\n/.test(source), 'Markdown shows the same writing as Markdown');
  check(source.includes('The path \\\nwas wet, \\\nand'), 'the space typed before each Shift+Enter is kept in the Markdown');
  await shoot('07-markdown');
  await chooseMode(tab, 'Writing');
  check((await shape()) === typed, 'Markdown and back changes nothing');
  await chooseMode(tab, 'Preview');
  await tab.until(`${q(`${PREVIEW} .mp-pub-body h2`)}`, 'Preview to draw');
  await shoot('08-preview-no-publication');
  await pointerClick(tab, byText(PREVIEW, 'Back to writing'));
  await tab.until(`!${q(PREVIEW)}`, 'back to writing');
  check((await shape()) === typed, 'Preview and back changes nothing');

  // ---- Starting another publication: a reload in the middle, then a cancel at each step ----
  await newPublication(tab, { name: 'Weir Notes Two', until: 'name' });
  await shoot('09-start-name');
  await newPublication(tab, { name: 'Weir Notes Two', until: 'look' });
  await shoot('10-start-look');
  await tab.send('Page.reload');
  await tab.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`, 'home after a reload');
  await pointerClick(tab, q('[data-part="new-publication"]'));
  await tab.until(`${q(START)}?.open`, 'New publication');
  check(await js<boolean>(`!!${q(`${START} .mp-choices`)}`), 'a reload in the middle of starting a publication resumes at the step reached');
  const small = await smallTargets(START);
  check(small.length === 0, `starting a publication: every control is a 44 px target${small.length ? `: ${small.join(', ')}` : ''}`);
  await pointerClick(tab, byText(START, 'Cancel'));
  await tab.until(`!${q(START)}?.open`, 'starting a publication to close');
  await back(tab);
  await js('window.__prompts = 0');
  await pressPublish(tab);
  await tab.until(`${q(PUBLISH)}?.open && ${q('[data-part="publish-status"]')}?.dataset.phase !== 'Preparing'`, 'the publish dialog', 30_000);
  check((await js<number>('window.__prompts')) === 0, 'opening the publish dialog asks for no passkey');
  await shoot('13-publish');
  check((await unfocusedControls(PUBLISH, 12)).length === 0, 'the publish dialog shows focus on each control');
  // After a page load the tab holds no key, so the dialog first reads the passkey ("Check passkey",
  // DESIGN 32.18); the review, with its Details, follows the read.
  const readFirst = byText(PUBLISH, 'Check passkey');
  if (await js<boolean>(`!!${readFirst}`)) {
    await tab.until(`!${readFirst}.disabled`, '"Check passkey"', 20_000);
    await pointerClick(tab, readFirst);
    await tab.until(`${byText(PUBLISH, 'Sign and publish')} && !${byText(PUBLISH, 'Sign and publish')}.disabled`, '"Sign and publish" after the read', 20_000);
  }
  await js(`${q(`${PUBLISH} details`)}.open = true`);
  await shoot('14-publish-details');
  await js(`${q(`${PUBLISH} details`)}.open = false`);

  // A cancel at the publish dialog's one prompt, then publish.
  await js('window.__prompts = 0; window.__cancelAt = 1');
  await tab.until(`${byText(PUBLISH, 'Sign and publish')} && !${byText(PUBLISH, 'Sign and publish')}.disabled`, '"Sign and publish"', 20_000);
  await pointerClick(tab, byText(PUBLISH, 'Sign and publish'));
  await tab.until(`${q(`${PUBLISH} [data-part="failure"]`)}`, 'the cancelled publish prompt', 20_000);
  check((await textOf(tab, `${PUBLISH} [data-part="failure"]`)) === 'Cancelled. Nothing was published.', 'a cancel at the publish dialog’s prompt says nothing was published');
  await shoot('15-publish-cancelled');
  await js('window.__cancelAt = 0');
  const firstLink = await publish(tab);
  await shoot('16-published');
  check((await closePublish(tab)) === 'home', 'Done goes home');
  await tab.until(`${q('[data-part="just-published"]')}`, 'the marked edition');
  check((await homeEditions(tab))[0] === 'No. 1 · Field notes from the weir', 'home shows the new edition');
  await shoot('18-home');
  check((await smallTargets('[data-part="home"], .mp-corner-end')).length === 0, `home: every control is a 44 px target: ${(await smallTargets('[data-part="home"], .mp-corner-end')).join(', ')}`);
  const unringed = await unfocusedControls('body', 20);
  check(unringed.length === 0, `home shows focus on each control${unringed.length ? `: ${unringed.join(', ')}` : ''}`);
  const editionMenu = async () => {
    await js(`document.querySelectorAll('.mp-menu:popover-open').forEach((m) => m.hidePopover())`);
    await Bun.sleep(100);
    await js(`${q('[data-part="edition-more"]')}.click()`);
    await tab.until(`!!document.querySelector('.mp-menu:popover-open')`, 'the edition menu');
    await Bun.sleep(100);
  };
  await shoot('23-edition-menu', editionMenu);
  await js(`document.querySelectorAll('.mp-menu:popover-open').forEach((m) => m.hidePopover())`);
  await pointerClick(tab, q('#mp-account-menu [data-part="passkeys"]'));
  await tab.until(`${q('dialog[data-part="passkeys"] [data-part="passkey"]')}`, 'the passkeys dialog');
  await shoot('24-passkeys');
  check((await smallTargets('dialog[data-part="passkeys"]')).length === 0, `passkeys: every control is a 44 px target: ${(await smallTargets('dialog[data-part="passkeys"]')).join(', ')}`);
  await pointerClick(tab, q('dialog[data-part="passkeys"] .mp-dialog-close'));
  if (SHOTS) {
    const directory = mkdtempSync(join(tmpdir(), 'manifest-hands-on-'));
    await tab.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await pointerClick(tab, q('#mp-account-menu [data-part="back-up"]'));
    await tab.until(`/^Saved /.test(${q('[data-part="home-note"]')}?.textContent ?? '')`, 'the backup');
    await shoot('25-backed-up');
    const filename = (await textOf(tab, '[data-part="home-note"]')).slice('Saved '.length, -1);
    for (let i = 0; i < 100 && !readdirSync(directory).includes(filename); i++) await Bun.sleep(50);
    const { root } = await tab.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-part="restore-file"]' });
    await tab.send('DOM.setFileInputFiles', { nodeId, files: [join(directory, filename)] });
    await tab.until(`${q('dialog[aria-labelledby="mp-restore-title"]')}?.open`, 'the restore dialog');
    await shoot('26-restore');
    await pointerClick(tab, byText('dialog[aria-labelledby="mp-restore-title"]', 'Cancel'));
  }

  const read = await openLink(tab, firstLink);
  check(read.status.startsWith('Signature valid') && new URL(firstLink).origin === READER, `the link verifies on the reader host: ${read.status.slice(0, 60)}`);
  const page = await editionText(tab);
  check((await editionTitle(tab)) === 'Field notes from the weir' && ['What we took', 'A flask of tea', 'The chair was still there.', 'After the rule, the walk home.', 'Two herons'].every((s) => page.includes(s)), 'the reader page shows what was written');

  // ---- A second draft and edition; the older edition from home ----
  check((await openStudio(tab, '/')) === 'home', 'returning to Studio in this session lands on home');
  await newDraft(tab);
  await keys('A second walk\nUpstream this time, to the old mill.');
  await waitSaved(tab);
  await pressPublish(tab);
  await publish(tab);
  await closePublish(tab);
  check((await homeEditions(tab)).slice(0, 2).join('|') === 'No. 2 · A second walk|No. 1 · Field notes from the weir', 'home lists both editions, newest first');
  const older = `[...document.querySelectorAll('[data-part="edition"]')].find((e) => e.textContent.includes('No. 1'))`;
  const olderLink = await editionLinkOnHome(tab, older);
  check((await openLink(tab, olderLink)).status.startsWith('Signature valid') && (await editionTitle(tab)) === 'Field notes from the weir', "an older edition's link from home opens and verifies");

  // ---- Settings and preview in the publication's look; removal dialog ----
  await openStudio(tab, '/');
  await pointerClick(tab, q('[data-part="settings"]'));
  await tab.until(`${q('dialog[aria-labelledby="mp-settings-title"]')}?.open`, 'settings');
  await shoot('19-settings');
  await tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await pointerClick(tab, q('#mp-account-menu [data-part="remove-from-browser"]'));
  await tab.until(`${q('dialog[aria-labelledby="mp-remove-title"]')}?.open`, 'the removal dialog');
  await shoot('21-remove');
  await pointerClick(tab, byText('dialog[aria-labelledby="mp-remove-title"]', 'Cancel'));
  await editionAction(tab, 'Write a new issue from this');
  await tab.until(`${q('.ProseMirror')}`, 'a published draft');
  await chooseMode(tab, 'Preview');
  await tab.until(`${q(`${PREVIEW} .mp-pub-name`)}`, 'Preview in the look');
  await shoot('20-preview-publication');
  await pointerClick(tab, byText(PREVIEW, 'Back to writing'));
  await tab.until(`!${q(PREVIEW)}`, 'back to writing');
  check((await back(tab)) === 'home', 'Back returns home from a draft');

  // ---- Lock, then unlock ----
  await lockStudio(tab);
  await shoot('22-gate-locked');
  await js('window.__prompts = 0');
  check((await enter(tab)) === 'home' && (await js<number>('window.__prompts')) === 1, 'Lock shows the locked gate, and one prompt unlocks onto home');

  // ---- Blocked: raw HTML ----
  await newDraft(tab);
  await keys('Blocked\n');
  await chooseMode(tab, 'Markdown');
  await js(`(() => { const s = ${q('#mp-source')}; s.focus(); s.setSelectionRange(s.value.length, s.value.length); })()`);
  await tab.type('<div>raw</div>');
  await waitSaved(tab);
  await pressPublish(tab);
  check(!!(await textOf(tab, '[data-part="blockers"]')), 'raw HTML blocks publishing and says why');
  await shoot('17-publish-blocked');
  await pointerClick(tab, byText(PUBLISH, 'Back to writing'));
  await tab.until(`!${q(PUBLISH)}.open`, 'back to the text');
  await goHome(tab);
  check((await studioPage(tab)) === 'home', 'home again');

  void authenticatorId;
  if (tab.problems.length > 0) throw new Error(`FAIL console errors, exceptions or CSP violations:\n${tab.problems.join('\n')}`);
  check(true, 'no console errors, uncaught exceptions or CSP violations');
} finally {
  if (notes.length) console.log(`notes:\n${notes.join('\n')}`);
  tab.close();
}
