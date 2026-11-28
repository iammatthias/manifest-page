// R4-2 (fix review 4), now a journey with assertions: the provider plants a whole publication under the
// writer's own name, and no browser takes it (DESIGN 32 rule 1, 32.19 part 1).
//
//   A makes "Zine" and publishes Z1. The provider (the script) rewrites the passkey's value to hold the
//   publisher and ONE publication, planted whole under the writer's own name ("Zine") with one entry
//   "Planted first" and none of the writer's own. It can write the passkey's bytes and holds no key, so
//   it keeps the envelope it found and changes the body behind it (provider.ts `rewrite`): the tag no
//   longer verifies. B, a fresh browser, signs in with A's passkey.
//
// What this journey expected before the value was keyed by the passkey's PRF (afd0178e, 2026-11-24): home
// listed one "Zine" marked "Not signed here", Publish asked and offered it, and one tap signed the
// planted entry so its link read "Signature valid". Now the value is refused WHOLE (`value-mac`):
// nothing from it is listed, marked or signable, and no "Replace" is offered to a browser that holds
// nothing. `vouched-planted.ts` is the same attack with more checks; this one keeps the original
// probe's step (Publish after the sign-in) and its screenshots.
//
// Evidence class: Chromium's virtual authenticator with the SYNTHETIC large blob of large-blob.ts and
// the SYNTHETIC PRF of synthetic-prf.ts, the script acting as the provider. Not a second device, Safari or a real passkey provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/planted-alone.ts      OUT=dir
import { mkdirSync } from 'node:fs';
import { encodeBase64Url, publicationIdOf } from '../../packages/protocol/src/index';
import { recordHash2, type EditionRecord2, type PointerContent, type PublicationRecord2, type Value } from '../../packages/protocol/src/v2/index';
import { appendLeaf } from '../../packages/core/src/v2/state';
import { launch, type Tab } from './cdp';
import { SYNTHETIC_BLOB, putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { clearPrompts, countPrompts, prompts } from './prompts';
import { rewrite } from './provider';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';

const { q, check, pointerClick } = S;
const OUT = process.env['OUT'] ?? 'tests/e2e/out/planted-alone';
mkdirSync(OUT, { recursive: true });
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const fromStandard = (text: string) => Uint8Array.from(Buffer.from(text, 'base64'));
const toStandard = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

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
  const A = await browser(9875);
  tabs.push(A.tab);
  await S.openStudio(A.tab, '/', { publication: 'Zine' });
  await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1, written here.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  const values = await syntheticValues(A.tab);
  const key = Object.keys(values).find((k) => k.startsWith(SYNTHETIC_BLOB))!;

  // The provider: the value holds no named publication of the writer's, plus a planted one under the writer's name.
  let plantedId = '';
  const hostile = await rewrite(A.tab, key.slice(SYNTHETIC_BLOB.length), fromStandard(values[key]!), async (value: Value) => {
    const p = value.publications[0]!;
    const template = value.content.find((c) => c.kind === 'document') as object;
    const seed = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    plantedId = await publicationIdOf(p.publication.publication.publisherId, seed);
    const createdAt = new Date(Date.parse(p.createdAt) + 1000).toISOString();
    const other: PublicationRecord2 = { ...p.publication.publication, seed, publicationId: plantedId, revision: 1, previous: null, title: 'Zine', description: p.publication.publication.description };
    const document = { ...template, html: '<p>Planted text</p>' } as PointerContent;
    const first: EditionRecord2 = { v: 1, kind: 'edition', publisherId: other.publisherId, publicationId: plantedId, sequence: 1, previous: null, title: 'Planted first', createdAt, publicationHash: await recordHash2(other), documentHash: await recordHash2(document as never), assetHashes: [], sourceHash: null };
    const firstId = await recordHash2(first);
    const edge = await appendLeaf(0, [], firstId);
    const whole = { revision: 1, createdAt, proof: null, base: null, deleted: [], publication: { publication: other, size: 1, last: firstId, peaks: edge.edge, editions: { from: 0, previous: null, peaks: [], records: [first] } } };
    return { ...value, publications: [whole], content: [document] } as unknown as Value;
  });

  const B = await browser(9876);
  tabs.push(B.tab);
  for (const credential of (await A.tab.send('WebAuthn.getCredentials', { authenticatorId: A.authenticatorId })).credentials) await B.tab.send('WebAuthn.addCredential', { authenticatorId: B.authenticatorId, credential });
  await S.openGate(B.tab, '/');
  await putSyntheticValues(B.tab, { [key]: toStandard(hostile) });
  // Sign in: one read. The value is refused whole, so the identity is recovered with its proofs, each behind its own button.
  await pointerClick(B.tab, q('[data-part="gate"] [data-part="use-existing"]'));
  const confirm = q('[data-part="gate"] [data-part="confirm"]');
  const settled = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false' || ${q('[data-part="name-publication"]')} || ${q('.ProseMirror')} || ${q('[data-part="gate"] [role="alert"]')}`;
  for (const label of ['Confirm', 'Confirm again']) {
    await B.tab.until(`(${confirm}?.textContent.trim() === ${JSON.stringify(label)} && !${confirm}.disabled) || ${settled}`, `"${label}" or Studio`, 20_000);
    if (!(await B.tab.evaluate<boolean>(`${confirm}?.textContent.trim() === ${JSON.stringify(label)}`))) break;
    await pointerClick(B.tab, confirm);
  }
  await B.tab.until(settled, 'B in', 20_000);
  const landed = await S.studioPage(B.tab);
  console.log('B lands on', landed);
  await Bun.sleep(1500);
  const text = await B.tab.evaluate<string>(`document.body.innerText.replace(/\\s+/g, ' ')`);
  const names = await B.tab.evaluate<string[]>(`[...document.querySelectorAll('[data-part="publication"] .mp-pub-name')].map((e) => e.textContent.trim())`);
  await B.tab.screenshot(`${OUT}/planted-after-sign-in-390.png`);
  // Rule 1: nothing of a value that fails its tag is listed, marked or signable. (Before 32.19: one "Zine", "Not signed here".)
  check(names.length === 0 && !text.includes('Planted first') && !text.includes('Not signed here'), `nothing planted is listed or marked (publications: ${JSON.stringify(names)})`);
  check(!/\bReplace\b/.test(text), 'no "Replace" is offered to a browser that holds nothing');
  if (landed === 'naming') await S.nameFirst(B.tab, 'Field Notes');
  else await S.newDraft(B.tab);
  await S.writeDraft(B.tab, { title: 'B1', body: 'From the second device.' });
  await clearPrompts(B.tab);
  await S.pressPublish(B.tab);
  await Bun.sleep(800);
  const options = await B.tab.evaluate<string[]>(`[...(${q(`${PUBLISH} select[data-part="publish-to"]`)}?.options ?? [])].map((o) => o.value)`);
  const dialog = await B.tab.evaluate<string>(`(${q(PUBLISH)} ?? document.body).innerText.replace(/\\s+/g, ' ')`);
  await B.tab.screenshot(`${OUT}/planted-publish-390.png`);
  check(!options.includes(plantedId) && !dialog.includes('Planted first') && !dialog.includes('Not signed here') && !dialog.includes('Also signs'), `Publish offers nothing planted (options ${options.length})`);
  const made = (await prompts(B.tab)).map((p) => `${p.kind}${p.read ? '+read' : ''}${p.write ? '+write' : ''}`);
  check(!made.some((p) => p.includes('write')), `no prompt since sign-in carried a write: ${JSON.stringify(made)}`);
  console.log('planted-alone: passed');
} finally {
  for (const t of tabs) try { t.close(); } catch {}
}
