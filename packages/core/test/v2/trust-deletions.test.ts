// Saves fix review finding F1 (2026-11-23): a deleted mark that arrives from a value is never a deletion made here.
// SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF output per software credential stands in for a
// passkey's PRF (./session.ts); nothing here is a passkey ceremony.
//
// Format 8 (DESIGN 32.19, 32.20): these values used to be planted by a party with no key. Behind an honest envelope
// they now fail the tag and are refused whole (the first test). The deletion rules are reached through `sealedBy`, a
// party that holds the passkey's key and writes the same bodies with their heads unsigned (`vouchers` null).
import { expect, test } from 'bun:test';
import { leafHash, recordHash2, type EditionRecord2, type Value } from '@manifest/protocol/v2';
import { decodeBase64Url, encodeBase64Url } from '@manifest/protocol';
import { commitWith, identityBlob, opened, publishNext2, secondBrowser, v2World, identityValue } from './support';
import { copyOf, itemOf, list, merge, provided, publishOrRefuse, sealedBy, started } from './trust-support';

type Shape = 'whole-run' | 'run-from-1';
/** Who wrote the hand-made values: a party with no key (`planted`, refused whole), or a holder of the passkey's key (`key holder`, sealedBy). */
type By = 'planted' | 'key holder';

/**
 * A publishes A1 to A4 and saves, so the value carries the head's proof. `pointer` is that value with
 * the run left out (as when it does not fit). `hostile` has no proof, one head revision up, lists A3
 * as deleted and carries A3 as a deleted stub in its run. `named` is the same head with no run.
 */
async function scene(shape: Shape = 'whole-run', by: By = 'key holder') {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A2');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A3');
  await publishNext2(a, a.authenticator, zine.publicationId, 'A4');
  await commitWith(a, a.authenticator, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  const good = await identityValue(a);
  const p = good.publications[0]!;
  const run = p.publication.editions!;
  const records = run.records as EditionRecord2[];
  const [a1, doomed] = [await recordHash2(records[0]!), await recordHash2(records[2]!)];
  const { editions: _, ...pointerOnly } = p.publication;
  const kept = [...(shape === 'whole-run' ? [records[0]!] : []), records[1]!, records[3]!];
  const named = new Set(kept.flatMap((r) => [r.documentHash, r.publicationHash, ...r.assetHashes]));
  const content: Value['content'] = [];
  for (const c of good.content) if (named.has(await recordHash2(c as never))) content.push(c);
  const stub = { kind: 'deleted', hash: doomed } as never;
  const editions =
    shape === 'whole-run'
      ? { ...run, records: [records[0]!, records[1]!, stub, records[3]!] }
      : { from: 1, previous: a1, peaks: [encodeBase64Url(await leafHash(decodeBase64Url(a1)))], records: [records[1]!, stub, records[3]!] };
  const unsigned = { ...p, revision: p.revision + 1, proof: null, base: null, deleted: [doomed], vouchers: null };
  const credentialId = encodeBase64Url(a.authenticator.credentialId);
  const honest = identityBlob(a)!;
  const write = (value: Value) => (by === 'planted' ? provided(honest, value) : sealedBy(credentialId, value));
  return {
    a,
    b: await secondBrowser(a),
    publicationId: zine.publicationId,
    doomed,
    pointer: await write({ ...good, publications: [{ ...p, base: null, publication: pointerOnly }], content: [] }),
    named: await write({ ...good, publications: [{ ...unsigned, publication: pointerOnly }], content: [] }),
    hostile: await write({ ...good, publications: [{ ...unsigned, publication: { ...p.publication, editions } }], content }),
  };
}

type Scene = Awaited<ReturnType<typeof scene>>;

/** What B answers after reading the hostile value: the unsigned deletions a sign would cover, the entries it marks deleted, and whether a plain publish goes through. */
async function after({ a, b, publicationId }: Scene) {
  const prepared = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId });
  return {
    unsignedDeleted: 'unsigned' in prepared ? prepared.unsigned.deleted : null,
    markedDeleted: (await itemOf(b, publicationId))!.log!.deleted,
    plainPublish: (await publishOrRefuse(b, a.authenticator, publicationId, 'B5')) === null ? 'refused' : 'published',
  };
}

const SHOWN = (doomed: string) => ({ unsignedDeleted: [doomed], markedDeleted: [], plainPublish: 'refused' });

test('F1, planted with no key: every hand-made value is refused whole, and nothing is listed or marked deleted', async () => {
  // Format 8: a body planted behind the honest envelope fails the tag (rule 2). The tests below keep each case through sealedBy.
  for (const shape of ['whole-run', 'run-from-1'] as const) {
    const s = await scene(shape, 'planted');
    for (const bytes of [s.pointer, s.named, s.hostile]) {
      const merged = await merge(s.b, bytes);
      expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0, passkey: 'ahead' });
    }
    expect(await list(s.b)).toEqual([]);
    expect(await copyOf(s.b)).toBe('ahead');
    // A browser that holds the entry as a row reads the planted deletion and keeps the entry, with nothing to accept.
    await merge(s.b, identityBlob(s.a));
    const merged = await merge(s.b, s.hostile);
    expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0, passkey: 'ahead' });
    expect((await itemOf(s.b, s.publicationId))!.log).toMatchObject({ deleted: [], unsigned: null });
  }
});

test('F1, through a key holder (sealedBy): a deleted stub in a run, over a publication held without its rows, is listed as unsigned and a plain publish does not sign it', async () => {
  const s = await scene();
  await merge(s.b, s.pointer);
  await merge(s.b, s.hostile);
  expect(await after(s)).toEqual(SHOWN(s.doomed));
});

test('F1, through a key holder (sealedBy): the same when the run starts after the first entry', async () => {
  const s = await scene('run-from-1');
  await merge(s.b, s.pointer);
  await merge(s.b, s.hostile);
  expect(await after(s)).toEqual(SHOWN(s.doomed));
});

test('F1, through a key holder (sealedBy): the same when the head is already held and the value only brings its rows', async () => {
  const s = await scene();
  await merge(s.b, s.pointer);
  await merge(s.b, s.named);
  await merge(s.b, s.hostile);
  expect(await after(s)).toEqual(SHOWN(s.doomed));
});

test('F1, through a key holder (sealedBy): the same when this browser held nothing of the publication', async () => {
  const s = await scene();
  await merge(s.b, s.hostile);
  const prepared = await s.b.data2('publication.prepareSign', { projectId: s.b.projectId, publicationId: s.publicationId });
  expect({ whole: 'unsigned' in prepared && prepared.unsigned.whole, markedDeleted: (await itemOf(s.b, s.publicationId))!.log!.deleted }).toEqual({ whole: true, markedDeleted: [] });
});

test('F1 control, through a key holder (sealedBy): a browser that holds the entry as a row lists the deletion as unsigned', async () => {
  const s = await scene();
  await merge(s.b, identityBlob(s.a));
  await merge(s.b, s.hostile);
  expect(await after(s)).toEqual(SHOWN(s.doomed));
});

test('F1, through a key holder (sealedBy): once the person accepts the listed deletion, the signature names it and the author drops the entry', async () => {
  const s = await scene();
  await merge(s.b, s.pointer);
  await merge(s.b, s.hostile);
  const { b, a, publicationId, doomed } = s;
  const shown = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId });
  const { ceremony } = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId, acceptUnsigned: (shown as { accept: string }).accept });
  await commitWith(b, a.authenticator, ceremony!);
  await commitWith(b, a.authenticator, (await b.data2('value.prepareSave', { projectId: b.projectId })).ceremony!);
  const written = (await identityValue(a)).publications[0]!;
  expect({ proof: written.proof !== null, deleted: written.deleted }).toEqual({ proof: true, deleted: [doomed] });
});
