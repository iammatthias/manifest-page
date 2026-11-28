// SYNTHETIC passkeys: see software-authenticator.ts and v2/support.ts.
//
// SYNTHETIC PRF: a synthetic PRF output per software credential stands in for a passkey's (v2/session.ts). A restored
// browser writes only after its host reads the passkey (MP2-227, `readPasskey`); a backup file carries no vouch (32.4).
//
// Backup format 2 (header { format: 2, protocol: 2 }): a format 2 host's backup carries each
// publication's log (head, head proof, right edge, held range), its rows, every record a row
// needs, and the identity row (the closed publication ids and the value's copy state). Restore
// judges each head proof and close under the key history it keeps (DESIGN 29.8), merges by
// relateHeads, and still restores a format 1 backup's records.
import { describe, expect, test } from 'bun:test';
import { canonicalize, encodeBase64Url, gzip, type JsonValue } from '@manifest/protocol';
import { IDBFactory } from 'fake-indexeddb';
import type { AuthorServiceDeps, HeadCeremony } from '../src';
import { backupChecksum, BACKUP_HEADER_1, BACKUP_HEADER_2, gunzipBackup, inventoryOf, parseBackupJson, readHeader, withHeader, type ProjectBackup, type ProjectBackupBody2 } from '../src/backup/format';
import { applyMerge, backup, browser, guard, over, previewMerge, publishNext, restoreNew, type Caller } from './custody-world';
import { rootOfEdge } from '../src/v2/state';
import type { StudioStore } from '@manifest/adapters-browser';
import { PROFILE, type SoftwareAuthenticator } from './software-authenticator';
import { world } from './harness';
import { softwareCredentials } from './software-credentials';
import { accepting, commitWith, identityBlob, openV2, over2, preparedValue, prepare2, publishNext2, publishPrepared, readable, readPasskey, v2World, type Browser2, type World2 } from './v2/support';

const FIXED = () => '2026-11-22T00:00:00.000Z';

type Clock = Pick<World2, 'now' | 'random' | 'deps'>;
/** The version 2 call helpers on `store` for one project, on one service (ceremonies live in its memory). */
const sideOf = (w: Clock, store: StudioStore, projectId: string): Browser2 =>
  over2(store, { profile: PROFILE, compile: w.deps.compile, readerOrigin: w.deps.readerOrigin, now: w.now, random: w.random, ...(w.deps.pointerBudget ? { pointerBudget: w.deps.pointerBudget } : {}) }, projectId);

/** A format 2 project with one publication of three published editions, backed up. */
async function signedProject() {
  const w = await v2World();
  const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
  const editions = [];
  for (const text of ['One', 'Two', 'Three']) editions.push((await publishNext2(w, key, publicationId, text)).published);
  const file = await backup(w, w.projectId);
  return { w, publicationId, key, editions, file };
}

/** A version 1 project of three editions, backed up by the format 1 path. */
async function v1Project() {
  const w = await world({ factory: new IDBFactory() });
  const publication = await w.publication();
  for (const text of ['One', 'Two', 'Three']) await publishNext(w, w.projectId, publication.publicationId, text);
  return { w, file: await backup(w, w.projectId) };
}

/** A fresh browser with the version 2 stores, speaking format 2. `side(projectId)` gives its version 2 calls for a restored project. */
async function freshV2(w: Clock & { deps: AuthorServiceDeps }) {
  const store = await openV2(new IDBFactory(), w.now);
  return { store, caller: over(store, { ...w.deps, format: 2 }), side: (projectId: string) => sideOf(w, store, projectId) };
}

const listed = async (b: Browser2) => (await b.data2('publication.list', { projectId: b.projectId, cursor: null, limit: 50 })).items.find((item) => item.log !== null)!;
const publicationOf = async (b: Browser2) => (await listed(b)).publication!;
const decode = async (bytes: Uint8Array) => structuredClone(parseBackupJson(await gunzipBackup(bytes))) as ProjectBackup;
const bytesOf = (file: { bytes: string }) => Buffer.from(file.bytes, 'base64url');
const headerOf = (bytes: Uint8Array) => readHeader(bytes.subarray(12, 12 + (bytes[10]! | (bytes[11]! << 8))));

/** Re-encodes an edited format 2 backup under a format 2 header. `reseal` recomputes the inventory and checksum, as a forger would. */
async function edited(file: { bytes: string }, edit: (body: ProjectBackupBody2) => void | Promise<void>, reseal: 'inventory' | 'checksum' | 'none' = 'inventory') {
  const backup = await decode(bytesOf(file));
  await edit(backup.body as ProjectBackupBody2);
  if (reseal === 'inventory') {
    const { inventory: _, ...rest } = backup.body;
    backup.body.inventory = (await inventoryOf(rest)) as never;
  }
  if (reseal !== 'none') backup.checksum = await backupChecksum(backup.body);
  return withHeader(await gzip(new TextEncoder().encode(canonicalize(backup as unknown as JsonValue))), BACKUP_HEADER_2);
}

/** Preview and apply both refuse the file with the same error, and the browser stays empty. */
async function refused(other: Caller, file: Uint8Array) {
  const bytes = encodeBase64Url(file);
  const params = { bytes, destinationProjectId: null, expectedRevision: 0, strategy: 'new' as const };
  const preview = await other.error('project.import', { ...params, mode: 'preview', previewDigest: null });
  const apply = await other.error('project.import', { ...params, mode: 'apply', previewDigest: 'A'.repeat(43) });
  expect(apply).toEqual(preview);
  expect(await other.store.listProjects()).toEqual({ kind: 'ok', value: [] });
  return [preview.code, preview.diagnosticCode, preview.fieldPath];
}

describe('what a format 2 host writes', () => {
  test('the header says format 2, and the body carries each log, its rows, the records the rows need and the identity row', async () => {
    const { w, publicationId, key, editions, file } = await signedProject();
    const bytes = bytesOf(file);
    expect(headerOf(bytes)).toEqual({ format: 2, kind: 'project-backup', protocol: 2 });
    const { body } = await decode(bytes);
    if (body.v !== 2) throw new Error('expected format 2');
    expect(body.logs).toHaveLength(1);
    const [state] = body.logs;
    expect(state!.continuation.head).toMatchObject({ publicationId, size: 3, revision: 3 });
    expect(state!.continuation.authorization).toMatchObject({ purpose: 'publication-head', credentialId: encodeBase64Url(key.credentialId) });
    expect(state!.held).toMatchObject({ from: 0, previous: null });
    expect(body.logRows).toEqual([{ publicationId, rows: editions.map((e, i) => ({ sequence: i + 1, editionHash: e.editionId })) }]);
    const hashes = new Set(body.records.map((r) => r.hash));
    for (const edition of editions) expect(hashes.has(edition.editionId)).toBe(true);
    expect(hashes.has(state!.continuation.head.publicationHash)).toBe(true);
    // The identity row: no publication closed, and the value's copy state.
    expect(body.identity).toMatchObject({ v: 3, closed: [], passkey: 'current' });
    // The founding certificate has no approval (DESIGN 24.12), which only format 2 carries.
    expect(body.authorityChains[0]![0]!.approvals).toEqual([]);
    expect(body.inventory.counts).toMatchObject({ logs: 1, logRows: 3, records: body.records.length });
    expect(Object.keys(body.inventory.componentHashes)).toEqual(expect.arrayContaining(['logs', 'logRows', 'identity']));
  });

  test('a format 1 host writes the same bytes as a format 2 host whose project has no logs and an approved founding', async () => {
    const w = await v2World({ seed: 'backup-v2-bytes', bareFounding: false });
    await w.publication();
    const as1 = over(w.store, { ...w.deps, now: FIXED, format: undefined as never });
    const as2 = over(w.store, { ...w.deps, now: FIXED, format: 2 });
    const [one, two] = [await backup(as1, w.projectId), await backup(as2, w.projectId)];
    expect(two.bytes).toBe(one.bytes);
    expect(headerOf(bytesOf(two))).toEqual({ format: 1, kind: 'project-backup', protocol: 1 });
  });

  test('a publisher founded with one prompt is backed up in format 2 even before any log', async () => {
    const w = await v2World();
    await w.publication();
    const file = await backup(w, w.projectId);
    expect(headerOf(bytesOf(file))).toMatchObject({ format: 2 });
    const { body } = await decode(bytesOf(file));
    expect(body.v === 2 && [body.logs.length, body.identity]).toEqual([0, null]);
    const other = await freshV2(w);
    expect((await restoreNew(other.caller, file.bytes)).applied.projectId).toBeString();
  });
});

describe('restoring a format 2 backup', () => {
  test('a signed log restores with its identity row: the next edition publishes with the identity key, one prompt, and verifies as a link', async () => {
    const { w, publicationId, key, editions, file } = await signedProject();
    const other = await freshV2(w);
    const { preview, applied } = await restoreNew(other.caller, file.bytes);
    expect(Object.keys(preview.counts).sort()).toEqual(['drafts', 'items', 'publications', 'records', 'snapshots']);
    const b = other.side(applied.projectId!);
    expect(await listed(b)).toMatchObject({ log: { size: 3, revision: 3, signed: true, origin: 'published', heldFrom: 0 } });
    expect(await b.data2('identity.read', { projectId: b.projectId })).toMatchObject({ publications: 1 });
    // The restored browser's host reads the passkey before it writes (MP2-227). It holds the same three entries.
    await readPasskey(b, key);

    const { draft } = await b.data2('draft.create', { projectId: b.projectId, publicationId, expectedRevision: (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision, title: 'Four', markdown: '# Four\n\nFour.' });
    expect(await prepare2(b, draft.id)).toMatchObject({ state: 'ready', ceremony: { credentialId: encodeBase64Url(key.credentialId) } });
    const { published } = await publishNext2(b, key, publicationId, 'Five');
    const five = await readable(published.url!);
    expect([five.entry.sequence, five.size, five.entry.edition.previous, five.head.revision]).toEqual([4, 4, editions[2]!.editionId, 4]);
    // An earlier edition still opens from the restored rows.
    const one = await b.data2('link.export', { projectId: b.projectId, publicationId, editionId: editions[0]!.editionId, outputFormat: 'url' });
    expect((await readable(one.url!)).entry.hash).toBe(editions[0]!.editionId);
  });

  test('a closed publication restores as closed with its proof; a close whose proof was changed, or that names another publication, removes nothing (MP2-196, 29.8)', async () => {
    const { w, publicationId, key } = await signedProject();
    const gone = await w.publication('Gone');
    await publishNext2(w, key, gone.publicationId, 'Last');
    const closing = (await w.data2('publication.prepareClose', { projectId: w.projectId, publicationId: gone.publicationId })).ceremony!;
    await commitWith(w, key, closing);
    const file = await backup(w, w.projectId);
    const body = (await decode(bytesOf(file))).body as ProjectBackupBody2;
    expect(body.identity!.closed.map((c) => [c.publicationId, c.proof.purpose])).toEqual([[gone.publicationId, 'publication-close']]);

    // Restored elsewhere: the publication is not there, and its close travels on in that browser's row.
    const other = await freshV2(w);
    const { applied } = await restoreNew(other.caller, file.bytes);
    const b = other.side(applied.projectId!);
    expect((await b.data2('publication.list', { projectId: b.projectId, cursor: null, limit: 50 })).items.map((i) => i.publicationId)).toEqual([publicationId]);
    const row = await other.store.project(applied.projectId! as never).loadIdentity();
    expect(row.kind === 'ok' && row.value!.closed.map((c) => c.publicationId)).toEqual([gone.publicationId]);

    // A forger who reseals the backup cannot close a publication: a close over another id, or with its signature changed, is
    // unsigned input. The rest of the file restores, and the publication it names stays.
    const kept = async (bytes: Uint8Array) => {
      const fresh = await freshV2(w);
      const projectId = (await restoreNew(fresh.caller, encodeBase64Url(bytes))).applied.projectId!;
      const identity = await fresh.store.project(projectId as never).loadIdentity();
      const items = (await fresh.side(projectId).data2('publication.list', { projectId, cursor: null, limit: 50 })).items.map((i) => i.publicationId);
      return { items, closed: identity.kind === 'ok' ? identity.value!.closed.length : null };
    };
    expect(await kept(await edited(file, (b) => void (b.identity!.closed[0]!.publicationId = publicationId)))).toEqual({ items: [publicationId], closed: 0 });
    const tampered = await edited(file, (b) => {
      const proof = b.identity!.closed[0]!.proof;
      const signature = Uint8Array.from(Buffer.from(proof.signature, 'base64url'));
      signature[signature.length - 1]! ^= 1;
      proof.signature = encodeBase64Url(signature);
    });
    expect(await kept(tampered)).toEqual({ items: [publicationId], closed: 0 });
    // A bare id with no proof is not a backup this build reads.
    const bare = await edited(file, (b) => void ((b.identity as unknown as { closed: unknown[] }).closed = [gone.publicationId]));
    expect((await refused((await freshV2(w)).caller, bare)).slice(0, 2)).toEqual(['INVALID_ARGUMENT', 'backup-schema']);
  });

  test('a log adopted from a link restores with the rows it held, and publishes the next edition', async () => {
    const w = await v2World();
    const early = await backup(w, w.projectId);
    const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
    await publishNext2(w, key, publicationId, 'One');
    const two = (await publishNext2(w, key, publicationId, 'Two')).published;
    // Browser B restores a backup taken before anything was published, adopts the newest link (its head proof comes with it), and backs up.
    const b = await freshV2(w);
    const bSide = b.side((await restoreNew(b.caller, early.bytes)).applied.projectId!);
    await bSide.data2('publication.adopt', { projectId: bSide.projectId, input: { kind: 'url', url: two.url! } });
    expect((await listed(bSide)).log).toMatchObject({ origin: 'adopted', heldFrom: 1, size: 2 });
    const file = await backup(b.caller, bSide.projectId);
    const c = await freshV2(w);
    const cSide = c.side((await restoreNew(c.caller, file.bytes)).applied.projectId!);
    expect(await listed(cSide)).toMatchObject({ log: { origin: 'adopted', heldFrom: 1, size: 2, signed: true } });
    await readPasskey(cSide, key);
    const three = await publishNext2(cSide, key, publicationId, 'Three');
    expect((await readable(three.published.url!)).entry.edition.previous).toBe(two.editionId);
  });
});

describe('a format 1 build given a format 2 backup', () => {
  test('refuses it by its header, before inflating, and nothing changes', async () => {
    const { w, file } = await signedProject();
    const format1 = await browser(w, { format: 1 });
    expect(await refused(format1, bytesOf(file))).toEqual(['UNSUPPORTED_VERSION', 'backup-format-version', '/params/bytes']);
    await expect(gunzipBackup(bytesOf(file), BACKUP_HEADER_1)).rejects.toMatchObject({ error: { code: 'UNSUPPORTED_VERSION', diagnosticCode: 'backup-format-version', resolution: 'update-app' } });
    await expect(gunzipBackup(bytesOf(file), BACKUP_HEADER_2)).resolves.toBeInstanceOf(Uint8Array);
  });

  test('a file whose header and body disagree about the format is refused by a format 2 host', async () => {
    const { w, file } = await signedProject();
    const other = await freshV2(w);
    const rehead = async (from: { bytes: string }, header: typeof BACKUP_HEADER_1) =>
      withHeader(await gzip(new TextEncoder().encode(canonicalize((await decode(bytesOf(from))) as unknown as JsonValue))), header);
    expect(await refused(other.caller, await rehead(file, BACKUP_HEADER_1))).toEqual(['INVALID_ARGUMENT', 'backup-format-mismatch', '/params/bytes']);
    expect(await refused(other.caller, await rehead((await v1Project()).file, BACKUP_HEADER_2))).toEqual(['INVALID_ARGUMENT', 'backup-format-mismatch', '/params/bytes']);
  });
});

describe('a head proof in a file that does not count arrives as no proof (29.8)', () => {
  // A file is unsigned input: a proof judged under the key history kept that fails, or names a key not active in its last
  // epoch, is dropped. In a fresh browser the log arrives unproven, and nothing is stored that trusts the proof by its key id.
  const unproven: [string, (body: ProjectBackupBody2) => void][] = [
    [
      'a head signature that is not its identity key’s',
      (b) => {
        const proof = b.logs[0]!.continuation.authorization!;
        proof.signature = proof.signature.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
      },
    ],
    ['a head whose revision changed after it was signed', (b) => void (b.logs[0]!.continuation.head.revision += 1)],
    ['a head signed by a key the backup’s key history does not name', (b) => void (b.logs[0]!.continuation.authorization!.keyId = 'A'.repeat(43))],
  ];
  for (const [name, damage] of unproven) {
    test(name, async () => {
      const { w, file } = await signedProject();
      const fresh = await freshV2(w);
      const projectId = (await restoreNew(fresh.caller, encodeBase64Url(await edited(file, damage)))).applied.projectId!;
      const { log } = (await fresh.side(projectId).data2('publication.list', { projectId, cursor: null, limit: 5 })).items[0]!;
      expect({ size: log!.size, signed: log!.signed, provenSize: log!.provenSize }).toEqual({ size: 3, signed: false, provenSize: null });
      const stored = await fresh.store.project(projectId as never).listLogs();
      expect(stored.kind === 'ok' && stored.value.map((s) => [s.continuation.authorization, s.proven])).toEqual([[null, null]]);
    });
  }
});

describe('a damaged log refuses the import, and nothing is stored', () => {
  const signed: [string, (body: ProjectBackupBody2) => void, (string | null)[]][] = [
    ['a head whose root was changed', (b) => void (b.logs[0]!.continuation.head.root = 'A'.repeat(43)), ['INVALID_PROOF', 'log-edge', '/params/bytes']],
    ['a row whose edition record is missing', (b) => void b.records.splice(b.records.findIndex((r) => r.hash === b.logRows[0]!.rows[1]!.editionHash), 1), ['MISSING_CONTENT', 'record-missing', '/params/bytes']],
    ['rows out of sequence', (b) => void b.logRows[0]!.rows.reverse(), ['INVALID_ARGUMENT', 'log-rows', '/params/bytes']],
    ['a row dropped', (b) => void b.logRows[0]!.rows.pop(), ['INVALID_ARGUMENT', 'log-rows', '/params/bytes']],
    ['rows missing for a log', (b) => void (b.logRows = []), ['INVALID_ARGUMENT', 'log-rows-missing', '/params/bytes']],
    ['rows for a publication that has no log', (b) => void b.logRows.push({ publicationId: 'A'.repeat(43), rows: [] }), ['INVALID_ARGUMENT', 'log-rows', '/params/bytes']],
    ['a log listed twice', (b) => void b.logs.push(structuredClone(b.logs[0]!)), ['INVALID_ARGUMENT', 'duplicate-log', '/params/bytes']],
    [
      'a log whose publication settings are absent',
      (b) => {
        b.publications = [];
        b.drafts = [];
      },
      ['INVALID_ARGUMENT', 'log-publication', '/params/bytes'],
    ],
    ['a right edge that does not fold to the root', (b) => void b.logs[0]!.continuation.edge.reverse(), ['INVALID_PROOF', 'log-edge', '/params/bytes']],
    ['a held subtree that is not what its editions hash to', (b) => void b.logs[0]!.held.pieces.push({ start: 0, size: 2, hash: 'A'.repeat(43) }), ['INVALID_PROOF', 'log-root', '/params/bytes']],
    ['no passkey history for the publisher', (b) => void (b.authorityChains = []), ['MISSING_CONTENT', 'authority-missing', '/params/bytes']],
  ];
  for (const [name, damage, expected] of signed) {
    test(name, async () => {
      const { w, file } = await signedProject();
      expect(await refused(await browser(w, { format: 2 }), await edited(file, damage))).toEqual(expected);
    });
  }

  test('a head and edge changed together so they agree, over rows that hash to the old root', async () => {
    const { w, file } = await signedProject();
    const forged = await edited(file, async (b) => {
      const { continuation } = b.logs[0]!;
      continuation.edge[0] = 'A'.repeat(43);
      continuation.head.root = encodeBase64Url(await rootOfEdge(continuation.edge.map((hash) => Buffer.from(hash, 'base64url'))));
    });
    expect(await refused(await browser(w, { format: 2 }), forged)).toEqual(['INVALID_PROOF', 'log-root', '/params/bytes']);
  });

  test('an inventory that does not count the logs, and a log changed after its component digest was made', async () => {
    const { w, file } = await signedProject();
    const other = await browser(w, { format: 2 });
    expect(await refused(other, await edited(file, (b) => void b.logs[0]!.held.pieces.push({ start: 0, size: 1, hash: 'A'.repeat(43) }), 'checksum'))).toEqual(['INVALID_PROOF', 'backup-inventory', '/params/bytes']);
    expect(await refused(other, await edited(file, (b) => void (b.inventory.counts.logRows = 9), 'checksum'))).toEqual(['INVALID_PROOF', 'backup-inventory', '/params/bytes']);
    expect(await refused(other, await edited(file, (b) => void (b.identity!.serial += 1), 'checksum'))).toEqual(['INVALID_PROOF', 'backup-inventory', '/params/bytes']);
  });
});

describe('merging a format 2 backup into a project that holds logs', () => {
  /** Browser A publishes One, Two and takes a backup; then Three and takes another. B restores the first. */
  async function twoStates() {
    const w = await v2World();
    const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
    const publishA = async (text: string) => (await publishNext2(w, key, publicationId, text)).published;
    await publishA('One');
    const two = await publishA('Two');
    const early = await backup(w, w.projectId);
    // What the passkey held when `early` was taken: a device whose copy had not yet synced A's next write reads this (MP2-227, what a read can know).
    const earlyValue = identityBlob(w);
    const three = await publishA('Three');
    const late = await backup(w, w.projectId);
    const b = await freshV2(w);
    const project = (await restoreNew(b.caller, early.bytes)).applied.projectId!;
    return { w, publicationId, key, early, earlyValue, late, two, three, b, bSide: b.side(project), project };
  }

  test('the same log: nothing changes', async () => {
    const { b, bSide, project, early } = await twoStates();
    const before = (await listed(bSide)).log;
    const summary = await previewMerge(b.caller, early.bytes, project);
    expect(summary.conflicts).toEqual([]);
    expect((await applyMerge(b.caller, early.bytes, project, summary.previewDigest)).ok).toBe(true);
    expect((await listed(bSide)).log).toEqual(before);
  });

  test('a log that extends the held one is taken, and the next edition continues it', async () => {
    const { b, bSide, project, late, publicationId, key, three } = await twoStates();
    const summary = await previewMerge(b.caller, late.bytes, project);
    expect(summary.conflicts).toEqual([]);
    expect((await applyMerge(b.caller, late.bytes, project, summary.previewDigest)).ok).toBe(true);
    expect((await listed(bSide)).log).toMatchObject({ size: 3, revision: 3, signed: true });
    expect(await publicationOf(bSide)).toMatchObject({ head: three.editionId });
    await readPasskey(bSide, key);
    const four = await publishNext2(bSide, key, publicationId, 'Four');
    expect((await readable(four.published.url!)).entry.edition.previous).toBe(three.editionId);
  });

  test('an older log is refused with its evidence, and the held log stays', async () => {
    const { b, bSide, project, late, early, publicationId } = await twoStates();
    const summary = await previewMerge(b.caller, late.bytes, project);
    await applyMerge(b.caller, late.bytes, project, summary.previewDigest);
    const held = (await listed(bSide)).log;
    const preview = await previewMerge(b.caller, early.bytes, project);
    expect(preview.conflicts).toEqual([expect.objectContaining({ kind: 'history', identity: publicationId, message: expect.stringContaining('already holds a newer version') })]);
    const applied = await applyMerge(b.caller, early.bytes, project, preview.previewDigest);
    expect(applied.ok ? null : [applied.error.code, applied.error.diagnosticCode]).toEqual(['IMPORT_CONFLICT', 'conflict-log']);
    expect((await listed(bSide)).log).toEqual(held);
  });

  test('two browsers that each published edition 3: refused as a fork, naming where they part, and nothing is overwritten', async () => {
    const { b, bSide, project, late, publicationId, key, earlyValue } = await twoStates();
    // B's host reads a copy of the passkey that does not yet hold A's Three, so B publishes its own edition 3.
    await bSide.session.read(encodeBase64Url(key.credentialId), earlyValue);
    await publishNext2(bSide, key, publicationId, 'Three here');
    const held = (await listed(bSide)).log;
    const preview = await previewMerge(b.caller, late.bytes, project);
    expect(preview.conflicts).toEqual([expect.objectContaining({ kind: 'history', message: expect.stringContaining('both after No. 2') })]);
    const applied = await applyMerge(b.caller, late.bytes, project, preview.previewDigest);
    expect(applied.ok ? null : applied.error.diagnosticCode).toBe('conflict-log');
    expect((await listed(bSide)).log).toEqual(held);
  });

  test('the same head taken vouched, without its proof, from its passkey value: the backup brings its signature', async () => {
    const w = await v2World();
    const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
    const early = await backup(w, w.projectId);
    await publishNext2(w, key, publicationId, 'One');
    await publishNext2(w, key, publicationId, 'Two');
    const signedFile = await backup(w, w.projectId);
    const p = await freshV2(w);
    // The head taken from the value arrives without its proof (27.1), vouched by the passkey whose ceremony signed it: signed
    // state, nothing shown (DESIGN 32.4; it used to arrive unsigned).
    const pSide = accepting(p.side((await restoreNew(p.caller, early.bytes)).applied.projectId!));
    await readPasskey(pSide, key);
    const unsigned = (await listed(pSide)).log!;
    expect(unsigned).toMatchObject({ origin: 'value', signed: false, standing: 'vouched', unsigned: null });
    const summary = await previewMerge(p.caller, signedFile.bytes, pSide.projectId);
    expect(summary.conflicts).toEqual([]);
    expect((await applyMerge(p.caller, signedFile.bytes, pSide.projectId, summary.previewDigest)).ok).toBe(true);
    expect((await listed(pSide)).log).toMatchObject({ headHash: unsigned.headHash, signed: true, standing: 'proven' });
  });

  test('a signed log is never replaced by an unsigned copy of the same head', async () => {
    const { w, file } = await signedProject();
    const unsignedFile = encodeBase64Url(await edited(file, (b) => void (b.logs[0]!.continuation.authorization = null)));
    const summary = await previewMerge(w, unsignedFile, w.projectId);
    expect(summary.conflicts).toEqual([]);
    expect((await applyMerge(w, unsignedFile, w.projectId, summary.previewDigest)).ok).toBe(true);
    expect((await listed(sideOf(w, w.store, w.projectId))).log).toMatchObject({ signed: true });
  });
});

describe('states a backup has to carry honestly', () => {
  /** A publishes One..n with the identity key, after `early`, which holds the publisher and the publication's settings. */
  async function publisherWithEarly(count: number, host: Partial<AuthorServiceDeps> = {}) {
    const w = await v2World({ host });
    const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
    const early = await backup(w, w.projectId);
    const published = [];
    for (let n = 1; n <= count; n++) published.push((await publishNext2(w, key, publicationId, `Edition ${n}`)).published);
    return { w, early, publicationId, key, published };
  }

  test('a head taken vouched from the passkey value is backed up; restored, it is unsigned input that cannot be backed up until an identity key signs it; then it restores and the next edition publishes from it', async () => {
    const { w, early, publicationId, key, published } = await publisherWithEarly(3);
    const p = await freshV2(w);
    // The head taken from the value arrives without its proof (27.1), vouched by the passkey whose ceremony signed it (32.4).
    const pSide = accepting(p.side((await restoreNew(p.caller, early.bytes)).applied.projectId!));
    await readPasskey(pSide, key);
    expect((await listed(pSide)).log).toMatchObject({ origin: 'value', size: 3, signed: false, standing: 'vouched' });
    // A vouched head is signed state, and the file is written; it carries no vouch (32.4, the writer's last row). Before
    // format 8 this head arrived unsigned and the export was refused here; that refusal is now reached through the restore below.
    const vouchedFile = await backup(p.caller, pSide.projectId);
    const q = await freshV2(w);
    const qSide = accepting(q.side((await restoreNew(q.caller, vouchedFile.bytes)).applied.projectId!));
    // Restored, the head is unsigned input from a file (29.8, 32.19 part 4), held as taken from a value: no backup can vouch for it.
    expect((await listed(qSide)).log).toMatchObject({ origin: 'value', size: 3, signed: false, standing: 'unsigned' });
    const error = await q.caller.error('project.export', { projectId: qSide.projectId, expectedRevision: (await q.caller.data('project.open', { projectId: qSide.projectId })).revision });
    expect([error.code, error.diagnosticCode]).toEqual(['INVALID_ARGUMENT', 'backup-log-unsigned']);
    expect(error.message).toContain('Publish or sign once');

    // Q signs it. Its host reads a copy of the passkey that has not synced A's value yet (MP2-227, what a read can know), so
    // the head is still unsigned here, is shown, and is accepted first (29.3 item 4).
    await qSide.session.read(encodeBase64Url(key.credentialId), null);
    const { ceremony } = await qSide.data2('publication.prepareSign', { projectId: qSide.projectId, publicationId });
    expect(qSide.shown).toHaveLength(1);
    await commitWith(qSide, key, ceremony!);
    expect((await listed(qSide)).log).toMatchObject({ signed: true });
    const file = await backup(q.caller, qSide.projectId);
    const r = await freshV2(w);
    const rSide = r.side((await restoreNew(r.caller, file.bytes)).applied.projectId!);
    expect((await listed(rSide)).log).toMatchObject({ origin: 'value', size: 3, signed: true });
    await readPasskey(rSide, key);
    const four = await publishNext2(rSide, key, publicationId, 'Four');
    expect((await readable(four.published.url!)).entry.edition.previous).toBe(published[2]!.editionId);
  });

  test('settings changed after the last signed head are unsigned local edits, and travel with the backup', async () => {
    const { w, publicationId } = await publisherWithEarly(1);
    const a = sideOf(w, w.store, w.projectId);
    const local = await publicationOf(a);
    await a.data2('publication.update', { projectId: w.projectId, publicationId, expectedRevision: local.settingsRevision, title: 'Renamed', description: local.description, branding: local.branding });
    const file = await backup(w, w.projectId);
    const other = await freshV2(w);
    const b = other.side((await restoreNew(other.caller, file.bytes)).applied.projectId!);
    expect(await publicationOf(b)).toMatchObject({ title: 'Renamed' });
    expect((await listed(b)).log).toMatchObject({ size: 1, signed: true, needsSignature: true });
  });

  test('a signed settings change in the backup is followed when the held settings match the held record', async () => {
    const { w, publicationId, key } = await publisherWithEarly(2);
    const early = await backup(w, w.projectId);
    const a = sideOf(w, w.store, w.projectId);
    const local = await publicationOf(a);
    await a.data2('publication.update', { projectId: w.projectId, publicationId, expectedRevision: local.settingsRevision, title: 'Renamed', description: local.description, branding: local.branding });
    await publishNext2(w, key, publicationId, 'Three');
    const late = await backup(w, w.projectId);
    const b = await freshV2(w);
    const project = (await restoreNew(b.caller, early.bytes)).applied.projectId!;
    const summary = await previewMerge(b.caller, late.bytes, project);
    expect(summary.conflicts).toEqual([]);
    expect((await applyMerge(b.caller, late.bytes, project, summary.previewDigest)).ok).toBe(true);
    expect(await publicationOf(b.side(project))).toMatchObject({ title: 'Renamed' });
    expect((await listed(b.side(project))).log).toMatchObject({ size: 3, signed: true });
  });

  test('an identity key added after a publish: the head still verifies against the longer history, and publishing continues', async () => {
    const credentials = softwareCredentials();
    const w = (await world({ format: 2, host: { credentials: credentials.port } })) as unknown as World2;
    await credentials.adopt(w.authenticator);
    w.signer.respond = credentials.signer;
    const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
    await publishNext2(w, key, publicationId, 'One');
    await w.data('publisher.addCredential', { ...(await guard(w, w.projectId)), label: 'Key' });
    const file = await backup(w, w.projectId);
    const { body } = await decode(bytesOf(file));
    // The head was signed at epoch 0; the backup carries the whole history, and the proof verifies under it.
    expect(body.authorityChains[0]!.length).toBe(2);
    const other = await freshV2(w);
    const b = other.side((await restoreNew(other.caller, file.bytes)).applied.projectId!);
    await readPasskey(b, key);
    const two = await publishNext2(b, key, publicationId, 'Two');
    expect((await readable(two.published.url!)).head.revision).toBe(2);
  });

  test('a store whose archive does not carry its logs (the command line’s) is read through its log port, the identity row too', async () => {
    const strip = (store: StudioStore): StudioStore =>
      new Proxy(store, {
        get(target, key) {
          if (key === 'readArchive') {
            return async (projectId: string) => {
              const read = await target.readArchive(projectId as never);
              if (read.kind === 'ok' && read.value) for (const member of ['logs', 'logRows', 'identity']) delete (read.value as Record<string, unknown>)[member];
              return read;
            };
          }
          const member = Reflect.get(target, key);
          return typeof member === 'function' ? member.bind(target) : member;
        },
      });
    const w = await v2World({ wrapStore: strip });
    const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
    for (const text of ['One', 'Two']) await publishNext2(w, key, publicationId, text);
    const { body } = await decode(bytesOf(await backup(w, w.projectId)));
    expect(body.v === 2 && [body.logs.length, body.logRows[0]!.rows.length, body.identity?.closed]).toEqual([1, 2, []]);
  });
});

describe('merging history that the held logs do not contain', () => {
  test('a log taken from a value two editions ahead cannot be shown to continue the held one, and is refused as unverified', async () => {
    // A value that carries only its newest entry: the budget fits the fixed part and one entry.
    const budget = { size: 8_388_608 };
    const w = await v2World({ host: { pointerBudget: () => budget.size } });
    const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
    const early = await backup(w, w.projectId);
    for (let n = 1; n <= 5; n++) await publishNext2(w, key, publicationId, `Edition ${n}`);
    const five = await backup(w, w.projectId);
    await publishNext2(w, key, publicationId, 'Edition 6');
    // Size the value so it holds edition 7 alone: try budgets down from one that holds everything. The budget now includes the
    // 81-byte envelope (ENVELOPE_BYTES), so the budget found is about 81 bytes higher than before; the search finds it.
    const { prepared } = await (async () => {
      const revision = (await w.data2('publisher.read', { projectId: w.projectId })).projectRevision;
      const { draft } = await w.data2('draft.create', { projectId: w.projectId, publicationId, expectedRevision: revision, title: 'Edition 7', markdown: '# Edition 7\n\nEdition 7.' });
      return { prepared: draft };
    })();
    let ceremony: { preparationId: string; ceremony: HeadCeremony } | null = null;
    let carried = Infinity;
    for (budget.size = 4_000; budget.size > 200 && carried > 1; budget.size -= 20) {
      const attempt = await prepare2(w, prepared.id);
      if (attempt.state === 'blocked' || attempt.state === 'unsigned' || !attempt.ceremony?.write) break;
      ceremony = { preparationId: attempt.preparationId, ceremony: attempt.ceremony };
      carried = (await preparedValue(w, attempt.ceremony)).publications[0]!.publication.editions?.records.length ?? 0;
    }
    expect(carried).toBe(1);
    if (!ceremony) throw new Error('no ceremony');
    await publishPrepared(w, key, ceremony);
    const p = await freshV2(w);
    // The head taken from the value arrives without its proof (27.1), vouched (32.4). Its share prompt signs it (MP2-192).
    const pSide = accepting(p.side((await restoreNew(p.caller, early.bytes)).applied.projectId!));
    await readPasskey(pSide, key);
    const { ceremony: sign } = await pSide.data2('publication.prepareSign', { projectId: pSide.projectId, publicationId });
    await commitWith(pSide, key as SoftwareAuthenticator, sign!, null);
    const valueFile = await backup(p.caller, pSide.projectId);
    const holder = await freshV2(w);
    const project = (await restoreNew(holder.caller, five.bytes)).applied.projectId!;
    const preview = await previewMerge(holder.caller, valueFile.bytes, project);
    expect(preview.conflicts).toEqual([expect.objectContaining({ kind: 'history', message: expect.stringContaining('cannot be shown to continue') })]);
    expect((await listed(holder.side(project))).log).toMatchObject({ size: 5 });
  });
});
