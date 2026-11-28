// Counts the words of on-screen text on each Studio screen, as a person meets them, so a cutting
// pass on the copy can be measured before and after. Visible text only (innerText of the screen's
// container), at 1280 by 900, with a virtual passkey (test-only evidence).
//
//   BASE_PORT=8801 CDP_PORT_OFFSET=801 CHROME_PATH=... bun tests/e2e/words.ts [out.json]
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './cdp';
import { byText, chooseMode, closePublish, enter, lockStudio, openGate, openStudio, pointerClick, pressPublish, publish, q, back, newPublication, typeTitle, appendText, waitSaved, withPasskey } from './studio';

const tab = await launch(9399);
const counts: Record<string, { words: number; text: string }> = {};
const START = 'dialog[aria-labelledby="mp-start-title"]';
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';

/** Records the visible text of every element matching `selector` under `name`. */
async function measure(name: string, selector: string) {
  const text = await tab.evaluate<string>(
    `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => e.getClientRects().length > 0).map((e) => e.innerText).join('\\n').replace(/[ \\t]+/g, ' ').trim()`,
  );
  counts[name] = { words: text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length, text };
}

/** The writing page's own words: corners, notes and tools, not the draft. */
const CHROME = '.mp-corner-start, .mp-corner-end, .mp-pill-dock';

try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await withPasskey(tab);
  // The gate, on builds that have one.
  if ((await openGate(tab, '/')) === 'gate') {
    await measure('gate (no publisher)', '[data-part="gate"]');
    await enter(tab);
  } else await openStudio(tab, '/');
  await measure('writing (empty)', `${CHROME}, .mp-page`);
  await typeTitle(tab, 'Field notes');
  await appendText(tab, 'We walked to the river.');
  await waitSaved(tab);
  await pointerClick(tab, q('.mp-corner-end .mp-corner-control:not(.mp-corner-primary)'));
  await tab.until(`${q('#mp-mode-menu')}?.matches(':popover-open')`, 'the mode menu');
  await measure('mode menu', '#mp-mode-menu');
  await tab.press('Escape');
  await pointerClick(tab, q('.mp-pill [aria-label="More"]'));
  await tab.until(`${q('#mp-more-menu')}?.matches(':popover-open')`, 'the More menu');
  await measure('more menu', '#mp-more-menu');
  await tab.press('Escape');
  await chooseMode(tab, 'Preview');
  await measure('preview (chrome and notes)', 'dialog[aria-label="Preview"] .mp-corner-end, dialog[aria-label="Preview"] .mp-pub-notes');
  await pointerClick(tab, byText('dialog[aria-label="Preview"]', 'Back to writing'));
  await tab.until(`!${q('dialog[aria-label="Preview"]')}`, 'back to writing');

  await newPublication(tab, { name: 'Valley Two', until: 'name' });
  await measure('start: name', START);
  await pointerClick(tab, byText(START, 'Continue'));
  await tab.until(`${q(`${START} .mp-choices`)}`, 'the look step');
  await measure('start: look', `${START} .mp-step > :not(.mp-choices)`);
  await pointerClick(tab, byText(START, 'Continue'));
  await tab.until(`!${q(START)}?.open`, 'the publication to be made', 20_000);
  await back(tab);
  await pressPublish(tab);
  await tab.until(`${q(PUBLISH)}?.open && ${q('[data-part="publish-status"]')}?.dataset.phase !== 'Preparing'`, 'the publish dialog', 20_000);
  await measure('publish', PUBLISH);
  await publish(tab);
  await measure('published', PUBLISH);
  await closePublish(tab).catch(() => {});

  // Home (or the shelf on older builds).
  const home = await tab.evaluate<boolean>(`!!${q('[data-part="home"]')}`);
  if (!home) {
    await pointerClick(tab, q('.mp-corner-start .mp-corner-button'));
    await tab.until(`${q('dialog[data-size="panel"]')}?.open && ${q('[data-part="drafts"]')}`, 'the shelf');
    await Bun.sleep(500);
    await measure('home / shelf', 'dialog[data-size="panel"]');
    await pointerClick(tab, q('[data-part="publication"] .mp-list-row'));
  } else {
    await measure('home / shelf', '[data-part="home"]');
    await pointerClick(tab, q('[data-part="publication"] [data-part="settings"]'));
  }
  await tab.until(`${q('dialog[aria-labelledby="mp-settings-title"]')}?.open`, 'settings');
  await measure('settings (without look samples)', 'dialog[aria-labelledby="mp-settings-title"] :is(.mp-dialog-title, .mp-field, .mp-hint, .mp-dialog-actions, legend, p)');
  await tab.press('Escape');
  if (home && (await tab.evaluate<boolean>(`!!${q('#mp-account-menu [data-part="passkeys"]')}`))) {
    await pointerClick(tab, q('#mp-account-menu [data-part="passkeys"]'));
    await tab.until(`${q('dialog[data-part="passkeys"] [data-part="passkey"]')}`, 'the passkeys dialog');
    await measure('passkeys', 'dialog[data-part="passkeys"]');
    await pointerClick(tab, q('dialog[data-part="passkeys"] .mp-dialog-close'));
    // Back up, then choose that file to restore: the dialog that asks before restoring.
    const directory = mkdtempSync(join(tmpdir(), 'manifest-words-'));
    await tab.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await pointerClick(tab, q('#mp-account-menu [data-part="back-up"]'));
    await tab.until(`/^Saved /.test(${q('[data-part="home-note"]')}?.textContent ?? '')`, 'the backup');
    const filename = (await tab.evaluate<string>(`${q('[data-part="home-note"]')}.textContent.trim()`)).slice('Saved '.length, -1);
    for (let i = 0; i < 100 && !readdirSync(directory).includes(filename); i++) await Bun.sleep(50);
    const { root } = await tab.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-part="restore-file"]' });
    await tab.send('DOM.setFileInputFiles', { nodeId, files: [join(directory, filename)] });
    await tab.until(`${q('dialog[aria-labelledby="mp-restore-title"]')}?.open`, 'the restore dialog');
    await measure('restore', 'dialog[aria-labelledby="mp-restore-title"]');
    await tab.press('Escape');
  }
  if (home) {
    await pointerClick(tab, q('#mp-account-menu [data-part="remove-from-browser"]'));
    await tab.until(`${q('dialog[aria-labelledby="mp-remove-title"]')}?.open`, 'the removal dialog');
    await measure('remove everything', 'dialog[aria-labelledby="mp-remove-title"]');
  }
  if (home) {
    await tab.press('Escape');
    await lockStudio(tab);
    await measure('gate (locked)', '[data-part="gate"]');
  }
} finally {
  tab.close();
}
const total = Object.values(counts).reduce((sum, c) => sum + c.words, 0);
for (const [name, c] of Object.entries(counts)) console.log(`${String(c.words).padStart(4)}  ${name}`);
console.log(`${String(total).padStart(4)}  total`);
if (process.argv[2]) await Bun.write(process.argv[2], JSON.stringify(counts, null, 2));
