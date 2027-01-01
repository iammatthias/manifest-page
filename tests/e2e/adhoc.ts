// An issue without a publication (DESIGN 34.8), through the screens, on a Worker (BASE_PORT):
// "No publication" in "Publish to", its page in the reader, Studio's home, a draft that follows, the
// duplicate-name check, deleting it, and starting with no publication at all.
//
//   BASE_PORT=8901 CDP_PORT_OFFSET=140 CHROME_PATH=... bun tests/e2e/adhoc.ts
//
// Environment: BASE_PORT (8787), CDP_PORT_OFFSET, SHOTS (adhoc-shots in the temporary folder).
// Evidence class: Chromium's virtual authenticator, which is not a real passkey provider.
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';
import { openLink, publicationName, editionTitle } from './reader';
import { byText, check, choosePublication, closePublish, newDraft, newPublication, openStudio, pointerClick, pressPublish, publish, publishTo, q, textOf, withPasskey, writeDraft } from './studio';

const SHOTS = process.env['SHOTS'] ?? join(tmpdir(), 'adhoc-shots');
mkdirSync(SHOTS, { recursive: true });
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
const ready = `!!${byText(PUBLISH, 'Sign and publish')} && !${byText(PUBLISH, 'Sign and publish')}.disabled`;

async function shoot(tab: Tab, name: string) {
  for (const [width, height] of [[390, 844], [1280, 900]] as const) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await Bun.sleep(300);
    check(!(await tab.evaluate<boolean>('document.documentElement.scrollWidth > innerWidth')), `${name} at ${width}: no sideways overflow`);
    await tab.screenshot(join(SHOTS, `${name}-${width}.png`));
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
}

const expires = (tab: Tab, index: number) =>
  tab.evaluate(`(() => { const s = ${q(`${PUBLISH} [data-part="expires"]`)}; s.selectedIndex = ${index}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
/** Home's two lists, each group by the name in its heading. */
const groups = (tab: Tab) =>
  tab.evaluate<{ zines: string[]; alone: string[]; label: string | null }>(
    `(() => { const names = (s) => [...document.querySelectorAll(s)].map((e) => e.querySelector('h2, h3').textContent.trim()); return { zines: names('[data-part="publication"]:not([data-alone])'), alone: names('[data-part="publication"][data-alone]'), label: ${q('[data-part="issues-alone"]')}?.textContent.trim() ?? null }; })()`,
  );
const number = (tab: Tab) => textOf(tab, '.mp-pub-number');

const tabs: Tab[] = [];
async function browser(port: number) {
  const tab = await launch(port);
  tabs.push(tab);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await withPasskey(tab);
  return tab;
}

try {
  const tab = await browser(9895);
  await openStudio(tab, '/', { publication: 'Shore Notes' });

  console.log('== "No publication" in "Publish to"');
  await writeDraft(tab, { title: 'A Postcard', body: 'Wish you were here.' });
  await pressPublish(tab);
  const offered = await publishTo(tab);
  check(offered?.chosen === 'Shore Notes' && offered.options.join('|') === 'Shore Notes|No publication', `"Publish to" offers the publication and "No publication" (${JSON.stringify(offered)})`);
  await choosePublication(tab, 'No publication');
  await tab.until(`${ready} && !${q(`${PUBLISH} .mp-pub-name`)}`, 'the review without a publication', 20_000);
  check((await publishTo(tab))?.chosen === 'No publication' && (await number(tab)) === '', 'the card has no publication name and no number');
  check(!(await tab.evaluate<boolean>(`!!${q('[data-part="title-stays"]')}`)), 'an issue that does not expire says nothing about its title');
  await expires(tab, 1);
  await tab.until(`${q('[data-part="title-stays"]')} && ${ready}`, 'the note under an expiry', 20_000);
  check((await textOf(tab, '[data-part="title-stays"]')) === 'The title stays in your account after the issue expires.', 'an expiring one says the title stays');
  await shoot(tab, 'publish-alone');
  await expires(tab, 0);
  await tab.until(`!${q('[data-part="title-stays"]')} && ${ready}`, 'forever again', 20_000);
  const link = await publish(tab);
  await shoot(tab, 'published-alone');
  await closePublish(tab);

  console.log('== Home lists it apart');
  let listed = await groups(tab);
  check(listed.zines.join() === 'Shore Notes' && listed.alone.join() === 'A Postcard' && listed.label === 'No publication', `home lists the issue apart (${JSON.stringify(listed)})`);
  await shoot(tab, 'home-alone');

  console.log('== The reader shows the issue alone');
  await openLink(tab, link);
  check((await editionTitle(tab)) === 'A Postcard' && (await publicationName(tab)) === '' && (await number(tab)) === '', 'its page has the title, no masthead and no number');
  await shoot(tab, 'reader-alone');

  console.log('== A later draft goes to the publication, and its page keeps the frame');
  await openStudio(tab, '/');
  await newDraft(tab);
  await writeDraft(tab, { title: 'Tide', body: 'The water came up to the steps.' });
  await pressPublish(tab);
  check((await publishTo(tab))?.chosen === 'Shore Notes', 'the newest publication, the single issue\'s, is not assumed');
  const framed = await publish(tab);
  await closePublish(tab);
  await openLink(tab, framed);
  check((await publicationName(tab)) === 'Shore Notes' && (await number(tab)) === 'No. 1', 'an issue of a publication under another name keeps its masthead and number');
  await shoot(tab, 'reader-framed');

  console.log('== Without the mark, the signed records say it');
  await openStudio(tab, '/');
  const [key, mark] = await tab.evaluate<[string, string]>(`Object.entries(localStorage).find(([k]) => k.startsWith('manifest.studio.standalone.'))`);
  await tab.evaluate(`localStorage.removeItem(${JSON.stringify(key)})`);
  await openStudio(tab, '/');
  await tab.until(homeReady, 'home');
  listed = await groups(tab);
  check(listed.alone.join() === 'A Postcard' && listed.zines.join() === 'Shore Notes', `home still lists it apart (${JSON.stringify(listed)})`);

  // With the entry gone the rule has nothing to read, so the mark goes back for what follows.
  await tab.evaluate(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(mark)})`);

  console.log('== Its title does not take a name');
  await newPublication(tab, { name: 'A Postcard' });
  listed = await groups(tab);
  check([...listed.zines].sort().join() === 'A Postcard,Shore Notes' && listed.alone.join() === 'A Postcard', `a publication may take the single issue's title (${JSON.stringify(listed)})`);

  console.log('== Deleting the issue closes nothing');
  await pointerClick(tab, q('[data-part="publication"][data-alone] [data-part="edition-more"]'));
  await pointerClick(tab, q('[data-part="publication"][data-alone] [data-part="edition-delete"]'));
  const confirm = '[data-part="publication"][data-alone] [data-part="edition-delete-confirm"]';
  await tab.until(`${q(confirm)} && !${q(confirm)}.disabled`, 'the delete', 20_000);
  await pointerClick(tab, q(confirm));
  await tab.until(`!${q('[data-part="publication"][data-alone] [data-part="edition"]')} && ${homeReady}`, 'the issue gone', 20_000);
  await openStudio(tab, '/');
  await tab.until(homeReady, 'home');
  listed = await groups(tab);
  check(listed.alone.join() === 'A Postcard' && (await textOf(tab, '[data-part="publication"][data-alone]')).includes('No issues'), `its empty publication is still there after a reload (${JSON.stringify(listed)})`);
  check(await tab.evaluate<boolean>(`!!${q('[data-part="publication"][data-alone] [data-part="settings"]')}`), 'with its settings, where it can be closed');
  await shoot(tab, 'home-alone-empty');

  console.log('== With no publication at all');
  const other = await browser(9896);
  await openStudio(other, '/', { publication: 'Unused' });
  await openStudio(other, '/');
  if (!(await other.evaluate<boolean>(homeReady))) await pointerClick(other, q('.mp-corner-start .mp-corner-button'));
  await other.until(homeReady, 'home', 15_000);
  await pointerClick(other, q('[data-part="publication"] [data-part="settings"]'));
  await other.until(`${q(SETTINGS)}?.open`, 'the settings');
  await pointerClick(other, q('[data-part="delete-publication"]'));
  await other.until(`${q('[data-part="delete-publication-confirm"]')} && !${q('[data-part="delete-publication-confirm"]')}.disabled`, 'the confirm');
  await pointerClick(other, q('[data-part="delete-publication-confirm"]'));
  await other.until(`!${q('[data-part="publication"]')} && ${homeReady}`, 'no publication left', 20_000);
  await newDraft(other);
  await writeDraft(other, { title: 'Only this', body: 'One page.' });
  check((await pressPublish(other)) === 'start', 'Publish asks for a publication name');
  await shoot(other, 'start-alone');
  await pointerClick(other, q('[data-part="no-publication"]'));
  await other.until(`${q(`${PUBLISH} select[data-part="publish-to"]`)}?.value === 'none'`, 'the publish dialog on "No publication"', 20_000);
  const only = await publish(other);
  await closePublish(other);
  await openLink(other, only);
  check((await editionTitle(other)) === 'Only this' && (await publicationName(other)) === '', '"No publication" publishes it on its own');

  for (const each of tabs) check(each.problems.length === 0, `no page error (${each.problems.join(' | ')})`);
  console.log(`PASS adhoc journey; screenshots in ${SHOTS}`);
} finally {
  for (const each of tabs) each.close();
}
