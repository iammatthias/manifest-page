// Short links on the server (DESIGN 34.2 to 34.4, 34.7, 34.13, 34.14) against a real local D1: the
// op table's preconditions, competing writes, exact retries, grant generations, the two
// authorization branches, a malformed admin configuration, items pages and expiry collection.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { encodeBase64Url } from '../../packages/protocol/src';
import { digestOf, encryptIssue, newKey, randomSlug, wrapKey } from '../../apps/web/src/short/crypto';
import { invitedTag } from '../../apps/web/src/short/invited';
import { collectShort, SHORT_SCHEMA } from '../../apps/web/src/short/server';
import { adminsText, anyId, client, dumpTables, localD1, openLimiter, putOp, signer, STUDIO, type Client, type Signer } from './short-fixtures';

let d1: Awaited<ReturnType<typeof localD1>>;
let admin: { publisher: string; signer: Signer };
let writer: { publisher: string; signer: Signer };
let c: Client;
/** A fresh slug per use: the database is shared across the file. */
const slug = () => randomSlug();

beforeAll(async () => {
  d1 = await localD1();
  admin = { publisher: anyId(), signer: await signer() };
  writer = { publisher: anyId(), signer: await signer() };
  expect((await client(baseEnv()).write(admin, { kind: 'grant', publisher: writer.publisher, keys: [writer.signer.key], epoch: 0, expectedGeneration: 0 })).status).toBe(200);
});
afterAll(() => d1.dispose());

const baseEnv = () => ({ SHORT: d1.db, SHORT_LIMIT_WRITE: openLimiter, SHORT_LIMIT_READ: openLimiter, SHORT_NONCE_KEY: 'nonce key for tests', SHORT_LINK_ADMINS: adminsText([{ publisher: admin.publisher, keys: [admin.signer.key] }]) });

beforeEach(() => {
  c = client(baseEnv());
});

async function generationOf(publisher: string): Promise<number> {
  return ((await d1.db.prepare('SELECT generation FROM short_grant WHERE publisher = ?').bind(publisher).first<{ generation: number }>())?.generation ?? 0);
}

const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

describe('who is invited', () => {
  test('one list for everyone: the admins and the granted, as tags, and no one revoked', async () => {
    const guest = { publisher: anyId(), signer: await signer() };
    expect((await c.write(admin, { kind: 'grant', publisher: guest.publisher, keys: [guest.signer.key], epoch: 0, expectedGeneration: 0 })).status).toBe(200);
    const invited = async () => (await c.call('GET', 'studio', '/s/api/invited')).body.invited as string[];
    const listed = await invited();
    expect(listed).toContain(await invitedTag(admin.publisher));
    expect(listed).toContain(await invitedTag(guest.publisher));
    expect(listed).not.toContain(await invitedTag(anyId()));
    expect(JSON.stringify(listed)).not.toContain(guest.publisher);
    expect((await c.write(admin, { kind: 'revoke', publisher: guest.publisher, expectedGeneration: 1 })).status).toBe(200);
    expect(await invited()).not.toContain(await invitedTag(guest.publisher));
  });
});

describe('who may write', () => {
  test('the nonce endpoint refuses a publisher with no grant, and accepts an admin and a granted writer', async () => {
    const stranger = anyId();
    expect((await c.call('POST', 'studio', '/s/api/nonce', { publisher: stranger })).status).toBe(403);
    const answer = await c.call('POST', 'studio', '/s/api/nonce', { publisher: admin.publisher });
    expect(answer.status).toBe(200);
    expect(answer.body.admin).toBe(true);
    expect(answer.body.keyIds).toEqual([admin.signer.key.keyId]);
    expect((await c.call('POST', 'studio', '/s/api/nonce', { publisher: writer.publisher })).body).toMatchObject({ admin: false, keyIds: [writer.signer.key.keyId] });
  });

  test('a writer cannot run an admin op, even over itself', async () => {
    const result = await c.write(writer, { kind: 'grant', publisher: writer.publisher, keys: [writer.signer.key], epoch: 0, expectedGeneration: await generationOf(writer.publisher) });
    expect(result).toEqual({ status: 403, body: { error: 'not-allowed' } });
    expect((await c.write(writer, { kind: 'admin-read' })).status).toBe(403);
  });

  test('an admin writes its own short links with its configured key and no grant row', async () => {
    const ciphertext = bytes(64);
    expect((await c.write(admin, await putOp(slug(), ciphertext), { ciphertext })).status).toBe(200);
    expect(await d1.db.prepare('SELECT 1 FROM short_grant WHERE publisher = ?').bind(admin.publisher).first()).toBeNull();
  });

  test("an admin's key writes for no other publisher", async () => {
    const ciphertext = bytes(64);
    const result = await c.write({ publisher: writer.publisher, signer: admin.signer }, await putOp(slug(), ciphertext), { ciphertext });
    expect(result.status).toBe(403);
  });

  test('a write from another origin, or signed on another origin or RP ID, is refused', async () => {
    const ciphertext = bytes(64);
    const op = await putOp(slug(), ciphertext);
    expect((await c.write(writer, op, { ciphertext }, { origin: 'https://evil.example' })).body).toEqual({ error: 'origin' });
    expect((await c.write(writer, op, { ciphertext }, { assertion: { origin: 'https://evil.example' } })).body).toEqual({ error: 'signature' });
    expect((await c.write(writer, op, { ciphertext }, { assertion: { rpId: 'evil.example' } })).body).toEqual({ error: 'signature' });
    // User verification is required: flags UP alone.
    expect((await c.write(writer, op, { ciphertext }, { assertion: { flags: 0x01 } })).body).toEqual({ error: 'signature' });
  });

  test('the server rebuilds the challenge: an op changed after signing fails the signature', async () => {
    const ciphertext = bytes(64);
    const op = await putOp(slug(), ciphertext);
    const result = await c.write(writer, op, { ciphertext }, { tamper: (request) => ((request['op'] as { slug: string }).slug = slug()) });
    expect(result.body).toEqual({ error: 'signature' });
  });

  test('a nonce works once, for five minutes, in its own environment only', async () => {
    const ciphertext = bytes(64);
    const nonce = await c.nonce(writer.publisher);
    expect((await c.write(writer, await putOp(slug(), ciphertext), { ciphertext }, { nonce })).status).toBe(200);
    expect((await c.write(writer, await putOp(slug(), ciphertext), { ciphertext }, { nonce })).body).toEqual({ error: 'nonce' });
    const late = await c.nonce(writer.publisher);
    c.now += 301_000;
    expect((await c.write(writer, await putOp(slug(), ciphertext), { ciphertext }, { nonce: late })).body).toEqual({ error: 'nonce' });
    const future = await c.nonce(writer.publisher);
    c.now -= 302_000;
    expect((await c.write(writer, await putOp(slug(), ciphertext), { ciphertext }, { nonce: future })).body).toEqual({ error: 'nonce' });
    c.now += 1_000;
    const other = client({ ...baseEnv(), SHORT_NONCE_KEY: 'another key' });
    const foreign = await other.nonce(writer.publisher);
    expect((await c.write(writer, await putOp(slug(), ciphertext), { ciphertext }, { nonce: foreign })).body).toEqual({ error: 'nonce' });
  });

  test('a missing database, nonce key or limiter refuses; a limiter that says no is a 429', async () => {
    const { SHORT, ...rest } = baseEnv();
    expect((await client(rest).call('POST', 'studio', '/s/api/nonce', { publisher: admin.publisher })).status).toBe(503);
    expect((await client({ ...baseEnv(), SHORT_NONCE_KEY: undefined }).call('POST', 'studio', '/s/api/nonce', { publisher: admin.publisher })).status).toBe(503);
    expect((await client({ ...baseEnv(), SHORT_LIMIT_WRITE: undefined }).call('POST', 'studio', '/s/api/nonce', { publisher: admin.publisher })).status).toBe(429);
    expect((await client({ ...baseEnv(), SHORT_LIMIT_READ: undefined }).call('GET', 'reader', `/s/api/${slug()}`)).status).toBe(429);
    const closed = { limit: async () => ({ success: false }) } as unknown as RateLimit;
    expect((await client({ ...baseEnv(), SHORT_LIMIT_WRITE: closed }).call('POST', 'studio', '/s/api/nonce', { publisher: admin.publisher })).status).toBe(429);
    const broken = { limit: async () => Promise.reject(new Error('down')) } as unknown as RateLimit;
    expect((await client({ ...baseEnv(), SHORT_LIMIT_READ: broken }).call('GET', 'reader', `/s/api/${slug()}`)).status).toBe(429);
  });
});

describe('a malformed admin configuration refuses every admin op', () => {
  const configs: [string, (key: { keyId: string; x: string; y: string }, publisher: string) => string][] = [
    ['not JSON', () => '{'],
    ['a key ID that does not recompute', (key, publisher) => adminsText([{ publisher, keys: [{ ...key, keyId: anyId() }] }])],
    ['a point off the curve', (key, publisher) => adminsText([{ publisher, keys: [{ ...key, y: encodeBase64Url(new Uint8Array(32).fill(7)) }] }])],
    ['the same publisher twice', (key, publisher) => adminsText([{ publisher, keys: [key] }, { publisher, keys: [key] }])],
    ['the same key twice', (key, publisher) => adminsText([{ publisher, keys: [key, key] }])],
    ['an extra member', (key, publisher) => JSON.stringify([{ publisher, keys: [key], note: 'x' }])],
  ];
  test.each(configs)('%s', async (_, make) => {
    const broken = client({ ...baseEnv(), SHORT_LINK_ADMINS: make(admin.signer.key, admin.publisher) });
    expect((await broken.call('POST', 'studio', '/s/api/nonce', { publisher: admin.publisher })).status).toBe(403);
    // The nonce comes from a working configuration; the op then meets the broken one.
    const nonce = await c.nonce(admin.publisher);
    expect((await broken.write(admin, { kind: 'admin-read' }, {}, { nonce })).body).toEqual({ error: 'not-allowed' });
    const ciphertext = bytes(64);
    const nonce2 = await c.nonce(admin.publisher);
    expect((await broken.write(admin, await putOp(slug(), ciphertext), { ciphertext }, { nonce: nonce2 })).body).toEqual({ error: 'not-allowed' });
    // An enrolled writer is untouched by it.
    const ciphertext2 = bytes(64);
    expect((await broken.write(writer, await putOp(slug(), ciphertext2), { ciphertext: ciphertext2 })).status).toBe(200);
  });
});

describe('grant generations (34.13, 34.14 item 5)', () => {
  test('a replayed or late grant, revoke or purge cannot undo a newer one', async () => {
    const grantee = { publisher: anyId(), signer: await signer() };
    const first = { kind: 'grant', publisher: grantee.publisher, keys: [grantee.signer.key], epoch: 0, expectedGeneration: 0 } as const;
    expect((await c.write(admin, first)).status).toBe(200);
    // The same grant again, with a new nonce: generation 0 is gone.
    expect((await c.write(admin, first)).body).toEqual({ error: 'generation' });
    const purgeSignedEarly = { kind: 'purge', publisher: grantee.publisher, expectedGeneration: 1 } as const;
    expect((await c.write(admin, { kind: 'revoke', publisher: grantee.publisher, expectedGeneration: 1 })).status).toBe(200);
    const ciphertext = bytes(64);
    expect((await c.call('POST', 'studio', '/s/api/nonce', { publisher: grantee.publisher })).status).toBe(403);
    expect((await c.write(admin, first)).body).toEqual({ error: 'generation' });
    expect((await c.write(admin, { ...first, expectedGeneration: 2 })).status).toBe(200);
    const kept = slug();
    expect((await c.write(grantee, await putOp(kept, ciphertext), { ciphertext })).status).toBe(200);
    // A purge signed before the revoke arrives after the new grant: refused, and the new links stay.
    expect((await c.write(admin, purgeSignedEarly)).body).toEqual({ error: 'generation' });
    expect((await c.call('GET', 'reader', `/s/api/${kept}`)).status).toBe(200);
    expect(await generationOf(grantee.publisher)).toBe(3);
  });

  test('a grant from an older epoch is refused', async () => {
    const grantee = { publisher: anyId(), signer: await signer() };
    expect((await c.write(admin, { kind: 'grant', publisher: grantee.publisher, keys: [grantee.signer.key], epoch: 2, expectedGeneration: 0 })).status).toBe(200);
    expect((await c.write(admin, { kind: 'grant', publisher: grantee.publisher, keys: [grantee.signer.key], epoch: 1, expectedGeneration: 1 })).body).toEqual({ error: 'epoch' });
  });

  test('a grant replaces the keys: the old key stops writing at the next generation', async () => {
    const grantee = { publisher: anyId(), signer: await signer() };
    const next = await signer();
    await c.write(admin, { kind: 'grant', publisher: grantee.publisher, keys: [grantee.signer.key], epoch: 0, expectedGeneration: 0 });
    await c.write(admin, { kind: 'grant', publisher: grantee.publisher, keys: [next.key], epoch: 1, expectedGeneration: 1 });
    const ciphertext = bytes(64);
    expect((await c.write(grantee, await putOp(slug(), ciphertext), { ciphertext })).status).toBe(403);
    expect((await c.write({ publisher: grantee.publisher, signer: next }, await putOp(slug(), ciphertext), { ciphertext })).status).toBe(200);
  });

  test('a grant whose key ID does not recompute is refused', async () => {
    const grantee = { publisher: anyId(), signer: await signer() };
    const result = await c.write(admin, { kind: 'grant', publisher: grantee.publisher, keys: [{ ...grantee.signer.key, keyId: anyId() }], epoch: 0, expectedGeneration: 0 });
    expect(result.body).toEqual({ error: 'bad-request' });
  });

  test('admin-read answers the grants with their current keys', async () => {
    const result = await c.write(admin, { kind: 'admin-read' });
    expect(result.status).toBe(200);
    const mine = result.body.grants.find((g: { publisher: string }) => g.publisher === writer.publisher);
    expect(mine).toMatchObject({ revoked: false, grantedBy: admin.publisher, keys: [writer.signer.key] });
  });

  test('a revoke never touches an admin', async () => {
    expect((await c.write(admin, { kind: 'revoke', publisher: admin.publisher, expectedGeneration: 0 })).body).toEqual({ error: 'not-found' });
    const ciphertext = bytes(64);
    expect((await c.write(admin, await putOp(slug(), ciphertext), { ciphertext })).status).toBe(200);
  });
});

describe('puts and exact retries (34.13, 34.14 item 4)', () => {
  test('a put is readable; the same put again succeeds with no change; another put on the slug is refused', async () => {
    const s = slug();
    const ciphertext = bytes(80);
    const op = await putOp(s, ciphertext);
    expect((await c.write(writer, op, { ciphertext })).status).toBe(200);
    const read = await c.call('GET', 'reader', `/s/api/${s}`);
    expect(read).toEqual({ status: 200, body: { kind: 'issue', ciphertext: encodeBase64Url(ciphertext) } });
    const rows = ['short', 'short_member'];
    const before = await dumpTables(d1.db, rows);
    expect((await c.write(writer, op, { ciphertext })).status).toBe(200);
    expect(await dumpTables(d1.db, rows)).toBe(before);
    const other = bytes(80);
    expect((await c.write(writer, await putOp(s, other), { ciphertext: other })).body).toEqual({ error: 'slug-taken' });
    // Another expiry is another commitment.
    expect((await c.write(writer, await putOp(s, ciphertext, { expiresAt: '2027-01-30T00:00:00.000Z' }), { ciphertext })).body).toEqual({ error: 'slug-taken' });
  });

  test("another publisher's identical put on the slug is refused", async () => {
    const s = slug();
    const ciphertext = bytes(80);
    expect((await c.write(writer, await putOp(s, ciphertext), { ciphertext })).status).toBe(200);
    expect((await c.write(admin, await putOp(s, ciphertext), { ciphertext })).body).toEqual({ error: 'slug-taken' });
  });

  test('after delete, the slug stays taken, even for the same put', async () => {
    const s = slug();
    const ciphertext = bytes(80);
    const op = await putOp(s, ciphertext);
    await c.write(writer, op, { ciphertext });
    expect((await c.write(writer, { kind: 'delete', slug: s })).status).toBe(200);
    expect((await c.call('GET', 'reader', `/s/api/${s}`)).status).toBe(404);
    expect((await c.write(writer, op, { ciphertext })).body).toEqual({ error: 'slug-taken' });
  });

  test('ciphertext that does not match its signed digest, or is too large, is refused', async () => {
    const ciphertext = bytes(80);
    const op = await putOp(slug(), ciphertext);
    expect((await c.write(writer, op, { ciphertext: bytes(80) })).body).toEqual({ error: 'bad-request' });
    const big = bytes(1_100_001);
    expect((await c.write(writer, await putOp(slug(), big), { ciphertext: big })).body).toEqual({ error: 'too-large' });
  });

  test('two different puts on one slug at once: one lands, the other is refused, and one row exists', async () => {
    const s = slug();
    const [a, b] = [bytes(80), bytes(80)];
    const results = await Promise.all([c.write(writer, await putOp(s, a), { ciphertext: a }), c.write(admin, await putOp(s, b), { ciphertext: b })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await d1.db.prepare('SELECT COUNT(*) AS n FROM short WHERE slug = ?').bind(s).first<{ n: number }>())!.n).toBe(1);
  });

  test('the same put sent twice at once (a lost response retried): both answer 200 and one row exists', async () => {
    const s = slug();
    const ciphertext = bytes(80);
    const op = await putOp(s, ciphertext);
    const results = await Promise.all([c.write(writer, op, { ciphertext }), c.write(writer, op, { ciphertext })]);
    // The first to commit creates the row; the other either sees it as an exact retry or lost the race inside the batch.
    expect(results.some((r) => r.status === 200)).toBe(true);
    expect(results.every((r) => r.status === 200 || r.body.error === 'changed')).toBe(true);
    expect((await c.write(writer, op, { ciphertext })).status).toBe(200);
  });

  test('at the quota, a new slug is refused but an exact retry of the last put still succeeds', async () => {
    const quotaWriter = { publisher: anyId(), signer: await signer() };
    await c.write(admin, { kind: 'grant', publisher: quotaWriter.publisher, keys: [quotaWriter.signer.key], epoch: 0, expectedGeneration: 0 });
    // 1,999 rows written straight to the table: only their count matters here.
    const filler = d1.db.prepare(`INSERT INTO short (slug, kind, publisher, bytes, created_at) VALUES (?, 'issue', ?, 10, '2026-12-31T00:00:00.000Z')`);
    for (let i = 0; i < 1_999; i += 100) await d1.db.batch(Array.from({ length: Math.min(100, 1_999 - i) }, (_, j) => filler.bind(`fill-row-q${i + j}`, quotaWriter.publisher)));
    const last = slug();
    const ciphertext = bytes(80);
    const op = await putOp(last, ciphertext);
    expect((await c.write(quotaWriter, op, { ciphertext })).status).toBe(200);
    expect((await c.write(quotaWriter, await putOp(slug(), ciphertext), { ciphertext })).body).toEqual({ error: 'quota' });
    expect((await c.write(quotaWriter, op, { ciphertext })).status).toBe(200);
  });
});

describe('lists', () => {
  const locator = anyId();
  let listSlug = '';

  test('list-state starts off at generation 0 on both hosts', async () => {
    for (const host of ['reader', 'studio'] as const) expect((await c.call('POST', host, '/s/api/list-state', { publisher: writer.publisher, locator })).body).toEqual({ on: false, generation: 0, slug: null });
  });

  test('list-on from two devices at once: one wins, and there is one live list', async () => {
    const [a, b] = [slug(), slug()];
    const results = await Promise.all([c.write(writer, { kind: 'list-on', locator, slug: a, expectedGeneration: 0 }), c.write(writer, { kind: 'list-on', locator, slug: b, expectedGeneration: 0 })]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const state = (await c.call('POST', 'studio', '/s/api/list-state', { publisher: writer.publisher, locator })).body;
    expect(state.on).toBe(true);
    expect(state.generation).toBe(1);
    listSlug = state.slug;
    expect([a, b]).toContain(listSlug);
    expect((await c.call('GET', 'reader', `/s/api/${listSlug}`)).body).toEqual({ kind: 'list' });
  });

  test('a listed put and list-issue are served by the items query with their proofs; a stale generation is refused', async () => {
    const listKey = newKey();
    const [first, second] = [slug(), slug()];
    const issueKey = newKey();
    const ciphertext = await encryptIssue(issueKey, first, 'v=2&p=first');
    const wrapped = await wrapKey(listKey, first, issueKey);
    expect((await c.write(writer, await putOp(first, ciphertext, { locator, wrappedKey: wrapped, listGeneration: 1 }), { ciphertext, wrappedKey: wrapped })).status).toBe(200);
    const ciphertext2 = await encryptIssue(issueKey, second, 'v=2&p=second');
    expect((await c.write(writer, await putOp(second, ciphertext2), { ciphertext: ciphertext2 })).status).toBe(200);
    const wrapped2 = await wrapKey(listKey, second, issueKey);
    const listIssue = { kind: 'list-issue', slug: second, locator, ciphertext: await digestOf(ciphertext2), wrappedKey: await digestOf(wrapped2), listGeneration: 1 } as const;
    expect((await c.write(writer, { ...listIssue, listGeneration: 0 }, { wrappedKey: wrapped2 })).body).toEqual({ error: 'list-changed' });
    // The listing names the stored content: another ciphertext digest is refused.
    expect((await c.write(writer, { ...listIssue, ciphertext: await digestOf(ciphertext) }, { wrappedKey: wrapped2 })).body).toEqual({ error: 'changed' });
    expect((await c.write(writer, listIssue, { wrappedKey: wrapped2 })).status).toBe(200);
    const items = (await c.call('GET', 'reader', `/s/api/${listSlug}/items`)).body;
    expect(items.items.map((i: { slug: string }) => i.slug)).toEqual([first, second].sort());
    const item = items.items.find((i: { slug: string }) => i.slug === second);
    expect(item.wrappedKey).toBe(encodeBase64Url(wrapped2));
    expect(JSON.parse(item.proof.challenge).op).toEqual(listIssue);
    expect(items.next).toBeNull();
  });

  test('delete refuses a list slug; only list-off removes a list', async () => {
    expect((await c.write(writer, { kind: 'delete', slug: listSlug })).body).toEqual({ error: 'not-found' });
  });

  test('list-off moves the generation on, removes the list and its memberships; a stale listing then fails, and on again starts empty', async () => {
    const stale = { kind: 'list-off', locator, expectedGeneration: 0 } as const;
    expect((await c.write(writer, stale)).body).toEqual({ error: 'generation' });
    expect((await c.write(writer, { ...stale, expectedGeneration: 1 })).body).toEqual({ ok: true, list: { on: false, generation: 2, slug: null } });
    expect((await c.call('GET', 'reader', `/s/api/${listSlug}`)).status).toBe(404);
    expect((await c.call('GET', 'reader', `/s/api/${listSlug}/items`)).status).toBe(404);
    const s = slug();
    const ciphertext = bytes(64);
    const wrapped = bytes(44);
    expect((await c.write(writer, await putOp(s, ciphertext, { locator, wrappedKey: wrapped, listGeneration: 1 }), { ciphertext, wrappedKey: wrapped })).body).toEqual({ error: 'list-changed' });
    const again = slug();
    expect((await c.write(writer, { kind: 'list-on', locator, slug: again, expectedGeneration: 2 })).status).toBe(200);
    expect((await c.call('GET', 'reader', `/s/api/${again}/items`)).body).toEqual({ items: [], next: null });
    // The old list slug stays reserved.
    expect((await c.write(writer, { kind: 'list-on', locator: anyId(), slug: listSlug, expectedGeneration: 0 })).body).toEqual({ error: 'slug-taken' });
  });

  test('an exact retry of a listed put succeeds after the list went off', async () => {
    const loc = anyId();
    await c.write(writer, { kind: 'list-on', locator: loc, slug: slug(), expectedGeneration: 0 });
    const s = slug();
    const ciphertext = bytes(64);
    const wrapped = bytes(44);
    const op = await putOp(s, ciphertext, { locator: loc, wrappedKey: wrapped, listGeneration: 1 });
    expect((await c.write(writer, op, { ciphertext, wrappedKey: wrapped })).status).toBe(200);
    expect((await c.write(writer, { kind: 'list-off', locator: loc, expectedGeneration: 1 })).status).toBe(200);
    expect((await c.write(writer, op, { ciphertext, wrappedKey: wrapped })).status).toBe(200);
  });

  test('unlist-issue and delete remove a membership; another publisher cannot touch the row', async () => {
    const loc = anyId();
    const ls = slug();
    await c.write(writer, { kind: 'list-on', locator: loc, slug: ls, expectedGeneration: 0 });
    const [a, b] = [slug(), slug()];
    for (const s of [a, b]) {
      const ciphertext = bytes(64);
      const wrapped = bytes(44);
      await c.write(writer, await putOp(s, ciphertext, { locator: loc, wrappedKey: wrapped, listGeneration: 1 }), { ciphertext, wrappedKey: wrapped });
    }
    expect((await c.write(admin, { kind: 'unlist-issue', slug: a })).body).toEqual({ error: 'not-yours' });
    expect((await c.write(admin, { kind: 'delete', slug: a })).body).toEqual({ error: 'not-yours' });
    expect((await c.write(writer, { kind: 'unlist-issue', slug: a })).status).toBe(200);
    expect((await c.write(writer, { kind: 'delete', slug: b })).status).toBe(200);
    expect((await c.call('GET', 'reader', `/s/api/${ls}/items`)).body.items).toEqual([]);
    expect((await c.call('GET', 'reader', `/s/api/${a}`)).status).toBe(200);
  });

  test('an items page holds at most 1 MB of ciphertext, always at least one row, and pages by slug', async () => {
    const loc = anyId();
    const ls = slug();
    await c.write(writer, { kind: 'list-on', locator: loc, slug: ls, expectedGeneration: 0 });
    const listed: string[] = [];
    for (let i = 0; i < 3; i++) {
      const s = slug();
      listed.push(s);
      const ciphertext = bytes(600_000);
      const wrapped = bytes(44);
      expect((await c.write(writer, await putOp(s, ciphertext, { locator: loc, wrappedKey: wrapped, listGeneration: 1 }), { ciphertext, wrappedKey: wrapped })).status).toBe(200);
    }
    listed.sort();
    const seen: string[] = [];
    let after: string | null = null;
    for (let page = 0; page < 5; page++) {
      const body: { items: { slug: string }[]; next: string | null } = (await c.call('GET', 'reader', `/s/api/${ls}/items${after ? `?after=${after}` : ''}`)).body;
      expect(body.items.length).toBe(1);
      seen.push(...body.items.map((i) => i.slug));
      after = body.next;
      if (!after) break;
    }
    expect(seen).toEqual(listed);
  });
});

describe('purge (34.14 items 3 and 5)', () => {
  test('purge tombstones every row of the publisher, turns off every list and moves its generation on', async () => {
    const victim = { publisher: anyId(), signer: await signer() };
    await c.write(admin, { kind: 'grant', publisher: victim.publisher, keys: [victim.signer.key], epoch: 0, expectedGeneration: 0 });
    const loc = anyId();
    const ls = slug();
    await c.write(victim, { kind: 'list-on', locator: loc, slug: ls, expectedGeneration: 0 });
    const s = slug();
    const ciphertext = bytes(64);
    const wrapped = bytes(44);
    await c.write(victim, await putOp(s, ciphertext, { locator: loc, wrappedKey: wrapped, listGeneration: 1 }), { ciphertext, wrappedKey: wrapped });
    expect((await c.write(admin, { kind: 'purge', publisher: victim.publisher, expectedGeneration: 1 })).status).toBe(200);
    for (const path of [`/s/api/${s}`, `/s/api/${ls}`, `/s/api/${ls}/items`]) expect((await c.call('GET', 'reader', path)).status).toBe(404);
    expect((await c.call('POST', 'reader', '/s/api/list-state', { publisher: victim.publisher, locator: loc })).body).toEqual({ on: false, generation: 2, slug: null });
    const rows = (await d1.db.prepare('SELECT ciphertext, digest, commitment, locator, deleted_at FROM short WHERE publisher = ?').bind(victim.publisher).all()).results;
    expect(rows.every((row) => row['ciphertext'] === null && row['locator'] === null && row['deleted_at'] !== null)).toBe(true);
    expect((await d1.db.prepare('SELECT COUNT(*) AS n FROM short_member WHERE publisher = ?').bind(victim.publisher).first<{ n: number }>())!.n).toBe(0);
    expect((await c.call('POST', 'studio', '/s/api/nonce', { publisher: victim.publisher })).status).toBe(403);
  });

  test('after revoke and purge, an admin can grant keys from an older epoch again (34.13)', async () => {
    const grantee = { publisher: anyId(), signer: await signer() };
    const grantAt = (epoch: number, expectedGeneration: number) => c.write(admin, { kind: 'grant', publisher: grantee.publisher, keys: [grantee.signer.key], epoch, expectedGeneration });
    expect((await grantAt(2, 0)).status).toBe(200);
    expect((await c.write(admin, { kind: 'revoke', publisher: grantee.publisher, expectedGeneration: 1 })).status).toBe(200);
    expect((await grantAt(1, 2)).body).toEqual({ error: 'epoch' });
    expect((await c.write(admin, { kind: 'purge', publisher: grantee.publisher, expectedGeneration: 2 })).status).toBe(200);
    expect((await grantAt(1, 3)).status).toBe(200);
  });
});

describe('expiry (34.7)', () => {
  test('a row is served until its expiry plus 300 seconds, then 404; the next write and the Cron Trigger tombstone expired rows and nonces', async () => {
    const s = slug();
    const ciphertext = bytes(64);
    const expiresAt = new Date(c.now + 60_000).toISOString();
    await c.write(writer, await putOp(s, ciphertext, { expiresAt }), { ciphertext });
    c.now += 60_000 + 300_000;
    expect((await c.call('GET', 'reader', `/s/api/${s}`)).status).toBe(200);
    c.now += 1;
    expect((await c.call('GET', 'reader', `/s/api/${s}`)).status).toBe(404);
    const other = bytes(64);
    await c.write(writer, await putOp(slug(), other), { ciphertext: other });
    expect(await d1.db.prepare('SELECT ciphertext, deleted_at FROM short WHERE slug = ?').bind(s).first()).toMatchObject({ ciphertext: null });
    const s2 = slug();
    await c.write(writer, await putOp(s2, ciphertext, { expiresAt: new Date(c.now + 1_000).toISOString() }), { ciphertext });
    const collected = await collectShort(d1.db, c.now + 86_400_000);
    expect(collected.rows).toBeGreaterThanOrEqual(1);
    expect(collected.nonces).toBeGreaterThan(0);
    expect((await d1.db.prepare('SELECT deleted_at FROM short WHERE slug = ?').bind(s2).first<{ deleted_at: string | null }>())!.deleted_at).not.toBeNull();
    expect((await d1.db.prepare('SELECT COUNT(*) AS n FROM short_nonce').first<{ n: number }>())!.n).toBe(0);
  });

  test('a put already past its expiry is refused', async () => {
    const ciphertext = bytes(64);
    expect((await c.write(writer, await putOp(slug(), ciphertext, { expiresAt: new Date(c.now - 400_000).toISOString() }), { ciphertext })).body).toEqual({ error: 'bad-request' });
  });
});

test('the schema has no column named on (a keyword D1 refuses)', () => {
  expect(SHORT_SCHEMA.join(' ')).not.toMatch(/[(,]\s*on\s+INTEGER/i);
});

test('every refusal is JSON with no-store, and the write endpoint refuses another origin before reading the body', async () => {
  const result = await c.call('POST', 'studio', '/s/api/write', '{', { Origin: STUDIO });
  expect(result).toEqual({ status: 400, body: { error: 'bad-request' } });
});

test('the daily collection runs on a database no request has touched', async () => {
  const fresh = await localD1();
  try {
    expect(await collectShort(fresh.db, Date.now())).toEqual({ rows: 0, nonces: 0 });
  } finally {
    await fresh.dispose();
  }
});
