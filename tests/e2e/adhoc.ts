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
import { syntheticLargeBlob, syntheticValues, putSyntheticValues } from './large-blob';
import { openLink, publicationName, editionTitle } from './reader';
import { syntheticPrf } from './synthetic-prf';
import { prompts, countPrompts } from './prompts';
import { openFrom } from './trust-support';
import { byText, check, choosePublication, closePublish, enter, newDraft, newPublication, openGate, openStudio, pointerClick, pressPublish, publish, publishAsks, publishTo, q, STUDIO, textOf, withPasskey, writeDraft } from './studio';

const SHOTS = process.env['SHOTS'] ?? join(tmpdir(), 'adhoc-shots');
mkdirSync(SHOTS, { recursive: true });
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = '[data-part="settings-page"]';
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

/** A device whose passkey and its value can be carried to another (home.ts): SYNTHETIC large blob and PRF, test-only. */
async function device(port: number) {
  const tab = await launch(port);
  tabs.push(tab);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  const { authenticatorId } = await withPasskey(tab);
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  return { tab, authenticatorId };
}

try {
  const tab = await browser(9895);
  await countPrompts(tab);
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

  console.log('== Its settings are reachable while it holds its issue');
  await pointerClick(tab, q('[data-part="publication"][data-alone] [data-part="edition-more"]'));
  await pointerClick(tab, q('[data-part="publication"][data-alone] [data-part="settings"]'));
  await tab.until(`${q(SETTINGS)}`, 'its settings');
  check((await tab.evaluate<string>(`${q(`${SETTINGS} [data-part="name"]`)}.value`)) === 'A Postcard', 'the row\'s menu opens its publication\'s settings');
  await openStudio(tab, '/');
  await tab.until(homeReady, 'home');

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

  console.log('== Another tab sends the draft elsewhere while Publish is open');
  await newDraft(tab);
  await writeDraft(tab, { title: 'Left alone', body: 'For one reader.' });
  await pressPublish(tab);
  await choosePublication(tab, 'No publication');
  // This tab was loaded again, so its first review follows a read of the passkey.
  const readFirst = byText(PUBLISH, 'Check passkey');
  await tab.until(`${readFirst} && !${readFirst}.disabled`, '"Check passkey"', 20_000);
  await pointerClick(tab, readFirst);
  await tab.until(`${ready} && !${q(`${PUBLISH} .mp-pub-name`)}`, 'the review without a publication', 20_000);
  const asked = (await prompts(tab)).length;
  const second = await openFrom(9895, tab, `${STUDIO}/write`, `${q('.ProseMirror')}?.textContent.includes('For one reader.')`);
  const status = `${q('[data-part="publish-status"]')}?.dataset.phase`;
  const within = async (what: string, condition: string) => {
    for (let i = 0; i < 200; i++, await Bun.sleep(100)) if (await second.evaluate<boolean>(`!!(${condition})`)) return;
    throw new Error(`FAIL the second tab: ${what}: ${await second.evaluate<string>('document.body.innerText')}`);
  };
  await second.evaluate(`${q('.mp-corner-end .mp-corner-primary')}.click()`);
  const list = q(`${PUBLISH} select[data-part="publish-to"]`);
  await within('Publish to open', `${list} && !${list}.disabled && ${status} !== 'Preparing'`);
  await second.evaluate(`(() => { const s = ${list}; s.value = [...s.options].find((o) => o.textContent.trim().startsWith('Shore Notes')).value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await within('Shore Notes to be chosen', `${list} && !${list}.disabled && ${list}.selectedOptions[0].textContent.trim().startsWith('Shore Notes') && ${status} !== 'Preparing'`);
  await Bun.sleep(1_500);
  second.close();
  // What a person would do here: tap the button if the screen still offers it.
  if (await tab.evaluate<boolean>(ready)) {
    await pointerClick(tab, byText(PUBLISH, 'Sign and publish'));
    await Bun.sleep(3_000);
  }
  check((await publishAsks(tab)) && (await publishTo(tab))?.chosen === '' && !(await tab.evaluate<boolean>(ready)), `the first tab asks which publication again: ${await textOf(tab, PUBLISH)}`);
  check((await prompts(tab)).length === asked, 'with no passkey prompt');
  await shoot(tab, 'asks-again');
  await choosePublication(tab, 'No publication');
  await tab.until(`${ready} && !${q(`${PUBLISH} .mp-pub-name`)}`, 'the review without a publication again', 20_000);
  // The same publication under another name: its head would no longer be an issue alone (DESIGN 34.8).
  const third = await openFrom(9895, tab, `${STUDIO}/`, 'window.manifest');
  const renamed = await third.evaluate<string>(`(async () => {
    const call = async (operation, params) => {
      const answer = await window.manifest.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
      if (!answer.ok) throw new Error(operation + ': ' + JSON.stringify(answer.error));
      return answer.data;
    };
    const { projectId } = (await call('project.list', { cursor: null, limit: 1 })).items[0];
    const { publicationId, settingsRevision, description, branding } = (await call('publication.list', { projectId, cursor: null, limit: 50 })).items.map(({ publication }) => publication).find((publication) => publication?.title === 'Left alone');
    return (await call('publication.update', { projectId, publicationId, expectedRevision: settingsRevision, title: 'Renamed', description, branding })).publication.publication.title;
  })()`);
  check(renamed === 'Renamed', 'another tab renames the publication made for the issue');
  await Bun.sleep(1_500);
  third.close();
  check((await publishAsks(tab)) && !(await tab.evaluate<boolean>(ready)) && (await prompts(tab)).length === asked, `the first tab asks again, with no prompt: ${await textOf(tab, PUBLISH)}`);
  await choosePublication(tab, 'No publication');
  await tab.until(`${ready} && !${q(`${PUBLISH} .mp-pub-name`)}`, 'the review under its own title', 20_000);
  const leftAlone = await publish(tab);
  await closePublish(tab);
  await openStudio(tab, '/');
  await tab.until(homeReady, 'home');
  check((await groups(tab)).alone.includes('Left alone'), 'chosen again, the issue is published on its own');
  await openLink(tab, leftAlone);
  check((await editionTitle(tab)) === 'Left alone' && (await publicationName(tab)) === '', 'and its page has no publication');

  console.log('== The draft moves to a publication whose newest issue says the same, then is renamed');
  await openStudio(tab, '/');
  await newDraft(tab);
  await writeDraft(tab, { title: 'Ebb', body: 'The water went out again.' });
  await pressPublish(tab);
  check((await publishTo(tab))?.chosen === 'Shore Notes', 'it starts in Shore Notes, which has an issue');
  await tab.until(`${readFirst} && !${readFirst}.disabled`, '"Check passkey"', 20_000);
  await pointerClick(tab, readFirst);
  await tab.until(ready, 'the review', 20_000);
  const before = (await prompts(tab)).length;
  /** Another tab writes the newest draft; then the person taps the button, if the screen still offers it. */
  const elsewhere = async (changes: string) => {
    const other = await openFrom(9895, tab, `${STUDIO}/`, 'window.manifest');
    await other.evaluate(`(async () => {
      const call = async (operation, params) => {
        const answer = await window.manifest.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
        if (!answer.ok) throw new Error(operation + ': ' + JSON.stringify(answer.error));
        return answer.data;
      };
      const { projectId } = (await call('project.list', { cursor: null, limit: 1 })).items[0];
      const alone = (await call('publication.list', { projectId, cursor: null, limit: 50 })).items.map(({ publication }) => publication).find((publication) => publication?.title === 'Left alone').publicationId;
      const { items } = await call('draft.list', { projectId, publicationId: null, cursor: null, limit: 50 });
      const { draft } = await call('draft.read', { projectId, draftId: items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0].id });
      await call('draft.write', { projectId, draftId: draft.id, expectedRevision: draft.revision, title: draft.title, markdown: draft.markdown, publicationId: draft.publicationId, ...(${changes}) });
    })()`);
    await Bun.sleep(1_500);
    other.close();
    if (await tab.evaluate<boolean>(ready)) {
      await pointerClick(tab, byText(PUBLISH, 'Sign and publish'));
      await Bun.sleep(3_000);
    }
  };
  await elsewhere(`{ publicationId: alone, title: 'Left alone', markdown: 'For one reader.' }`);
  check((await publishAsks(tab)) && (await publishTo(tab))?.chosen === '', `it asks again, and does not show the newest issue of Shore Notes as this one: ${await textOf(tab, PUBLISH)}`);
  await choosePublication(tab, 'No publication');
  await tab.until(`${ready} && !${q(`${PUBLISH} .mp-pub-name`)}`, 'the review without a publication again', 20_000);
  await elsewhere(`{ title: 'Undertow' }`);
  check((await publishAsks(tab)) && (await prompts(tab)).length === before, `renamed in another tab, it asks again, with no prompt: ${await textOf(tab, PUBLISH)}`);
  await choosePublication(tab, 'No publication');
  await tab.until(`${ready} || (${q('[data-part="publish-status"]')}?.dataset.phase === 'Choosing')`, 'the choice to settle', 20_000);
  check(await tab.evaluate<boolean>(ready), 'chosen once more, it is ready under the new title');
  await publish(tab);
  await closePublish(tab);
  await openStudio(tab, '/');
  await tab.until(homeReady, 'home');
  check((await groups(tab)).alone.includes('Undertow'), 'and is published on its own as "Undertow"');

  console.log('== With no publication at all');
  const other = await browser(9896);
  await openStudio(other, '/', { publication: 'Unused' });
  await openStudio(other, '/');
  if (!(await other.evaluate<boolean>(homeReady))) await pointerClick(other, q('.mp-corner-start .mp-corner-button'));
  await other.until(homeReady, 'home', 15_000);
  await pointerClick(other, q('[data-part="publication"] [data-part="settings"]'));
  await other.until(`${q(SETTINGS)}`, 'the settings');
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

  console.log('== On another device, which has no mark');
  const one = await device(9897);
  await openStudio(one.tab, '/', { publication: 'Harbour' });
  await writeDraft(one.tab, { title: 'By hand', body: 'Carried by the passkey.' });
  await pressPublish(one.tab);
  await choosePublication(one.tab, 'No publication');
  await one.tab.until(`${ready} && !${q(`${PUBLISH} .mp-pub-name`)}`, 'the review without a publication', 20_000);
  await publish(one.tab);
  await closePublish(one.tab);
  const two = await device(9898);
  const { credentials } = await one.tab.send('WebAuthn.getCredentials', { authenticatorId: one.authenticatorId });
  for (const credential of credentials) await two.tab.send('WebAuthn.addCredential', { authenticatorId: two.authenticatorId, credential });
  await openGate(two.tab, '/');
  await putSyntheticValues(two.tab, await syntheticValues(one.tab));
  await openGate(two.tab, '/');
  await enter(two.tab, { signIn: true });
  await two.tab.until(homeReady, 'home on the second device', 20_000);
  listed = await groups(two.tab);
  check(listed.alone.join() === 'By hand' && !listed.zines.includes('By hand'), `the signed records list it apart there (${JSON.stringify(listed)})`);
  const share = '[data-part="publication"][data-alone] [data-part="copy-link"]';
  await two.tab.until(`${q(share)} && !${q(share)}.disabled`, 'Copy link', 20_000);
  if (await two.tab.evaluate<boolean>(`${q(share)}.hasAttribute('data-sign')`)) {
    const signs = '[data-part="publication"][data-alone] [data-part="signs"]';
    await two.tab.until(q(signs), 'the line naming what Copy link signs', 20_000);
    check(await two.tab.evaluate<boolean>(`${q(signs)}.checkVisibility() && ${q(signs)}.textContent.includes('By hand')`), 'what the first tap signs is named on screen');
    await shoot(two.tab, 'second-device');
    await pointerClick(two.tab, q(share));
    await two.tab.until(`${q(share)} && !${q(share)}.hasAttribute('data-sign') && ${homeReady}`, 'the head signed', 30_000);
    check(!(await two.tab.evaluate<boolean>(`!!${q(signs)}`)), 'once Copy link has signed, nothing is left to name');
  } else {
    await shoot(two.tab, 'second-device');
    console.log('     its head arrived proven: no prompt to name');
  }

  for (const each of tabs) check(each.problems.length === 0, `no page error (${each.problems.join(' | ')})`);
  console.log(`PASS adhoc journey; screenshots in ${SHOTS}`);
} finally {
  for (const each of tabs) each.close();
}
