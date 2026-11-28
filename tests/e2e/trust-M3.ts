// Saves release-review finding M3 in a browser: a value written by someone who holds no key plants an entry, a
// publication and settings, and Studio takes none of it (DESIGN 32 rule 1, 32.19 part 1). Then the honest
// counterpart: a second browser after the first published and renamed elsewhere.
//
//   Planted: A publishes Zine Z1, Z2 and Notes N1. The script, acting as the provider, rewrites A's stored value as the
//   review did: one more entry "Planted" appended to Zine with no proof, under a Zine record with another name and an
//   expiry default, and a whole publication "Planted publication" A never made. The provider holds no key, so it keeps
//   the envelope it found and changes the body behind it (provider.ts `rewrite`): the tag no longer verifies.
//   EXPECTED BEFORE THE PRF KEY (afd0178e): the planted entry and publication were listed with "Not signed here", the
//   publish dialog named them before "Sign and publish", and deleting them made no prompt. NOW the value is refused
//   WHOLE (`value-mac`): A unlocks and lists only what A holds (Zine, Notes with Z1, Z2, N1), nothing is marked, no
//   publish line names anything planted, the passkey is not written over, and home says it cannot check the passkey's
//   copy and offers "Replace". After "Replace" and "Save" the passkey holds A's own value again (no "Planted").
//   Honest: B signs in with A's value. A publishes Z3 elsewhere; B reads it. A head from a browser that holds the
//   passkey arrives VOUCHED (DESIGN 32.4): no "Not signed here" mark, Z1 and Z2 are shared with 0 prompts, and the first
//   share of Z4 still signs it, 1 prompt. A renames Zine and signs; B reads it and publishes Z5 with 1 prompt, with no
//   "Also signs" line (before 32.19 the new name was named above the button).
//
// Every passkey prompt is counted (prompts.ts), and at each one the page's drawn unsigned lines and
// marks are recorded: no prompt signs what the page had not shown. Chromium's virtual authenticator
// with the synthetic large blob, the script acting as the provider's sync: test-only evidence, never
// a passkey ceremony on a real device.
//
//   BASE_PORT=8787 CDP_PORT_OFFSET=... CHROME_PATH=... bun tests/e2e/trust-M3.ts
import { compareDigests, encodeBase64Url, publicationIdOf } from '../../packages/protocol/src/index';
import { recordHash2, type EditionRecord2, type PointerContent, type PublicationRecord2, type Value } from '../../packages/protocol/src/v2/index';
import { appendLeaf } from '../../packages/core/src/v2/state';
import { launch, type Tab } from './cdp';
import { SYNTHETIC_BLOB, putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { assertTapped, clearPrompts, countPrompts, prompts, type Prompt } from './prompts';
import { rewrite } from './provider';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';
import { passkeyTitles, prove, setup } from './trust-support';

const { q, pointerClick, textOf, byText } = S;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
const SHOWN = '__shown';

/** At each get() and create(), the text of every unsigned line and mark on the page, kept in step with prompts.ts. Installed after countPrompts. */
const shownShim = `(() => {
  if (!globalThis.navigator?.credentials) return;
  const snap = () => {
    try {
      const list = JSON.parse(sessionStorage.getItem(${JSON.stringify(SHOWN)}) || '[]');
      const row = document.activeElement?.closest?.('[data-part="edition"]');
      list.push({ lines: [...document.querySelectorAll('[data-part="unsigned"]')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim()), marks: [...document.querySelectorAll('[data-part="not-signed"]')].map((e) => (e.closest('[data-part="edition"]')?.querySelector('.mp-list-title') ?? e.closest('[data-part="publication"]')?.querySelector('.mp-pub-name'))?.textContent.trim() ?? ''), tapped: row?.querySelector('.mp-list-title')?.textContent.trim() ?? null });
      sessionStorage.setItem(${JSON.stringify(SHOWN)}, JSON.stringify(list));
    } catch {}
  };
  const get = navigator.credentials.get.bind(navigator.credentials);
  navigator.credentials.get = (options) => (snap(), get(options));
})();`;
type Shown = { lines: string[]; marks: string[]; tapped: string | null };

type Browser = { name: string; tab: Tab; authenticatorId: string; all: Prompt[] };
async function browser(name: string, port: number): Promise<Browser> {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  // B holds A's credential, which carries no PRF secret: every browser uses the SYNTHETIC PRF (synthetic-prf.ts, test-only).
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: shownShim });
  const { authenticatorId } = await S.withPasskey(tab);
  return { name, tab, authenticatorId, all: [] };
}

/** The prompts since the last call, each with what the page showed at it, then cleared. */
async function counted(b: Browser): Promise<Array<Prompt & { shown: Shown | undefined }>> {
  const list = await prompts(b.tab);
  b.all.push(...list);
  const shown = await b.tab.evaluate<Shown[]>(`JSON.parse(sessionStorage.getItem(${JSON.stringify(SHOWN)}) || '[]')`);
  await clearPrompts(b.tab);
  await b.tab.evaluate(`sessionStorage.removeItem(${JSON.stringify(SHOWN)})`);
  let g = 0;
  return list.map((p) => ({ ...p, shown: p.kind === 'get' ? shown[g++] : undefined }));
}
const describe = (list: readonly Prompt[]) => list.map((p) => `${p.kind}${p.read ? '+read' : ''}${p.write ? '+write' : ''}/${p.allowed}`).join(', ') || 'none';
const isWrite = (list: readonly Prompt[]) => list.length === 1 && list[0]!.kind === 'get' && list[0]!.write && !list[0]!.read && list[0]!.allowed === 1;

const section = (name: string) => `[...document.querySelectorAll('[data-part="publication"]')].find((p) => p.querySelector('.mp-pub-name').textContent.trim() === ${JSON.stringify(name)})`;
const row = (title: string) => `[...document.querySelectorAll('[data-part="edition"]')].find((r) => r.querySelector('.mp-list-title').textContent.endsWith(${JSON.stringify(` · ${title}`)}))`;
const marked = (expression: string) => `!!${expression}?.querySelector('[data-part="not-signed"]')`;
const copyOf = (title: string) => `${row(title)}?.querySelector('[data-part="copy-link"]')`;

async function publishTo(b: Browser, to: string, title: string, inspect?: () => Promise<void>) {
  await S.newDraft(b.tab);
  await S.writeDraft(b.tab, { title, body: `${title}, written in browser ${b.name}.` });
  await S.pressPublish(b.tab);
  await b.tab.until(`${byText(PUBLISH, 'Sign and publish')} || ${byText(PUBLISH, 'Getting ready')}`, 'the publish dialog', 20_000);
  await S.publishToNamed(b.tab, to);
  await watchPublish(b.tab);
  await b.tab.until(`${byText(PUBLISH, 'Sign and publish')} && !${byText(PUBLISH, 'Sign and publish')}.disabled`, '"Sign and publish" enabled', 30_000);
  if (inspect) await inspect();
  await S.pressStage(b.tab, 'Sign and publish');
  await b.tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  const failure = await textOf(b.tab, `${PUBLISH} [data-part="failure"]`);
  if (failure) throw new Error(`publishing: ${failure}`);
  await S.closePublish(b.tab);
}

/** Records the dialog's unsigned line at the first moment (polled every 5 ms) its button is enabled. */
const watchPublish = (tab: Tab) =>
  tab.evaluate(`(() => {
    window.__atEnabled = undefined;
    const tick = () => {
      const button = [...document.querySelectorAll(${JSON.stringify(`${PUBLISH} button`)})].find((b) => b.textContent.trim() === 'Sign and publish');
      if (button && !button.disabled) { window.__atEnabled = document.querySelector(${JSON.stringify(`${PUBLISH} [data-part="unsigned"]`)})?.textContent.trim() ?? ''; return; }
      setTimeout(tick, 5);
    };
    tick();
  })()`);
const lineAtEnabled = (tab: Tab) => tab.evaluate<string | null>('window.__atEnabled ?? null');

/** Lock, then Unlock: one read. */
async function relock(b: Browser) {
  await S.lockStudio(b.tab);
  await counted(b);
  await S.enter(b.tab);
  if ((await S.studioPage(b.tab)) === 'writing') await S.goHome(b.tab);
  await b.tab.until(homeReady, `${b.name} home`, 20_000);
  const list = await counted(b);
  setup(list.length === 1 && list[0]!.read && !list[0]!.write, `${b.name}: Unlock is one read (${describe(list)})`);
}

// ---- The review's value, made by someone holding no key ----

const fromStandard = (text: string) => Uint8Array.from(Buffer.from(text, 'base64'));
const toStandard = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

/** A's value with Zine renamed (an expiry default too) and a planted entry under that record, and a planted publication, none of it signed. */
async function planted(value: Value, zineId: string): Promise<Value> {
  const at = value.publications.findIndex((p) => p.publication.publication.publicationId === zineId);
  const p = value.publications[at]!;
  const run = p.publication.editions!;
  const record = { ...p.publication.publication, revision: p.publication.publication.revision + 5, previous: encodeBase64Url(new Uint8Array(32).fill(1)), title: 'Zine by provider', expiry: 86_400 } as PublicationRecord2;
  const template = value.content.find((c) => c.kind === 'document') as object;
  const document = { ...template, html: '<p>Planted</p>' } as PointerContent;
  const createdAt = new Date(Date.parse(p.createdAt) + 1000).toISOString();
  const edition: EditionRecord2 = { v: 1, kind: 'edition', publisherId: record.publisherId, publicationId: zineId, sequence: p.publication.size + 1, previous: p.publication.last, title: 'Planted', createdAt, publicationHash: await recordHash2(record), documentHash: await recordHash2(document as never), assetHashes: [], sourceHash: null };
  const editionId = await recordHash2(edition);
  const appended = await appendLeaf(p.publication.size, p.publication.peaks, editionId);
  const zine = { ...p, createdAt, proof: null, base: null, publication: { ...p.publication, publication: record, size: appended.size, last: editionId, peaks: appended.edge, editions: { ...run, records: [...run.records, edition] } } };

  const seed = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const publicationId = await publicationIdOf(record.publisherId, seed);
  const other: PublicationRecord2 = { ...p.publication.publication, seed, publicationId, revision: 1, previous: null, title: 'Planted publication' };
  const document2 = { ...template, html: '<p>Planted publication</p>' } as PointerContent;
  const first: EditionRecord2 = { v: 1, kind: 'edition', publisherId: other.publisherId, publicationId, sequence: 1, previous: null, title: 'Planted first', createdAt, publicationHash: await recordHash2(other), documentHash: await recordHash2(document2 as never), assetHashes: [], sourceHash: null };
  const firstId = await recordHash2(first);
  const edge = await appendLeaf(0, [], firstId);
  const whole = { revision: 1, createdAt, proof: null, deleted: [], publication: { publication: other, size: 1, last: firstId, peaks: edge.edge, editions: { from: 0, previous: null, peaks: [], records: [first] } } };
  const publications = [...value.publications.map((q, i) => (i === at ? zine : q)), whole].sort((x, y) => compareDigests(x.publication.publication.publicationId, y.publication.publication.publicationId));
  return { ...value, publications, content: [...value.content, document, document2] } as Value;
}

/** The provider rewrites the value `b`'s synthetic passkey holds: its body changed with `change`, its envelope kept, so its tag fails. */
async function plant(b: Browser, change: (value: Value) => Promise<Value>) {
  const values = await syntheticValues(b.tab);
  const key = Object.keys(values).find((k) => k.startsWith(SYNTHETIC_BLOB));
  setup(key !== undefined, `${b.name} holds a passkey value`);
  await putSyntheticValues(b.tab, { [key!]: toStandard(await rewrite(b.tab, key!.slice(SYNTHETIC_BLOB.length), fromStandard(values[key!]!), change)) });
  await clearPrompts(b.tab); // the test's own get() with PRF, to open the value, is not a Studio prompt
}

const zineIdOf = (b: Browser) => b.tab.evaluate<string>(`${section('Zine')}.querySelector('h2').id.replace(/^mp-pub-/, '')`);

await prove('M3', async () => {
  const opened: Browser[] = [];
  try {
    const saw: string[] = [];
    const A = await browser('A', 9794);
    opened.push(A);
    await S.openStudio(A.tab, '/', { publication: 'Zine' });
    await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1 from A.' });
    await S.publish(A.tab);
    await S.closePublish(A.tab);
    await publishTo(A, 'Zine', 'Z2');
    await S.newPublication(A.tab, { name: 'Notes' });
    await publishTo(A, 'Notes', 'N1');
    await counted(A);
    const zineId = await zineIdOf(A);

    // ---- The honest second device signs in now, before anything is planted ----
    const B = await browser('B', 9795);
    opened.push(B);
    for (const credential of (await A.tab.send('WebAuthn.getCredentials', { authenticatorId: A.authenticatorId })).credentials) await B.tab.send('WebAuthn.addCredential', { authenticatorId: B.authenticatorId, credential });
    await S.openGate(B.tab, '/');
    const honest = await syntheticValues(A.tab);
    await putSyntheticValues(B.tab, honest);
    setup((await S.enter(B.tab, { signIn: true })) === 'home', 'B signs in');
    await counted(B);

    // ---- Planted ----
    await plant(A, (value) => planted(value, zineId));
    await relock(A);
    const homeText = await textOf(A.tab, '[data-part="home"]');
    const hasPlanted = await A.tab.evaluate<boolean>(`!!${row('Planted')} || !!${section('Planted publication')} || !!${section('Zine by provider')}`);
    const marksNow = await A.tab.evaluate<number>(`document.querySelectorAll('[data-part="not-signed"], [data-part="unsigned"]').length`);
    saw.push(`after Unlock over the planted value: planted listed ${hasPlanted}, marks ${marksNow}, home "${homeText.slice(0, 160)}"`);
    const listedOwn = await A.tab.evaluate<boolean>(`!!${row('Z1')} && !!${row('Z2')} && !!${row('N1')} && !!${section('Zine')} && !!${section('Notes')}`);
    await A.tab.until(`${q('[data-part="passkey-choice"]')}`, 'the line about what the passkey holds', 15_000);
    const choiceLine = await textOf(A.tab, '[data-part="passkey-choice"]');
    const replaceOffered = await A.tab.evaluate<boolean>(`!!${q('[data-part="replace"]')}`);
    saw.push(`line "${choiceLine}", Replace offered ${replaceOffered}`);
    const marksHold = !hasPlanted && marksNow === 0 && listedOwn && replaceOffered;
    const refusedBytes = JSON.stringify(await syntheticValues(A.tab));

    // The publish dialog names nothing planted. Cancelled, with no prompt.
    await S.newDraft(A.tab);
    await S.writeDraft(A.tab, { title: 'Z3', body: 'Z3 from A.' });
    await S.pressPublish(A.tab);
    await A.tab.until(`${byText(PUBLISH, 'Sign and publish')} || ${byText(PUBLISH, 'Getting ready')}`, 'the publish dialog', 20_000);
    await S.publishToNamed(A.tab, 'Zine');
    await watchPublish(A.tab);
    await A.tab.until(`${byText(PUBLISH, 'Sign and publish')} && !${byText(PUBLISH, 'Sign and publish')}.disabled`, '"Sign and publish" enabled', 30_000);
    const named = await lineAtEnabled(A.tab);
    saw.push(`publish dialog at enable: "${named}"`);
    const namesHold = named === '' && !(await textOf(A.tab, PUBLISH)).includes('Planted');
    await pointerClick(A.tab, byText(PUBLISH, 'Cancel'));
    await A.tab.until(`!${q(PUBLISH)}.open`, 'the publish dialog closed');
    await S.goHome(A.tab);
    setup((await counted(A)).length === 0, 'opening and cancelling the dialog makes no prompt');

    // Deleting an entry A signed names nothing planted either.
    await A.tab.evaluate(`${row('Z1')}.scrollIntoView({ block: 'center' })`);
    await S.askDeleteEntry(A.tab, row('Z1'));
    const deleteNamed = await A.tab.evaluate<string>(`${row('Z1')}.querySelector('dialog [data-part="unsigned"]')?.textContent.trim() ?? ''`);
    saw.push(`entry delete confirm at enable: "${deleteNamed}"`);
    const deleteNamesHold = deleteNamed === '';
    await pointerClick(A.tab, `[...${row('Z1')}.querySelectorAll('dialog button')].find((b) => b.textContent.trim() === 'Cancel')`);
    await A.tab.until(`!${row('Z1')}.querySelector('dialog').open`, 'the delete confirm closed');
    setup((await counted(A)).length === 0, 'opening and cancelling the delete confirm makes no prompt');

    // A publish signs and does not write over bytes Studio could not check (MP2-202): the passkey still holds the provider's bytes.
    let catalog = '';
    await publishTo(A, 'Zine', 'Z3', async () => {
      catalog = await A.tab.evaluate<string>(`[...document.querySelectorAll(${JSON.stringify(`${PUBLISH} [data-part="catalog"] li`)})].map((li) => li.textContent.trim()).join(' | ')`);
    });
    const published = await counted(A);
    const kept = JSON.stringify(await syntheticValues(A.tab)) === refusedBytes;
    saw.push(`next publish: links ${catalog}, ${describe(published)}, passkey kept the provider's bytes ${kept}`);
    const dropHolds = !catalog.includes('Planted') && catalog.includes('Z3') && published.length === 1 && published[0]!.kind === 'get' && !published[0]!.write && kept;

    // The person's own choice writes: "Replace", its confirm, and "Save" put A's value on the passkey. Nothing of the plant is in it.
    await A.tab.until(`${q('[data-part="replace"]')}`, '"Replace"', 15_000);
    await pointerClick(A.tab, q('[data-part="replace"]'));
    await A.tab.until(`${q('dialog[aria-labelledby="mp-replace-title"]')}?.open`, 'the Replace confirm');
    await pointerClick(A.tab, q('[data-part="replace-confirm"]'));
    await A.tab.until(`${q('[data-part="save"]')} && !${q('[data-part="save"]')}.disabled`, '"Save" after Replace', 20_000);
    await pointerClick(A.tab, q('[data-part="save"]'));
    await A.tab.until(`${q('[data-part="home-note"]')}?.textContent.trim() === 'Saved'`, 'the write that replaces it', 20_000);
    await counted(A);
    const onPasskey = await passkeyTitles(A.tab);
    await clearPrompts(A.tab); // the test's own get() with PRF, to open the value, is not a Studio prompt
    saw.push(`after Replace and Save the passkey holds ${JSON.stringify(onPasskey)}`);
    const publicationHolds = ['Z1', 'Z2', 'N1', 'Z3'].every((t) => onPasskey.includes(t)) && !onPasskey.some((t) => t.startsWith('Planted'));

    // ---- Honest: B after A published and renamed elsewhere ----
    await publishTo(A, 'Zine', 'Z4');
    await counted(A);
    await putSyntheticValues(B.tab, await syntheticValues(A.tab));
    await relock(B);
    await B.tab.until(`${row('Z4')}`, 'B lists Z4', 20_000);
    const honestMarks = { z4: await B.tab.evaluate<boolean>(marked(row('Z4'))), z3: await B.tab.evaluate<boolean>(marked(row('Z3'))), z1: await B.tab.evaluate<boolean>(marked(row('Z1'))) };
    await B.tab.evaluate(`(() => { window.__copied = []; navigator.clipboard.writeText = (text) => (window.__copied.push(text), Promise.resolve()); })()`);
    for (const title of ['Z1', 'Z2', 'Z3']) {
      await B.tab.until(`${copyOf(title)} && !${copyOf(title)}.disabled && !${copyOf(title)}.hasAttribute('data-sign')`, `B: ${title} Copy link`, 20_000);
      await pointerClick(B.tab, copyOf(title));
    }
    await B.tab.until('window.__copied.length === 3', 'three links copied');
    const older = await counted(B);
    await B.tab.until(`${copyOf('Z4')}?.hasAttribute('data-sign') && !${copyOf('Z4')}.disabled`, 'B: Z4 Copy link prepared to sign', 20_000);
    await B.tab.evaluate(`${copyOf('Z4')}.focus()`);
    await pointerClick(B.tab, copyOf('Z4'));
    await B.tab.until(`${homeReady} && ${copyOf('Z4')} && !${copyOf('Z4')}.hasAttribute('data-sign')`, 'B signed Z4', 20_000);
    const newest = await counted(B);
    saw.push(`B marks ${JSON.stringify(honestMarks)}, older entries ${describe(older)}, first share of Z4 ${describe(newest)} with ${JSON.stringify(newest[0]?.shown)}`);
    // DESIGN 32.4: Z4 arrives vouched by the passkey B read, so no mark; its first share still signs it (1 prompt), and shows nothing unsigned.
    const shareHolds = !honestMarks.z4 && !honestMarks.z3 && !honestMarks.z1 && older.length === 0 && isWrite(newest) && newest[0]!.shown!.marks.length === 0 && newest[0]!.shown!.lines.length === 0;

    // A renames Zine and signs; B reads it and publishes with one prompt.
    await pointerClick(A.tab, `${section('Zine')}.querySelector('[data-part="settings"]')`);
    const save = q(`${SETTINGS} [data-part="settings-save"]`);
    const sign = q(`${SETTINGS} [data-part="settings-sign"]`);
    await A.tab.until(`${q(SETTINGS)}.open && ${save} && !${save}.disabled`, 'A: settings with its read prepared', 20_000);
    await A.tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.focus(); f.select(); })()`);
    await A.tab.type('Zine renamed');
    await pointerClick(A.tab, save);
    await A.tab.until(`${sign} && !${sign}.disabled`, 'A: "Sign"', 20_000);
    await pointerClick(A.tab, sign);
    await A.tab.until(`!${q(SETTINGS)}.open && ${section('Zine renamed')} && ${homeReady}`, 'A: renamed', 20_000);
    await counted(A);
    await putSyntheticValues(B.tab, await syntheticValues(A.tab));
    await relock(B);
    let renameLine: string | null = null;
    await publishTo(B, 'Zine renamed', 'Z5', async () => {
      renameLine = await lineAtEnabled(B.tab);
    });
    const afterRename = await counted(B);
    saw.push(`B publishes after the rename: ${describe(afterRename)}, line at enable "${renameLine}", at the prompt ${JSON.stringify(afterRename[0]?.shown?.lines)}`);
    const renameHolds = isWrite(afterRename) && renameLine === '' && afterRename[0]!.shown!.lines.length === 0;

    for (const b of opened) assertTapped(b.all);
    saw.push(`prompts: A ${describe(A.all)}; B ${describe(B.all)}`);
    for (const b of opened) setup(b.tab.problems.length === 0, `${b.name}: no console errors: ${b.tab.problems.join(' | ')}`);
    return { holds: marksHold && namesHold && deleteNamesHold && dropHolds && publicationHolds && shareHolds && renameHolds, saw: saw.join('; ') };
  } finally {
    for (const b of opened) b.tab.close();
  }
});
