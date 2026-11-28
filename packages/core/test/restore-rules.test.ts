// SYNTHETIC passkeys: software keys stand in for the passkey, and a synthetic PRF output for its PRF (see v2/support.ts
// and v2/session.ts). Nothing here is device evidence.
// DESIGN 29.8: a restored file is unsigned input. Its head proofs and closes count only under the key history the
// restore keeps, an unproven log never replaces a proven one, and what the restore leaves out or changes is named.
import { describe, expect, test } from 'bun:test';
import { keyIdOf, recordHash } from '@manifest/protocol';
import { backup, restoreNew } from './custody-world';
import { decodeBackup, freshV2, mergeFile, resealed } from './backup-support';
import { softwareCredentials } from './software-credentials';
import { guard } from './v2/trust-support';
import { commitWith, identityValue, publishNext2, readPasskey, v2World } from './v2/support';

type Fresh = Awaited<ReturnType<typeof freshV2>>;

const shelfOf = async (b: Fresh, projectId: string) => (await b.side(projectId).data2('publication.list', { projectId, cursor: null, limit: 9 })).items;
const notesOf = (preview: Awaited<ReturnType<typeof mergeFile>>['preview']) => (preview.ok && preview.data.mode === 'preview' ? preview.data.summary.conflicts.map((c) => [c.kind, c.message]) : null);

/** A browser restored from a backup of a signed two-entry "Notes", and the publisher's later backup with a third entry and a second publication. */
async function laterBackup() {
  const w = await v2World();
  const { publicationId } = await w.publication('Notes');
  await publishNext2(w, w.authenticator, publicationId, 'one');
  await publishNext2(w, w.authenticator, publicationId, 'two');
  const early = await backup(w, w.projectId);
  await publishNext2(w, w.authenticator, publicationId, 'three');
  const other = await w.publication('Other');
  await publishNext2(w, w.authenticator, other.publicationId, 'o1');
  const late = await backup(w, w.projectId);
  const victim = await freshV2(w);
  const projectId = (await restoreNew(victim.caller, early.bytes)).applied.projectId!;
  return { w, publicationId, early, late, victim, projectId };
}

describe('an unproven log in a file over a proven one held here', () => {
  test('a log with its proof removed is left out and named, and the rest of the file restores', async () => {
    const { late, victim, projectId, publicationId } = await laterBackup();
    const file = await resealed(late, (body) => void (body.logs.find((l) => l.continuation.head.publicationId === publicationId)!.continuation.authorization = null));
    const before = (await shelfOf(victim, projectId))[0]!.log!;
    const { preview, apply } = await mergeFile(victim.caller, file, projectId);
    expect(notesOf(preview)).toEqual([['history', '"Notes" is not signed in this backup. It stays as it is here.']]);
    expect(apply?.ok).toBe(true);
    const shelf = await shelfOf(victim, projectId);
    const notes = shelf.find((p) => p.publicationId === publicationId)!.log!;
    expect({ size: notes.size, signed: notes.signed, headHash: notes.headHash }).toEqual({ size: 2, signed: true, headHash: before.headHash });
    expect(shelf.map((p) => [p.title, p.log?.signed]).sort()).toEqual([
      ['Notes', true],
      ['Other', true],
    ]);
  });

  test('a backup whose head proof no longer verifies (made before a format change) is left out over a proven log, and arrives unproven in a fresh browser', async () => {
    const { w, early, late, victim, projectId, publicationId } = await laterBackup();
    // The proof of an earlier head stands in for one that no longer verifies over this head.
    const earlier = (await decodeBackup(early)).body as { logs: Array<{ continuation: { authorization: unknown } }> };
    const file = await resealed(late, (body) => void (body.logs.find((l) => l.continuation.head.publicationId === publicationId)!.continuation.authorization = earlier.logs[0]!.continuation.authorization as never));
    const { preview } = await mergeFile(victim.caller, file, projectId);
    expect(notesOf(preview)).toEqual([['history', '"Notes" is not signed in this backup. It stays as it is here.']]);
    expect((await shelfOf(victim, projectId)).find((p) => p.publicationId === publicationId)!.log!.size).toBe(2);

    const fresh = await freshV2(w);
    const restored = (await restoreNew(fresh.caller, file)).applied.projectId!;
    const notes = (await shelfOf(fresh, restored)).find((p) => p.publicationId === publicationId)!.log!;
    expect({ size: notes.size, signed: notes.signed, provenSize: notes.provenSize }).toEqual({ size: 3, signed: false, provenSize: null });
  });

  test('an honest later backup extends the proven log and is taken with its proof', async () => {
    const { late, victim, projectId } = await laterBackup();
    const { preview, apply } = await mergeFile(victim.caller, late.bytes, projectId);
    expect(notesOf(preview)).toEqual([]);
    expect(apply?.ok).toBe(true);
    expect((await shelfOf(victim, projectId)).map((p) => [p.title, p.log?.size, p.log?.provenSize]).sort()).toEqual([
      ['Notes', 3, 3],
      ['Other', 1, 1],
    ]);
  });
});

describe('closes in a restore', () => {
  test('restoring an older backup over a publication deleted here names it, and the copy is stale', async () => {
    const w = await v2World();
    const gone = await w.publication('Gone');
    await publishNext2(w, w.authenticator, gone.publicationId, 'g1');
    const older = await backup(w, w.projectId);
    await commitWith(w, w.authenticator, (await w.data2('publication.prepareClose', { projectId: w.projectId, publicationId: gone.publicationId })).ceremony!);
    await commitWith(w, w.authenticator, (await w.data2('value.prepareSave', { projectId: w.projectId })).ceremony!);
    expect((await w.data2('identity.read', { projectId: w.projectId })).passkey).toBe('current');
    const { preview } = await mergeFile(w, older.bytes, w.projectId);
    expect(notesOf(preview)).toEqual([['history', '"Gone" was deleted here. It stays deleted.']]);
    expect((await w.data2('identity.read', { projectId: w.projectId })).passkey).toBe('stale');
  });

  test('a close the file brings is named before it deletes the publication here', async () => {
    const w = await v2World();
    const gone = await w.publication('Gone');
    await publishNext2(w, w.authenticator, gone.publicationId, 'g1');
    const early = await backup(w, w.projectId);
    const b = await freshV2(w);
    const projectId = (await restoreNew(b.caller, early.bytes)).applied.projectId!;
    await commitWith(w, w.authenticator, (await w.data2('publication.prepareClose', { projectId: w.projectId, publicationId: gone.publicationId })).ceremony!);
    const { preview, apply } = await mergeFile(b.caller, (await backup(w, w.projectId)).bytes, projectId);
    expect(notesOf(preview)).toEqual([['history', '"Gone" is deleted in this backup. Restoring deletes it here.']]);
    expect(apply?.ok).toBe(true);
    expect(await shelfOf(b, projectId)).toEqual([]);
  });

  // The review's "plausible, not proven" case: a restore that keeps one key history and a close signed under another, so
  // the value can never be packed again (closeOf throws for a close whose key the selected history never held).
  test('a close signed by a key only a longer history names: the history is taken with it, and the next write packs', async () => {
    const credentials = softwareCredentials();
    const w = await v2World({ host: { credentials: credentials.port } });
    await credentials.adopt(w.authenticator);
    const k1Id = await keyIdOf(w.authenticator.publicKey);
    const keep = await w.publication('Keep');
    await publishNext2(w, w.authenticator, keep.publicationId, 'k1');
    const gone = await w.publication('Gone');
    await publishNext2(w, w.authenticator, gone.publicationId, 'g1');
    const early = await backup(w, w.projectId);
    const b = await freshV2(w);
    const projectId = (await restoreNew(b.caller, early.bytes)).applied.projectId!;

    const added = await w.call('publisher.addCredential', { ...(await guard(w)), label: 'Phone' });
    if (!added.ok) throw new Error(JSON.stringify(added.error));
    const k2Id = added.data.authorityChain.at(-1)!.body.activeKeys.find((k) => k.keyId !== k1Id)!.keyId;
    const k2 = credentials.device(k2Id)!;
    // A close of "Gone" by K2, which only the history with epoch 1 names.
    const ceremony = (await w.data2('publication.prepareClose', { projectId: w.projectId, publicationId: gone.publicationId })).ceremony!;
    const byK2 = await k2.prove({ ...ceremony.input, keyId: k2Id } as never);
    const late = await resealed(await backup(w, w.projectId), (body) => void (body.identity!.closed = [{ publicationId: gone.publicationId, proof: byK2 as never, origin: 'made' }]));

    const { apply } = await mergeFile(b.caller, late, projectId);
    expect(apply?.ok).toBe(true);
    expect((await shelfOf(b, projectId)).map((p) => p.title)).toEqual(['Keep']);
    // The next publish writes the value, with the close and the history that names its key. It follows the host's read of
    // the passkey (MP2-227), which holds the value from before the close and before epoch 1.
    const bSide = b.side(projectId);
    await readPasskey(bSide, w.authenticator);
    await publishNext2(bSide, w.authenticator, keep.publicationId, 'k2');
    const value = await identityValue(w);
    expect({ closed: value.closed.map((c) => c.publicationId), epochs: value.authorityChain.length }).toEqual({ closed: [gone.publicationId], epochs: 2 });
  });

  test('a close signed by a key that only another branch in the file names removes nothing', async () => {
    const credentials = softwareCredentials();
    const w = await v2World({ host: { credentials: credentials.port } });
    await credentials.adopt(w.authenticator);
    const k1Id = await keyIdOf(w.authenticator.publicKey);
    const gone = await w.publication('Gone');
    await publishNext2(w, w.authenticator, gone.publicationId, 'g1');
    const added = await w.call('publisher.addCredential', { ...(await guard(w)), label: 'Phone' });
    if (!added.ok) throw new Error(JSON.stringify(added.error));
    const k2Id = added.data.authorityChain.at(-1)!.body.activeKeys.find((k) => k.keyId !== k1Id)!.keyId;
    const ceremony = (await w.data2('publication.prepareClose', { projectId: w.projectId, publicationId: gone.publicationId })).ceremony!;
    const byK2 = await credentials.device(k2Id)!.prove({ ...ceremony.input, keyId: k2Id } as never);
    // The file selects epoch 0 alone, and carries the branch with epoch 1 beside it.
    const file = await resealed(await backup(w, w.projectId), async (body) => {
      const [zero] = body.authorityChains[0]!;
      body.publisher!.selectedAuthorityHash = await recordHash(zero!.body);
      body.authorityChains.push([zero!]);
      body.identity!.closed = [{ publicationId: gone.publicationId, proof: byK2 as never, origin: 'made' }];
    });
    const fresh = await freshV2(w);
    const projectId = (await restoreNew(fresh.caller, file)).applied.projectId!;
    expect((await shelfOf(fresh, projectId)).map((p) => p.title)).toEqual(['Gone']);
    const row = await fresh.store.project(projectId as never).loadIdentity();
    expect(row.kind === 'ok' && row.value!.closed).toEqual([]);
  });

  test('a file with no publisher leaves the closes held here as they are', async () => {
    const w = await v2World();
    const gone = await w.publication('Gone');
    await publishNext2(w, w.authenticator, gone.publicationId, 'g1');
    const early = await backup(w, w.projectId);
    const b = await freshV2(w);
    const projectId = (await restoreNew(b.caller, early.bytes)).applied.projectId!;
    await commitWith(w, w.authenticator, (await w.data2('publication.prepareClose', { projectId: w.projectId, publicationId: gone.publicationId })).ceremony!);
    await mergeFile(b.caller, (await backup(w, w.projectId)).bytes, projectId);
    const closedIn = async () => {
      const row = await b.store.project(projectId as never).loadIdentity();
      return row.kind === 'ok' ? row.value!.closed.map((c) => [c.publicationId, c.origin]) : null;
    };
    expect(await closedIn()).toEqual([[gone.publicationId, 'taken']]);
    // A file of drafts alone: it names no publisher and no key history.
    const drafts = await resealed(early, (body) => {
      body.publisher = null;
      body.publications = [];
      body.drafts = body.drafts.filter((d) => d.publicationId === null);
      body.records = [];
      body.authorityChains = [];
      body.logs = [];
      body.logRows = [];
      body.identity = null;
    });
    const { apply } = await mergeFile(b.caller, drafts, projectId);
    expect(apply?.ok).toBe(true);
    expect(await closedIn()).toEqual([[gone.publicationId, 'taken']]);
  });

  test('a backup whose key history removes the passkey this browser signs with is refused', async () => {
    const credentials = softwareCredentials();
    const w = await v2World({ host: { credentials: credentials.port } });
    await credentials.adopt(w.authenticator);
    const k1Id = await keyIdOf(w.authenticator.publicKey);
    const { publicationId } = await w.publication('Notes');
    await publishNext2(w, w.authenticator, publicationId, 'one');
    const b = await freshV2(w);
    const projectId = (await restoreNew(b.caller, (await backup(w, w.projectId)).bytes)).applied.projectId!;
    const added = await w.call('publisher.addCredential', { ...(await guard(w)), label: 'Phone' });
    if (!added.ok) throw new Error(JSON.stringify(added.error));
    const retired = await w.call('publisher.retireCredential', { ...(await guard(w)), keyId: k1Id });
    if (!retired.ok) throw new Error(JSON.stringify(retired.error));
    const { preview, apply } = await mergeFile(b.caller, (await backup(w, w.projectId)).bytes, projectId);
    expect(notesOf(preview)).toContainEqual(['authority', 'This backup removes the passkey this browser signs with. Nothing was changed.']);
    expect(apply?.ok).toBe(false);
  });
});

describe('a file carries no vouch (DESIGN 32.4, 32.19 part 4)', () => {
  test('a file whose log claims a vouch is refused whole, and nothing is stored', async () => {
    const w = await v2World();
    const { publicationId } = await w.publication('Notes');
    await publishNext2(w, w.authenticator, publicationId, 'one');
    const keyId = await keyIdOf(w.authenticator.publicKey);
    // A forger adds the member a browser keeps for a vouched head, naming the active key, and reseals the file.
    const forged = await resealed(await backup(w, w.projectId), (body) => void ((body.logs[0] as unknown as { vouched: unknown }).vouched = { keys: [keyId] }));
    const b = await freshV2(w);
    const preview = await b.caller.call('project.import', { bytes: forged, mode: 'preview', destinationProjectId: null, expectedRevision: 0, previewDigest: null, strategy: 'new' });
    expect(!preview.ok && [preview.error.code, preview.error.diagnosticCode]).toEqual(['INVALID_ARGUMENT', 'backup-schema']);
    expect(await b.store.listProjects()).toEqual({ kind: 'ok', value: [] });
  });
});

describe('settings and the copy in a restore', () => {
  test('a file’s settings that differ from the signed ones are named, kept waiting for a signature, and the copy is stale', async () => {
    const w = await v2World();
    const { publicationId } = await w.publication('Mine');
    await publishNext2(w, w.authenticator, publicationId, 'm1');
    const file = await resealed(await backup(w, w.projectId), (body) => void (body.publications[0]!.title = 'Other title'));
    const b = await freshV2(w);
    const { preview, applied } = await restoreNew(b.caller, file);
    expect(preview.conflicts.map((c) => [c.kind, c.message])).toEqual([['history', '"Other title" has other settings in this backup. They are not signed.']]);
    const item = (await shelfOf(b, applied.projectId!))[0]!;
    expect({ title: item.title, settingsWait: item.log!.settingsWait }).toEqual({ title: 'Other title', settingsWait: true });
    expect((await b.side(applied.projectId!).data2('identity.read', { projectId: applied.projectId! })).passkey).toBe('stale');
  });

  test('a later file that extends a held log brings its unsigned settings only when this browser has none of its own', async () => {
    const { late, victim, projectId, publicationId } = await laterBackup();
    const file = await resealed(late, (body) => void (body.publications.find((p) => p.publicationId === publicationId)!.title = 'Renamed'));
    const { preview, apply } = await mergeFile(victim.caller, file, projectId);
    expect(notesOf(preview)).toEqual([['history', '"Renamed" has other settings in this backup. They are not signed.']]);
    expect(apply?.ok).toBe(true);
    const notes = (await shelfOf(victim, projectId)).find((p) => p.publicationId === publicationId)!;
    expect({ title: notes.title, size: notes.log!.size, settingsWait: notes.log!.settingsWait }).toEqual({ title: 'Renamed', size: 3, settingsWait: true });
  });
});
