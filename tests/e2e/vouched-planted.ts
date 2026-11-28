// DESIGN 32, rule 1, as a journey: `planted-alone.ts` and the R4-2 twin, given assertions (J1).
//
//   A makes "Zine" and publishes Z1 and Z2 (its first publish is two prompts in all on Chromium, whose
//   creation key is the read key, DESIGN 32.19 part 5). The provider rewrites the passkey's value behind
//   the envelope it kept, so the tag fails (provider.ts): with PLANTED=alone (the default)
//   it holds the publisher and ONE publication, planted whole under the writer's own name with one
//   entry "Planted first"; with PLANTED=twin it keeps the writer's "Zine" and adds the planted one
//   beside it. B, a fresh browser, signs in with A's passkey.
//
// End state: nothing of that value is listed, no screen offers the planted publication, and no prompt
// B makes afterwards signs it. Fix review 4, R4-2, and `planted-alone.ts` are what it replaces.
//
// The value is refused whole, so the sign-in finds no value of ours and recovers the identity with its
// two proofs ("Confirm", and "Confirm again" when the first leaves two candidate keys), as any sign-in
// whose passkey holds bytes Studio cannot read does (gate.ts `SignIn`).
//
// Evidence class: Chromium's virtual authenticator with the SYNTHETIC large blob of large-blob.ts and
// the SYNTHETIC PRF of synthetic-prf.ts, the script acting as the provider. Not a second device, Safari or a real passkey provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... [PLANTED=twin] bun tests/e2e/vouched-planted.ts
import { compareDigests, encodeBase64Url, publicationIdOf } from '../../packages/protocol/src/index';
import { recordHash2, type EditionRecord2, type PointerContent, type PublicationRecord2, type Value } from '../../packages/protocol/src/v2/index';
import { appendLeaf } from '../../packages/core/src/v2/state';
import { launch, type Tab } from './cdp';
import { SYNTHETIC_BLOB, putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { clearPrompts, countPrompts, prompts } from './prompts';
import { rewrite } from './provider';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';

const { q, check } = S;
const TWIN = process.env['PLANTED'] === 'twin';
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

/** What the page shows of publications and entries, wherever it landed. */
const shown = (tab: Tab) =>
  tab.evaluate<{ names: string[]; text: string }>(`({ names: [...document.querySelectorAll('[data-part="publication"] .mp-pub-name')].map((e) => e.textContent.trim()), text: document.body.innerText.replace(/\\s+/g, ' ') })`);

const tabs: Tab[] = [];
try {
  const A = await browser(9885);
  tabs.push(A.tab);
  await S.openStudio(A.tab, '/', { publication: 'Zine' });
  await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1, written here.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  await S.newDraft(A.tab);
  await S.writeDraft(A.tab, { title: 'Z2', body: 'Z2, written here.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  const values = await syntheticValues(A.tab);
  const key = Object.keys(values).find((k) => k.startsWith(SYNTHETIC_BLOB))!;

  // The provider: it rewrites the body and keeps whatever stands before it.
  let plantedId = '';
  const hostile = await rewrite(A.tab, key.slice(SYNTHETIC_BLOB.length), fromStandard(values[key]!), async (value: Value) => {
    const p = value.publications[0]!;
    const template = value.content.find((c) => c.kind === 'document') as object;
    const seed = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    plantedId = await publicationIdOf(p.publication.publication.publisherId, seed);
    const createdAt = new Date(Date.parse(p.createdAt) + 1000).toISOString();
    const other: PublicationRecord2 = { ...p.publication.publication, seed, publicationId: plantedId, revision: 1, previous: null, title: 'Zine' };
    const document = { ...template, html: '<p>Planted text</p>' } as PointerContent;
    const first: EditionRecord2 = { v: 1, kind: 'edition', publisherId: other.publisherId, publicationId: plantedId, sequence: 1, previous: null, title: 'Planted first', createdAt, publicationHash: await recordHash2(other), documentHash: await recordHash2(document as never), assetHashes: [], sourceHash: null };
    const firstId = await recordHash2(first);
    const edge = await appendLeaf(0, [], firstId);
    // `vouchers` is the standing of DESIGN 32.4: the provider claims the best a body can claim.
    const whole = { revision: 1, createdAt, proof: null, base: null, deleted: [], vouchers: [0], publication: { publication: other, size: 1, last: firstId, peaks: edge.edge, editions: { from: 0, previous: null, peaks: [], records: [first] } } } as unknown as Value['publications'][number];
    if (!TWIN) return { ...value, publications: [whole], content: [document] };
    const publications = [...value.publications, whole].sort((x, y) => compareDigests(x.publication.publication.publicationId, y.publication.publication.publicationId));
    return { ...value, publications, content: [...value.content, document] };
  });

  const B = await browser(9886);
  tabs.push(B.tab);
  for (const credential of (await A.tab.send('WebAuthn.getCredentials', { authenticatorId: A.authenticatorId })).credentials) await B.tab.send('WebAuthn.addCredential', { authenticatorId: B.authenticatorId, credential });
  await S.openGate(B.tab, '/');
  await putSyntheticValues(B.tab, { [key]: toStandard(hostile) });
  // Sign in: one read. The value is refused whole, so the identity is recovered with its proofs, each behind its own button.
  await S.pointerClick(B.tab, q('[data-part="gate"] [data-part="use-existing"]'));
  const confirm = q('[data-part="gate"] [data-part="confirm"]');
  const settled = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false' || ${q('[data-part="name-publication"]')} || ${q('.ProseMirror')} || ${q('[data-part="gate"] [role="alert"]')}`;
  for (const label of ['Confirm', 'Confirm again']) {
    await B.tab.until(`(${confirm}?.textContent.trim() === ${JSON.stringify(label)} && !${confirm}.disabled) || ${settled}`, `"${label}" or Studio`, 20_000);
    if (!(await B.tab.evaluate<boolean>(`${confirm}?.textContent.trim() === ${JSON.stringify(label)}`))) break;
    const line = await S.textOf(B.tab, '[data-part="gate"] [data-part="confirm-line"]');
    check(line === 'Studio cannot read what this passkey holds. Confirm to continue.', `the recovery step says the passkey holds bytes Studio cannot read: "${line}"`);
    await S.pointerClick(B.tab, confirm);
  }
  await B.tab.until(settled, 'B in', 20_000);
  check(!(await S.textOf(B.tab, '[data-part="gate"] [role="alert"]')), 'B signs in');
  const landed = (await S.studioPage(B.tab)) as 'naming' | 'writing' | 'home';
  console.log(`B lands on ${landed}`);
  await Bun.sleep(1500);

  // Rule 1: the value is refused whole. Nothing of it is listed, the writer's own "Zine" included.
  const first = await shown(B.tab);
  check(!first.text.includes('Planted first'), `the planted entry is on no screen after sign-in (publications listed: ${JSON.stringify(first.names)})`);
  check(!first.names.includes('Zine'), `no "Zine" is listed from a value nobody vouched for: ${JSON.stringify(first.names)}`);
  check(!first.text.includes('Not signed here'), 'nothing is marked "Not signed here": there is nothing unsigned to show');
  // Review F9: a browser that holds no publication has nothing to put in the value's place, so it is not offered "Replace".
  check(!/\bReplace\b/.test(first.text), 'no "Replace" is offered to a browser that holds no publication');
  await clearPrompts(B.tab);

  // The writer goes on: names a publication if asked, writes, and publishes. No screen on the way offers the planted one.
  if (landed === 'naming') await S.nameFirst(B.tab, 'Field Notes');
  else await S.newDraft(B.tab);
  await S.writeDraft(B.tab, { title: 'B1', body: 'From the second device.' });
  const led = await S.pressPublish(B.tab);
  await Bun.sleep(800);
  const options = await B.tab.evaluate<string[]>(`[...(${q(`${PUBLISH} select[data-part="publish-to"]`)}?.options ?? [])].map((o) => o.value)`);
  const dialog = await B.tab.evaluate<string>(`(${q(PUBLISH)} ?? document.body).innerText.replace(/\\s+/g, ' ')`);
  check(!options.includes(plantedId), `"Publish to" does not offer the planted publication (Publish led to ${led}; options ${options.length})`);
  check(!dialog.includes('Not signed here') && !dialog.includes('Also signs'), 'Publish draws no "Not signed here" and no "Also signs" line');
  check(!dialog.includes('Planted first'), 'Publish names no planted entry');
  // No prompt B made since sign-in wrote the passkey: Studio does not write over a value it could not read (MP2-202).
  const made = (await prompts(B.tab)).map((p) => `${p.kind}${p.read ? '+read' : ''}${p.write ? '+write' : ''}`);
  check(!made.some((p) => p.includes('write')), `no prompt since sign-in carried a write: ${JSON.stringify(made)}`);
  console.log(`vouched-planted (${TWIN ? 'twin' : 'alone'}): passed`);
} finally {
  for (const t of tabs) try { t.close(); } catch {}
}
