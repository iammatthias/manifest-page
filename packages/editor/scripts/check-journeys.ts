// Writer journeys in headless Chromium against the built harness under the production CSP.
// Each check asserts what a writer or assistive technology can observe on the writing page:
// a plain page, a shelf button top left, the mode control and Publish top right, a tool pill at the bottom.
//
//   bun run build:harness && bun run preview:harness &
//   bun scripts/check-journeys.ts
import { launch, openHarness, press, simulateKeyboard, waitFor } from './cdp';

const BASE = process.env['HARNESS_URL'] ?? 'http://localhost:5198/';
const META = 4;
const SHIFT = 8;
const page = await launch(9346);
const results: Array<[string, boolean, string]> = [];

// The writing page's own parts. Preview is a dialog with its own corner controls, so the page's are told apart from them.
const SHELF = '.mp-corner-start .mp-corner-button';
const END = '.mp-corner-end:not(dialog *)';
const MODE = `${END} .mp-corner-control:not(.mp-corner-primary)`;
const PUBLISH = `${END} .mp-corner-primary`;
const NOTE = `${END} .mp-corner-note`;
const PILL = '.mp-pill-dock > .mp-pill';
const PREVIEW = 'dialog[aria-label=Preview]';
const CONVERSION = 'dialog[aria-labelledby=mp-conversion-title]';
const CONFLICT = 'dialog[aria-labelledby=mp-conflict-title]';
const LIVE = '[role=status][aria-live=polite]';

const js = <T>(expression: string) => page.evaluate<T>(expression);
const open = (query: string, width = 1280, height = 900) => openHarness(page, BASE, query, width, height);
const until = (condition: string, timeout?: number) => {
  const where = new Error().stack?.split('\n')[2]?.match(/:(\d+):\d+\)?$/)?.[1] ?? '?';
  return waitFor(page, condition, timeout).catch((error: Error) => {
    throw new Error(`${error.message} (check-journeys.ts line ${where})`);
  });
};
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const click = (selector: string) => js(`${q(selector)}.click()`);
const textOf = (selector: string) => js<string>(`${q(selector)}.textContent.trim().replace(/\\s+/g, ' ')`);
const focused = () => js<string>(`(e => e.getAttribute('aria-label') || e.id || e.innerText.trim() || e.tagName)(document.activeElement)`);
const stored = (id = 'draft-1') => js<{ markdown: string; revision: number; title: string }>(`harness.drafts.load('${id}')`);
/** The save state the page keeps as data (never on screen): Saved, Saving or Not saved. */
const status = () => js<string>(`${q('main.mp-page')}.dataset.save ?? ''`);
const live = () => js<string>(`${q(LIVE)}.textContent`);
const calls = () => js<string[]>(`[...harness.calls]`);
const isOpen = (selector: string) => js<boolean>(`!!${q(selector)}?.open`);
const buttonNamed = (scope: string, text: string) =>
  `[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(b => b.textContent.trim() === ${JSON.stringify(text)})`;
const clickButton = (scope: string, text: string) => js(`${buttonNamed(scope, text)}.click()`);

/** Opens the menu behind `button`, then chooses the item whose text starts with `item`. */
async function choose(button: string, item: string) {
  await click(button);
  const menuId = await js<string>(`${q(button)}.getAttribute('aria-controls')`);
  await until(`${q('#' + menuId)}.matches(':popover-open')`);
  await js(`[...${q('#' + menuId)}.querySelectorAll('[role^=menuitem]')].find(i => i.textContent.trim().startsWith(${JSON.stringify(item)})).click()`);
  await until(`!${q('#' + menuId)}.matches(':popover-open')`);
}
const pickMode = (name: 'Writing' | 'Preview' | 'Markdown') => choose(MODE, name);
const more = (item: string) => choose(`${PILL} [aria-label=More]`, item);
const backToWriting = async () => {
  await clickButton(PREVIEW, 'Back to writing');
  await until(`!${q(PREVIEW)}`);
};
const inPreview = () => until(`${q(PREVIEW)}?.open && ${q(PREVIEW + ' article.mp-pub')}?.getAttribute('aria-busy') === 'false'`);

/** Selects the first occurrence of `text` inside the rich editor through the DOM selection. */
const selectInEditor = (text: string) =>
  js(`(() => {
    const walker = document.createTreeWalker(document.querySelector('.ProseMirror'), NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode()); ) {
      const at = node.data.indexOf(${JSON.stringify(text)});
      if (at < 0) continue;
      document.querySelector('.ProseMirror').focus();
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + ${text.length});
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return true;
    }
    throw new Error('text not found');
  })()`);

/** ONLY=text runs the checks whose name contains text. */
async function check(name: string, body: () => Promise<string | void>) {
  if (process.env['ONLY'] && !name.includes(process.env['ONLY'])) return;
  try {
    const detail = await body();
    results.push([name, true, detail ?? '']);
  } catch (error) {
    results.push([name, false, error instanceof Error ? error.message : String(error)]);
  }
}

/** One finger tap at a point, as a phone sends it: touch pointer events, then the click. */
async function tap(x: number, y: number) {
  const point = { x: Math.round(x), y: Math.round(y) };
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await Bun.sleep(50);
}

/** Saves a screenshot under SHOTS, when the run names a folder: for looking at, never asserted on. */
async function shot(name: string) {
  const out = process.env['SHOTS'];
  if (!out) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  await Bun.write(`${out}/${name}.png`, Buffer.from(data, 'base64'));
}

function expect(actual: unknown, wanted: unknown, what: string) {
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) throw new Error(`${what}: got ${JSON.stringify(actual)}, wanted ${JSON.stringify(wanted)}`);
}

await check('Tab order follows the layout: shelf, mode, Publish, title, text, then the pill as one stop', async () => {
  await open('draft=draft-1');
  await js(`document.activeElement.blur()`);
  const order: string[] = [];
  for (let i = 0; i < 7; i++) {
    await press(page, 'Tab');
    order.push(await focused());
  }
  expect(order.slice(0, 5), ['Home', 'Mode: Writing', 'Publish', 'Title', 'Text'], 'tab order');
  if (!order[5]!.startsWith('Text style')) throw new Error(`the pill's one stop is ${order[5]}`);
  if (order[6] === 'Bold') throw new Error('the pill has more than one tab stop: Bold followed Text style');
  return order.slice(0, 6).join(' > ');
});

await check('Pill arrow keys move focus with roving tabindex', async () => {
  await open('draft=draft-1');
  await js(`${q(PILL + ' .mp-tool')}.focus()`);
  await press(page, 'ArrowRight');
  expect(await focused(), 'Bold', 'after ArrowRight');
  await press(page, 'End');
  expect(await focused(), 'More', 'after End');
  await press(page, 'ArrowRight');
  if (!(await focused()).startsWith('Text style')) throw new Error(`ArrowRight past the end did not wrap: ${await focused()}`);
  await press(page, 'ArrowLeft');
  expect(await focused(), 'More', 'ArrowLeft wraps to the end');
  await press(page, 'Home');
  if (!(await focused()).startsWith('Text style')) throw new Error('Home did not go to the first tool');
  expect(await js(`[...document.querySelectorAll('${PILL} .mp-tool')].filter(e => e.tabIndex === 0).length`), 1, 'tab stops');
});

await check('Bold shortcut formats, the tool reflects it, and Saved appears only after the save', async () => {
  await open('draft=draft-1');
  expect(await status(), 'Saved', 'status on load');
  await selectInEditor('stubborn');
  await Bun.sleep(50);
  await press(page, 'b', META);
  expect(await js(`${q('[aria-label=Bold]')}.getAttribute('aria-pressed')`), 'true', 'Bold pressed');
  const right = await status();
  if (right === 'Saved') throw new Error('the shelf said Saved right after an edit, before any save');
  await until(`${q('main.mp-page')}.dataset.save === 'Saved'`);
  const saved = await stored();
  if (!saved.markdown.includes('**stubborn**')) throw new Error('bold not saved');
  if (!(await calls()).includes('save saved')) throw new Error(`the host heard ${(await calls()).join(', ')}`);
  return `status after edit "${right}"; revision ${saved.revision}`;
});

await check('Undo and redo span Writing and Markdown edits', async () => {
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  await js(`(t => { t.focus(); t.setSelectionRange(0, 0); })(${q('#mp-source')})`);
  await page.send('Input.insertText', { text: 'Hello. ' });
  const afterTyping = await js<string>(`${q('#mp-source')}.value`);
  if (!afterTyping.startsWith('Hello. ')) throw new Error('typing failed');
  await press(page, 'z', META);
  expect(await js<boolean>(`${q('#mp-source')}.value.startsWith('Hello. ')`), false, 'source typing undone');
  await press(page, 'z', META);
  expect(await js<boolean>(`${q('#mp-source')}.value.includes('**stubborn**')`), false, 'bold from Writing undone while in Markdown');
  await press(page, 'z', META | SHIFT);
  await pickMode('Writing');
  await until(`!!${q('.ProseMirror')}`);
  expect(await js<boolean>(`[...document.querySelectorAll('.ProseMirror strong')].some(s => s.textContent === 'stubborn')`), true, 'redo restored bold in Writing');
});

await check('Undo and Redo from the pill menu work in both modes', async () => {
  await open('draft=draft-1');
  await selectInEditor('stubborn');
  await press(page, 'b', META);
  await more('Undo');
  expect(await js<boolean>(`[...document.querySelectorAll('.ProseMirror strong')].some(s => s.textContent === 'stubborn')`), false, 'Undo menu item undid bold');
  await more('Redo');
  // With the reading Worker, a redo into Writing waits for the read before it draws.
  await until(`[...document.querySelectorAll('.ProseMirror strong')].some(s => s.textContent === 'stubborn')`).catch(() => {});
  expect(await js<boolean>(`[...document.querySelectorAll('.ProseMirror strong')].some(s => s.textContent === 'stubborn')`), true, 'Redo menu item restored it');
});

await check('Opening Writing over unsupported syntax asks first and keeps the source bytes', async () => {
  await open('draft=draft-2');
  const before = await stored('draft-2');
  expect(await js(`document.activeElement === document.body`), true, 'focus is not stolen on load');
  expect(await textOf(MODE), 'Markdown', 'the draft opens in Markdown');
  await until(`!!${q(NOTE + '[data-part=conversion-note]')}`);
  expect(await textOf(NOTE), 'Writing cannot show some of this Markdown. Show', 'corner note');
  expect(await isOpen(CONVERSION), false, 'nothing asks before the writer does');
  await clickButton(NOTE, 'Show');
  await until(`${q(CONVERSION)}?.open`);
  expect(await js(`${q(CONVERSION)}.contains(document.activeElement)`), true, 'focus moves into the question');
  const finding = await textOf(CONVERSION + ' li');
  if (!/^Line \d+: .*Show/.test(finding)) throw new Error(`finding reads ${finding}`);
  // Show closes the question and selects the range in the Markdown.
  await js(`${q(CONVERSION + ' li button')}.click()`);
  await until(`!${q(CONVERSION)}`);
  await until(`(t => !!t && t.value.slice(t.selectionStart, t.selectionEnd) === '<mark>')(${q('#mp-source')})`);
  expect(await textOf(MODE), 'Markdown', 'still in Markdown after Show');
  await until(`!!${q(NOTE + '[data-part=conversion-note]')}`);
  // Stay in Markdown keeps the mode.
  await pickMode('Writing');
  await until(`${q(CONVERSION)}?.open`);
  await clickButton(CONVERSION, 'Stay in Markdown');
  await until(`!${q(CONVERSION)}`);
  expect(await textOf(MODE), 'Markdown', 'Stay in Markdown stays');
  expect(await js(`!!${q('.ProseMirror')}`), false, 'no rich editor yet');
  // Use Writing anyway converts the view, not the bytes.
  await pickMode('Writing');
  await until(`${q(CONVERSION)}?.open`);
  await clickButton(CONVERSION, 'Use Writing anyway');
  await until(`!!${q('.ProseMirror')}`);
  if (!(await js<boolean>(`${q('.ProseMirror')}.textContent.includes('| Crop | Rows |')`))) throw new Error('table text missing in Writing');
  await pickMode('Markdown');
  await pickMode('Preview');
  await inPreview();
  await Bun.sleep(400);
  const after = await stored('draft-2');
  expect(after.markdown === before.markdown && after.revision === before.revision, true, 'source bytes and revision unchanged');
});

await check('Preview lists problems with line numbers and renders without innerHTML', async () => {
  await until(`!!${q(PREVIEW + ' .mp-pub-notes .mp-notice[data-severity]')}`);
  const first = await textOf(PREVIEW + ' .mp-pub-notes .mp-notice[data-severity]');
  if (!first.includes('Line 3')) throw new Error(first);
  expect(await js(`${q(PREVIEW + ' .mp-pub-body mark')}`), null, 'raw HTML never becomes an element');
  expect(await js(`document.querySelectorAll('${PREVIEW} .mp-pub-body script, ${PREVIEW} .mp-pub-body iframe').length`), 0, 'no script or iframe');
  expect(await js(`!!${q(PREVIEW + ' .mp-pub-notes button')}`), true, 'a problem offers a way back');
  return first;
});

await check('Escape leaves Preview and returns to the same text', async () => {
  await open('draft=draft-1');
  await selectInEditor('almanac');
  await pickMode('Preview');
  await inPreview();
  await press(page, 'Escape');
  await until(`!${q(PREVIEW)}`);
  expect(await textOf(MODE), 'Writing', 'back in Writing');
  expect(await js(`!!${q('.ProseMirror')}`), true, 'the editor is still there');
});

await check('Link popover refuses unsafe addresses and applies a valid one, and focus returns to the text', async () => {
  await open('draft=draft-1');
  await selectInEditor('Beans along');
  await press(page, 'k', META);
  await until(`document.activeElement.id === 'mp-link-input'`);
  expect(await js(`${q('#mp-link-input')}.value`), '', 'the field starts empty, never with https://');
  expect(await textOf('#mp-link-popover button[type=submit]'), 'Add', 'button');
  await page.send('Input.insertText', { text: 'javascript:alert(1)' });
  await press(page, 'Enter');
  await until(`!!${q('#mp-link-error')}`);
  expect(await js(`${q('#mp-link-input')}.getAttribute('aria-invalid')`), 'true', 'field marked invalid');
  expect(await js(`document.querySelectorAll('.ProseMirror a[href^="javascript"]').length`), 0, 'no unsafe link applied');
  await js(`${q('#mp-link-input')}.select()`);
  await page.send('Input.insertText', { text: 'https://example.org/new' });
  await press(page, 'Enter');
  await until(`${q('.ProseMirror a')}?.getAttribute('href') === 'https://example.org/new'`);
  await until(`document.activeElement.classList.contains('ProseMirror')`);
  expect(await js(`${q('#mp-link-popover')}.matches(':popover-open')`), false, 'popover closed');
  return await js<string>(`${q('.ProseMirror a')}.textContent`);
});

await check('The link field takes a bare domain or a full address inserted in one go and never doubles https://', async () => {
  await open('draft=draft-1');
  await selectInEditor('Beans along');
  await click(`${PILL} [aria-label=Link]`);
  await until(`document.activeElement.id === 'mp-link-input'`);
  expect(await js(`${q('#mp-link-input')}.value`), '', 'empty on open');
  await page.send('Input.insertText', { text: 'example.org' });
  expect(await js(`${q('#mp-link-input')}.value`), 'example.org', 'bare domain stays as typed in the field');
  await press(page, 'Enter');
  await until(`!!document.querySelector('.ProseMirror a[href="https://example.org"]')`);
  // A full address put into the field in one insertion (what a paste or an autofill commits) is taken as it is.
  await selectInEditor('Water at dawn');
  await press(page, 'k', META);
  await until(`document.activeElement.id === 'mp-link-input'`);
  await page.send('Input.insertText', { text: 'https://example.com/pasted' });
  const value = await js<string>(`${q('#mp-link-input')}.value`);
  if (value.includes('https://https://') || value !== 'https://example.com/pasted') throw new Error(`field holds ${value}`);
  await press(page, 'Enter');
  await until(`!!document.querySelector('.ProseMirror a[href="https://example.com/pasted"]')`);
  const hrefs = await js<string[]>(`[...document.querySelectorAll('.ProseMirror a')].map(a => a.getAttribute('href'))`);
  if (hrefs.some((href) => /https:\/\/https/.test(href ?? ''))) throw new Error(hrefs.join(' '));
  // Choosing a link that exists offers Update, with its address in the field.
  await selectInEditor('almanac');
  await press(page, 'k', META);
  await until(`document.activeElement.id === 'mp-link-input'`);
  expect(await js(`${q('#mp-link-input')}.value`), 'https://example.com/almanac', 'an existing link shows its address');
  expect(await textOf('#mp-link-popover button[type=submit]'), 'Update', 'button');
  await press(page, 'Escape');
  return hrefs.join(', ');
});

await check('Link popover opens from Markdown too and wraps the selection', async () => {
  await open('draft=draft-1');
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  await js(`(t => { const at = t.value.indexOf('honest'); t.focus(); t.setSelectionRange(at, at + 6); })(${q('#mp-source')})`);
  await press(page, 'k', META);
  await until(`document.activeElement.id === 'mp-link-input'`);
  await page.send('Input.insertText', { text: 'example.net' });
  await press(page, 'Enter');
  await until(`${q('#mp-source')}.value.includes('[honest](https://example.net)')`);
  await until(`document.activeElement.id === 'mp-source'`);
});

await check('Pasted HTML loses remote images, unsafe links and scripts, with a summary', async () => {
  await open('draft=draft-1');
  await selectInEditor('Some mornings');
  await js(`(() => {
    const data = new DataTransfer();
    data.setData('text/html', '<p>Hi <a href="javascript:alert(1)">there</a><img src="https://example.com/x.png" alt="far"><script>window.pwned=1</script><b style="color:red">bold</b></p>');
    data.setData('text/plain', 'Hi there bold');
    ${q('.ProseMirror')}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  await until(`${q(LIVE)}.textContent.startsWith('Pasted')`);
  expect(await js(`!!window.pwned`), false, 'script did not run');
  expect(await js(`document.querySelectorAll('.ProseMirror a[href^="javascript"]').length`), 0, 'unsafe link removed');
  expect(await js(`document.querySelectorAll('.ProseMirror img[src^="https"]').length`), 0, 'remote image removed');
  return await live();
});

await check('A Google Docs paste keeps only the formatting the styles describe', async () => {
  await selectInEditor('Beans along');
  await js(`(() => {
    const data = new DataTransfer();
    data.setData('text/html', '<meta charset="utf-8"><B STYLE="font-weight:normal" id="docs-internal-guid-1"><p dir="ltr" style="line-height:1.38"><span style="font-weight:700">heavy</span><span style="font-weight:400"> </span><span style="font-style:italic">slanted</span><span style="font-weight:400"> plain</span></p></B>');
    data.setData('text/plain', 'heavy slanted plain');
    ${q('.ProseMirror')}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  await until(`${q('.ProseMirror')}.textContent.includes('heavy slanted plain')`);
  const strong = await js<string[]>(`[...document.querySelectorAll('.ProseMirror strong')].map(e => e.textContent).filter(t => /heavy|slanted|plain/.test(t))`);
  const em = await js<string[]>(`[...document.querySelectorAll('.ProseMirror em')].map(e => e.textContent).filter(t => /heavy|slanted|plain/.test(t))`);
  expect([strong, em], [['heavy'], ['slanted']], 'strong and em');
});

await check('The caret survives a trip to Preview and back', async () => {
  await open('draft=draft-1');
  await selectInEditor('honest calendar');
  await Bun.sleep(50);
  await pickMode('Preview');
  await inPreview();
  await backToWriting();
  await js(`${q('.ProseMirror')}.focus()`);
  await Bun.sleep(50);
  expect(await js(`getSelection().toString()`), 'honest calendar', 'selection restored');
});

await check('Image from the More menu inserts a local asset shown from a Blob URL', async () => {
  await open('draft=draft-1');
  await selectInEditor('Notes for next year');
  await more('Image');
  await until(`document.querySelectorAll('.ProseMirror img:not(.ProseMirror-separator)').length === 2`);
  const sources = await js<string[]>(`[...document.querySelectorAll('.ProseMirror img:not(.ProseMirror-separator)')].map(i => i.src.slice(0, 5))`);
  expect(sources, ['blob:', 'blob:'], 'image sources');
});

await check('A failed save stays visible, keeps the text, and is announced', async () => {
  await open('draft=draft-1&fail=1');
  await selectInEditor('Some mornings');
  await page.send('Input.insertText', { text: 'Most mornings' });
  await until(`!!${q(NOTE + '[data-tone=error]')}`);
  await until(`${q(LIVE)}.textContent.includes('Not saved')`);
  expect(await status(), 'Not saved', 'save state');
  const note = await textOf(NOTE);
  if (!note.startsWith('Not saved.') || !note.endsWith('Try again')) throw new Error(note);
  expect(await js(`!!${buttonNamed(NOTE, 'Try again')}`), true, 'retry offered');
  expect(await js(`${q('.ProseMirror')}.textContent.includes('Most mornings')`), true, 'text kept');
  await clickButton(NOTE, 'Try again');
  await Bun.sleep(300);
  expect(await js(`!!${q(NOTE + '[data-tone=error]')}`), true, 'still failing, still shown');
  return await live();
});

await check('A conflict keeps this tab’s text and can load the other version', async () => {
  await open('draft=draft-1');
  await js(`harness.drafts.touch('draft-1', 'Written in another tab.\\n')`);
  await selectInEditor('Some mornings');
  await page.send('Input.insertText', { text: 'Mine' });
  await until(`${q(NOTE)}?.textContent.includes('This draft changed in another tab.')`);
  expect(await status(), 'Not saved', 'save state');
  await until(`${q(LIVE)}.textContent.includes('changed in another tab')`);
  expect(await js(`${q('.ProseMirror')}.textContent.startsWith('Mine')`), true, 'local text kept');
  expect((await stored()).markdown, 'Written in another tab.\n', 'other version not overwritten');
  await clickButton(NOTE, 'Choose a version');
  await until(`${q(CONFLICT)}?.open`);
  const choices = await js<string[]>(`[...${q(CONFLICT)}.querySelectorAll('button')].map(b => b.textContent.trim())`);
  expect(choices, ['Use the other version', 'Keep mine', 'Save mine as a new draft'], 'choices');
  await clickButton(CONFLICT, 'Use the other version');
  await until(`${q('.ProseMirror')}.textContent === 'Written in another tab.'`);
  await until(`!${q(NOTE + '[data-tone=error]')}`);
});

await check('Keep mine after a conflict saves this tab’s text over the other version', async () => {
  await open('draft=draft-1');
  await js(`harness.drafts.touch('draft-1', 'Written in another tab.\\n')`);
  await selectInEditor('Some mornings');
  await page.send('Input.insertText', { text: 'Mine' });
  await until(`${q(NOTE)}?.textContent.includes('Choose a version')`);
  await clickButton(NOTE, 'Choose a version');
  await until(`${q(CONFLICT)}?.open`);
  await clickButton(CONFLICT, 'Keep mine');
  await until(`${q('main.mp-page')}.dataset.save === 'Saved'`);
  await until(`${q(NOTE)}?.textContent.trim() === 'Saved'`);
  if (!(await stored()).markdown.startsWith('Mine')) throw new Error((await stored()).markdown.slice(0, 60));
});

await check('Publish flushes, then calls the host with the saved revision', async () => {
  await open('draft=draft-1');
  await selectInEditor('Some mornings');
  await page.send('Input.insertText', { text: 'Every morning' });
  await click(PUBLISH);
  await until(`harness.calls.some(c => c.startsWith('publish draft-1 '))`, 3000).catch(async () => {
    throw new Error(`the host heard ${(await calls()).join(', ')}`);
  });
  const published = (await calls()).find((c) => c.startsWith('publish '))!;
  expect(published, 'publish draft-1 2', 'host call');
  expect((await stored()).markdown.startsWith('Every morning'), true, 'saved before the callback');
});

await check('Publish from Preview leaves Preview, flushes and calls the host', async () => {
  await open('draft=draft-1');
  await selectInEditor('Some mornings');
  await page.send('Input.insertText', { text: 'Each morning' });
  await pickMode('Preview');
  await inPreview();
  await clickButton(PREVIEW, 'Publish');
  await until(`harness.calls.some(c => c.startsWith('publish draft-1 '))`, 3000);
  expect((await stored()).markdown.startsWith('Each morning'), true, 'saved before the callback');
});

await check('Pasted remote images are removed and said so, and never fetched', async () => {
  await open('draft=draft-3');
  await js(`${q('.ProseMirror')}.focus()`);
  await js(`(() => {
    const data = new DataTransfer();
    data.setData('text/html', '<p>Look <img src="https://example.com/far.png" alt="far hills"><img src="data:image/svg+xml,%3Csvg/%3E" alt="svg"></p>');
    data.setData('text/plain', 'Look');
    ${q('.ProseMirror')}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  await until(`${q(LIVE)}.textContent.includes('Removed 2 remote images or videos')`);
  expect(await js(`document.querySelectorAll('.ProseMirror img').length`), 0, 'no image kept');
  return await live();
});

await check('A remote image typed in Markdown gets an Import image action in Preview that uses a local copy', async () => {
  await open('draft=draft-3');
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  await js(`(() => {
    const field = ${q('#mp-source')};
    field.focus();
    field.value = 'Look ![far hills](https://example.com/far.png)';
    field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'x', bubbles: true }));
  })()`);
  await pickMode('Preview');
  await until(`!!${buttonNamed(PREVIEW + ' .mp-pub-notes', 'Import image')}`);
  await clickButton(PREVIEW + ' .mp-pub-notes', 'Import image');
  await until(`!!${q(PREVIEW + ' .mp-pub-body img[src^="blob:"]')}`);
  expect(await js(`${q(PREVIEW + ' .mp-pub-body img')}.alt`), 'Rolling hills under a low sun', 'the local copy is shown');
  await backToWriting();
  await until(`!!${q('#mp-source')}`);
  await more('Undo');
  await until(`${q('#mp-source')}.value.includes('https://example.com/far.png')`);
});

await check('A refused remote image says why in the notice and never in the text', async () => {
  await open('draft=draft-3&external=refuse');
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  await js(`(() => {
    const field = ${q('#mp-source')};
    field.focus();
    field.value = 'Look ![far hills](https://example.com/far.png)';
    field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'x', bubbles: true }));
  })()`);
  await pickMode('Writing');
  await until(`!!${q('.ProseMirror .image-missing')}`);
  await until(`${q('[data-part=image-note]')}?.textContent.trim() === 'This site does not allow it. Download the image and add the file.'`);
  expect(await js(`${q('.ProseMirror')}.textContent.includes('does not allow')`), false, 'the line is not in the text');
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  expect(await js(`${q('#mp-source')}.value.includes('does not allow')`), false, 'the line is not in the Markdown');
  expect((await stored('draft-3')).markdown.includes('does not allow'), false, 'the line is not in the saved draft');
});

await check('Choosing Writing over Markdown it cannot show opens the question at once, even while it is read', async () => {
  await open('draft=draft-3');
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  await js(`(() => {
    const field = ${q('#mp-source')};
    field.focus();
    field.value = 'A <mark>mark</mark>.';
    field.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: 'x', bubbles: true }));
  })()`);
  await pickMode('Writing');
  await until(`${q(CONVERSION)}?.open`);
  expect(await textOf(CONVERSION + ' h2'), 'Some Markdown shows as text', 'title');
});

await check('A picture added in Markdown shows the pending line while it is made smaller', async () => {
  await open('draft=draft-3&slow=1');
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  await js(`HTMLInputElement.prototype.click = function () {
    const files = new DataTransfer();
    files.items.add(new File(['x'], 'hills.png', { type: 'image/png' }));
    this.files = files.files;
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }`);
  await click(`${PILL} [aria-label=Image]`);
  await until(`${q('[data-part=image-busy]')}?.textContent.trim() === 'Making the image smaller'`);
  await until(`!${q('[data-part=image-busy]')}`);
  await until(`${q('#mp-source')}.value.includes('asset:')`);
});

await check('A draft over the stored limit says so and offers no retry', async () => {
  await open('draft=draft-1&fail=1&analysis=0');
  await selectInEditor('Some mornings');
  await page.send('Input.insertText', { text: 'a'.repeat(1_048_600) });
  await until(`${q(NOTE + '[data-tone=error]')}?.textContent.trim() === 'This draft is too long to save. Shorten it.'`, 20000);
  expect(await js(`!!${buttonNamed(NOTE, 'Try again')}`), false, 'no retry');
});

await check('Go to the text from a Preview problem returns to the text at that range', async () => {
  await open('draft=draft-2');
  await pickMode('Preview');
  await inPreview();
  await clickButton(PREVIEW + ' .mp-pub-notes', 'Go to the text');
  await until(`!${q(PREVIEW)}`);
  await until(`(t => !!t && t.value.slice(t.selectionStart, t.selectionEnd).length > 0)(${q('#mp-source')})`);
  return await js<string>(`(t => t.value.slice(t.selectionStart, t.selectionEnd))(${q('#mp-source')})`);
});

await check('Keep as text escapes a finding as one undoable step', async () => {
  await open('draft=draft-2');
  await until(`!!${q(NOTE + '[data-part=conversion-note]')}`);
  const before = await js<string>(`${q('#mp-source')}.value`);
  await clickButton(NOTE, 'Show');
  await until(`${q(CONVERSION)}?.open`);
  await clickButton(CONVERSION + ' li', 'Keep as text');
  await until(`${q('#mp-source')}.value !== ${JSON.stringify(before)}`);
  const after = await js<string>(`${q('#mp-source')}.value`);
  if (!after.includes('\\<mark\\>')) throw new Error(after.slice(0, 120));
  if (await isOpen(CONVERSION)) await clickButton(CONVERSION, 'Stay in Markdown');
  await until(`!${q(CONVERSION)}`);
  await more('Undo');
  await until(`${q('#mp-source')}.value === ${JSON.stringify(before)}`);
});

await check('Keep as text from Preview escapes a finding as one undoable step', async () => {
  await open('draft=draft-2');
  const before = await js<string>(`${q('#mp-source')}.value`);
  await pickMode('Preview');
  await until(`!!${buttonNamed(PREVIEW + ' .mp-pub-notes', 'Keep as text')}`);
  await clickButton(PREVIEW + ' .mp-pub-notes', 'Keep as text');
  await until(`${q('#mp-source')}.value !== ${JSON.stringify(before)}`);
  if (!(await js<string>(`${q('#mp-source')}.value`)).includes('\\<mark\\>')) throw new Error('not escaped');
  await backToWriting();
  await more('Undo');
  await until(`${q('#mp-source')}.value === ${JSON.stringify(before)}`);
});

await check('Import Markdown file opens a new draft in Markdown with its findings first', async () => {
  await open('draft=draft-1');
  // The picker opens no dialog in a headless browser: stand in for the writer choosing a file.
  await js(`HTMLInputElement.prototype.click = function () {
    const files = new DataTransfer();
    files.items.add(new File(['# Imported notes' + String.fromCharCode(10, 10) + 'A <mark>mark</mark>.' + String.fromCharCode(10)], 'notes.md', { type: 'text/markdown' }));
    this.files = files.files;
    this.dispatchEvent(new Event('change'));
  }`);
  await more('Import Markdown file');
  await until(`!!${q(NOTE + '[data-part=conversion-note]')} && ${q('#mp-source')}?.value.includes('Imported notes')`);
  expect(await js(`${q('textarea.mp-title-field')}.value`), 'Imported notes', 'title from the first heading');
  expect(await textOf(MODE), 'Markdown', 'opens in Markdown');
  expect(await isOpen(CONVERSION), false, 'findings are in the note, not forced open');
  expect(await js(`new URL(location.href).searchParams.get('draft') !== 'draft-1'`), true, 'the host was told of the new draft');
  await clickButton(NOTE, 'Show');
  await until(`${q(CONVERSION)}?.open`);
  return await textOf(CONVERSION + ' li');
});

await check('Export Markdown downloads the saved text', async () => {
  await open('draft=draft-1');
  await js(`(() => {
    window.__downloads = [];
    HTMLAnchorElement.prototype.click = function () { window.__downloads.push(this.download); };
  })()`);
  await more('Export Markdown');
  const downloads = await js<string[]>(`window.__downloads`);
  if (downloads.length !== 1 || !downloads[0]!.endsWith('.md')) throw new Error(JSON.stringify(downloads));
  return downloads[0];
});

await check('The caret moves between Writing and Markdown with the text', async () => {
  await open('draft=draft-1');
  await selectInEditor('honest calendar');
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  expect(await js(`(t => t.value.slice(t.selectionStart, t.selectionEnd))(${q('#mp-source')})`), 'honest calendar', 'selection in Markdown');
  await js(`(t => { const at = t.value.indexOf('stubborn'); t.focus(); t.setSelectionRange(at, at + 8); })(${q('#mp-source')})`);
  await pickMode('Writing');
  await until(`!!${q('.ProseMirror')}`);
  await js(`${q('.ProseMirror')}.focus()`);
  await Bun.sleep(50);
  expect(await js(`getSelection().toString()`), 'stubborn', 'selection in Writing');
});

await check('The title refits when the page narrows, so a wrapped title is never cut off', async () => {
  await open('draft=draft-1', 1280, 900);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
  await until(`(t => t.getBoundingClientRect().width < 300)(document.querySelector('.mp-title-field'))`);
  await Bun.sleep(150);
  const fit = await js<{ scroll: number; client: number }>(`(t => ({ scroll: t.scrollHeight, client: t.clientHeight }))(document.querySelector('.mp-title-field'))`);
  if (fit.scroll > fit.client + 1) throw new Error(`the title shows ${fit.client} of its ${fit.scroll} px`);
  return `${fit.client} px tall at 320`;
});

await check('Enter in the title moves the caret to the text', async () => {
  await open('draft=draft-1');
  await js(`${q('textarea.mp-title-field')}.focus()`);
  await press(page, 'Enter');
  await until(`document.activeElement.classList.contains('ProseMirror')`);
  expect(await js(`${q('textarea.mp-title-field')}.value`), 'Field notes from the valley', 'title unchanged by Enter');
  await pickMode('Markdown');
  await js(`${q('textarea.mp-title-field')}.focus()`);
  await press(page, 'Enter');
  await until(`document.activeElement.id === 'mp-source'`);
});

await check('Nothing in the writing area draws an outline or border when a block, image or rule is selected', async () => {
  await open('draft=draft-1');
  const drawn = (selector: string) =>
    js<string[]>(`(e => {
      const s = getComputedStyle(e);
      const found = [];
      if (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) found.push('outline ' + s.outlineStyle + ' ' + s.outlineWidth + ' ' + s.outlineColor);
      for (const side of ['Top', 'Right', 'Bottom', 'Left']) if (s['border' + side + 'Style'] !== 'none' && parseFloat(s['border' + side + 'Width']) > 0) found.push('border-' + side.toLowerCase() + ' ' + s['border' + side + 'Style'] + ' ' + s['border' + side + 'Width']);
      return found;
    })(${q(selector)})`);
  const clickAt = async (selector: string) => {
    await js(`${q(selector)}.scrollIntoView({ block: 'center' })`);
    const { x, y } = await js<{ x: number; y: number }>(`(r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))(${q(selector)}.getBoundingClientRect())`);
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  };
  const seen: string[] = [];
  for (const [what, selector] of [['image', '.ProseMirror img:not(.ProseMirror-separator)'], ['rule', '.ProseMirror hr']] as const) {
    const unselected = await drawn(selector);
    await clickAt(selector);
    await until(`!!${q('.ProseMirror-selectednode')}`).catch(() => {
      throw new Error(`clicking the ${what} did not select it as a node`);
    });
    const node = await js<string>(`${q('.ProseMirror-selectednode')}.tagName.toLowerCase()`);
    expect(await drawn('.ProseMirror-selectednode'), unselected, `${what} (${node}): selecting it must add no outline or border`);
    expect(await drawn('.ProseMirror'), [], `text area with ${what} selected`);
    seen.push(`${what}:${node}`);
  }
  // A whole block selected by triple click. Nothing in Writing node-selects a text block (Escape does not), so this is the block gesture.
  const quoteBefore = await drawn('.ProseMirror blockquote');
  await js(`${q('.ProseMirror blockquote p')}.scrollIntoView({ block: 'center' })`);
  const quote = await js<{ x: number; y: number }>(`(r => ({ x: r.left + 20, y: r.top + r.height / 2 }))(${q('.ProseMirror blockquote p')}.getBoundingClientRect())`);
  for (const clickCount of [1, 2, 3]) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: quote.x, y: quote.y, button: 'left', clickCount });
  expect(await js(`getSelection().toString().startsWith('The garden keeps')`), true, 'the quote is selected');
  expect(await drawn('.ProseMirror blockquote'), quoteBefore, 'selecting the quote must add no outline or border to it (its own left rule is its style)');
  expect(await drawn('.ProseMirror blockquote p'), [], 'quote paragraph selected');
  expect(await drawn('.ProseMirror'), [], 'text area with a block selected');
  seen.push('block:blockquote');
  // Focus reached by keyboard, as a screen reader or keyboard writer gets it, draws nothing either.
  // A fresh page, so Tab starts from the top and not from where the mouse last clicked.
  await open('draft=draft-1');
  await js(`document.activeElement.blur()`);
  for (let i = 0; i < 5; i++) await press(page, 'Tab');
  expect(await js(`document.activeElement.classList.contains('ProseMirror')`), true, 'Tab reached the text');
  expect(await drawn('.ProseMirror'), [], 'focused text');
  await press(page, 'Tab', SHIFT);
  expect(await js(`document.activeElement.classList.contains('mp-title-field')`), true, 'Shift+Tab reached the title');
  expect(await drawn('textarea.mp-title-field'), [], 'focused title');
  await pickMode('Markdown');
  await js(`${q('#mp-source')}.blur()`);
  await js(`${q('textarea.mp-title-field')}.focus()`);
  await press(page, 'Tab');
  expect(await js(`document.activeElement.id`), 'mp-source', 'Tab reached the Markdown field');
  expect(await drawn('#mp-source'), [], 'focused Markdown field');
  return seen.join(', ');
});

// ---- Phones: the page is the screen, controls float over it, and the document is the only scroller. ----

const PHONES = [[320, 700], [375, 667], [390, 844], [430, 932]] as const;
/** The title's first line must start within this many CSS px of the top of the viewport on a phone. */
const TITLE_TOP_MAX = 100;

const rect = (selector: string) =>
  js<{ top: number; bottom: number; left: number; right: number; width: number; height: number }>(
    `(r => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }))(${q(selector)}.getBoundingClientRect())`,
  );
/** The document is wider than the viewport: names the element that reaches furthest right. */
const sideways = () =>
  js<string>(`(() => {
    const root = document.documentElement;
    if (root.scrollWidth <= root.clientWidth) return '';
    let widest = '', edge = root.clientWidth;
    for (const element of document.querySelectorAll('body *')) {
      const right = element.getBoundingClientRect().right;
      if (right > edge + 0.5) { edge = right; widest = element.tagName.toLowerCase() + '.' + element.className; }
    }
    return root.scrollWidth + ' px wide, widest ' + widest;
  })()`);
/** Every element that scrolls vertically, the document included. */
const scrollers = () =>
  js<string[]>(`(() => {
    const found = [...document.querySelectorAll('body *')].filter(e => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).map(e => e.tagName.toLowerCase() + '.' + e.className);
    const root = document.scrollingElement;
    return root.scrollHeight > root.clientHeight + 1 ? ['document', ...found] : found;
  })()`);
/** Visible buttons, fields and menu items inside `scopes` that are narrower or shorter than 44 px. */
const smallTargets = (scopes: string[]) =>
  js<string[]>(
    `(${JSON.stringify(scopes)}).flatMap(scope => [...document.querySelectorAll(scope)]).map(b => [b.getAttribute('aria-label') || b.textContent.trim() || b.id, b.getBoundingClientRect()]).filter(([, r]) => r.width > 0 && (r.width < 44 || r.height < 44)).map(([n, r]) => n + ' ' + Math.round(r.width) + 'x' + Math.round(r.height))`,
  );
const WRITING_TARGETS = ['.mp-corner-start button', `${END} button`, `${PILL} button`];
const onScreen = (selector: string) =>
  js<boolean>(`(r => r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth)(${q(selector)}.getBoundingClientRect())`);
/** Bottom edge of the corner controls: where the writing may start. */
/** The rows no floating control and no keyboard covers: the pill counts at the top while it sits under the corners. */
async function clearRows(height: number, keyboard: number) {
  const pill = await rect(PILL);
  const corners = await cornersBottom();
  const docked = pill.top < height / 2;
  return { top: docked ? Math.max(corners, pill.bottom) : corners, bottom: docked ? height - keyboard : Math.min(pill.top, height - keyboard) };
}
const cornersBottom = () =>
  js<number>(`Math.max(...[...document.querySelectorAll('${PREVIEW}, body')].length ? [...document.querySelectorAll('.mp-corner-button, .mp-corner-start .mp-corner-control, ${END} .mp-corner-control')].map(e => e.getBoundingClientRect().bottom) : [0])`);

for (const [width, height] of PHONES) {
  await check(`Phone ${width}x${height}: controls float over a full-screen page, no sideways scroll, targets 44 px`, async () => {
    await open('draft=draft-1', width, height);
    for (const name of ['Writing', 'Markdown', 'Preview'] as const) {
      if (name !== 'Writing') await pickMode(name);
      await until(`${q(MODE.replace(':not(dialog *)', ''))}.getAttribute('aria-label') === 'Mode: ${name}'`);
      if (name === 'Preview') await inPreview();
      expect(await sideways(), '', `${name}: sideways overflow`);
      const found = await scrollers();
      if (name === 'Preview') {
        // Preview is a modal dialog over the page: the dialog scrolls, and scrolling it must not move the page beneath.
        if (!found.some((e) => e.startsWith('dialog'))) throw new Error(`Preview does not scroll itself: ${found.join(', ')}`);
        const before = await js<number>(`scrollY`);
        await js(`${q(PREVIEW)}.scrollTop = 400`);
        await Bun.sleep(50);
        expect([await js<number>(`scrollY`), await js<number>(`${q(PREVIEW)}.scrollTop > 0`)], [before, true], 'scrolling Preview moves only Preview');
        await js(`${q(PREVIEW)}.scrollTop = 0`);
      } else expect(found, ['document'], `${name}: vertical scrollers`);
      expect(await smallTargets(name === 'Preview' ? [`${PREVIEW} button`] : WRITING_TARGETS), [], `${name}: small targets`);
      if (name === 'Preview') {
        const dialog = await rect(PREVIEW);
        expect([dialog.left, dialog.top, dialog.right >= width, dialog.bottom >= height], [0, 0, true, true], 'Preview covers the screen');
      }
    }
    await backToWriting();
    // Preview returns to the mode it came from, Markdown here.
    expect(await textOf(MODE), 'Markdown', 'Preview returns to where it came from');
    await pickMode('Writing');
    await until(`!!${q('.ProseMirror')}`);
    for (const required of [SHELF, MODE, PUBLISH, PILL]) expect(await onScreen(required), true, `${required} on screen`);
    const shelf = await rect(SHELF);
    const mode = await rect(MODE);
    const publish = await rect(PUBLISH);
    expect([Math.abs(shelf.top - mode.top) < 1, mode.right <= publish.left + 1, shelf.right <= mode.left], [true, true, true], 'one row of corner controls');
    const title = await js<{ top: number }>(`(f => ({ top: f.getBoundingClientRect().top + parseFloat(getComputedStyle(f).paddingTop) }))(${q('textarea.mp-title-field')})`);
    const corners = await cornersBottom();
    if (title.top > TITLE_TOP_MAX) throw new Error(`title starts ${title.top}px down, more than ${TITLE_TOP_MAX}`);
    if (title.top < corners) throw new Error(`title at ${title.top} is under the corner controls ending at ${corners}`);
    const small = await js<string[]>(`[...document.querySelectorAll('.mp-page textarea, .mp-page input, .ProseMirror')].filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.className)`);
    expect(small, [], 'fields under 16 px zoom the page on iOS');
    await js(`scrollTo(0, document.scrollingElement.scrollHeight)`);
    await Bun.sleep(100);
    for (const required of [SHELF, MODE, PUBLISH, PILL]) expect(await onScreen(required), true, `${required} on screen after scrolling`);
    const last = await js<number>(`${q('.ProseMirror')}.lastElementChild.getBoundingClientRect().bottom`);
    const pill = await rect(PILL);
    if (last > pill.top) throw new Error(`last line ends at ${last}, under the tool pill at ${pill.top}`);
    // The same in Markdown.
    await pickMode('Markdown');
    await until(`!!${q('#mp-source')}`);
    await js(`scrollTo(0, document.scrollingElement.scrollHeight)`);
    await Bun.sleep(100);
    for (const required of [SHELF, MODE, PUBLISH, PILL]) expect(await onScreen(required), true, `${required} on screen after scrolling in Markdown`);
    const sourceEnd = await js<number>(`${q('#mp-source')}.getBoundingClientRect().bottom`);
    if (sourceEnd > (await rect(PILL)).top) throw new Error(`the Markdown field ends at ${sourceEnd}, under the tool pill`);
    return `title at ${Math.round(title.top)} px; last line ${Math.round(pill.top - last)} px above the tool pill`;
  });
}

for (const [width, height] of PHONES) {
  await check(`Phone ${width}x${height}: the title and Markdown fields are 44 px targets`, async () => {
    await open('draft=draft-1', width, height);
    const inWriting = await smallTargets(['textarea.mp-title-field']);
    await pickMode('Markdown');
    await until(`!!${q('#mp-source')}`);
    const inMarkdown = await smallTargets(['textarea.mp-title-field', '#mp-source']);
    expect([inWriting, inMarkdown], [[], []], 'small targets in Writing and in Markdown');
  });
}

await check('Phone: menus and the link popover hold 44 px targets, take focus, and Escape returns it', async () => {
  await open('draft=draft-1', 390, 844);
  for (const [button, menu, first] of [
    [MODE, '#mp-mode-menu', 'Writing'],
    [`${PILL} [aria-label^="Text style"]`, '#mp-style-menu', 'Paragraph'],
    [`${PILL} [aria-label=More]`, '#mp-more-menu', 'Inline code'],
  ] as const) {
    // Opened from the keyboard, as a keyboard writer does: focus the button and press Enter. The pill's buttons
    // keep focus where it was on a pointer press, so this is the path that must hand focus back to the button.
    await js(`${q(button)}.focus()`);
    await press(page, 'Enter');
    await until(`${q(menu)}.matches(':popover-open')`);
    expect(await smallTargets([`${menu} [role^=menuitem]`]), [], `${menu} items`);
    expect(await js(`document.activeElement.textContent.trim().startsWith(${JSON.stringify(first)})`), true, `focus moves into ${menu}`);
    expect(await js(`(r => r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight)(${q(menu)}.getBoundingClientRect())`), true, `${menu} on screen`);
    await press(page, 'Escape');
    await Bun.sleep(50);
    expect(await js(`document.activeElement === ${q(button)}`), true, `Escape returns focus to the button of ${menu}`);
  }
  const wanted = ['Inline code', 'Rule', 'Undo', 'Redo', 'Import Markdown file', 'Export Markdown'];
  await js(`${q(PILL + ' [aria-label=More]')}.focus()`);
  await click(`${PILL} [aria-label=More]`);
  await until(`${q('#mp-more-menu')}.matches(':popover-open')`);
  const items = await js<string[]>(`[...${q('#mp-more-menu')}.querySelectorAll('[role^=menuitem]')].map(e => e.textContent.trim())`);
  expect(items.map((text, i) => text.startsWith(wanted[i] ?? '\0')), wanted.map(() => true), `More items in Writing: ${items.join(' | ')}`);
  await press(page, 'Escape');
  await selectInEditor('Beans along');
  await click(`${PILL} [aria-label=Link]`);
  await until(`document.activeElement.id === 'mp-link-input'`);
  expect(await js(`parseFloat(getComputedStyle(${q('#mp-link-input')}).fontSize) >= 16`), true, 'link field at least 16 px');
  expect(await smallTargets(['#mp-link-popover input', '#mp-link-popover button']), [], 'link popover targets');
  expect(await js(`(r => r.left >= 0 && r.right <= innerWidth)(${q('#mp-link-popover')}.getBoundingClientRect())`), true, 'popover within the width');
});

await check('Phone: a conflict shows as a corner note under the controls, covering no text', async () => {
  await open('draft=draft-1', 320, 700);
  await js(`harness.drafts.touch('draft-1', 'Written in another tab.\\n')`);
  await selectInEditor('Some mornings');
  await page.send('Input.insertText', { text: 'Mine' });
  await until(`${q(NOTE)}?.textContent.includes('This draft changed in another tab.')`);
  const note = await rect(NOTE);
  const choose = await rect(`${NOTE} button`);
  const title = await js<{ top: number }>(`(f => ({ top: f.getBoundingClientRect().top + parseFloat(getComputedStyle(f).paddingTop) }))(${q('textarea.mp-title-field')})`);
  expect([choose.height >= 44, note.bottom <= title.top, note.left >= 0, note.right <= 320], [true, true, true, true], `button 44 px, note ends at ${note.bottom}, title starts at ${title.top}`);
  await js(`scrollTo(0, 1500)`);
  await Bun.sleep(100);
  expect(await onScreen(NOTE), true, 'note stays on screen after scrolling');
  expect(await sideways(), '', 'sideways overflow');
});

await check('Phone: a failed save stays visible under the controls with Try again, covering no text', async () => {
  await open('draft=draft-1&fail=1', 320, 700);
  await selectInEditor('Some mornings');
  await page.send('Input.insertText', { text: 'Most mornings' });
  await until(`!!${q(NOTE + '[data-tone=error]')}`);
  const note = await rect(NOTE);
  const retry = await rect(`${NOTE} button`);
  const title = await js<{ top: number }>(`(f => ({ top: f.getBoundingClientRect().top + parseFloat(getComputedStyle(f).paddingTop) }))(${q('textarea.mp-title-field')})`);
  expect([retry.height >= 44, note.bottom <= title.top, note.left >= 0, note.right <= 320], [true, true, true, true], `retry 44 px, note ends at ${note.bottom}, title starts at ${title.top}`);
  await js(`scrollTo(0, 1500)`);
  await Bun.sleep(100);
  expect(await onScreen(`${NOTE} button`), true, 'retry stays on screen after scrolling');
  expect(await sideways(), '', 'sideways overflow');
});

await check('Phone: a sideways swipe on the tool pill scrolls only the pill; a vertical one scrolls the page', async () => {
  await open('draft=draft-1', 320, 700);
  const pill = await rect(PILL);
  const y = Math.round(pill.top + pill.height / 2);
  await page.send('Input.synthesizeScrollGesture', { x: Math.round(pill.left + pill.width / 2), y, xDistance: -400, yDistance: 0, gestureSourceType: 'touch', speed: 2000 });
  await Bun.sleep(200);
  const after = await js<{ pill: number; x: number; y: number }>(`({ pill: ${q(PILL)}.scrollLeft, x: scrollX, y: scrollY })`);
  if (after.pill <= 0) throw new Error('the pill did not scroll');
  expect([after.x, after.y, await sideways()], [0, 0, ''], 'page did not move');
  await page.send('Input.synthesizeScrollGesture', { x: Math.round(pill.left + 40), y, xDistance: 0, yDistance: -300, gestureSourceType: 'touch', speed: 2000 });
  await Bun.sleep(200);
  const scrolled = await js<number>(`scrollY`);
  if (scrolled <= 0) throw new Error('a vertical swipe on the pill did not scroll the page');
  return `pill scrolled ${after.pill} px; page scrolled ${scrolled} px`;
});

await check('Phone: typing 40 lines keeps the caret between the corners and the pill, with and without the keyboard', async () => {
  // At the end of an empty draft, and at the start of a long one with the keyboard open. The harness cannot
  // pan the visual viewport past the end of the page as iOS does, so the keyboard case types where there is text below.
  for (const [draft, keyboard] of [['draft-3', 0], ['draft-1', 0], ['draft-1', 336]] as const) {
    await open(`draft=${draft}`, 390, 844);
    await js(`${q('.ProseMirror')}.focus()`);
    await simulateKeyboard(page, keyboard);
    for (let line = 1; line <= 40; line++) {
      await page.send('Input.insertText', { text: `Line ${line}` });
      await press(page, 'Enter');
    }
    await Bun.sleep(100);
    const caret = await js<{ top: number; bottom: number }>(`(r => ({ top: r.top, bottom: r.bottom }))(getSelection().getRangeAt(0).getClientRects()[0] ?? getSelection().focusNode.getBoundingClientRect())`);
    const clear = await clearRows(844, keyboard);
    if (caret.bottom > clear.bottom || caret.top < clear.top) throw new Error(`${draft} keyboard ${keyboard}: caret ${Math.round(caret.top)}-${Math.round(caret.bottom)} is not in the clear rows ${Math.round(clear.top)}-${Math.round(clear.bottom)}`);
  }
});

await check('Phone: typing 40 lines in Markdown keeps the caret between the corners and the tool pill, with and without the keyboard', async () => {
  for (const keyboard of [0, 336]) {
    await open('draft=draft-1', 390, 844);
    await pickMode('Markdown');
    await until(`!!${q('#mp-source')}`);
    await js(`(t => { t.focus(); t.setSelectionRange(0, 0); })(${q('#mp-source')})`);
    await simulateKeyboard(page, keyboard);
    for (let line = 1; line <= 40; line++) {
      await page.send('Input.insertText', { text: `L${line}` });
      await press(page, 'Enter');
    }
    await Bun.sleep(100);
    // Short lines never wrap, so the caret sits 40 lines below the first line of the field.
    const caret = await js<number>(`(t => { const s = getComputedStyle(t); return t.getBoundingClientRect().top + parseFloat(s.paddingTop) + parseFloat(s.borderTopWidth) + 41 * parseFloat(s.lineHeight); })(${q('#mp-source')})`);
    const clear = await clearRows(844, keyboard);
    const lineHeight = await js<number>(`parseFloat(getComputedStyle(${q('#mp-source')}).lineHeight)`);
    if (caret > clear.bottom || caret - lineHeight < clear.top) throw new Error(`keyboard ${keyboard}: caret line ${Math.round(caret - lineHeight)}-${Math.round(caret)} is not in the clear rows ${Math.round(clear.top)}-${Math.round(clear.bottom)}`);
  }
});

await check('Phone: the controls follow a visual viewport that iOS has panned for the keyboard', async () => {
  await open('draft=draft-1', 390, 844);
  const topGap = Math.round((await rect(MODE)).top);
  const cornerHeight = Math.round((await rect(MODE)).height);
  await js(`${q('.ProseMirror')}.focus({ preventScroll: true })`);
  await simulateKeyboard(page, 336, 120);
  const pill = await rect(PILL);
  expect([Math.round((await rect(MODE)).top), Math.round((await rect(SHELF)).top)], [120 + topGap, 120 + topGap], 'corner tops');
  if (pill.top < 120 + topGap + cornerHeight || pill.bottom > 120 + topGap + cornerHeight + 60) throw new Error(`the pill at ${pill.top}-${pill.bottom} is not the row under the corners`);
});

// The owner's recording (2026-11-23): a short draft, the keyboard opens, and Safari floats its address pill
// over the rows just above the keyboard. Chromium has no such keyboard: this checks where the parts go.
await check('Phone: in an empty draft the caret has a place the page can read, so the scroll after the keyboard opens can run', async () => {
  await open('draft=draft-3', 390, 844);
  await js(`${q('.ProseMirror')}.focus()`);
  const caret = await js<{ rects: number; box: number; line: number }>(`(r => ({ rects: r.getClientRects().length, box: r.getBoundingClientRect().height, line: (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).getBoundingClientRect().height }))(getSelection().getRangeAt(0))`);
  if (caret.rects === 0 && caret.box === 0 && caret.line === 0) throw new Error('an empty line gives the caret no box at all');
  return `range rects ${caret.rects}, range box ${caret.box} px, line ${caret.line} px`;
});

for (const [width, height, keyboard] of [[320, 568, 260], [390, 844, 336]] as const) {
  await check(`Phone ${width}: with the keyboard up the pill sits under the corners, clear of the title and of the rows above the keyboard`, async () => {
    await open('draft=draft-3', width, height);
    await js(`(t => { t.value = 'Blep'; t.dispatchEvent(new Event('input', { bubbles: true })); })(${q('.mp-title-field')})`);
    await js(`${q('.ProseMirror')}.focus()`);
    await page.send('Input.insertText', { text: 'Blep manifest' });
    const closed = await rect(PILL);
    if (closed.bottom < height - 80) throw new Error(`keyboard down: the pill at ${closed.top}-${closed.bottom} is not at the bottom`);
    await simulateKeyboard(page, keyboard);
    await shot(`keyboard-up-${width}`);
    const pill = await rect(PILL);
    const corners = await cornersBottom();
    const title = await rect('.mp-title-field');
    const text = await rect('.ProseMirror');
    if (pill.top < corners) throw new Error(`the pill top ${pill.top} is under the corners (${corners})`);
    if (title.top < pill.bottom) throw new Error(`the title top ${title.top} is under the pill (${pill.bottom})`);
    if (text.top < pill.bottom) throw new Error(`the text top ${text.top} is under the pill (${pill.bottom})`);
    // Safari's pill takes about 60 px above the keyboard. Nothing of ours is in the bottom 100.
    if (pill.bottom > height - keyboard - 100) throw new Error(`the pill bottom ${pill.bottom} is in the rows above the keyboard (${height - keyboard})`);
    expect(await sideways(), '', 'no sideways overflow');
    // A menu from the pill opens below it now, inside the rows that show.
    const style = await rect(`${PILL} [aria-label^="Text style"]`);
    await tap(style.left + style.width / 2, style.top + style.height / 2);
    const menuId = await js<string>(`${q(`${PILL} [aria-label^="Text style"]`)}.getAttribute('aria-controls')`);
    await until(`${q('#' + menuId)}.matches(':popover-open')`);
    const menu = await rect('#' + menuId);
    await shot(`keyboard-up-menu-${width}`);
    expect(await js(`document.activeElement === ${q('.ProseMirror')}`), true, 'a finger on a pill tool leaves focus in the text, so the keyboard stays up');
    expect(Math.round((await rect(PILL)).top), Math.round(pill.top), 'the pill stays in its row while its menu is open');
    if (menu.top < pill.bottom || menu.bottom > height - keyboard) throw new Error(`the menu at ${menu.top}-${menu.bottom} is not between the pill (${pill.bottom}) and the keyboard (${height - keyboard})`);
    await press(page, 'Escape');
    // The link popover's field takes focus: the keyboard stays, and the popover sits under the pill.
    await selectInEditor('manifest');
    const link = await rect(`${PILL} [aria-label=Link]`);
    await tap(link.left + link.width / 2, link.top + link.height / 2);
    await until(`document.activeElement.id === 'mp-link-input'`);
    const popover = await rect('#mp-link-popover');
    await shot(`keyboard-up-link-${width}`);
    if (popover.top < pill.bottom || popover.bottom > height - keyboard) throw new Error(`the link popover at ${popover.top}-${popover.bottom} is not between the pill (${pill.bottom}) and the keyboard (${height - keyboard})`);
    await press(page, 'Escape');
    await simulateKeyboard(page, 0);
    const back = await rect(PILL);
    expect([Math.round(back.top), Math.round((await rect('.mp-title-field')).top)], [Math.round(closed.top), Math.round(title.top - (pill.bottom - pill.top) - 8)], 'keyboard down again: pill and title back');
    await shot(`keyboard-down-${width}`);
  });
}

await check('Phone: the scroll position holds across a save and a trip to Preview', async () => {
  await open('draft=draft-1', 390, 844);
  await js(`scrollTo(0, 200)`);
  await Bun.sleep(100);
  const start = await js<number>(`scrollY`);
  // Place the caret in a visible line without letting focus() scroll.
  await js(`(() => {
    const editor = document.querySelector('.ProseMirror');
    editor.focus({ preventScroll: true });
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode()); ) {
      const at = node.data.indexOf('first frost');
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 11);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return;
    }
  })()`);
  await Bun.sleep(50);
  if (start === 0 || (await js<number>(`scrollY`)) !== start) throw new Error('placing the caret scrolled the page');
  await page.send('Input.insertText', { text: 'last frost' });
  await Bun.sleep(50);
  const typed = await js<number>(`scrollY`);
  await until(`${q('main.mp-page')}.dataset.save === 'Saved'`);
  expect(await js<number>(`scrollY`), typed, 'scroll after the save');
  await pickMode('Preview');
  await inPreview();
  await Bun.sleep(100);
  await backToWriting();
  await Bun.sleep(100);
  expect(await js<number>(`scrollY`), typed, 'scroll back in Writing');
  return `held at ${typed} px`;
});

await check('Writing and Markdown carry no publication theme, and Preview carries it', async () => {
  const look = (selector: string) =>
    js<{ themed: number; style: string; background: string; color: string; font: string }>(`(s => ({
      themed: document.querySelectorAll('[data-palette]:not(dialog *)').length,
      style: document.body.getAttribute('style') + '|' + document.documentElement.getAttribute('style') + '|' + document.querySelector('main.mp-page').getAttribute('style'),
      background: getComputedStyle(document.body).backgroundColor,
      color: getComputedStyle(s).color,
      font: getComputedStyle(s).fontFamily,
    }))(${q(selector)})`);
  await open('draft=draft-1&palette=paper', 1280, 900);
  const paperWrite = await look('.ProseMirror');
  await open('draft=draft-1&palette=night&typeface=mono&layout=folio', 1280, 900);
  const nightWrite = await look('.ProseMirror');
  expect(nightWrite, paperWrite, 'Writing looks the same whatever the palette');
  expect(nightWrite.themed, 0, 'Writing has no data-palette');
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  const nightSource = await look('#mp-source');
  expect(nightSource.themed, 0, 'Markdown has no data-palette');
  await open('draft=draft-1&palette=paper', 1280, 900);
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  expect(nightSource, await look('#mp-source'), 'Markdown looks the same whatever the palette');
  await open('draft=draft-1&palette=night&typeface=mono&layout=folio', 1280, 900);
  await pickMode('Preview');
  await inPreview();
  const article = `${PREVIEW} article.mp-pub`;
  expect(await js(`${q(article)}.getAttribute('data-palette')`), 'night', 'Preview carries the publication palette');
  const preview = await js<{ background: string; font: string; layout: string | null; styled: boolean }>(`(a => ({ background: getComputedStyle(a).backgroundColor, font: getComputedStyle(a.querySelector('.mp-pub-body')).fontFamily, layout: a.getAttribute('data-layout'), styled: !!a.getAttribute('style') }))(${q(article)})`);
  if (preview.background === nightWrite.background || preview.font === nightWrite.font) throw new Error(`Preview is not themed: ${JSON.stringify(preview)} vs ${JSON.stringify(nightWrite)}`);
  await backToWriting();
  expect((await look('.ProseMirror')).themed, 0, 'Writing after Preview has no data-palette');
  return `write ${nightWrite.background} ${nightWrite.font}; preview ${preview.background} ${preview.font}`;
});

await check('Phone: the Markdown field grows with the page and refitting it never moves the scroll position', async () => {
  await open('draft=draft-1', 390, 844);
  await pickMode('Markdown');
  await until(`!!${q('#mp-source')}`);
  expect(await scrollers(), ['document'], 'vertical scrollers');
  await js(`scrollTo(0, document.scrollingElement.scrollHeight)`);
  await Bun.sleep(100);
  const end = await js<number>(`scrollY`);
  await js(`${q('#mp-source')}.dispatchEvent(new Event('input'))`);
  expect(await js<number>(`scrollY`), end, 'scroll after the field refits');
});

page.close();
let failed = 0;
for (const [name, ok, detail] of results) {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n      ${detail}` : ''}`);
}
const problems = page.problems;
console.log(problems.length ? `\nConsole problems or CSP violations:\n${problems.join('\n')}` : '\nNo console errors, exceptions or CSP violations.');
process.exit(failed || problems.length ? 1 : 0);
