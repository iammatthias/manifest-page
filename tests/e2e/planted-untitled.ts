// The first run never takes over a publication a passkey's value brought (fix review 4, R4-1;
// DESIGN 29.3 item 11), in headless Chromium against the owner's preview (BASE_PORT, default 8787).
//
//   A makes "Zine" and publishes Z1. The provider then rewrites the passkey's value: it keeps the
//   publisher and its key history, drops A's publication, and plants one whole publication with no
//   proof, titled "Untitled publication" (the first build's placeholder), with one entry "Planted
//   first". The provider holds no key, so it keeps the envelope it found and changes the body behind
//   it (provider.ts `rewrite`): the tag fails. B, a fresh browser, signs in with A's passkey.
//
//   Before the fix the naming screen renamed the planted publication. Before the PRF key (DESIGN 32.19) the
//   planted publication was listed under its placeholder name, "Not signed here", and the writer's entry
//   was No. 1 beside it. NOW the value is refused whole: nothing planted is listed or marked, the sign-in
//   recovers the identity with its proofs and lands on "Name your publication", the name makes a new
//   publication of the writer's own, Publish shows "No. 1" and no "Also signs" line, and the one prompt
//   signs the entry and writes nothing to the passkey (Studio never writes over bytes it could not check).
//
// Evidence class: Chromium's virtual authenticator with the SYNTHETIC large blob of large-blob.ts,
// the script acting as the provider. Not a second device, Safari or a real passkey provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/planted-untitled.ts      SHOTS=dir
//   PLANTED=empty plants the same publication with no entry, which the value format allows.
import { mkdirSync } from 'node:fs';
import { encodeBase64Url, publicationIdOf } from '../../packages/protocol/src/index';
import { recordHash2, type EditionRecord2, type PointerContent, type PublicationRecord2, type Value } from '../../packages/protocol/src/v2/index';
import { appendLeaf } from '../../packages/core/src/v2/state';
import { launch, type Tab } from './cdp';
import { SYNTHETIC_BLOB, putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { clearPrompts, countPrompts, prompts } from './prompts';
import { editionText, openLink } from './reader';
import { rewrite } from './provider';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';

const { q, byText, textOf, pointerClick, check } = S;
const OUT = process.env['SHOTS'] ?? 'tests/e2e/out/planted-untitled';
mkdirSync(OUT, { recursive: true });
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const NAMING = '[data-part="name-publication"]';
const PLACEHOLDER = 'Untitled publication';
const fromStandard = (text: string) => Uint8Array.from(Buffer.from(text, 'base64'));
const toStandard = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;

type Listed = { name: string; notSigned: boolean; rows: string[] };
const listed = (tab: Tab) =>
  tab.evaluate<Listed[]>(
    `[...document.querySelectorAll('[data-part="publication"]')].map((s) => ({ name: s.querySelector('.mp-pub-name').textContent.trim(), notSigned: !!s.querySelector('[data-part="publication-notes"] [data-part="not-signed"]'), rows: [...s.querySelectorAll('[data-part="edition"] .mp-list-title')].map((e) => e.textContent.trim()) }))`,
  );

async function browser(port: number) {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  // A copied credential carries no PRF secret on the virtual authenticator: both browsers use the SYNTHETIC PRF.
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  return { tab, ...(await S.withPasskey(tab)) };
}

const tabs: Tab[] = [];
try {
  const A = await browser(9873);
  tabs.push(A.tab);
  await S.openStudio(A.tab, '/', { publication: 'Zine' });
  await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1, written here.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  const values = await syntheticValues(A.tab);
  const key = Object.keys(values).find((k) => k.startsWith(SYNTHETIC_BLOB))!;

  // The provider: no named publication (as after the writer deleted their only one), and a planted one, behind the envelope it kept.
  let plantedId = '';
  const EMPTY = process.env['PLANTED'] === 'empty';
  const hostile = await rewrite(A.tab, key.slice(SYNTHETIC_BLOB.length), fromStandard(values[key]!), async (value: Value) => {
    const p = value.publications[0]!;
    const template = value.content.find((c) => c.kind === 'document') as object;
    const seed = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    plantedId = await publicationIdOf(p.publication.publication.publisherId, seed);
    const createdAt = new Date(Date.parse(p.createdAt) + 1000).toISOString();
    const other: PublicationRecord2 = { ...p.publication.publication, seed, publicationId: plantedId, revision: 1, previous: null, title: PLACEHOLDER, description: '' };
    const document = { ...template, html: '<p>Planted text</p>' } as PointerContent;
    const first: EditionRecord2 = { v: 1, kind: 'edition', publisherId: other.publisherId, publicationId: plantedId, sequence: 1, previous: null, title: 'Planted first', createdAt, publicationHash: await recordHash2(other), documentHash: await recordHash2(document as never), assetHashes: [], sourceHash: null };
    const firstId = await recordHash2(first);
    const edge = await appendLeaf(0, [], firstId);
    const whole = { revision: 1, createdAt, proof: null, vouchers: null, base: null, deleted: [], publication: { publication: other, size: 1, last: firstId, peaks: edge.edge, editions: { from: 0, previous: null, peaks: [], records: [first] } } };
    // PLANTED=empty: the same publication with no entry at all, which the value format also allows.
    const none = { ...whole, publication: { publication: other, size: 0, last: null, peaks: [], editions: { from: 0, previous: null, peaks: [], records: [] } } };
    return (EMPTY ? { ...value, publications: [none], content: [] } : { ...value, publications: [whole], content: [document] }) as Value;
  });

  const B = await browser(9874);
  tabs.push(B.tab);
  for (const credential of (await A.tab.send('WebAuthn.getCredentials', { authenticatorId: A.authenticatorId })).credentials) await B.tab.send('WebAuthn.addCredential', { authenticatorId: B.authenticatorId, credential });
  await S.openGate(B.tab, '/');
  await putSyntheticValues(B.tab, { [key]: toStandard(hostile) });
  // Sign in: one read. The value is refused whole, so the identity is recovered with its proofs, each behind its own button.
  await pointerClick(B.tab, q('[data-part="gate"] [data-part="use-existing"]'));
  const confirm = q('[data-part="gate"] [data-part="confirm"]');
  const settled = `${homeReady} || ${q(NAMING)} || ${q('.ProseMirror')} || ${q('[data-part="gate"] [role="alert"]')}`;
  for (const label of ['Confirm', 'Confirm again']) {
    await B.tab.until(`(${confirm}?.textContent.trim() === ${JSON.stringify(label)} && !${confirm}.disabled) || ${settled}`, `"${label}" or Studio`, 20_000);
    if (!(await B.tab.evaluate<boolean>(`${confirm}?.textContent.trim() === ${JSON.stringify(label)}`))) break;
    await pointerClick(B.tab, confirm);
  }
  await B.tab.until(settled, 'B in', 20_000);
  check((await S.studioPage(B.tab)) === 'naming', 'with nothing the passkey holds taken, the second browser lands on "Name your publication"');
  await clearPrompts(B.tab);
  await B.tab.screenshot(`${OUT}/naming-390.png`);
  await S.nameFirst(B.tab, 'Field Notes');
  await S.writeDraft(B.tab, { title: 'F1', body: 'My first entry.' });
  check((await S.pressPublish(B.tab)) === 'publish', 'Publish opens for the draft');
  const sign = byText(PUBLISH, 'Sign and publish');
  await B.tab.until(`${sign} && !${sign}.disabled`, '"Sign and publish"', 20_000);
  const dialog = await B.tab.evaluate<string>(`${q(PUBLISH)}.innerText.replace(/\\s+/g, ' ')`);
  console.log(`     Publish reads: ${dialog}`);
  await B.tab.screenshot(`${OUT}/publish-390.png`);
  check((await textOf(B.tab, `${PUBLISH} .mp-pub-name`)) === 'Field Notes', 'the card is headed "Field Notes"');
  check(/\bNo\. 1\b/.test(dialog) && !/\bNo\. 2\b/.test(dialog), 'the entry is No. 1 of a new publication, not No. 2 of the planted one');
  check((await textOf(B.tab, `${PUBLISH} [data-part="unsigned"]`)) === '' && !dialog.includes('Also signs'), 'no "Also signs" line: the prompt covers nothing that arrived');
  const to = await S.publishTo(B.tab);
  check(to?.chosen === 'Field Notes' && to.options.join('|') === 'Field Notes|No publication', `"Publish to" is on the publication just named and offers nothing planted (${JSON.stringify(to)})`);
  await pointerClick(B.tab, sign);
  await B.tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  check((await textOf(B.tab, `${PUBLISH} [data-part="failure"]`)) === '', 'the publish does not fail');
  const made = (await prompts(B.tab)).map((x) => `${x.kind}${x.write ? '+write' : ''}`);
  check(made.join(', ') === 'get', `naming, writing and publishing made one prompt, which signs and writes nothing to the passkey (${made.join(', ') || 'none'})`);
  const link = await B.tab.evaluate<string>(`${byText(PUBLISH, 'Copy link')}?.dataset.link ?? ''`);
  await S.closePublish(B.tab);
  await B.tab.until(homeReady, 'home', 20_000);
  const home = await listed(B.tab);
  console.log(`     home lists: ${JSON.stringify(home)}`);
  await B.tab.screenshot(`${OUT}/home-after-390.png`);
  const own = home.find((item) => item.name === 'Field Notes');
  check(!!own && own.rows.join('|') === 'No. 1 · F1' && !own.notSigned, 'home lists "Field Notes" with the one entry F1 and no mark');
  check(!home.some((item) => item.name === PLACEHOLDER || item.rows.some((r) => r.includes('Planted'))) && home.length === 1, `nothing planted is listed or marked: ${JSON.stringify(home.map((h) => h.name))}`);
  const read = await openLink(B.tab, link);
  check(read.status.startsWith('Signature valid for publisher') && (await editionText(B.tab)).includes('My first entry.'), `the writer's entry opens in the reader: ${read.status}`);
  console.log('planted-untitled: all checks passed (virtual authenticator, synthetic large blob)');
} finally {
  for (const t of tabs)
    try {
      t.close();
    } catch {}
}
