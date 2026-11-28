// Fix review 3, R3-1 and R3-2: what "Look" does with what a passkey provider planted, in headless
// Chromium against the owner's preview (BASE_PORT, default 8787). Rewritten for the PRF-keyed value (DESIGN 32.19).
//
//   A. A whole publication planted in the passkey's value, under the SAME NAME as the writer's own,
//      with an id that sorts last. The provider holds no key, so it keeps the envelope it found and changes the body
//      behind it (provider.ts `rewrite`): the tag fails and the value is refused WHOLE. BEFORE the PRF key home listed the
//      planted one "Not signed here", "Publish to" offered it, and Look on it said "Not signed here. Change the look from
//      home." NOW none of that is drawn: home lists the writer's own "Zine" alone, Publish and Look aim at it, "Publish to"
//      offers nothing planted, and no prompt writes the passkey.
//   B. A look planted over the writer's own publication (the same entries, a head with no proof), the same way. BEFORE the
//      PRF key Look named it "Not signed here: Look", "Sign" drew "Also signs: Look (ground, layout, accent, mark)" and home's
//      "Sign" signed it. NOW the value is refused whole: Look shows the writer's own look, no "Sign" is offered on home, and the
//      delete confirm names nothing to sign besides the deletion.
//
// Evidence class: Chromium's virtual authenticator, with the SYNTHETIC large blob of large-blob.ts.
// Not evidence about Safari, a real device or a real passkey provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=1583 bun tests/e2e/look-planted.ts
//   OUT (default tests/e2e/out/look-planted) holds the screenshots.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { compareDigests, encodeBase64Url, publicationIdOf } from '../../packages/protocol/src/index';
import { recordHash2, type EditionRecord2, type PointerContent, type PublicationRecord2, type Value } from '../../packages/protocol/src/v2/index';
import { appendLeaf } from '../../packages/core/src/v2/state';
import { projectOf } from './bridge';
import { launch, type Tab } from './cdp';
import { SYNTHETIC_BLOB, putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { clearPrompts, countPrompts, prompts } from './prompts';
import { readValue, rewrite as providerRewrite } from './provider';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';

const { q, byText, pointerClick, check } = S;
const OUT = resolve(process.env['OUT'] ?? 'tests/e2e/out/look-planted');
mkdirSync(OUT, { recursive: true });

const LOOK = 'dialog[aria-labelledby="mp-settings-title"]';
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
const sections = `[...document.querySelectorAll('[data-part="publication"]')]`;
const sectionOf = (id: string) => `document.getElementById(${JSON.stringify(`mp-pub-${id}`)})?.closest('[data-part="publication"]')`;
const fromStandard = (text: string) => Uint8Array.from(Buffer.from(text, 'base64'));
const toStandard = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const count = async (tab: Tab) => (await prompts(tab)).length;
const WIDTHS = [320, 390, 768, 1280];

/** Each get() records the lines Covers.svelte has on the screen at that moment. */
const SHOWN_SHIM = `(() => {
  const get = navigator.credentials.get.bind(navigator.credentials);
  navigator.credentials.get = (options) => {
    try {
      const list = JSON.parse(sessionStorage.getItem('__shown') || '[]');
      const text = (part) => [...document.querySelectorAll('[data-part="' + part + '"]')].filter((e) => e.checkVisibility()).map((e) => e.textContent.replace(/\\s+/g, ' ').trim());
      list.push({ also: text('unsigned'), signs: text('signs') });
      sessionStorage.setItem('__shown', JSON.stringify(list));
    } catch {}
    return get(options);
  };
})();`;
const shownAtPrompts = (tab: Tab) => tab.evaluate<{ also: string[]; signs: string[] }[]>(`JSON.parse(sessionStorage.getItem('__shown') || '[]')`);

/** The provider's move: the value on the passkey is replaced, with no key: its body changed, its envelope kept, so its tag fails. */
async function rewrite(tab: Tab, change: (value: Value) => Promise<Value>) {
  const values = await syntheticValues(tab);
  const key = Object.keys(values).find((k) => k.startsWith(SYNTHETIC_BLOB))!;
  await putSyntheticValues(tab, { [key]: toStandard(await providerRewrite(tab, key.slice(SYNTHETIC_BLOB.length), fromStandard(values[key]!), change)) });
  await clearPrompts(tab); // the test's own get() with PRF, to open the value, is not a Studio prompt
}
/** What the passkey holds, byte for byte. */
const heldBytes = async (tab: Tab) => JSON.stringify(await syntheticValues(tab));

async function relock(tab: Tab) {
  await S.lockStudio(tab);
  await S.enter(tab);
  if ((await S.studioPage(tab)) === 'writing') await S.goHome(tab);
  await tab.until(homeReady, 'home', 20_000);
}

/** "Look" in the mode menu, and the dialog open, whatever it holds. */
async function pressLook(tab: Tab) {
  await S.click(tab, '.mp-corner-end .mp-corner-control:not(.mp-corner-primary)');
  await tab.until(`${q('#mp-mode-menu')}?.matches(':popover-open')`, 'the mode menu');
  await pointerClick(tab, byText('#mp-mode-menu', 'Look'));
  await tab.until(`${q(LOOK)}?.open`, 'the look dialog', 15_000);
}

async function shots(tab: Tab, name: string, box = q(LOOK)) {
  for (const width of WIDTHS) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 700 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 700 });
    await Bun.sleep(250);
    check(await tab.evaluate<boolean>(`document.documentElement.scrollWidth <= window.innerWidth && ${box}.scrollWidth <= ${box}.clientWidth + 1`), `${name}: nothing is wider than ${width}`);
    await tab.screenshot(`${OUT}/${name}-${width}.png`);
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
}

const tab = await launch(9827);
try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: SHOWN_SHIM });
  await S.withPasskey(tab);
  await S.openStudio(tab, '/', { publication: 'Zine' });
  await S.writeDraft(tab, { title: 'Z1', body: 'Z1, written here.' });
  await S.publish(tab);
  await S.closePublish(tab);
  await S.goHome(tab).catch(() => {});
  await tab.until(homeReady, 'home', 20_000);
  const zineId = await tab.evaluate<string>(`${sections}[0].querySelector('h2').id.replace(/^mp-pub-/, '')`);

  // ---- A. A whole publication planted under the writer's own name
  let plantedId = '';
  await rewrite(tab, async (value) => {
    const p = value.publications[0]!;
    const template = value.content.find((c) => c.kind === 'document') as object;
    let seed = '';
    // The list is in id order, and a draft with no publication goes to the last: the provider grinds an id that sorts last.
    do {
      seed = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      plantedId = await publicationIdOf(p.publication.publication.publisherId, seed);
    } while (compareDigests(plantedId, zineId) <= 0);
    const createdAt = new Date(Date.parse(p.createdAt) + 1000).toISOString();
    const other: PublicationRecord2 = { ...p.publication.publication, seed, publicationId: plantedId, revision: 1, previous: null, title: 'Zine', description: 'Run by the provider' };
    const document = { ...template, html: '<p>Planted text</p>' } as PointerContent;
    const first: EditionRecord2 = { v: 1, kind: 'edition', publisherId: other.publisherId, publicationId: plantedId, sequence: 1, previous: null, title: 'Planted first', createdAt, publicationHash: await recordHash2(other), documentHash: await recordHash2(document as never), assetHashes: [], sourceHash: null };
    const firstId = await recordHash2(first);
    const edge = await appendLeaf(0, [], firstId);
    const whole = { revision: 1, createdAt, proof: null, base: null, deleted: [], publication: { publication: other, size: 1, last: firstId, peaks: edge.edge, editions: { from: 0, previous: null, peaks: [], records: [first] } } };
    const publications = [...value.publications, whole].sort((x, y) => compareDigests(x.publication.publication.publicationId, y.publication.publication.publicationId));
    return { ...value, publications, content: [...value.content, document] } as Value;
  });
  // A browser that never published: a second device, where nothing says which publication was used last.
  await tab.evaluate(`localStorage.removeItem('manifest.studio.last-publication.' + ${JSON.stringify(await projectOf(tab))})`);
  await relock(tab);
  await tab.until(homeReady, 'home', 20_000);
  await Bun.sleep(800);
  check((await tab.evaluate<string[]>(`${sections}.map((p) => p.querySelector('.mp-pub-name').textContent.trim())`)).join('|') === 'Zine' && !(await tab.evaluate<boolean>(`!!${sectionOf(plantedId)}`)), 'home lists the writer\'s own "Zine" alone: the planted publication is refused with the value that carried it');
  check(!(await tab.evaluate<boolean>(`!!document.querySelector('[data-part="not-signed"]')`)), 'nothing is marked "Not signed here"');
  const refusedA = await heldBytes(tab);

  await S.newDraft(tab);
  await S.writeDraft(tab, { title: 'My next entry', body: 'Words.' });
  let before = await count(tab);
  await pressLook(tab);
  await Bun.sleep(600);
  check((await S.textOf(tab, '#mp-settings-title')) === 'Zine', 'the look dialog is titled with the publication it would change');
  check(await tab.evaluate<boolean>(`!${q(`${LOOK} [data-part="look-not-signed"]`)} && !!${q(`${LOOK} [data-part="settings-save"]`)}`), "Look from a new draft opens the writer's own publication");
  await shots(tab, 'own-look');
  await pointerClick(tab, byText(LOOK, 'Cancel'));
  await tab.until(`!${q(LOOK)}.open`, 'the look dialog to close');
  check((await count(tab)) === before, 'opening and closing it makes no passkey prompt');

  // Publish goes to the writer's own, and offers nothing planted.
  check((await S.pressPublish(tab)) === 'publish', 'Publish opens for the draft');
  const signButton = q(`${PUBLISH} [data-part="sign"]`);
  await tab.until(`${signButton} && !${signButton}.disabled`, '"Sign and publish" for the writer\'s own publication', 20_000);
  const options = await tab.evaluate<string[]>(`[...(${q(`${PUBLISH} [data-part="publish-to"]`)}?.options ?? [])].map((o) => o.value)`);
  check(!options.includes(plantedId), `"Publish to" does not offer the planted publication (${options.length} choices)`);
  check(!(await tab.evaluate<string>(`${q(PUBLISH)}.innerText`)).includes('Not signed here') && (await S.textOf(tab, `${PUBLISH} [data-part="unsigned"]`)) === '', 'Publish draws no "Not signed here" and no "Also signs" line');
  await shots(tab, 'publish-own');
  await S.closePublish(tab);
  check((await count(tab)) === before, 'none of this made a passkey prompt');
  check((await heldBytes(tab)) === refusedA, 'and nothing was written over the planted bytes');
  await S.goHome(tab);

  // ---- B. A look planted over the writer's own publication
  // The plant is made from what A's own browser holds: the provider needs the writer's value to change its look. It reads the honest
  // value with the passkey's key (the test, not the provider, holds it) and changes the body behind the envelope it keeps.
  // First put the honest value back: "Replace" and "Save" are the person's choice, and write A's own state.
  await tab.until(`${q('[data-part="replace"]')}`, '"Replace"', 20_000);
  await pointerClick(tab, q('[data-part="replace"]'));
  await tab.until(`${q('dialog[aria-labelledby="mp-replace-title"]')}?.open`, 'the Replace confirm');
  await pointerClick(tab, q('[data-part="replace-confirm"]'));
  await tab.until(`${q('[data-part="save"]')} && !${q('[data-part="save"]')}.disabled`, '"Save" after Replace', 20_000);
  await pointerClick(tab, q('[data-part="save"]'));
  await tab.until(`${q('[data-part="home-note"]')}?.textContent.trim() === 'Saved'`, 'the write that replaces it', 20_000);
  // The planted look is derived from the writer's own, as it was before the PRF key, so it differs in every member.
  const ownValues = await syntheticValues(tab);
  const ownKey = Object.keys(ownValues).find((k) => k.startsWith(SYNTHETIC_BLOB))!;
  const own = (await readValue(tab, ownKey.slice(SYNTHETIC_BLOB.length), ownValues[ownKey]!)).publications.find((p) => p.publication.publication.publicationId === zineId)!.publication.publication.branding;
  await clearPrompts(tab);
  const PLANTED_LOOK = { palette: own.palette === 'night' ? 'paper' : 'night', layout: own.layout === 'folio' ? 'column' : 'folio', accent: own.accent === '#AA0000' ? '#0000AA' : '#AA0000', publisherMark: !own.publisherMark };
  await rewrite(tab, async (value) => {
    const p = value.publications.find((x) => x.publication.publication.publicationId === zineId)!;
    const prev = p.publication.publication;
    const record = { ...prev, revision: prev.revision + 1, previous: await recordHash2(prev), branding: { ...prev.branding, ...PLANTED_LOOK } } as PublicationRecord2;
    const zine = { ...p, revision: p.revision + 1, createdAt: new Date(Date.parse(p.createdAt) + 1000).toISOString(), proof: null, base: null, publication: { ...p.publication, publication: record } };
    return { ...value, publications: value.publications.map((x) => (x === p ? zine : x)) } as Value;
  });
  const refusedB = await heldBytes(tab);
  await tab.evaluate(`localStorage.setItem('manifest.studio.last-publication.' + ${JSON.stringify(await projectOf(tab))}, ${JSON.stringify(zineId)})`);
  await relock(tab);
  await S.newDraft(tab);
  await S.writeDraft(tab, { title: 'Another entry', body: 'More words.' });
  await S.openLook(tab);
  const save = q(`${LOOK} [data-part="settings-save"]`);
  await tab.until(`${save} && !${save}.disabled`, '"Save" with its read prepared', 20_000);
  check((await S.textOf(tab, '#mp-settings-title')) === 'Zine', 'the look dialog names the publication');
  check(!(await tab.evaluate<boolean>(`!!${q(`${LOOK} [data-part="not-signed-settings"]`)}`)) && !(await tab.evaluate<boolean>(`!!${q(`${LOOK} [data-part="unsigned"]`)}`)), 'the look that was planted is not offered: no "Not signed here: Look" and no "Also signs" line');
  const palettes = await tab.evaluate<{ own: boolean; planted: boolean }>(`({ own: !!${q(`${LOOK} input[value="${own.palette}"]`)}?.checked, planted: !!${q(`${LOOK} input[value="${PLANTED_LOOK.palette}"]`)}?.checked })`);
  check(palettes.own && !palettes.planted, `Look shows the writer's own palette "${own.palette}", not the planted "${PLANTED_LOOK.palette}" (${JSON.stringify(palettes)})`);
  await shots(tab, 'planted-look-open');
  await pointerClick(tab, byText(LOOK, 'Cancel'));
  await tab.until(`!${q(LOOK)}.open`, 'the look to close');
  await S.goHome(tab);
  check(!(await tab.evaluate<boolean>(`!!${sectionOf(zineId)}.querySelector('[data-part="passkey-action"]')`)), 'home offers no "Sign" for a look nobody signed here');
  const row = `${sectionOf(zineId)}.querySelector('[data-part="edition"]')`;
  await S.askDeleteEntry(tab, row);
  const confirm = { from: await tab.evaluate<string>(`${row}.querySelector('dialog [data-part="signs"]')?.textContent.trim() ?? ''`), also: await tab.evaluate<string>(`${row}.querySelector('dialog [data-part="unsigned"]')?.textContent.trim() ?? ''`) };
  check(confirm.also === '', `the delete confirm names nothing to sign besides the deletion: ${JSON.stringify(confirm)}`);
  await shots(tab, 'delete-confirm', `${row}.querySelector('dialog')`);
  await pointerClick(tab, `[...${row}.querySelectorAll('dialog button')].find((b) => b.textContent.trim() === 'Cancel')`);
  await tab.until(`!${row}.querySelector('dialog').open`, 'the confirm to close', 20_000);
  check((await heldBytes(tab)) === refusedB, 'nothing was written over the planted bytes');

  check(tab.problems.length === 0, `no console errors, exceptions or CSP violations: ${JSON.stringify(tab.problems.slice(0, 4))}`);
  console.log(`look-planted: passed (virtual authenticator in headless Chromium, synthetic large blob, synthetic PRF). Screenshots in ${OUT}`);
} finally {
  tab.close();
}
