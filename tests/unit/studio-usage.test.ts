// What Studio reports after a commit (apps/web/src/studio/usage.ts, DESIGN.md 30.5), from a store and
// an author made here, through the real report function into the real endpoint over SQLite. Every
// signature is made by a software key (packages/protocol/test/software-authenticator.ts): synthetic,
// never a passkey ceremony.
import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import type { StudioStore } from '../../packages/adapters-browser/src';
import type { Ceremony } from '../../packages/core/src';
import { challengeFor, encodeBase64Url, keyIdOf, type AuthorityCertificate, type ChallengeInput, type ProofPurpose } from '../../packages/protocol/src';
import { closeCommitment, closeSigningRequest, deletedDigest, epochZeroHash, headCommitment, type Head, type WebAuthnProof2 } from '../../packages/protocol/src/v2';
import { softwareAuthenticator } from '../../packages/protocol/test/software-authenticator';
import type { Author } from '../../apps/web/src/studio/author';
import { forgetEverything } from '../../apps/web/src/studio/forget';
import { STUDIO_KEYS } from '../../apps/web/src/studio/local-keys';
import { counted, openEntries, reportSigned, usageBefore } from '../../apps/web/src/studio/usage';
import { recordUsage, type UsageDatabase, type UsageStatement } from '../../apps/web/src/usage/record';
import { USAGE_QUEUE_KEY, reportOf, usageQueueKey } from '../../apps/web/src/usage/report';
import type { UsageReport } from '../../apps/web/src/usage/shape';

const STUDIO = 'https://studio.manifest.page';
const NOW = Date.parse('2026-11-23T23:30:00.000Z');
const digest = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));

type Row = { sequence: number; editionHash: string; expiresAt?: string; content?: 'pruned' | 'deleted' };
type Log = { continuation: { head: Head; deleted?: string[] } };

/** A browser's Studio as usage.ts reads it: one publisher with a software key, logs and rows held in memory. */
async function studio() {
  const authenticator = await softwareAuthenticator();
  const keyId = await keyIdOf(authenticator.publicKey);
  const publisherId = digest();
  const chain = [{ body: { v: 1, kind: 'authority', publisherId, epoch: 0, activeKeys: [{ keyId, credentialId: encodeBase64Url(authenticator.credentialId), publicKey: authenticator.publicKey }] }, approvals: [] }] as unknown as AuthorityCertificate[];
  const logs = new Map<string, Log>();
  const rows = new Map<string, Row[]>();
  const project = {
    loadLog: async (id: string) => ({ kind: 'ok', value: logs.get(id) ?? null }),
    listLogs: async () => ({ kind: 'ok', value: [...logs.values()] }),
    readRows: async (id: string, from: number, to: number) => ({ kind: 'ok', value: (rows.get(id) ?? []).filter((row) => row.sequence >= from && row.sequence <= to) }),
  };
  const store = { project: () => project } as unknown as StudioStore;
  const author = { projectId: 'p', call: async () => ({ selectedAuthorityChain: chain }) } as unknown as Author;
  const prove = (purpose: string, commitment: string, nonce?: string) => authenticator.prove(purpose as ProofPurpose, commitment, keyId, nonce ? { nonce } : {}) as unknown as Promise<WebAuthnProof2>;

  /** Stores a head of `size` naming `deleted`, as a commit leaves it, and answers its ceremony and proof. */
  async function commitHead(publicationId: string, kind: 'publish' | 'sign', size: number, deleted: string[] = []) {
    const head: Head = { v: 2, kind: 'head', publisherId, publicationId, publicationHash: digest(), revision: (logs.get(publicationId)?.continuation.head.revision ?? 0) + 1, size, root: digest(), createdAt: '2026-11-23T10:00:00.000Z', ...(deleted.length ? { deleted: await deletedDigest(deleted) } : {}) };
    const proof = await prove('publication-head', await headCommitment(await epochZeroHash(chain), head));
    const ceremony = { kind, publicationId, ceremonyId: digest() } as unknown as Ceremony;
    return { ceremony, proof, store: () => void logs.set(publicationId, { continuation: { head, ...(deleted.length ? { deleted } : {}) } }) };
  }
  return { author, store, chain, keyId, logs, rows, prove, commitHead };
}

/** The endpoint over SQLite, and the counters it holds. */
function endpoint() {
  const sqlite = new Database(':memory:');
  const statement = (query: string, values: unknown[] = []): UsageStatement & { run(): void } => ({ bind: (...bound) => statement(query, bound), run: () => void sqlite.query(query).run(...(values as never[])) });
  const db: UsageDatabase = { prepare: (query) => statement(query), batch: async (statements) => sqlite.transaction(() => statements.forEach((s) => (s as ReturnType<typeof statement>).run()))() };
  return {
    take: async (body: string) => (await recordUsage(new Request(`${STUDIO}/usage`, { method: 'POST', headers: { Origin: STUDIO }, body }), { db, limiter: undefined, secret: 's', studioOrigin: STUDIO, rpId: 'studio.manifest.page', now: NOW })).status,
    counts: () => Object.fromEntries((sqlite.query('SELECT kind, expiry, SUM(count) AS n FROM usage GROUP BY kind, expiry').all() as { kind: string; expiry: string; n: number }[]).map((r) => [`${r.kind} ${r.expiry}`, r.n])),
  };
}

/** The page's fetch, answered by `take`. Returns the bodies sent and a wait for the next one. */
const realFetch = globalThis.fetch;
afterEach(() => void (globalThis.fetch = realFetch));
function sending(take: (body: string) => Promise<number>) {
  const sent: UsageReport[] = [];
  let waiting: (() => void) | null = null;
  globalThis.fetch = (async (_input: unknown, init?: { body?: string }) => {
    const status = await take(init!.body!);
    sent.push(...(JSON.parse(init!.body!) as { reports: UsageReport[] }).reports);
    waiting?.();
    return { status };
  }) as unknown as typeof fetch;
  return { sent, next: () => new Promise<void>((resolve) => (waiting = resolve)) };
}
const quiet = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('what Studio reports', () => {
  test('a publish, a deletion signed by the next publish, a rename and a close each send what the endpoint counts', async () => {
    const s = await studio();
    const server = endpoint();
    const wire = sending(server.take);
    const [publication, first, second] = [digest(), digest(), digest()];

    // Publish No. 1, which expires.
    let commit = await s.commitHead(publication, 'publish', 1);
    let arrived = wire.next();
    await counted(s.author, s.store, commit.ceremony, Promise.resolve({ proof: commit.proof }), async () => {
      s.rows.set(publication, [{ sequence: 1, editionHash: first, expiresAt: '2026-12-01T08:00:00.000Z' }]);
      commit.store();
    });
    await arrived;
    expect(wire.sent.at(-1)).toMatchObject({ kind: 'head', newest: '2026-12-01', gone: [] });
    expect(wire.sent.at(-1)).not.toHaveProperty('deleted');
    expect(server.counts()).toEqual({ 'passkey_created none': 1, 'publication_created none': 1, 'entry_created 2026-12-01': 1 });

    // No. 1 is deleted (DESIGN 29.6, MP2-216): its one prompt signs a head of the same size that names it, and the commit
    // marks the row, which keeps its expiry. That head signs the deletion for the first time.
    commit = await s.commitHead(publication, 'sign', 1, [first]);
    arrived = wire.next();
    await counted(s.author, s.store, commit.ceremony, Promise.resolve({ proof: commit.proof }), async () => {
      s.rows.set(publication, [{ sequence: 1, editionHash: first, expiresAt: '2026-12-01T08:00:00.000Z', content: 'deleted' }]);
      commit.store();
    });
    await arrived;
    expect(wire.sent.at(-1)).toMatchObject({ kind: 'head', newest: null, deleted: [first], gone: [{ expires: '2026-12-01', n: 1 }] });
    expect(server.counts()).toMatchObject({ 'entry_deleted 2026-12-01': 1 });

    // Publish No. 2: the deletion its head names again is not new.
    commit = await s.commitHead(publication, 'publish', 2, [first]);
    arrived = wire.next();
    await counted(s.author, s.store, commit.ceremony, Promise.resolve({ proof: commit.proof }), async () => {
      s.rows.get(publication)!.push({ sequence: 2, editionHash: second });
      commit.store();
    });
    await arrived;
    expect(wire.sent.at(-1)).toMatchObject({ kind: 'head', newest: null, deleted: [first], gone: [] });
    expect(server.counts()).toMatchObject({ 'entry_created none': 1, 'entry_deleted 2026-12-01': 1 });

    // A rename signs a head of the same size: the deletion it names again is not new.
    commit = await s.commitHead(publication, 'sign', 2, [first]);
    arrived = wire.next();
    await counted(s.author, s.store, commit.ceremony, Promise.resolve({ proof: commit.proof }), async () => commit.store());
    await arrived;
    expect(wire.sent.at(-1)).toMatchObject({ kind: 'head', newest: null, deleted: [first], gone: [] });

    // Delete the publication: the entry it still had, read before the commit removes it.
    const close = { ceremony: { kind: 'close', publicationId: publication, ceremonyId: digest() } as unknown as Ceremony, proof: await s.prove('publication-close', await closeCommitment(s.chain, publication)) };
    arrived = wire.next();
    await counted(s.author, s.store, close.ceremony, Promise.resolve({ proof: close.proof }), async () => {
      s.logs.delete(publication);
      s.rows.delete(publication);
    });
    await arrived;
    expect(wire.sent.at(-1)).toMatchObject({ kind: 'close', gone: [{ n: 1 }] });
    expect(server.counts()).toEqual({ 'passkey_created none': 1, 'publication_created none': 1, 'entry_created 2026-12-01': 1, 'entry_created none': 1, 'entry_deleted 2026-12-01': 1, 'entry_deleted none': 1, 'publication_deleted none': 1 });

    // No body names the publication, the publisher or the credential.
    const bodies = JSON.stringify(wire.sent);
    for (const secret of [publication, (s.chain[0]!.body as unknown as { publisherId: string }).publisherId, (s.chain[0]!.body as unknown as { activeKeys: { credentialId: string }[] }).activeKeys[0]!.credentialId]) expect(bodies).not.toContain(secret);
  });

  test('a save signs nothing and reports nothing; a commit that fails reports nothing', async () => {
    const s = await studio();
    const wire = sending(async () => 204);
    const save = { kind: 'save', publicationId: null, ceremonyId: digest() } as unknown as Ceremony;
    await counted(s.author, s.store, save, Promise.resolve({ proof: null }), async () => {});
    const commit = await s.commitHead(digest(), 'publish', 1);
    await expect(counted(s.author, s.store, commit.ceremony, Promise.resolve({ proof: commit.proof }), async () => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
    await quiet();
    expect(wire.sent).toHaveLength(0);
  });

  test('a proof for a head other than the stored one is not sent', async () => {
    const s = await studio();
    const wire = sending(async () => 204);
    const publication = digest();
    const signed = await s.commitHead(publication, 'publish', 1);
    (await s.commitHead(publication, 'publish', 2)).store();
    reportSigned(s.author, s.store, signed.ceremony, signed.proof, { kind: 'head', deleted: [] });
    await quiet();
    expect(wire.sent).toHaveLength(0);
  });

  test('a deletion signed for the first time whose row is not here gets no line, and an unknown earlier list gives none', async () => {
    const s = await studio();
    const wire = sending(async () => 204);
    const [publication, elsewhere] = [digest(), digest()];
    let commit = await s.commitHead(publication, 'sign', 3, [elsewhere]);
    let arrived = wire.next();
    await counted(s.author, s.store, commit.ceremony, Promise.resolve({ proof: commit.proof }), async () => commit.store());
    await arrived;
    expect(wire.sent.at(-1)).toMatchObject({ deleted: [elsewhere], gone: [] });

    // The head before names deleted entries this browser cannot list (taken from a link).
    s.logs.set(publication, { continuation: { head: { ...s.logs.get(publication)!.continuation.head } } });
    expect(await usageBefore(s.author, s.store, commit.ceremony)).toEqual({ kind: 'head', deleted: null });
    commit = await s.commitHead(publication, 'sign', 3, [elsewhere, digest()]);
    arrived = wire.next();
    reportSigned(s.author, s.store, commit.ceremony, commit.proof, { kind: 'head', deleted: null });
    commit.store();
    await arrived;
    expect(wire.sent.at(-1)!.gone).toEqual([]);
  });

  test('the reads never reject', async () => {
    const broken = { project: () => ({ loadLog: () => Promise.reject(new Error('closed')), listLogs: () => Promise.reject(new Error('closed')), readRows: () => Promise.reject(new Error('closed')) }) } as unknown as StudioStore;
    const author = { projectId: 'p' } as unknown as Author;
    expect(await usageBefore(author, broken, { kind: 'publish', publicationId: 'x' } as unknown as Ceremony)).toBeNull();
    expect(await openEntries(author, broken)).toEqual([]);
  });
});

describe('Delete account', () => {
  test('its prompt signs what the endpoint takes as an account deletion, with every open entry', async () => {
    const s = await studio();
    const server = endpoint();
    const [one, two] = [digest(), digest()];
    for (const [id, size] of [[one, 2], [two, 1]] as const) {
      const commit = await s.commitHead(id, 'publish', size, id === one ? ['gone-already'] : []);
      commit.store();
      expect(await server.take(JSON.stringify({ reports: [await reportOf({ kind: 'head', head: s.logs.get(id)!.continuation.head, proof: commit.proof, chain: s.chain, deleted: [], expiresAt: null, gone: [] })] }))).toBe(204);
    }
    s.rows.set(one, [{ sequence: 1, editionHash: 'gone-already', content: 'deleted' }, { sequence: 2, editionHash: 'kept', expiresAt: '2026-12-05T00:00:00.000Z' }]);
    s.rows.set(two, [{ sequence: 1, editionHash: 'unsigned-delete', content: 'deleted' }]);
    // A deletion a head signed is not counted again; one no head signed still is.
    expect(await openEntries(s.author, s.store)).toEqual([{ expiresAt: '2026-12-05T00:00:00.000Z' }, { expiresAt: null }]);

    // What the dialog arms: the close request over the key's own id, hashed by armProof's own function.
    const { challenge, ...input } = await closeSigningRequest(s.keyId, s.keyId, digest());
    expect(encodeBase64Url(await challengeFor(input as unknown as ChallengeInput))).toBe(encodeBase64Url(challenge));
    const proof = await s.prove('publication-close', s.keyId, input.nonce);
    const report = await reportOf({ kind: 'account', proof, chain: s.chain, gone: await openEntries(s.author, s.store) });
    expect(await server.take(JSON.stringify({ reports: [report] }))).toBe(204);
    expect(server.counts()).toMatchObject({ 'passkey_deleted none': 1, 'publication_deleted none': 2 });
  });

  test('every usage queue is among the keys removal deletes, and the hook runs between the databases and the keys', async () => {
    expect(STUDIO_KEYS as readonly string[]).toContain(USAGE_QUEUE_KEY);
    const data = new Map([[usageQueueKey('project-a'), '[]'], ['other.site.key', '1']]);
    const order: string[] = [];
    const storage = { get length() { return data.size; }, key: (i: number) => [...data.keys()][i] ?? null, removeItem: (key: string) => (order.push(`key ${key}`), void data.delete(key)) };
    const indexedDB = {
      deleteDatabase: (name: string) => {
        const request = { onsuccess: null as null | (() => void) };
        setTimeout(() => (order.push(`database ${name}`), request.onsuccess?.()), 0);
        return request as unknown as IDBOpenDBRequest;
      },
    };
    const result = await forgetEverything({ indexedDB, storage, session: null, close: () => {}, lock: () => {} }, () => {}, 'deleted-manual', async () => void order.push('hook'));
    expect(result.kind).toBe('removed');
    expect(order.filter((step) => !step.startsWith('database'))).toEqual(['hook', `key ${usageQueueKey('project-a')}`]);
    expect(order.indexOf('hook')).toBe(4);
    expect([...data.keys()]).toEqual(['other.site.key']);
  });
});

// Review 2 (2026-11-23), N6: the read for the report can neither hold nor fail the commit.
describe('the read before a commit', () => {
  const author = { projectId: 'p' } as never;
  const never = { project: () => ({ loadLog: () => new Promise(() => {}), readRows: () => new Promise(() => {}) }) } as never;

  for (const kind of ['publish', 'close'] as const) {
    test(`a ${kind} whose read never settles still commits, after the wait and no longer`, async () => {
      const started = Date.now();
      const done = await counted(author, never, { kind, publicationId: 'x' } as never, Promise.resolve({ proof: null }), async () => 'committed', 30);
      expect(done).toBe('committed');
      expect(Date.now() - started).toBeLessThan(500);
    });
  }

  test('usageBefore gives null when its read takes longer than the wait, and when it rejects', async () => {
    expect(await usageBefore(author, never, { kind: 'publish', publicationId: 'x' } as never, 20)).toBeNull();
    const rejecting = { project: () => ({ loadLog: () => Promise.reject(new Error('closed')) }) } as never;
    expect(await usageBefore(author, rejecting, { kind: 'close', publicationId: 'x' } as never, 20)).toBeNull();
  });
});
