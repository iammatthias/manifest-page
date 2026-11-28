// SYNTHETIC passkeys: see software-credentials.ts and deterministic.ts.
//
// The .manifest-project file (DATA.md MP-LOC-004, MP-LOC-005): a damaged, altered, forged or
// oversized file is refused with a structured error at preview and at apply, and nothing is
// written. Also: the data a base-commit build wrote (migration/base-v1.json; that build had no
// backup file, so its database is the oldest data shape there is) backs up and restores.
import { describe, expect, test } from 'bun:test';
import { openStudio, STUDIO_DATABASE } from '@manifest/adapters-browser';
import { canonicalize, encodeBase64Url, gzip, type ChallengeInput, type JsonValue } from '@manifest/protocol';
import { IDBFactory } from 'fake-indexeddb';
import { backupChecksum, componentHash, gunzipBackup, inventoryOf, parseBackupJson, readHeader, withHeader, type ProjectBackup } from '../src/backup/format';
import { compileInProcess } from '../src/in-process';
import { browser, contents, custodyWorld, guard, over, publishNext, restoreNew, revisionOf, type Browser } from './custody-world';
import { deterministicAuthenticator } from './deterministic';
import { inspect, PRODUCTION_READER, verified } from './harness';
import dumped from './migration/base-v1.json';
import { PROFILE } from './software-authenticator';

async function sample() {
  const { w } = await custodyWorld();
  const { publicationId } = await w.publication();
  await publishNext(w, w.projectId, publicationId, 'River');
  await w.data('publisher.addCredential', { ...(await guard(w, w.projectId)), label: 'Key' });
  await publishNext(w, w.projectId, publicationId, 'Heron');
  const file = await w.data('project.export', { projectId: w.projectId, expectedRevision: await revisionOf(w, w.projectId) });
  return { w, bytes: Buffer.from(file.bytes, 'base64url') };
}

const decode = async (bytes: Uint8Array) => structuredClone(parseBackupJson(await gunzipBackup(bytes))) as ProjectBackup;
const encodeJson = (value: unknown) => gzip(new TextEncoder().encode(canonicalize(value as JsonValue)));

/** Re-encodes an edited backup. `reseal` recomputes the inventory and checksum, as a forger would. */
async function edited(bytes: Uint8Array, edit: (backup: ProjectBackup) => void, reseal: 'inventory' | 'checksum' | 'none') {
  const backup = await decode(bytes);
  edit(backup);
  if (reseal === 'inventory') {
    const { inventory: _, ...rest } = backup.body;
    backup.body.inventory = await inventoryOf(rest);
  }
  if (reseal !== 'none') backup.checksum = await backupChecksum(backup.body);
  return encodeJson(backup);
}

/** Preview and apply both refuse the file with the same error, and the browser stays empty. */
async function refused(other: Browser, file: Uint8Array) {
  const bytes = encodeBase64Url(file);
  const params = { bytes, destinationProjectId: null, expectedRevision: 0, strategy: 'new' as const };
  const preview = await other.error('project.import', { ...params, mode: 'preview', previewDigest: null });
  const apply = await other.error('project.import', { ...params, mode: 'apply', previewDigest: 'A'.repeat(43) });
  expect(apply).toEqual(preview);
  expect(await other.store.listProjects()).toEqual({ kind: 'ok', value: [] });
  return [preview.code, preview.diagnosticCode, preview.fieldPath];
}

describe('a file that is not an intact backup is refused and changes nothing', () => {
  const cases: [string, (bytes: Uint8Array) => Promise<Uint8Array> | Uint8Array, (string | null)[]][] = [
    ['not gzip', () => new TextEncoder().encode('{"body":{}}'), ['INVALID_ENCODING', 'INVALID_GZIP', '/params/bytes']],
    ['truncated', (b) => b.subarray(0, b.length - 100), ['INVALID_ENCODING', 'INVALID_GZIP', '/params/bytes']],
    ['one byte changed', (b) => b.map((byte, i) => (i === Math.floor(b.length / 2) ? byte ^ 0x40 : byte)), ['INVALID_ENCODING', 'INVALID_GZIP', '/params/bytes']],
    ['a second gzip member after it', async (b) => new Uint8Array([...b, ...(await gzip(new Uint8Array([1])))]), ['INVALID_ENCODING', 'INVALID_GZIP', '/params/bytes']],
    ['JSON that is not canonical', async (b) => gzip(new TextEncoder().encode(JSON.stringify(await decode(b), null, 1))), ['INVALID_ENCODING', 'INVALID_JSON', '/params/bytes']],
    ['a reader collection', async (b) => edited(b, (x) => void ((x.body as { kind: string }).kind = 'collection-backup'), 'checksum'), ['INVALID_ARGUMENT', 'collection-backup', '/params/bytes']],
    ['a newer format version', async (b) => edited(b, (x) => void ((x.body as { v: number }).v = 2), 'checksum'), ['UNSUPPORTED_VERSION', 'backup-version', '/params/bytes']],
    ['an unknown member', async (b) => edited(b, (x) => void ((x.body as Record<string, unknown>)['extra'] = true), 'checksum'), ['INVALID_ARGUMENT', 'backup-schema', '/params/bytes']],
    ['a draft changed without its checksum', async (b) => edited(b, (x) => void (x.body.drafts[0]!.markdown += ' changed'), 'none'), ['INVALID_PROOF', 'backup-checksum', '/params/bytes']],
    ['a draft changed with a new checksum but the old inventory', async (b) => edited(b, (x) => void (x.body.drafts[0]!.markdown += ' changed'), 'checksum'), ['INVALID_PROOF', 'backup-inventory', '/params/bytes']],
    ['a draft listed twice', async (b) => edited(b, (x) => void x.body.drafts.push(x.body.drafts[0]!), 'inventory'), ['INVALID_ARGUMENT', 'duplicate-draft', '/params/bytes']],
    ['a draft in a publication the file lacks', async (b) => edited(b, (x) => void (x.body.drafts[0]!.publicationId = 'A'.repeat(43)), 'inventory'), ['INVALID_ARGUMENT', 'draft-publication', '/params/bytes']],
    ['a record under another hash', async (b) => edited(b, (x) => void (x.body.records[0]!.hash = x.body.records[1]!.hash.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'))), 'inventory'), ['INVALID_PROOF', 'record-hash', '/params/bytes']],
    ['a record a snapshot needs removed', async (b) => edited(b, (x) => void x.body.records.splice(x.body.records.findIndex((r) => r.record.kind === 'document'), 1), 'inventory'), ['MISSING_CONTENT', 'record-missing', '/params/bytes']],
    ['a forged snapshot signature', async (b) => edited(b, (x) => void (x.body.snapshots[0]!.authorization.signature = x.body.snapshots[1]!.authorization.signature), 'inventory'), ['INVALID_PROOF', 'INVALID_SIGNATURE', '/params/bytes']],
    ['a passkey history with a forged approval', async (b) => edited(b, (x) => void (x.body.authorityChains[0]![1]!.approvals[0]!.signature = x.body.snapshots[0]!.authorization.signature), 'inventory'), ['INVALID_PROOF', 'INVALID_SIGNATURE', '/params/bytes']],
    ['a receipt whose output was swapped', async (b) => edited(b, (x) => void (x.body.receipts[0]!.outputBytes = x.body.receipts[1]!.outputBytes), 'inventory'), ['INVALID_PROOF', 'receipt-digest', '/params/bytes']],
  ];
  for (const [name, damage, expected] of cases) {
    test(name, async () => {
      const { w, bytes } = await sample();
      expect(await refused(await browser(w), await damage(bytes))).toEqual(expected);
    });
  }
});

describe('bounds are checked before anything else', () => {
  test('a file that inflates past 32 MiB stops at the bound', async () => {
    const { w } = await custodyWorld();
    const bomb = await gzip(new Uint8Array(33 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(100_000);
    const other = await browser(w);
    const error = await other.error('project.import', { bytes: encodeBase64Url(bomb), mode: 'preview', destinationProjectId: null, expectedRevision: 0, previewDigest: null, strategy: 'new' });
    expect([error.code, error.limitDetails]).toEqual(['SIZE_LIMIT', { resource: 'backup-decoded-bytes', measured: expect.any(Number), allowed: 33_554_432, unit: 'bytes' }]);
  });

  test('more than 4,096 drafts is SIZE_LIMIT before any draft is read', async () => {
    const { w, bytes } = await sample();
    const file = await edited(bytes, (x) => void (x.body.drafts = Array.from({ length: 4097 }, () => ({}) as never)), 'none');
    const error = await (await browser(w)).error('project.import', { bytes: encodeBase64Url(file), mode: 'preview', destinationProjectId: null, expectedRevision: 0, previewDigest: null, strategy: 'new' });
    expect([error.code, error.limitDetails?.resource, error.limitDetails?.measured]).toEqual(['SIZE_LIMIT', 'backup-drafts', 4097]);
  });
});

describe('the version header', () => {
  test('the file states its format and protocol version in the gzip header, before any compressed data', async () => {
    const { bytes } = await sample();
    expect(bytes[3]! & 4).toBe(4);
    const length = bytes[10]! | (bytes[11]! << 8);
    expect(readHeader(bytes.subarray(12, 12 + length))).toEqual({ format: 1, kind: 'project-backup', protocol: 1 });
  });

  for (const [header, diagnostic] of [
    [{ format: 2, protocol: 1, kind: 'project-backup' }, 'backup-format-version'],
    [{ format: 1, protocol: 2, kind: 'project-backup' }, 'backup-protocol-version'],
  ] as const) {
    test(`a file from a newer ${diagnostic.split('-')[1]} is refused before it is read, and nothing changes`, async () => {
      const { w, bytes } = await sample();
      const length = bytes[10]! | (bytes[11]! << 8);
      const plain = new Uint8Array([...bytes.subarray(0, 10), ...bytes.subarray(12 + length)]);
      plain[3] = 0;
      expect(await refused(await browser(w), withHeader(plain, header as never))).toEqual(['UNSUPPORTED_VERSION', diagnostic, '/params/bytes']);
    });
  }
});

describe('drafts without the signed records', () => {
  test('Markdown and titles read and verify from the drafts part alone: gunzip, JSON and its component digest', async () => {
    const { bytes } = await sample();
    const { body } = (await decode(bytes)) as ProjectBackup;
    expect(await componentHash('drafts', body.drafts)).toBe(body.inventory.componentHashes.drafts);
    expect(body.drafts.map((d) => d.title).sort()).toEqual(['Heron', 'River']);
    expect(body.drafts.every((d) => d.markdown.startsWith('# ') && d.assetHashes.length === 0)).toBe(true);
  });

  test('a record of a newer protocol under a format 1 header is refused, and nothing changes', async () => {
    const { w, bytes } = await sample();
    const plain = await edited(bytes, (x) => void ((x.body.records[0]!.record as { v: number }).v = 2), 'inventory');
    expect(await refused(await browser(w), withHeader(plain, { format: 1, protocol: 1, kind: 'project-backup' }))).toEqual(['UNSUPPORTED_VERSION', 'backup-schema', '/params/bytes']);
  });
});

describe('publication settings', () => {
  test('RSS on stays on after a restore, and a backup that omits the setting restores with RSS off', async () => {
    const { w, bytes } = await sample();
    const on = await edited(bytes, (x) => void (x.body.publications[0]!.rssEnabled = true), 'inventory');
    const off = await edited(bytes, (x) => void delete x.body.publications[0]!.rssEnabled, 'inventory');
    for (const [file, expected] of [[on, true], [off, false]] as const) {
      const other = await browser(w);
      const { applied } = await restoreNew(other, encodeBase64Url(file));
      const [publication] = (await other.data('publication.list', { projectId: applied.projectId!, cursor: null, limit: 1 })).items;
      expect(publication!.rssEnabled ?? false).toBe(expected);
    }
  });
});

describe('the data a base-commit build wrote', () => {
  type Dump = { database: string; version: number; stores: { name: string; indexes: { name: string; keyPath: string; unique: boolean; multiEntry: boolean }[]; entries: [IDBValidKey, unknown][] }[] };
  const dump = dumped as unknown as Dump & { projectId: string };
  const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((request.onsuccess = () => resolve(request.result)), (request.onerror = () => reject(request.error))));

  test('backs up after the upgrade and restores in a fresh browser, where its edition still verifies', async () => {
    const factory = new IDBFactory();
    const open = factory.open(dump.database, dump.version);
    open.onupgradeneeded = () => {
      for (const store of dump.stores) {
        const created = open.result.createObjectStore(store.name);
        for (const { name, keyPath, unique, multiEntry } of store.indexes) created.createIndex(name, keyPath, { unique, multiEntry });
      }
    };
    const db = await done(open);
    const tx = db.transaction(dump.stores.map((s) => s.name), 'readwrite');
    for (const store of dump.stores) for (const [key, value] of store.entries) tx.objectStore(store.name).put(value, key);
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
    expect(dump.database).toBe(STUDIO_DATABASE);

    const opened = await openStudio({ factory, channel: null });
    if (opened.kind !== 'ok') throw new Error('did not open');
    const authenticator = deterministicAuthenticator('migration/base-v1');
    const deps = {
      format: 1 as const,
      signer: (input: ChallengeInput) => authenticator.prove(input),
      profile: PROFILE,
      compile: compileInProcess,
      readerOrigin: PRODUCTION_READER,
      now: () => '2026-11-22T10:00:00.000Z',
      random: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
    };
    const old = over(opened.value, deps);
    const { revision } = await old.data('project.open', { projectId: dump.projectId });
    const file = await old.data('project.export', { projectId: dump.projectId, expectedRevision: revision });

    const fresh = await openStudio({ factory: new IDBFactory(), channel: null });
    if (fresh.kind !== 'ok') throw new Error('did not open');
    const restored = over(fresh.value, deps);
    const { applied } = await restoreNew(restored, file.bytes);
    const before = await contents(old, dump.projectId);
    const after = await contents(restored, applied.projectId!);
    expect(after).toEqual(before);
    const { publications } = after;
    const head = publications.find((p) => p.head !== null)!;
    expect(head).toBeDefined();
    const exported = await restored.data('bundle.export', { snapshotHash: after.counts.selected!, sessionId: null, editionIds: [], selectedEditionId: head.head, outputFormat: 'url' });
    verified(await inspect({ form: 'url', url: exported.url! }));
  });
});
