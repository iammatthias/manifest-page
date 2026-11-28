// Usage counts (DESIGN.md section 30): what POST /usage accepts, refuses and adds, and what Studio's
// function sends and keeps. The database is SQLite behind the two D1 methods the endpoint uses, so
// the real statements run. Every signature here is made by a software key (packages/protocol/test/
// software-authenticator.ts): synthetic, never a passkey ceremony.
import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { encodeBase64Url, keyIdOf, type AuthorityCertificate, type ProofPurpose } from '../../packages/protocol/src';
import { closeCommitment, closeSigningRequest, deletedDigest, epochZeroHash, headCommitment, type Head, type WebAuthnProof2 } from '../../packages/protocol/src/v2';
import { softwareAuthenticator, type SoftwareAuthenticator } from '../../packages/protocol/test/software-authenticator';
import { USAGE_SCHEMA, recordUsage, type UsageContext, type UsageDatabase, type UsageLimiter, type UsageStatement } from '../../apps/web/src/usage/record';
import { MAX_QUEUED, clearUsageQueue, flushUsage, sealUsageQueue, usageQueueKey, reportOf, reportUsage, sendUsageOnce, type Gone, type UsageDeps, type UsageEvent } from '../../apps/web/src/usage/report';
/** One account's queue (DESIGN 33.7): every report here is that account's. */
const Q = usageQueueKey('project-a');
import { forgetEverything } from '../../apps/web/src/studio/forget';
import type { UsageReport } from '../../apps/web/src/usage/shape';
import { hostProfile, routeFor } from '../../apps/web/src/surfaces';

const STUDIO = 'https://studio.manifest.page';
const NOW = Date.parse('2026-11-23T23:30:00.000Z');
const SECRET = 'a secret for tests';

function sqliteAsD1() {
  const sqlite = new Database(':memory:');
  const batches: string[][] = [];
  const statement = (query: string, values: unknown[] = []): UsageStatement & { query: string; run(): void } => ({
    query,
    bind: (...bound) => statement(query, bound),
    run: () => void sqlite.query(query).run(...(values as never[])),
  });
  const db: UsageDatabase = {
    prepare: (query) => statement(query),
    batch: async (statements) => {
      batches.push(statements.map((s) => (s as ReturnType<typeof statement>).query));
      sqlite.transaction(() => statements.forEach((s) => (s as ReturnType<typeof statement>).run()))();
    },
  };
  return {
    db,
    sqlite,
    batches,
    /** The counters, as `kind expiry` to count, for the one day these tests run on. */
    counts: () => Object.fromEntries((sqlite.query('SELECT kind, expiry, SUM(count) AS n FROM usage GROUP BY kind, expiry').all() as { kind: string; expiry: string; n: number }[]).map((r) => [`${r.kind} ${r.expiry}`, r.n])),
  };
}

const digest = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));

/** A publisher with one software key: what Studio holds after a ceremony, made without one. */
async function publisher() {
  const authenticator = await softwareAuthenticator();
  const keyId = await keyIdOf(authenticator.publicKey);
  const key = { keyId, credentialId: encodeBase64Url(authenticator.credentialId), publicKey: authenticator.publicKey };
  const publisherId = digest();
  // Only what the report reads: the publisher, the keys the history names, and epoch 0's hash.
  const chain = [{ body: { v: 1, kind: 'authority', publisherId, epoch: 0, activeKeys: [key] }, approvals: [] }] as unknown as AuthorityCertificate[];
  return { authenticator, keyId, chain, publisherId };
}
type Publisher = Awaited<ReturnType<typeof publisher>>;

const headOf = (who: Publisher, publicationId: string, size: number, revision = size, deleted?: string): Head => ({
  v: 2,
  kind: 'head',
  publisherId: who.publisherId,
  publicationId,
  publicationHash: digest(),
  revision,
  size,
  root: digest(),
  createdAt: '2026-11-23T10:00:00.000Z',
  ...(deleted ? { deleted } : {}),
});

const prove = (authenticator: SoftwareAuthenticator, purpose: string, commitment: string, keyId: string, overrides = {}) =>
  authenticator.prove(purpose as ProofPurpose, commitment, keyId, overrides) as unknown as Promise<WebAuthnProof2>;

async function signedHead(who: Publisher, head: Head, more: { deleted?: string[]; expiresAt?: string | null; gone?: Gone[] } = {}): Promise<UsageEvent> {
  const proof = await prove(who.authenticator, 'publication-head', await headCommitment(await epochZeroHash(who.chain), head), who.keyId);
  return { kind: 'head', head, proof, chain: who.chain, deleted: more.deleted ?? [], expiresAt: more.expiresAt ?? null, gone: more.gone ?? [] };
}
async function signedClose(who: Publisher, publicationId: string, gone: Gone[] = []): Promise<UsageEvent> {
  return { kind: 'close', publicationId, proof: await prove(who.authenticator, 'publication-close', await closeCommitment(who.chain, publicationId), who.keyId), chain: who.chain, gone };
}
async function signedAccount(who: Publisher, gone: Gone[] = []): Promise<UsageEvent> {
  const request = await closeSigningRequest(who.keyId, who.keyId, digest());
  return { kind: 'account', proof: await prove(who.authenticator, 'publication-close', who.keyId, who.keyId, { nonce: request.nonce }), chain: who.chain, gone };
}

const post = (body: unknown, headers: Record<string, string> = { Origin: STUDIO }) =>
  new Request(`${STUDIO}/usage`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
const context = (over: Partial<UsageContext>): UsageContext => ({ db: undefined, limiter: undefined, secret: SECRET, studioOrigin: STUDIO, rpId: 'studio.manifest.page', now: NOW, ...over });
/** Sends events as one request and answers its status. */
async function sendTo(db: UsageDatabase | undefined, events: (UsageEvent | UsageReport)[], over: Partial<UsageContext> = {}) {
  const reports = await Promise.all(events.map((event) => ('chain' in event ? reportOf(event) : event)));
  return (await recordUsage(post({ reports }), context({ db, ...over }))).status;
}

describe('a signed head', () => {
  test('the first one counts the passkey, the publication and one entry, under the day its entry expires', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    expect(await sendTo(db, [await signedHead(who, headOf(who, digest(), 1), { expiresAt: '2026-12-01T08:00:00.000Z' })])).toBe(204);
    expect(counts()).toEqual({ 'passkey_created none': 1, 'publication_created none': 1, 'entry_created 2026-12-01': 1 });
  });

  test('sent again, by anyone, it adds nothing', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    const report = await reportOf(await signedHead(who, headOf(who, digest(), 1)));
    for (let i = 0; i < 3; i++) expect(await sendTo(db, [report])).toBe(204);
    expect(counts()).toEqual({ 'passkey_created none': 1, 'publication_created none': 1, 'entry_created none': 1 });
  });

  test('each later head counts one entry; a head that skips ahead still counts one; an older head counts nothing', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    const heads = await Promise.all([1, 2, 3, 7].map((size) => signedHead(who, headOf(who, publication, size))));
    for (const head of [heads[0]!, heads[1]!, heads[3]!, heads[2]!]) expect(await sendTo(db, [head])).toBe(204);
    expect(counts()['entry_created none']).toBe(3);
    expect(counts()['publication_created none']).toBe(1);
  });

  test('a head that appends nothing (a rename, a new signature over the same size) counts nothing', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    await sendTo(db, [await signedHead(who, headOf(who, publication, 2))]);
    await sendTo(db, [await signedHead(who, headOf(who, publication, 2, 9), { expiresAt: '2026-12-05T00:00:00.000Z' })]);
    expect(counts()).toEqual({ 'passkey_created none': 1, 'publication_created none': 1, 'entry_created none': 1 });
  });

  test('a run in one request counts in order, and one bad signature in it counts none of it', async () => {
    const { db, counts, sqlite } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    const run = await Promise.all([1, 2, 3].map(async (size) => reportOf(await signedHead(who, headOf(who, publication, size)))));
    const forged = { ...run[1]!, claim: { ...(run[1] as UsageReport & { kind: 'head' }).claim, size: 50 } } as UsageReport;
    expect(await sendTo(db, [run[0]!, forged, run[2]!])).toBe(401);
    expect(() => sqlite.query('SELECT 1 FROM usage').all()).toThrow();
    expect(await sendTo(db, run)).toBe(204);
    expect(counts()).toEqual({ 'passkey_created none': 1, 'publication_created none': 1, 'entry_created none': 3 });
  });

  test('another key that signs the same publication is counted on its own', async () => {
    const { db, counts } = sqliteAsD1();
    const [first, second] = [await publisher(), await publisher()];
    const publication = digest();
    await sendTo(db, [await signedHead(first, headOf(first, publication, 1))]);
    await sendTo(db, [await signedHead(second, headOf(second, publication, 500))]);
    await sendTo(db, [await signedHead(first, headOf(first, publication, 2))]);
    expect(counts()).toEqual({ 'passkey_created none': 2, 'publication_created none': 2, 'entry_created none': 3 });
  });

  test('new, repeated and stale heads run the same statements and get the same answer', async () => {
    const { db, batches } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    const [one, two] = [await signedHead(who, headOf(who, publication, 1)), await signedHead(who, headOf(who, publication, 2))];
    const statuses = [await sendTo(db, [one]), await sendTo(db, [two]), await sendTo(db, [two]), await sendTo(db, [one])];
    expect(statuses).toEqual([204, 204, 204, 204]);
    const [, fresh, next, repeated, stale] = batches;
    expect(next).toEqual(fresh!);
    expect(repeated).toEqual(fresh!);
    expect(stale).toEqual(fresh!);
  });
});

describe('deletions', () => {
  test('the list the head names is counted once, by the expiry days Studio gives, then under unknown', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    for (const size of [1, 2, 3]) await sendTo(db, [await signedHead(who, headOf(who, publication, size))]);
    const deleted = [digest(), digest(), digest()];
    const head = await signedHead(who, headOf(who, publication, 3, 4, await deletedDigest(deleted)), { deleted, gone: [{ expiresAt: '2026-12-01T00:00:00.000Z' }, { expiresAt: null }] });
    expect(await sendTo(db, [head])).toBe(204);
    expect(await sendTo(db, [head])).toBe(204);
    expect(counts()).toMatchObject({ 'entry_created none': 3, 'entry_deleted 2026-12-01': 1, 'entry_deleted none': 1, 'entry_deleted unknown': 1 });
  });

  test('never more deletions than entries counted, and a head sent without its list counts none', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    await sendTo(db, [await signedHead(who, headOf(who, publication, 1))]);
    const deleted = [digest(), digest(), digest(), digest()];
    const named = headOf(who, publication, 1, 2, await deletedDigest(deleted));
    expect(await sendTo(db, [await signedHead(who, named)])).toBe(204);
    expect(counts()['entry_deleted unknown']).toBeUndefined();
    expect(await sendTo(db, [await signedHead(who, named, { deleted })])).toBe(204);
    expect(counts()['entry_deleted unknown']).toBe(1);
  });

  test('a list the signed digest does not name is refused with 401 and adds nothing', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    await sendTo(db, [await signedHead(who, headOf(who, publication, 1))]);
    const before = counts();
    const deleted = [digest(), digest()];
    const head = headOf(who, publication, 1, 2, await deletedDigest(deleted));
    expect(await sendTo(db, [await signedHead(who, head, { deleted: [deleted[0]!] })])).toBe(401);
    expect(await sendTo(db, [await signedHead(who, head, { deleted: [deleted[0]!, deleted[0]!] })])).toBe(401);
    expect(counts()).toEqual(before);
  });
});

describe('a close and an account deletion', () => {
  test('a close counts the publication and the entries still counted in it, once, and later heads count nothing', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    for (const size of [1, 2]) await sendTo(db, [await signedHead(who, headOf(who, publication, size))]);
    const close = await signedClose(who, publication, [{ expiresAt: '2026-11-01T00:00:00.000Z' }, { expiresAt: '2026-11-01T09:00:00.000Z' }]);
    expect(await sendTo(db, [close])).toBe(204);
    expect(await sendTo(db, [close])).toBe(204);
    expect(await sendTo(db, [await signedHead(who, headOf(who, publication, 3))])).toBe(204);
    expect(counts()).toEqual({ 'passkey_created none': 1, 'publication_created none': 1, 'entry_created none': 2, 'publication_deleted none': 1, 'entry_deleted expired': 2 });
  });

  test('a close of a publication never reported counts only the passkey it shows', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    expect(await sendTo(db, [await signedClose(who, digest())])).toBe(204);
    expect(counts()).toEqual({ 'passkey_created none': 1 });
  });

  test('an account deletion counts the passkey and every open publication of its key, once, and nothing after', async () => {
    const { db, counts } = sqliteAsD1();
    const [who, other] = [await publisher(), await publisher()];
    const [zine, notes, closed] = [digest(), digest(), digest()];
    await sendTo(db, [await signedHead(who, headOf(who, zine, 1)), await signedHead(who, headOf(who, zine, 2)), await signedHead(who, headOf(who, notes, 1))]);
    await sendTo(db, [await signedHead(who, headOf(who, closed, 1)), await signedClose(who, closed)]);
    await sendTo(db, [await signedHead(other, headOf(other, digest(), 1))]);
    const account = await signedAccount(who, [{ expiresAt: null }, { expiresAt: null }, { expiresAt: null }]);
    expect(await sendTo(db, [account])).toBe(204);
    expect(await sendTo(db, [account])).toBe(204);
    expect(await sendTo(db, [await signedHead(who, headOf(who, zine, 3))])).toBe(204);
    expect(await sendTo(db, [await signedHead(who, headOf(who, digest(), 1))])).toBe(204);
    expect(counts()).toEqual({ 'passkey_created none': 2, 'publication_created none': 4, 'entry_created none': 5, 'publication_deleted none': 3, 'entry_deleted none': 3, 'entry_deleted unknown': 1, 'passkey_deleted none': 1 });
  });

  test('a close of a publication does not pass as an account deletion, nor the other way round', async () => {
    const { db, sqlite } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    const close = await reportOf(await signedClose(who, publication));
    const account = await reportOf(await signedAccount(who));
    expect(await sendTo(db, [{ kind: 'account', key: close.key, proof: close.proof, gone: [] }])).toBe(401);
    expect(await sendTo(db, [{ kind: 'close', identity: (close as UsageReport & { kind: 'close' }).identity, key: account.key, proof: account.proof, gone: [] }])).toBe(401);
    expect(() => sqlite.query('SELECT 1 FROM usage').all()).toThrow();
  });
});

describe('what is refused', () => {
  test.each([
    ['a size the signature does not cover', (r: UsageReport & { kind: 'head' }) => ({ ...r, claim: { ...r.claim, size: r.claim.size + 1 } })],
    ['another publication', (r: UsageReport & { kind: 'head' }) => ({ ...r, claim: { ...r.claim, identity: digest() } })],
    ['another root', (r: UsageReport & { kind: 'head' }) => ({ ...r, claim: { ...r.claim, root: digest() } })],
    ['another nonce', (r: UsageReport & { kind: 'head' }) => ({ ...r, proof: { ...r.proof, nonce: digest() } })],
  ])('a head with %s is 401 and adds nothing', async (_label, change) => {
    const { db, sqlite } = sqliteAsD1();
    const who = await publisher();
    const report = (await reportOf(await signedHead(who, headOf(who, digest(), 1)))) as UsageReport & { kind: 'head' };
    expect(await sendTo(db, [change(report)])).toBe(401);
    expect(() => sqlite.query('SELECT 1 FROM usage').all()).toThrow();
  });

  test('a signature by another key, on another origin, without user verification or for another purpose is 401', async () => {
    const { db, sqlite } = sqliteAsD1();
    const [who, other] = [await publisher(), await publisher()];
    const head = headOf(who, digest(), 1);
    const commitment = await headCommitment(await epochZeroHash(who.chain), head);
    const event = (proof: WebAuthnProof2): UsageEvent => ({ kind: 'head', head, proof, chain: who.chain, deleted: [], expiresAt: null, gone: [] });
    const good = await reportOf(await signedHead(who, head));
    expect(await sendTo(db, [{ ...good, key: (await reportOf(await signedHead(other, headOf(other, digest(), 1)))).key }])).toBe(401);
    expect(await sendTo(db, [event(await prove(who.authenticator, 'publication-head', commitment, who.keyId, { origin: 'https://evil.example' }))])).toBe(401);
    expect(await sendTo(db, [event(await prove(who.authenticator, 'publication-head', commitment, who.keyId, { flags: 0x01 }))])).toBe(401);
    expect(await sendTo(db, [event(await prove(who.authenticator, 'publication-close', commitment, who.keyId))])).toBe(401);
    expect(await sendTo(db, [event(await prove(who.authenticator, 'snapshot', commitment, who.keyId))])).toBe(401);
    expect(() => sqlite.query('SELECT 1 FROM usage').all()).toThrow();
    expect(await sendTo(db, [good])).toBe(204);
  });

  test('a body outside the shape is 400 with an empty body', async () => {
    const who = await publisher();
    const good = (await reportOf(await signedHead(who, headOf(who, digest(), 1)))) as UsageReport & { kind: 'head' };
    const bad: [string, unknown][] = [
      ['counts with no signature (the first build)', { counts: [{ kind: 'entry_created', n: 1 }] }],
      ['no reports', { reports: [] }],
      ['four reports', { reports: [good, good, good, good] }],
      ['a member beside reports', { reports: [good], now: '2026-01-01' }],
      ['an unknown kind', { reports: [{ ...good, kind: 'visit' }] }],
      ['a credential id', { reports: [{ ...good, proof: { ...good.proof, credentialId: 'AAAA' } }] }],
      ['a title', { reports: [{ ...good, title: 'Zine' }] }],
      ['a link', { reports: [{ ...good, link: 'https://manifest.page/read#x' }] }],
      ['a title in the claim', { reports: [{ ...good, claim: { ...good.claim, title: 'Zine' } }] }],
      ['a publication id in the claim', { reports: [{ ...good, claim: { ...good.claim, publicationId: digest() } }] }],
      ['a whole head in place of the claim', { reports: [{ ...good, claim: undefined, head: headOf(who, digest(), 1), epochZero: digest() }] }],
      ['a size over the bound', { reports: [{ ...good, claim: { ...good.claim, size: 65_537 } }] }],
      ['a deleted list when the head names none', { reports: [{ ...good, deleted: [digest()] }] }],
      ['a day that is not on the calendar', { reports: [{ ...good, newest: '2026-02-30' }] }],
      ['a time in place of a day', { reports: [{ ...good, newest: '2026-12-01T10:00:00.000Z' }] }],
      ['an expiry more than 367 days ahead', { reports: [{ ...good, newest: '2027-11-26' }] }],
      ['five expiry lines', { reports: [{ ...good, gone: Array.from({ length: 5 }, () => ({ n: 1 })) }] }],
      ['a count of zero', { reports: [{ ...good, gone: [{ n: 0 }] }] }],
      ['a short public key', { reports: [{ ...good, key: { x: 'AAAA', y: good.key.y } }] }],
      ['text that is not JSON', 'kind=head'],
    ];
    for (const [label, body] of bad) {
      const response = await recordUsage(post(body), context({ db: sqliteAsD1().db }));
      expect([label, response.status, await response.text()]).toEqual([label, 400, '']);
    }
  });

  test('a body over 64 KB is 413', async () => {
    expect((await recordUsage(post('{"reports":[]}' + ' '.repeat(66_000)), context({}))).status).toBe(413);
  });

  test.each([
    ['no Origin', {}],
    ['the reader origin', { Origin: 'https://manifest.page' }],
    ['another site', { Origin: 'https://evil.example' }],
  ])('%s is 403 and adds nothing', async (_label, headers) => {
    const { db, sqlite } = sqliteAsD1();
    const who = await publisher();
    const reports = [await reportOf(await signedHead(who, headOf(who, digest(), 1)))];
    expect((await recordUsage(post({ reports }, headers), context({ db }))).status).toBe(403);
    expect(() => sqlite.query('SELECT 1 FROM usage').all()).toThrow();
  });
});

describe('what never breaks Studio', () => {
  test('a missing database or a missing secret is silent: the same 204, and nothing is counted', async () => {
    const { db, sqlite } = sqliteAsD1();
    const who = await publisher();
    const head = await signedHead(who, headOf(who, digest(), 1));
    expect(await sendTo(undefined, [head])).toBe(204);
    expect(await sendTo(db, [head], { secret: undefined })).toBe(204);
    expect(await sendTo(db, [head], { secret: '' })).toBe(204);
    expect(() => sqlite.query('SELECT 1 FROM usage').all()).toThrow();
  });

  test('a database that fails is silent, and the same report counts once it works', async () => {
    const { db, counts } = sqliteAsD1();
    let failing = true;
    const flaky: UsageDatabase = { prepare: (query) => db.prepare(query), batch: (statements) => (failing ? Promise.reject(new Error('D1 is down')) : db.batch(statements)) };
    const who = await publisher();
    const head = await signedHead(who, headOf(who, digest(), 1));
    expect(await sendTo(flaky, [head])).toBe(204);
    failing = false;
    expect(await sendTo(flaky, [head])).toBe(204);
    expect(counts()).toEqual({ 'passkey_created none': 1, 'publication_created none': 1, 'entry_created none': 1 });
  });

  test('the limiter is asked with the connecting address; a limited request gets 429 and adds nothing; a broken limiter lets it through', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    const reports = [await reportOf(await signedHead(who, headOf(who, digest(), 1)))];
    const keys: string[] = [];
    const limiter: UsageLimiter = { limit: async ({ key }) => (keys.push(key), { success: false }) };
    const headers = { Origin: STUDIO, 'CF-Connecting-IP': '203.0.113.7' };
    const limited = await recordUsage(post({ reports }, headers), context({ db, limiter }));
    expect([limited.status, await limited.text(), keys]).toEqual([429, '', ['203.0.113.7']]);
    expect((await recordUsage(post({ reports }, { Origin: 'https://evil.example' }), context({ db, limiter }))).status).toBe(403);
    expect(keys).toHaveLength(1);
    const broken: UsageLimiter = { limit: () => Promise.reject(new Error('limiter is down')) };
    expect((await recordUsage(post({ reports }), context({ db, limiter: broken }))).status).toBe(204);
    expect(counts()['entry_created none']).toBe(1);
  });
});

describe('what is stored', () => {
  test('the tables hold these columns and no other', () => {
    const sqlite = new Database(':memory:');
    for (const statement of USAGE_SCHEMA) sqlite.run(statement);
    const columns = (table: string) => (sqlite.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((column) => column.name);
    expect(columns('usage')).toEqual(['day', 'kind', 'expiry', 'count']);
    expect(columns('usage_key')).toEqual(['key', 'deleted']);
    expect(columns('usage_publication')).toEqual(['id', 'key', 'size', 'counted', 'deleted', 'closed']);
  });

  test('no public key, identifier, hash from the head, signature or time of the report is in any row; one row per key and per publication', async () => {
    const { db, sqlite } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    const reports = await Promise.all([1, 2, 3].map(async (size) => reportOf(await signedHead(who, headOf(who, publication, size)))));
    for (const report of reports) await sendTo(db, [report]);
    const cells = ['usage', 'usage_key', 'usage_publication'].flatMap((table) => (sqlite.query(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]).flatMap((row) => Object.values(row).map(String)));
    const sent = reports.flatMap((report) => {
      const { claim, key, proof } = report as UsageReport & { kind: 'head' };
      return [who.publisherId, publication, claim.identity, claim.publicationHash, claim.root, claim.createdAt, key.x, key.y, who.keyId, ...Object.values(proof)];
    });
    for (const value of sent) expect(cells.some((cell) => cell.includes(value))).toBe(false);
    expect(sqlite.query('SELECT COUNT(*) AS n FROM usage_key').get()).toEqual({ n: 1 });
    expect(sqlite.query('SELECT size, counted, deleted, closed FROM usage_publication').all()).toEqual([{ size: 3, counted: 3, deleted: 0, closed: 0 }]);
  });

  test('another secret gives other hashes, so the rows of one environment mean nothing in another', async () => {
    const who = await publisher();
    const head = await signedHead(who, headOf(who, digest(), 1));
    const keys = [];
    for (const secret of ['one', 'two']) {
      const { db, sqlite } = sqliteAsD1();
      await sendTo(db, [head], { secret });
      keys.push(sqlite.query('SELECT key, id FROM usage_publication').get());
    }
    expect(keys[0]).not.toEqual(keys[1]);
  });
});

describe('the route', () => {
  const production = hostProfile({ MANIFEST_ENV: 'production', READER_HOST: '', STUDIO_HOST: '' });
  test('/usage is served on Studio and refused on the reader', () => {
    expect(routeFor('studio', '/usage', production)).toBe('serve');
    expect(routeFor('reader', '/usage', production)).toBe('rejected');
  });
});

describe('what Studio sends and keeps', () => {
  const memory = () => {
    const items = new Map<string, string>();
    return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) };
  };
  /** A fetch that answers each request with the next status (the last one for ever), or fails for 0. */
  function fetching(...statuses: number[]) {
    const bodies: { reports: UsageReport[] }[] = [];
    const inits: RequestInit[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      const status = statuses[Math.min(bodies.length, statuses.length - 1)]!;
      bodies.push(JSON.parse(init.body as string));
      inits.push(init);
      if (status === 0) throw new TypeError('offline');
      return new Response(null, { status });
    }) as unknown as typeof globalThis.fetch;
    return { fetch, bodies, inits };
  }
  const sizeOf = (report: UsageReport) => (report as UsageReport & { kind: 'head' }).claim.size;
  const queued = (storage: UsageDeps['storage']) => (JSON.parse(storage!.getItem(Q) ?? '[]') as UsageReport[]).map(sizeOf);

  test('a report carries the public key and the proof without its credential id, and neither the publication id nor the publisher id', async () => {
    const who = await publisher();
    const publication = digest();
    const event = await signedHead(who, headOf(who, publication, 1), { expiresAt: '2026-12-01T23:59:59.000Z', gone: [{ expiresAt: null }, { expiresAt: '2026-12-02T00:00:00.000Z' }, { expiresAt: null }] });
    const report = await reportOf(event);
    expect(Object.keys(report).sort()).toEqual(['claim', 'gone', 'key', 'kind', 'newest', 'proof']);
    expect(Object.keys((report as UsageReport & { kind: 'head' }).claim).sort()).toEqual(['createdAt', 'identity', 'publicationHash', 'revision', 'root', 'size']);
    for (const hidden of [publication, who.publisherId, await epochZeroHash(who.chain)]) expect(JSON.stringify(report)).not.toContain(hidden);
    const close = await reportOf(await signedClose(who, publication));
    expect(Object.keys(close).sort()).toEqual(['gone', 'identity', 'key', 'kind', 'proof']);
    expect((close as UsageReport & { kind: 'close' }).identity).toBe((report as UsageReport & { kind: 'head' }).claim.identity);
    expect(JSON.stringify(close)).not.toContain(publication);
    expect(report.key).toEqual({ x: who.authenticator.publicKey.x, y: who.authenticator.publicKey.y });
    expect(Object.keys(report.proof).sort()).toEqual(['authenticatorData', 'clientDataJSON', 'nonce', 'signature']);
    expect(JSON.stringify(report)).not.toContain(event.proof.credentialId);
    expect(report).toMatchObject({ newest: '2026-12-01', gone: [{ n: 2 }, { expires: '2026-12-02', n: 1 }] });
  });

  test('posts to /usage without credentials, and forgets the report once it is answered', async () => {
    const who = await publisher();
    const deps = { storage: memory(), queue: Q, ...fetching(204) };
    await reportUsage(await signedHead(who, headOf(who, digest(), 1)), deps);
    expect(deps.inits[0]).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true, cache: 'no-store' });
    expect(deps.bodies[0]!.reports).toHaveLength(1);
    expect(deps.storage.getItem(Q)).toBeNull();
  });

  test('offline, limited or failed, the report is kept and goes first, in order, with the next one', async () => {
    const who = await publisher();
    const publication = digest();
    const deps = { storage: memory(), queue: Q, ...fetching(0, 429, 500, 204) };
    for (const size of [1, 2, 3]) await reportUsage(await signedHead(who, headOf(who, publication, size)), deps);
    expect(queued(deps.storage)).toEqual([1, 2, 3]);
    await reportUsage(await signedHead(who, headOf(who, publication, 4)), deps);
    expect(deps.bodies.slice(3).map((body) => body.reports.map(sizeOf))).toEqual([[1, 2, 3], [4]]);
    expect(deps.storage.getItem(Q)).toBeNull();
  });

  test('what the endpoint counts from a queue sent late is what it would have counted on time', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    let online = false;
    const bodies: unknown[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      if (!online) throw new TypeError('offline');
      bodies.push(init.body);
      return recordUsage(post(init.body as string), context({ db }));
    }) as unknown as typeof globalThis.fetch;
    const deps = { storage: memory(), queue: Q, fetch };
    for (const size of [1, 2, 3, 4]) await reportUsage(await signedHead(who, headOf(who, publication, size)), deps);
    online = true;
    await flushUsage(deps);
    expect(bodies).toHaveLength(2);
    expect(counts()).toEqual({ 'passkey_created none': 1, 'publication_created none': 1, 'entry_created none': 4 });
    expect(deps.storage.getItem(Q)).toBeNull();
  });

  test('one refused report in a request does not cost the others: they go again one at a time', async () => {
    const { db, counts } = sqliteAsD1();
    const who = await publisher();
    const publication = digest();
    const statuses: number[] = [];
    let online = false;
    const fetch = (async (_url: string, init: RequestInit) => {
      if (!online) throw new TypeError('offline');
      const response = await recordUsage(post(init.body as string), context({ db }));
      statuses.push(response.status);
      return response;
    }) as unknown as typeof globalThis.fetch;
    const deps = { storage: memory(), queue: Q, fetch };
    await reportUsage(await signedHead(who, headOf(who, publication, 1)), deps);
    const tampered = await signedHead(who, headOf(who, publication, 2));
    await reportUsage({ ...tampered, head: { ...(tampered as { head: Head }).head, size: 90 } } as UsageEvent, deps);
    await reportUsage(await signedHead(who, headOf(who, publication, 3)), deps);
    online = true;
    await flushUsage(deps);
    expect(statuses).toEqual([401, 204, 401, 204]);
    expect(counts()['entry_created none']).toBe(2);
    expect(deps.storage.getItem(Q)).toBeNull();
  });

  test('a report the endpoint refuses is dropped, so it cannot hold the queue for ever', async () => {
    const who = await publisher();
    const deps = { storage: memory(), queue: Q, ...fetching(401, 400, 204) };
    for (const size of [1, 2]) await reportUsage(await signedHead(who, headOf(who, digest(), size)), deps);
    expect(deps.storage.getItem(Q)).toBeNull();
  });

  test(`at most ${MAX_QUEUED} reports are kept, the oldest dropped, and clearing forgets them all`, async () => {
    const who = await publisher();
    const publication = digest();
    const deps = { storage: memory(), queue: Q, ...fetching(0) };
    for (let size = 1; size <= MAX_QUEUED + 3; size++) await reportUsage(await signedHead(who, headOf(who, publication, size)), deps);
    expect(queued(deps.storage)).toEqual(Array.from({ length: MAX_QUEUED }, (_, i) => i + 4));
    clearUsageQueue(deps);
    expect(deps.storage.getItem(Q)).toBeNull();
  });

  test('never throws and never rejects, whatever fetch, storage or the event does', async () => {
    const who = await publisher();
    const event = await signedHead(who, headOf(who, digest(), 1));
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('blocked'); } };
    const thrower = (() => { throw new Error('fetch is broken'); }) as unknown as typeof fetch;
    expect(await reportUsage(event, { storage: broken, queue: Q, fetch: thrower })).toBeUndefined();
    expect(await reportUsage(event, { storage: null, queue: Q, ...fetching(204) })).toBeUndefined();
    expect(await reportUsage({ ...event, chain: [] }, { storage: memory(), queue: Q, ...fetching(204) })).toBeUndefined();
  });
});

// Review 2 (2026-11-23), N3 to N5: a send that never settles, and a removal that must be final.
describe('the usage queue under a held send and after removal', () => {
  const memory = () => {
    const items = new Map<string, string>();
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
      key: (i: number) => [...items.keys()][i] ?? null,
      get length() {
        return items.size;
      },
    };
  };
  const report = (tag: string) => ({ kind: 'head', tag }) as unknown as UsageReport;
  const tags = (body: string) => (JSON.parse(body) as { reports: { tag: string }[] }).reports.map((r) => r.tag).join();
  const databases = { deleteDatabase: () => { const request = { onsuccess: null as null | (() => void) }; setTimeout(() => request.onsuccess?.(), 0); return request as unknown as IDBOpenDBRequest; } };

  test('N3: a send that never settles is given up after the timeout, and the next report is sent with the one it held', async () => {
    const storage = memory();
    const bodies: string[] = [];
    const signals: (AbortSignal | null | undefined)[] = [];
    const fetch = ((_: string, init: RequestInit) => {
      bodies.push(String(init.body));
      signals.push(init.signal);
      // The first request never answers and ignores its abort; the rest are taken.
      return bodies.length === 1 ? new Promise<Response>(() => {}) : Promise.resolve(new Response(null, { status: 204 }));
    }) as unknown as typeof globalThis.fetch;
    const deps: UsageDeps = { storage, queue: Q, fetch, timeoutMs: 20 };
    void flushUsage(deps, [report('first')]);
    await flushUsage(deps, [report('second')]);
    expect(bodies.map(tags)).toEqual(['first', 'first,second']);
    expect(signals[0]?.aborted).toBe(true);
    expect(storage.getItem(Q)).toBeNull();
  });

  test('N4: once removal has taken the key, the answer to a send still running writes nothing back', async () => {
    const storage = memory();
    storage.setItem(Q, JSON.stringify(['old0', 'old1', 'old2', 'old3', 'old4', 'old5'].map(report)));
    const bodies: string[] = [];
    const answers: ((response: Response) => void)[] = [];
    const fetch = ((_: string, init: RequestInit) => (bodies.push(String(init.body)), new Promise<Response>((resolve) => answers.push(resolve)))) as unknown as typeof globalThis.fetch;
    const result = await forgetEverything({ indexedDB: databases, storage, session: null, close: () => {}, lock: () => {} }, () => {}, 'deleted-manual', async () => void flushUsage({ storage, queue: Q, fetch }));
    expect([result.kind, storage.getItem(Q)]).toEqual(['removed', null]);
    // The waiting reports were read before the key went, and go from memory, three to a request.
    expect(bodies.map(tags)).toEqual(['old0,old1,old2']);
    answers[0]!(new Response(null, { status: 204 }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(bodies.map(tags)).toEqual(['old0,old1,old2', 'old3,old4,old5']);
    expect(storage.getItem(Q)).toBeNull();
    // A report made after the removal is sent and not kept either.
    answers[1]!(new Response(null, { status: 429 }));
    await flushUsage({ storage, queue: Q, fetch: (async () => new Response(null, { status: 429 })) as unknown as typeof globalThis.fetch }, [report('late')]);
    expect(storage.getItem(Q)).toBeNull();
  });

  test('DESIGN 33.7, L3: each account has its own queue; a flush sends one account’s reports only, and sealing one leaves the other', async () => {
    const storage = memory();
    const B = usageQueueKey('project-b');
    storage.setItem(Q, JSON.stringify(['a0', 'a1'].map(report)));
    storage.setItem(B, JSON.stringify(['b0'].map(report)));
    const bodies: string[] = [];
    const fetch = ((_: string, init: RequestInit) => (bodies.push(String(init.body)), Promise.resolve(new Response(null, { status: 429 })))) as unknown as typeof globalThis.fetch;
    await flushUsage({ storage, queue: Q, fetch }, [report('a2')]);
    expect(bodies.map(tags)).toEqual(['a0,a1,a2']);
    // A removal of A seals A's queue in this page: a send still running writes nothing back there, and B's queue still takes its reports.
    sealUsageQueue(storage, Q);
    storage.removeItem(Q);
    await flushUsage({ storage, queue: Q, fetch }, [report('a3')]);
    await flushUsage({ storage, queue: B, fetch }, [report('b1')]);
    expect(bodies.map(tags)).toEqual(['a0,a1,a2', 'a3', 'b0,b1']);
    expect([storage.getItem(Q), (JSON.parse(storage.getItem(B)!) as { tag: string }[]).map((r) => r.tag)]).toEqual([null, ['b0', 'b1']]);
  });

  test('N4, N5: the account report goes alone in its own request, behind nothing, and is never in the queue', async () => {
    const storage = memory();
    storage.setItem(Q, JSON.stringify(['old0', 'old1', 'old2', 'old3'].map(report)));
    const bodies: string[] = [];
    const stored: (string | null)[] = [];
    const fetch = ((_: string, init: RequestInit) => {
      bodies.push(String(init.body));
      stored.push(storage.getItem(Q));
      // Nothing answers: a held send must not hold the account report.
      return new Promise<Response>(() => {});
    }) as unknown as typeof globalThis.fetch;
    const deps: UsageDeps = { storage, queue: Q, fetch, timeoutMs: 20 };
    void flushUsage(deps);
    await new Promise((resolve) => setTimeout(resolve, 1));
    await sendUsageOnce(report('account'), deps);
    expect(bodies.map(tags)).toEqual(['old0,old1,old2', 'account']);
    expect(stored.join()).not.toContain('account');
    expect(storage.getItem(Q)).not.toContain('account');
  });
});
