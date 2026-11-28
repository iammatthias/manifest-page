// Saves release review finding M4. SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF output per
// software credential stands in for a passkey's PRF (./session.ts); nothing here is a passkey ceremony.
//
// Format 8 (DESIGN 32.19, 32.20): the crafted run, planted with no key behind an honest envelope, fails the tag and is
// refused whole. The fork rule it attacked is also reached through `sealedBy`: a holder of the passkey's key writes the
// same crafted run with its head unsigned (`vouchers` null).
import { expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { recordHash2, type EditionRecord2, type Value } from '@manifest/protocol/v2';
import { appendLeaf } from '../../src/v2/state';
import { accepting, commitWith, identityBlob, opened, publishNext2, secondBrowser, v2World, identityValue } from './support';
import { linkStatus, merge, provided, sealedBy, started, signTap } from './trust-support';

/**
 * This browser holds E1 to E3. The value has the same size, a higher head revision, no proof, and a
 * run from 2 whose one carried entry is the real E3, over a random peak in place of E1 and E2.
 */
async function raisedForkPoint() {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'E1');
  await publishNext2(a, a.authenticator, zine.publicationId, 'E2');
  await publishNext2(a, a.authenticator, zine.publicationId, 'E3');
  const good = await identityValue(a);
  const p = good.publications[0]!;
  const records = p.publication.editions!.records as EditionRecord2[];
  const e3 = records[2]!;
  const e3Id = await recordHash2(e3);
  const garbage = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const edge = await appendLeaf(2, [garbage], e3Id);
  const named = new Set([e3.documentHash, e3.publicationHash, ...e3.assetHashes]);
  const content = [];
  for (const c of good.content) if (named.has(await recordHash2(c))) content.push(c);
  const crafted: Value = {
    ...good,
    publications: [{ ...p, revision: 1_000_000, proof: null, base: null, deleted: [], vouchers: null, publication: { ...p.publication, size: 3, last: e3Id, peaks: edge.edge, editions: { from: 2, previous: await recordHash2(records[1]!), peaks: [garbage], records: [e3] } } }],
    content,
  };
  // `hostile`: planted with no key (refused whole). `keyHeld`: the same run sealed by a holder of the passkey's key.
  return { a, zine, hostile: await provided(identityBlob(a)!, crafted), keyHeld: await sealedBy(encodeBase64Url(a.authenticator.credentialId), crafted) };
}

/**
 * The titles of the entries this browser holds that make a verifying link. A republished entry has
 * a new id, so entries are found by title. No operation lists a publication's entries; this reads the
 * store's rows and records, as Studio's shelf does.
 */
async function linkedTitles(b: Awaited<ReturnType<typeof raisedForkPoint>>['a'], publicationId: string) {
  const project = b.store.project(b.projectId as never);
  const log = await project.loadLog(publicationId);
  if (log.kind !== 'ok' || !log.value) return [];
  const rows = await project.readRows(publicationId, 1, log.value.continuation.head.size);
  if (rows.kind !== 'ok') return [];
  const titles: string[] = [];
  for (const row of rows.value) {
    const record = await b.store.getRecord(row.editionHash);
    const title = record.kind === 'ok' && record.value ? (record.value.record as { title?: string }).title : undefined;
    if (title && (await linkStatus(b, publicationId, row.editionHash)).status === 'verified') titles.push(title);
  }
  return titles.sort();
}

test('M4 setup: before the value is read, E1, E2 and E3 make verifying links', async () => {
  const { a, zine } = await raisedForkPoint();
  expect(await linkedTitles(a, zine.publicationId)).toEqual(['E1', 'E2', 'E3']);
});

test('M4: a crafted run planted with no key is refused whole, and costs the browser nothing', async () => {
  // Format 8: the planted run fails the tag (rule 2). The sealedBy test below keeps the fork rule it attacked.
  const { a, zine, hostile } = await raisedForkPoint();
  const merged = await merge(a, hostile);
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0, passkey: 'ahead' });
  await signTap(a, a.authenticator, zine.publicationId);
  expect(await linkedTitles(a, zine.publicationId)).toEqual(['E1', 'E2', 'E3']);
});

test('M4, through a key holder (sealedBy): a crafted run that names the browser’s newest entry over a different prefix does not cost it E1 and E2', async () => {
  const { a, zine, keyHeld } = await raisedForkPoint();
  const merged = await merge(a, keyHeld);
  expect(merged.ok && merged.data.outcome).not.toBe('refused');
  await signTap(a, a.authenticator, zine.publicationId);
  expect(await linkedTitles(a, zine.publicationId)).toEqual(expect.arrayContaining(['E1', 'E2']));
});

test('M4: a smaller head losing to a larger signed one republishes only its own entry, not the first entry both share', async () => {
  const a = await v2World();
  const key = a.authenticator;
  const zine = await started(a, key, 'Zine', 'E1');
  // E1 reaches B without its proof (27.1). Format 8: it arrives vouched (DESIGN 32.4), so B's publish has nothing to accept;
  // `accepting` stays so that anything B were shown would be accepted, as before (29.3 item 4).
  const b = accepting(await secondBrowser(a));
  await merge(b, identityBlob(a));
  await publishNext2(a, key, zine.publicationId, 'A2');
  await publishNext2(b, key, zine.publicationId, 'B2');
  await publishNext2(b, key, zine.publicationId, 'B3');
  // B writes once more, so the value carries the proof of its larger head.
  const { ceremony } = await b.data2('value.prepareSave', { projectId: b.projectId });
  await commitWith(b, key, ceremony!);
  const merged = await merge(a, identityBlob(a));
  expect(merged.ok && merged.data.forks.map((f) => ({ kept: f.kept, forkPoint: f.forkPoint, from: f.republished.map((r) => r.from) }))).toEqual([{ kept: 'other-browser', forkPoint: 1, from: [2] }]);
  // A2, republished on B's proven head, is after it and listed as unsigned until this tap accepts it (29.3 item 4).
  const tapping = accepting(a);
  await signTap(tapping, key, zine.publicationId);
  expect(tapping.shown.map((u) => u.entries.map((e) => e.title))).toEqual([['A2']]);
  expect(await linkedTitles(a, zine.publicationId)).toEqual(['A2', 'B2', 'B3', 'E1']);
});
