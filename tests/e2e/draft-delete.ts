// Deleting a draft from Studio's home, through the screen: a draft row's More menu holds Delete, it
// asks once by the draft's title, Cancel keeps the draft, Delete removes it, and a reload still lists
// only the other. Deleting a draft makes no passkey prompt: a draft is never in what the passkey
// stores, so nothing is written (the owner's rule is that a write to the passkey prompts; an entry's
// delete does, DESIGN 29.6). Layout is checked at 320, 390, 768 and 1280 with the menu and the question open.
//
// Evidence class: Chromium's virtual authenticator in headless Chromium. Test-only.
//
//   CDP_PORT_OFFSET=952 CHROME_PATH=... bun tests/e2e/draft-delete.ts
//
// Environment: BASE_PORT (8787), CDP_PORT_OFFSET, SHOTS (draft-delete-shots in the temporary folder).
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';
import { clearPrompts, countPrompts, prompts } from './prompts';

process.env['CDP_PORT_OFFSET'] ??= '952';
const SHOTS = process.env['SHOTS'] ?? join(tmpdir(), 'draft-delete-shots');
mkdirSync(SHOTS, { recursive: true });
const { check, goHome, homeDrafts, newDraft, openStudio, pointerClick, q, withPasskey, writeDraft } = await import('./studio');

const WIDTHS = [320, 390, 768, 1280];
const DIALOG = 'dialog[aria-labelledby^="mp-draft-delete-"]';
const row = (title: string) => `[...document.querySelectorAll('[data-part="draft"]')].find((r) => r.querySelector('.mp-list-title').textContent.trim() === ${JSON.stringify(title)})`;
const menuOf = (title: string) => `document.getElementById(${row(title)}.querySelector('[data-part="draft-more"]').getAttribute('aria-controls'))`;

async function size(tab: Tab, width: number) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 700 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 700 });
}

async function wide(tab: Tab, label: string) {
  const over = await tab.evaluate<number>(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(over <= 0, `${label}: no sideways overflow (${over})`);
}

const tab = await launch(9411);
await countPrompts(tab);
await withPasskey(tab);
await size(tab, 390);

await openStudio(tab);
await writeDraft(tab, { title: 'Keep me', body: 'This draft stays.' });
await newDraft(tab);
await writeDraft(tab, { title: 'Delete me', body: 'This draft goes.' });
await goHome(tab);
check((await homeDrafts(tab)).join('|') === 'Delete me|Keep me' || (await homeDrafts(tab)).join('|') === 'Keep me|Delete me', `home lists both drafts: ${(await homeDrafts(tab)).join(', ')}`);

for (const width of WIDTHS) {
  await size(tab, width);
  await wide(tab, `${width} home`);
  await pointerClick(tab, `${row('Delete me')}.querySelector('[data-part="draft-more"]')`);
  await tab.until(`${menuOf('Delete me')}.matches(':popover-open')`, 'the draft menu');
  const items = await tab.evaluate<string[]>(`[...${menuOf('Delete me')}.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent.trim())`);
  check(items.join('|') === 'Delete', `the menu holds Delete only: ${items.join(', ')}`);
  await tab.screenshot(join(SHOTS, `menu-${width}.png`));
  await pointerClick(tab, `${menuOf('Delete me')}.querySelector('[data-part="draft-delete"]')`);
  await tab.until(`${q(DIALOG)}?.open`, 'the question');
  check((await tab.evaluate<string>(`${q(DIALOG)}.querySelector('h2').textContent.trim()`)) === 'Delete “Delete me”?', 'the question names the draft by its title');
  const buttons = await tab.evaluate<string[]>(`[...${q(DIALOG)}.querySelectorAll('button')].map((b) => b.textContent.trim())`);
  check(buttons.join('|') === 'Cancel|Delete', `the question has Cancel and Delete: ${buttons.join(', ')}`);
  await wide(tab, `${width} question`);
  await tab.screenshot(join(SHOTS, `question-${width}.png`));
  await pointerClick(tab, `${q(DIALOG)}.querySelector('button')`);
  await tab.until(`!${q(DIALOG)}.open`, 'Cancel to close the question');
  check((await homeDrafts(tab)).length === 2, `${width}: Cancel keeps both drafts`);
}

await size(tab, 390);
await clearPrompts(tab);
await pointerClick(tab, `${row('Delete me')}.querySelector('[data-part="draft-more"]')`);
await tab.until(`${menuOf('Delete me')}.matches(':popover-open')`, 'the draft menu');
await pointerClick(tab, `${menuOf('Delete me')}.querySelector('[data-part="draft-delete"]')`);
await tab.until(`${q(DIALOG)}?.open`, 'the question');
await pointerClick(tab, `${q(DIALOG)}.querySelector('[data-part="draft-delete-confirm"]')`);
await tab.until(`document.querySelectorAll('[data-part="draft"]').length === 1`, 'the draft to leave home', 15_000);
check((await homeDrafts(tab)).join('|') === 'Keep me', 'home lists only the other draft');
check((await prompts(tab)).length === 0, `deleting a draft makes no passkey prompt (${(await prompts(tab)).length})`);
await tab.screenshot(join(SHOTS, 'after-390.png'));

await tab.send('Page.reload');
await tab.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`, 'home after a reload', 15_000);
check((await homeDrafts(tab)).join('|') === 'Keep me', 'after a reload the deleted draft is still gone');
check(tab.problems.length === 0, `no console errors or CSP violations: ${tab.problems.join('; ')}`);
console.log('draft-delete: ok');
tab.close();
process.exit(0);
