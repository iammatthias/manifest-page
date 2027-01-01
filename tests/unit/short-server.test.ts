// Short links on the server (DESIGN 34.2 to 34.4, 34.7, 34.13, 34.14) against a real local D1: the
// op table's preconditions, competing writes, exact retries, grant generations, the two
// authorization branches, a malformed admin configuration, items pages and expiry collection.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { encodeBase64Url } from '../../packages/protocol/src';
import { digestOf, encryptIssue, newKey, randomSlug, wrapKey } from '../../apps/web/src/short/crypto';
import { invitedTag } from '../../apps/web/src/short/invited';
import { collectShort, issueNonce, SHORT_SCHEMA } from '../../apps/web/src/short/server';
import { challengeJson, type Op } from '../../apps/web/src/short/shape';
import { adminsText, anyId, client, dumpTables, ENVIRONMENT, interleaved, localD1, openLimiter, putOp, signer, STUDIO, type Client, type Signer } from './short-fixtures';

const NONCE_SECRET = 'nonce key for tests';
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

const baseEnv = () => ({ SHORT: d1.db, SHORT_LIMIT_WRITE: openLimiter, SHORT_LIMIT_READ: openLimiter, SHORT_NONCE_KEY: NONCE_SECRET, SHORT_LINK_ADMINS: adminsText([{ publisher: admin.publisher, keys: [admin.signer.key] }]) });

beforeEach(() => {
  c = client(baseEnv());
});

async function generationOf(publisher: string): Promise<number> {
  return ((await d1.db.prepare('SELECT generation FROM short_grant WHERE publisher = ?').bind(publisher).first<{ generation: number }>())?.generation ?? 0);
}

/** The whole stored row of a slug. */
const rowAt = (s: string) => d1.db.prepare('SELECT * FROM short WHERE slug = ?').bind(s).first<Record<string, unknown>>();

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
    // The same secret on both sides: each of these differs from a good nonce in one thing.
    for (const foreign of [await issueNonce(NONCE_SECRET, 'staging', c.now), await issueNonce('another key', ENVIRONMENT, c.now)])
      expect((await c.write(writer, await putOp(slug(), ciphertext), { ciphertext }, { nonce: foreign })).body).toEqual({ error: 'nonce' });
    expect((await c.write(writer, await putOp(slug(), ciphertext), { ciphertext }, { nonce: await issueNonce(NONCE_SECRET, ENVIRONMENT, c.now) })).status).toBe(200);
  });

  test('a nonce that expires while the body arrives is refused, and a spent one is remembered an hour past its expiry', async () => {
    const ciphertext = bytes(64);
    const s = slug();
    const op = await putOp(s, ciphertext);
    const nonce = await c.nonce(writer.publisher);
    const body = JSON.stringify({
      publisher: writer.publisher,
      keyId: writer.signer.key.keyId,
      nonce,
      op,
      ciphertext: encodeBase64Url(ciphertext),
      assertion: await writer.signer.assert(challengeJson({ purpose: 'short-write', v: 1, environment: ENVIRONMENT, publisher: writer.publisher, keyId: writer.signer.key.keyId, nonce, op })),
    });
    const slow = (ms: number) =>
      new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            c.now += ms;
            controller.enqueue(new TextEncoder().encode(body));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );
    const post = async (ms: number) => (await (await c.handle('studio', new Request(`${STUDIO}/s/api/write`, { method: 'POST', body: slow(ms), headers: { Origin: STUDIO } }))).json()) as unknown;
    const issued = c.now;
    expect(await post(301_000)).toEqual({ error: 'nonce' });
    c.now = issued;
    expect(await post(299_000)).toEqual({ ok: true });
    const spent = () => d1.db.prepare('SELECT COUNT(*) AS n FROM short_nonce WHERE nonce = ?').bind(nonce.split('.')[0]).first<{ n: number }>();
    const expiry = issued + 300_000;
    await collectShort(d1.db, expiry + 3_600_000);
    expect((await spent())!.n).toBe(1);
    await collectShort(d1.db, expiry + 3_600_001);
    expect((await spent())!.n).toBe(0);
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
    ['the same key under two publishers', (key, publisher) => adminsText([{ publisher, keys: [key] }, { publisher: anyId(), keys: [key] }])],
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
    const loc = anyId();
    await c.write(writer, { kind: 'list-on', locator: loc, slug: slug(), expectedGeneration: 0 });
    const s2 = slug();
    const wrappedKey = bytes(44);
    const listed = await putOp(s2, ciphertext, { locator: loc, wrappedKey, listGeneration: 1 });
    const twice = (one: Op, sent: { ciphertext: Uint8Array; wrappedKey?: Uint8Array }) => Promise.all([c.write(writer, one, sent), c.write(writer, one, sent)]);
    expect((await twice(op, { ciphertext })).map((r) => r.status)).toEqual([200, 200]);
    expect((await twice(listed, { ciphertext, wrappedKey })).map((r) => r.status)).toEqual([200, 200]);
    const count = async (table: string, of: string) => (await d1.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE slug = ?`).bind(of).first<{ n: number }>())!.n;
    expect([await count('short', s), await count('short_member', s), await count('short', s2), await count('short_member', s2)]).toEqual([1, 0, 1, 1]);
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

  test('an expired row no write has collected yet does not count against the quota, in rows or bytes', async () => {
    const quotaWriter = { publisher: anyId(), signer: await signer() };
    await c.write(admin, { kind: 'grant', publisher: quotaWriter.publisher, keys: [quotaWriter.signer.key], epoch: 0, expectedGeneration: 0 });
    const insert = d1.db.prepare(`INSERT INTO short (slug, kind, publisher, bytes, expires_at, created_at) VALUES (?, 'issue', ?, ?, ?, '2026-12-31T00:00:00.000Z')`);
    for (let i = 0; i < 1_999; i += 100) await d1.db.batch(Array.from({ length: Math.min(100, 1_999 - i) }, (_, j) => insert.bind(`fill-row-e${i + j}`, quotaWriter.publisher, 10, null)));
    await insert.bind('fill-row-expired', quotaWriter.publisher, 200_000_000, new Date(c.now - 301_000).toISOString()).run();
    const ciphertext = bytes(80);
    expect((await c.write(quotaWriter, await putOp(slug(), ciphertext), { ciphertext })).status).toBe(200);
    expect((await c.write(quotaWriter, await putOp(slug(), ciphertext), { ciphertext })).body).toEqual({ error: 'quota' });
  });
});

describe('words are never used again (34.16 items 3 and 4)', () => {
  type Who = { publisher: string; signer: Signer };
  /** Ends a new address of `owner` in one way and returns its words, with the put that made it when it was an issue. */
  const endings: [string, (owner: Who) => Promise<{ s: string; put?: { op: Op; ciphertext: Uint8Array }; collected: boolean }>][] = [
    ['expired, not collected', async (owner) => ({ ...(await expiring(owner)), collected: false })],
    [
      'expired, collected',
      async (owner) => {
        const made = await expiring(owner);
        await collectShort(d1.db, c.now);
        return { ...made, collected: true };
      },
    ],
    [
      'removed',
      async (owner) => {
        const made = await issue(owner);
        expect((await c.write(owner, { kind: 'delete', slug: made.s })).status).toBe(200);
        return { ...made, collected: true };
      },
    ],
    [
      'purged',
      async (owner) => {
        const made = await issue(owner);
        expect((await c.write(admin, { kind: 'purge', publisher: owner.publisher, expectedGeneration: 1 })).status).toBe(200);
        // Granted again: what refuses the words is the row, not the missing grant.
        expect((await c.write(admin, { kind: 'grant', publisher: owner.publisher, keys: [owner.signer.key], epoch: 0, expectedGeneration: 2 })).status).toBe(200);
        return { ...made, collected: true };
      },
    ],
    [
      'a list turned off',
      async (owner) => {
        const s = slug();
        const locator = anyId();
        expect((await c.write(owner, { kind: 'list-on', locator, slug: s, expectedGeneration: 0 })).status).toBe(200);
        expect((await c.write(owner, { kind: 'list-off', locator, expectedGeneration: 1 })).status).toBe(200);
        return { s, collected: true };
      },
    ],
  ];

  async function issue(owner: Who, expiresAt: string | null = null) {
    const s = slug();
    const ciphertext = bytes(64);
    const op = await putOp(s, ciphertext, { expiresAt });
    expect((await c.write(owner, op, { ciphertext })).status).toBe(200);
    return { s, put: { op, ciphertext } };
  }
  async function expiring(owner: Who) {
    const made = await issue(owner, new Date(c.now + 60_000).toISOString());
    c.now += 361_000;
    return made;
  }
  async function granted(): Promise<Who> {
    const who = { publisher: anyId(), signer: await signer() };
    expect((await c.write(admin, { kind: 'grant', publisher: who.publisher, keys: [who.signer.key], epoch: 0, expectedGeneration: 0 })).status).toBe(200);
    return who;
  }

  test.each(endings)('%s: its own publisher and another are refused the words, for an issue and for a list, and the row stays as it was', async (_, end) => {
    const [owner, other] = [await granted(), await granted()];
    const { s, put, collected } = await end(owner);
    const before = await rowAt(s);
    expect(before!['deleted_at'] !== null).toBe(collected);
    const fresh = bytes(64);
    const taken = { status: 409, body: { error: 'slug-taken' } };
    for (const who of [owner, other]) {
      expect(await c.write(who, await putOp(s, fresh), { ciphertext: fresh })).toEqual(taken);
      expect(await c.write(who, { kind: 'list-on', locator: anyId(), slug: s, expectedGeneration: 0 })).toEqual(taken);
      if (put) expect((await c.write(who, put.op, { ciphertext: put.ciphertext })).status).toBeGreaterThanOrEqual(400);
      expect(await rowAt(s)).toEqual(before);
    }
  });

  test('words that were used and ended while a put or a list-on was on its way are refused by the batch itself', async () => {
    const owner = await granted();
    const ciphertext = bytes(64);
    const ops = [async (s: string) => ({ op: (await putOp(s, ciphertext)) as Op, sent: { ciphertext } }), async (s: string) => ({ op: { kind: 'list-on', locator: anyId(), slug: s, expectedGeneration: 0 } as Op, sent: {} })];
    for (const make of ops) {
      const s = slug();
      const use = async () => {
        expect((await c.write(owner, await putOp(s, ciphertext), { ciphertext })).status).toBe(200);
        expect((await c.write(owner, { kind: 'delete', slug: s })).status).toBe(200);
      };
      const { op, sent } = await make(s);
      const late = client({ ...baseEnv(), SHORT: interleaved(d1.db, /FROM short WHERE slug = /, use) });
      expect((await late.write(writer, op, sent)).body).toEqual({ error: 'changed' });
      expect(await rowAt(s)).toMatchObject({ publisher: owner.publisher, ciphertext: null });
    }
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
    // One issue larger than a page is a page of its own.
    const large = slug();
    listed.push(large);
    const ciphertext = bytes(1_050_000);
    const wrappedKey = bytes(44);
    expect((await c.write(writer, await putOp(large, ciphertext, { locator: loc, wrappedKey, listGeneration: 1 }), { ciphertext, wrappedKey })).status).toBe(200);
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

  test('a page ends at 1 MB and carries every row that fits', async () => {
    const loc = anyId();
    const ls = slug();
    await c.write(writer, { kind: 'list-on', locator: loc, slug: ls, expectedGeneration: 0 });
    const sizes = [400_000, 400_000, 200_000, 1];
    const slugs = sizes.map(() => slug()).sort();
    for (const [i, s] of slugs.entries()) {
      const ciphertext = bytes(Math.max(sizes[i]!, 28));
      const wrappedKey = bytes(44);
      await c.write(writer, await putOp(s, ciphertext, { locator: loc, wrappedKey, listGeneration: 1 }), { ciphertext, wrappedKey });
    }
    const page = (await c.call('GET', 'reader', `/s/api/${ls}/items`)).body;
    expect([page.items.map((i: { slug: string }) => i.slug), page.next]).toEqual([slugs.slice(0, 3), slugs[2]]);
    const last = (await c.call('GET', 'reader', `/s/api/${ls}/items?after=${slugs[2]}`)).body;
    expect([last.items.map((i: { slug: string }) => i.slug), last.next]).toEqual([slugs.slice(3), null]);
  });

  test('an issue moved to another list while a page is read is not answered with the other listing', async () => {
    const [here, there] = [anyId(), anyId()];
    const ls = slug();
    await c.write(writer, { kind: 'list-on', locator: here, slug: ls, expectedGeneration: 0 });
    await c.write(writer, { kind: 'list-on', locator: there, slug: slug(), expectedGeneration: 0 });
    const s = slug();
    const ciphertext = bytes(64);
    const wrappedKey = bytes(44);
    await c.write(writer, await putOp(s, ciphertext, { locator: here, wrappedKey, listGeneration: 1 }), { ciphertext, wrappedKey });
    let moved = 0;
    const move = async () => {
      const other = bytes(44);
      moved = (await c.write(writer, { kind: 'list-issue', slug: s, locator: there, ciphertext: await digestOf(ciphertext), wrappedKey: await digestOf(other), listGeneration: 1 }, { wrappedKey: other })).status;
    };
    const reading = client({ ...baseEnv(), SHORT: interleaved(d1.db, /SELECT[^]*FROM short_member m/, move) });
    const { items } = (await reading.call('GET', 'reader', `/s/api/${ls}/items`)).body as { items: { wrappedKey: string; proof: { challenge: string } }[] };
    expect(moved).toBe(200);
    expect(items.map((item) => [item.wrappedKey, JSON.parse(item.proof.challenge).op.locator])).toEqual([[encodeBase64Url(wrappedKey), here]]);
    expect((await c.call('GET', 'reader', `/s/api/${ls}/items`)).body.items).toEqual([]);
  });

  test('a listing whose whole proof is over 4,096 bytes is refused and not stored; the same assertion may make an unlisted link', async () => {
    const loc = anyId();
    await c.write(writer, { kind: 'list-on', locator: loc, slug: slug(), expectedGeneration: 0 });
    const ciphertext = bytes(64);
    const wrappedKey = bytes(44);
    const s = slug();
    const assertion = { pad: 2_500 };
    expect((await c.write(writer, await putOp(s, ciphertext, { locator: loc, wrappedKey, listGeneration: 1 }), { ciphertext, wrappedKey }, { assertion })).body).toEqual({ error: 'too-large' });
    expect((await c.write(writer, await putOp(s, ciphertext), { ciphertext }, { assertion })).status).toBe(200);
    expect((await c.write(writer, { kind: 'list-issue', slug: s, locator: loc, ciphertext: await digestOf(ciphertext), wrappedKey: await digestOf(wrappedKey), listGeneration: 1 }, { wrappedKey }, { assertion })).body).toEqual({ error: 'too-large' });
    expect(await d1.db.prepare('SELECT 1 FROM short_member WHERE slug = ?').bind(s).first()).toBeNull();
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

describe('expiry (34.7, 34.16)', () => {
  test('a row is served until its expiry plus 300 seconds, then 410 with the day it expired, collected or not; the next write and the Cron Trigger tombstone expired rows and nonces', async () => {
    const s = slug();
    const ciphertext = bytes(64);
    const expiresAt = new Date(c.now + 60_000).toISOString();
    await c.write(writer, await putOp(s, ciphertext, { expiresAt }), { ciphertext });
    c.now += 60_000 + 300_000;
    expect((await c.call('GET', 'reader', `/s/api/${s}`)).status).toBe(200);
    c.now += 1;
    const gone = { status: 410, body: { error: 'expired', expiresAt } };
    expect(await rowAt(s)).toMatchObject({ deleted_at: null });
    expect(await c.call('GET', 'reader', `/s/api/${s}`)).toEqual(gone);
    const other = bytes(64);
    await c.write(writer, await putOp(slug(), other), { ciphertext: other });
    expect(await rowAt(s)).toMatchObject({ kind: 'issue', publisher: writer.publisher, locator: null, ciphertext: null, digest: null, bytes: 0, commitment: null, expires_at: expiresAt, deleted_at: new Date(c.now).toISOString() });
    expect(await c.call('GET', 'reader', `/s/api/${s}`)).toEqual(gone);
    const s2 = slug();
    await c.write(writer, await putOp(s2, ciphertext, { expiresAt: new Date(c.now + 1_000).toISOString() }), { ciphertext });
    const collected = await collectShort(d1.db, c.now + 2 * 86_400_000);
    expect(collected.rows).toBeGreaterThanOrEqual(1);
    expect(collected.nonces).toBeGreaterThan(0);
    expect((await d1.db.prepare('SELECT deleted_at FROM short WHERE slug = ?').bind(s2).first<{ deleted_at: string | null }>())!.deleted_at).not.toBeNull();
    expect((await d1.db.prepare('SELECT COUNT(*) AS n FROM short_nonce').first<{ n: number }>())!.n).toBe(0);
  });

  test('a removed or purged link is not found, even after the day it would have expired; one that expired before the purge stays expired', async () => {
    const leaver = { publisher: anyId(), signer: await signer() };
    await c.write(admin, { kind: 'grant', publisher: leaver.publisher, keys: [leaver.signer.key], epoch: 0, expectedGeneration: 0 });
    const ciphertext = bytes(64);
    const made = async (seconds: number) => {
      const s = slug();
      expect((await c.write(leaver, await putOp(s, ciphertext, { expiresAt: new Date(c.now + seconds * 1000).toISOString() }), { ciphertext })).status).toBe(200);
      return s;
    };
    const [expired, removed, purged] = [await made(60), await made(7_200), await made(7_200)];
    expect((await c.write(leaver, { kind: 'delete', slug: removed })).status).toBe(200);
    c.now += 3_600_000;
    expect(await rowAt(expired)).toMatchObject({ deleted_at: null });
    expect((await c.write(admin, { kind: 'purge', publisher: leaver.publisher, expectedGeneration: 1 })).status).toBe(200);
    c.now += 86_400_000;
    const answers = await Promise.all([expired, removed, purged].map(async (s) => (await c.call('GET', 'reader', `/s/api/${s}`)).status));
    expect(answers).toEqual([410, 404, 404]);
    expect((await rowAt(expired))!['ciphertext']).toBeNull();
  });

  test('a put already past its expiry is refused', async () => {
    const ciphertext = bytes(64);
    expect((await c.write(writer, await putOp(slug(), ciphertext, { expiresAt: new Date(c.now - 400_000).toISOString() }), { ciphertext })).body).toEqual({ error: 'bad-request' });
  });
});

test('the schema has no column named on (a keyword D1 refuses)', () => {
  expect(SHORT_SCHEMA.join(' ')).not.toMatch(/[(,]\s*on\s+INTEGER/i);
});

test('every refusal is JSON with no-store, and another origin is refused before the body is read', async () => {
  expect(await c.call('POST', 'studio', '/s/api/write', '{', { Origin: STUDIO })).toEqual({ status: 400, body: { error: 'bad-request' } });
  for (const path of ['/s/api/write', '/s/api/nonce']) {
    let read = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          read = true;
          controller.enqueue(new TextEncoder().encode('{'));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const response = await c.handle('studio', new Request(STUDIO + path, { method: 'POST', body, headers: { Origin: 'https://evil.example' } }));
    expect([path, response.status, await response.json(), read]).toEqual([path, 403, { error: 'origin' }, false]);
  }
});

test('the daily collection runs on a database no request has touched', async () => {
  const fresh = await localD1();
  try {
    expect(await collectShort(fresh.db, Date.now())).toEqual({ rows: 0, nonces: 0 });
  } finally {
    await fresh.dispose();
  }
});
