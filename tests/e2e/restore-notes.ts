// DESIGN 29.8 in Studio: restoring a backup older than a deletion names the deleted publication in the restore
// dialog before Restore, and the publication stays deleted. Chromium's virtual authenticator with the synthetic
// large blob: test-only evidence, never a real device.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';
import { call, commit, projectOf, publishEntry } from './bridge';
import { syntheticLargeBlob } from './large-blob';
import { check, checkPasskey, closePublish, openStudio, pointerClick, publish, q, textOf, withPasskey, writeDraft } from './studio';
import { answerDialogs } from './trust-support';

const RESTORE = 'dialog[aria-labelledby="mp-restore-title"]';
const NOTE = '"Gone" was deleted here. It stays deleted.';
const OUT = join(import.meta.dir, 'out/restore-notes');
mkdirSync(OUT, { recursive: true });
const FILES = mkdtempSync(join(tmpdir(), 'manifest-restore-notes-'));

/** "Back up" in home's account menu: the path of the file the browser saved. */
async function backUp(tab: Tab) {
  const directory = mkdtempSync(join(FILES, 'download-'));
  await tab.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  await pointerClick(tab, q('#mp-account-menu [data-part="back-up"]'));
  await tab.until(`/^Saved .+\\.manifest-project\\.$/.test(${q('[data-part="home-note"]')}?.textContent.trim() ?? '')`, 'the saved line', 20_000);
  const line = await textOf(tab, '[data-part="home-note"]');
  const filename = line.slice('Saved '.length, -1);
  for (let attempt = 0; attempt < 100 && !readdirSync(directory).includes(filename); attempt++) await Bun.sleep(50);
  check(readFileSync(join(directory, filename))[0] === 0x1f, `"Back up" saved ${filename}`);
  return join(directory, filename);
}

async function chooseFile(tab: Tab, path: string) {
  const { root } = await tab.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-part="restore-file"]' });
  await tab.send('DOM.setFileInputFiles', { nodeId, files: [path] });
}

const notesShown = (tab: Tab) => tab.evaluate<string[]>(`[...document.querySelectorAll('${RESTORE} [data-part="restore-notes"] li')].map((li) => li.textContent.trim())`);

const tab = await launch(9480);
const dialogs = await answerDialogs(9480);
try {
  await withPasskey(tab);
  await syntheticLargeBlob(tab);
  await openStudio(tab, '/', { publication: 'Zine' });
  await writeDraft(tab, { title: 'Z1', body: 'From the river.' });
  await publish(tab);
  await closePublish(tab);
  const projectId = await projectOf(tab);
  const revision = (await call(tab, 'publisher.read', { projectId })).projectRevision;
  const publisherId = (await call(tab, 'publisher.read', { projectId })).publisher.publisherId;
  const created = await call(tab, 'publication.create', { projectId, expectedRevision: revision, publisherId, title: 'Gone', description: '', branding: null });
  const goneId = created.publication.publicationId as string;
  await publishEntry(tab, projectId, goneId, 'G1', '# G1\n\nSoon deleted.');
  await openStudio(tab, '/');
  const older = await backUp(tab);
  // This tab was loaded again, so it holds no key (DESIGN 32.19 part 5): the close over the bridge needs a read first.
  await checkPasskey(tab);

  const { ceremony } = await call(tab, 'publication.prepareClose', { projectId, publicationId: goneId });
  await commit(tab, 'ceremony.commit', { projectId, ceremonyId: ceremony.ceremonyId });
  await openStudio(tab, '/');
  const titles = async () => (await call(tab, 'publication.list', { projectId, cursor: null, limit: 9 })).items.map((p: { title: string }) => p.title);
  check(!(await titles()).includes('Gone'), '"Gone" is deleted before the restore');

  await pointerClick(tab, q('#mp-account-menu [data-part="restore"]'));
  await chooseFile(tab, older);
  await tab.until(`${q(RESTORE)}?.open`, 'the restore dialog');
  const shown = await notesShown(tab);
  check(shown.includes(NOTE), `the dialog names the deleted publication before Restore: ${JSON.stringify(shown)}`);
  for (const width of [320, 390, 768, 1280]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
    await Bun.sleep(300);
    const wide = await tab.evaluate<number>('document.documentElement.scrollWidth');
    check(wide <= width, `at ${width} px the page is ${wide} px wide`);
    await tab.screenshot(join(OUT, `restore-notes-${width}.png`));
  }
  await tab.send('Emulation.clearDeviceMetricsOverride');
  await pointerClick(tab, q(`${RESTORE} [data-part="restore"]`));
  await tab.until(`${q('[data-part="home-note"]')}?.textContent.trim() === 'Restored.'`, 'the restore', 20_000);
  check(!(await titles()).includes('Gone'), '"Gone" stays deleted after the restore');
  check((await call(tab, 'identity.read', { projectId })).passkey === 'stale', 'the copy is stale after the restore');
  check(tab.problems.length === 0, `no console errors or CSP violations${tab.problems.length ? `: ${tab.problems.join(' | ')}` : ''}`);
  console.log('ok   restore-notes');
} finally {
  dialogs.close();
  tab.close();
}
