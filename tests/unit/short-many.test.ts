// "Add all issues" with one signature (DESIGN 34.19) over the real handler and a real local D1, with
// real links: the identity press signs each, and what was listed is read back through the check the
// reader's list page runs (short/item.ts, verify-link.ts). Every signature is a software key's: never
// a passkey ceremony.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { encodeBase64Url, sha256 } from '../../packages/protocol/src';
import { encodeLinkUrl } from '../../packages/protocol/src/v2/codec';
import { makeIdentityPress, type IdentityPress } from '../../packages/protocol/test/v2/identity-press';
import { verifiedLinkOf } from '../../packages/reader/src/verify-link';
import { listOn, shorten, warm, type KeptShortLink, type ShortDeps } from '../../apps/web/src/short/client';
import { digestOf, encryptIssue, listSecretsOf, newKey, randomSlug, wrapKey } from '../../apps/web/src/short/crypto';
import { openItems } from '../../apps/web/src/short/item';
import { addMany, isWaiting, prepareMany, readList, settle, type Missing } from '../../apps/web/src/short/many';
import { manyLeafHash, parseListingProof } from '../../apps/web/src/short/proof';
import { challengeJson, MAX_BODY_BYTES, QUOTA_BYTES, QUOTA_ROWS, type ListingProof, type ListItem, type ManyItem, type Op } from '../../apps/web/src/short/shape';
import { keptLinks, linkStore } from '../../apps/web/src/studio/short/kept';
import { adminsText, anyId, client, dumpTables, ENVIRONMENT, interleaved, localD1, manyOp, openLimiter, pageStorage, putOp, READER, RP_ID, signer, STUDIO, studioFetch, type Client, type Signer } from './short-fixtures';

const PROJECT = 'project';
const NOW = Date.parse('2026-12-31T12:00:00.000Z');
const site = { origin: STUDIO, rpId: RP_ID, environment: ENVIRONMENT };
/** The press's keys as JWK private scalars: 1 founded the identity, 9 was added, then the first was retired. */
const scalar = (n: number) => encodeBase64Url(new Uint8Array(32).fill(n, 31));

let d1: Awaited<ReturnType<typeof localD1>>;
let storage: ReturnType<typeof pageStorage>;
let press: IdentityPress;
let founding: Signer;
let second: Signer;
let publisher: string;
let c: Client;
let list: { listKey: Uint8Array; locator: string; generation: number; slug: string; publicationId: string };
let issues: Missing[];
let sheets = 0;
let seed = 20;

/** Real links of a publication of its own, under `chain`, signed by `by`. */
async function links(n: number, chain: 'added' | 'retired' | 'founded' = 'added', by = press.founding, expires?: (sequence: number) => string | undefined, record = undefined as Awaited<ReturnType<IdentityPress['publication']>> | undefined): Promise<Missing[]> {
  const made = await press.editions(record ?? (await press.publication(seed)), n, expires);
  const state = await press.state(made, { signer: by, authorityChain: press.chains[chain] });
  return Promise.all(
    made.map(async (_, i) => {
      const link = await encodeLinkUrl(await state.link(i + 1));
      const verified = (await verify(link.slice(link.indexOf('#') + 1)))!;
      return { editionId: verified.entry.hash, link, expiresAt: verified.expiresAt, linkKeys: [...verified.authority.keys.keys()] };
    }),
  );
}
const verify = (fragment: string) => verifiedLinkOf(`${READER}/read#${fragment}`, { profile: site, now: NOW });
const open = (items: readonly ListItem[]) => openItems(items, list.listKey, site, verify);

const deps = (send: typeof fetch = studioFetch(c), who = founding): ShortDeps => ({
  fetch: send,
  environment: ENVIRONMENT,
  readerOrigin: READER,
  keys: [who.key.keyId],
  sign: (challenge) => (sheets++, who.assertHashed(challenge)),
});
const store = () => linkStore(PROJECT);
const kept = () => keptLinks(PROJECT);
async function* each<T>(values: readonly T[]) {
  yield* values;
}
async function prepared(missing: readonly (Missing | null)[] = issues, reuse: readonly KeptShortLink[] = kept(), d = deps()) {
  return prepareMany(d, (await warm(d, publisher))!, list, each(missing), reuse, store());
}
const pages = async (host: 'studio' | 'reader' = 'reader') => {
  const items: ListItem[] = [];
  for (let after: string | null = ''; after !== null; ) {
    const { status, body } = await c.call('GET', host, `/s/api/${list.slug}/items${after && `?after=${after}`}`);
    expect(status).toBe(200);
    items.push(...body.items);
    after = body.next;
  }
  return items;
};
/** The edition IDs the reader would show, from what the Worker answers. */
const shown = async () => (await open(await pages())).flatMap((item) => (item ? [item.verified.entry.hash] : [])).sort();
const ids = (some: readonly Missing[]) => some.map((issue) => issue.editionId).sort();

beforeAll(async () => {
  [d1, press] = await Promise.all([localD1(), makeIdentityPress()]);
  storage = pageStorage();
  publisher = press.publisher.publisherId;
  founding = await signer({ d: scalar(1), x: press.founding.publicKey.x, y: press.founding.publicKey.y });
  second = await signer({ d: scalar(9), x: press.second.publicKey.x, y: press.second.publicKey.y });
  expect([founding.key.keyId, second.key.keyId]).toEqual([press.founding.keyId, press.second.keyId]);
});
afterAll(async () => {
  storage.restore();
  await d1.dispose();
});
beforeEach(async () => {
  storage.held.clear();
  storage.full = false;
  seed++;
  c = client({ SHORT: d1.db, SHORT_LIMIT_WRITE: openLimiter, SHORT_LIMIT_READ: openLimiter, SHORT_NONCE_KEY: 'nonce key for tests', SHORT_LINK_ADMINS: adminsText([{ publisher, keys: [founding.key, second.key] }]) }, NOW);
  await d1.db.batch(['short', 'short_member', 'short_list', 'short_nonce'].map((table) => d1.db.prepare(`DELETE FROM ${table}`))).catch(() => {});
  issues = await links(3);
  const secrets = await listSecretsOf((await verify(issues[0]!.link.split('#')[1]!))!);
  // A nonce waiting from another test belongs to a client whose clock this one does not share.
  await warm(deps(), publisher);
  const on = await listOn(deps(), publisher, secrets, 0);
  list = { ...secrets, generation: on.generation, slug: on.slug!, publicationId: anyId() };
  sheets = 0;
});

/** An issue as the Worker stores it, whatever its text says. */
async function sealed(bytes = 64, more: { expiresAt?: string } = {}) {
  const slug = randomSlug();
  return { slug, ciphertext: crypto.getRandomValues(new Uint8Array(bytes)), wrappedKey: crypto.getRandomValues(new Uint8Array(44)), ...more };
}
const me = () => ({ publisher, signer: founding });
/** An issue with a short link already, in no list. */
async function existing(who = me()) {
  const issue = await sealed();
  expect((await c.write(who, await putOp(issue.slug, issue.ciphertext), { ciphertext: issue.ciphertext })).status).toBe(200);
  return { ...issue, exists: true };
}
const tables = () => dumpTables(d1.db, ['short', 'short_list', 'short_member', 'short_nonce']);

describe('the Worker takes a batch whole or not at all', () => {
  test('a batch that makes two short links and lists one that exists is read back, and every issue passes the reader\'s own check', async () => {
    const expiresAt = '2027-03-01T00:00:00.000Z';
    const own = await links(3, 'added', press.founding, (n) => (n === 2 ? expiresAt : undefined), await press.publication(seed));
    const first = await shorten(deps(), { publisher, link: own[0]!.link, publicationId: list.publicationId, editionId: own[0]!.editionId, expiresAt: null, linkKeys: own[0]!.linkKeys, list: null }, store());
    expect(await shown()).toEqual([]);
    sheets = 0;
    const { batch, missing, left } = await prepared(own);
    expect([missing, left, batch!.items.map((item) => item.made)]).toEqual([3, 0, [false, true, true]]);
    expect(await addMany(deps(), publisher, batch!, store())).toBe('added');
    expect(sheets).toBe(1);
    expect(await shown()).toEqual(ids(own));
    expect(await pages('studio')).toEqual(await pages('reader'));
    const mine = kept();
    expect(mine.map(({ unconfirmed, listed }) => [unconfirmed, listed])).toEqual([[undefined, 1], [undefined, 1], [undefined, 1]]);
    expect(mine.map((link) => link.slug)).toContain(first.slug);
    // Each made one is a short link of its own, and ends with its issue.
    const made = mine.find((link) => link.editionId === own[1]!.editionId)!;
    expect((await c.call('GET', 'reader', `/s/api/${made.slug}`)).body.kind).toBe('issue');
    c.now = Date.parse(expiresAt) + 301_000;
    expect((await c.call('GET', 'reader', `/s/api/${made.slug}`)).body).toEqual({ error: 'expired', expiresAt });
  });

  test('one bad item refuses all: no row is left, and the same nonce still makes a good batch', async () => {
    const [good, held] = [await sealed(), await existing()];
    const taken = await existing();
    const guest = { publisher: anyId(), signer: await signer() };
    expect((await c.write(me(), { kind: 'grant', publisher: guest.publisher, keys: [guest.signer.key], epoch: 0, expectedGeneration: 0 })).status).toBe(200);
    const theirs = await existing(guest);
    const gone = await existing();
    expect((await c.write(me(), { kind: 'delete', slug: gone.slug })).status).toBe(200);
    const bad: [string, Parameters<typeof manyOp>[1], string, number?][] = [
      ['words in use', [good, held, { ...(await sealed()), slug: taken.slug }], 'slug-taken'],
      ['words of a list', [good, held, { ...(await sealed()), slug: list.slug }], 'slug-taken'],
      ['words of a short link that ended', [good, held, { ...(await sealed()), slug: gone.slug }], 'slug-taken'],
      ['a short link that was never made', [good, held, { ...(await sealed()), exists: true }], 'not-found'],
      ['a short link that ended', [good, held, gone], 'not-found'],
      ["a list's own link", [good, held, { ...(await sealed()), slug: list.slug, exists: true }], 'not-found'],
      ["another publisher's", [good, held, theirs], 'not-yours'],
      ['another ciphertext than the stored one', [good, held, { ...taken, ciphertext: good.ciphertext }], 'changed'],
      ['an issue past its expiry', [held, { ...good, expiresAt: '2026-12-31T11:54:59.999Z' }], 'bad-request'],
      ['an earlier generation of the list', [good, held], 'list-changed', 0],
    ];
    const nonce = await c.nonce(publisher);
    const before = await tables();
    for (const [what, batch, error, generation] of bad) {
      const { op, items } = await manyOp({ ...list, generation: generation ?? 1 }, batch);
      expect([what, (await c.write(me(), op, { items }, { nonce })).body]).toEqual([what, { error }]);
      expect([what, (await tables()) === before]).toEqual([what, true]);
    }
    const { op, items } = await manyOp(list, [good, held]);
    expect((await c.write(me(), op, { items }, { nonce })).status).toBe(200);
    expect((await pages()).map((item) => item.slug).sort()).toEqual([good.slug, held.slug].sort());
  });

  test('what changes after the checks is caught by the batch itself, which then writes nothing', async () => {
    const during: [string, (held: { slug: string }, made: { slug: string }) => Promise<unknown>][] = [
      ['one of two existing links is removed', (held) => c.write(me(), { kind: 'delete', slug: held.slug })],
      ['the words are taken', async (_, made) => c.write(me(), await putOp(made.slug, new Uint8Array(64)), { ciphertext: new Uint8Array(64) })],
      ['the account fills up', () => d1.db.prepare(`INSERT INTO short (slug, kind, publisher, bytes, created_at) VALUES ('full-full-full', 'issue', ?, ?, '')`).bind(publisher, QUOTA_BYTES).run()],
      ['the list goes off', () => c.write(me(), { kind: 'list-off', locator: list.locator, expectedGeneration: 1 })],
    ];
    for (const [what, change] of during) {
      const [one, two, made] = [await existing(), await existing(), await sealed()];
      const { op, items } = await manyOp(list, [one, made, two]);
      const nonce = await c.nonce(publisher);
      const env = c.env;
      let after = '';
      c.env = {
        ...env,
        // The last read before the batch is the list's.
        SHORT: interleaved(d1.db, /^SELECT generation, enabled, slug FROM short_list/, async () => {
          c.env = env;
          await change(two, made);
          after = await tables();
        }),
      };
      const answer = await c.write(me(), op, { items }, { nonce });
      expect([what, answer.body, (await tables()) === after]).toEqual([what, { error: 'changed' }, true]);
      await d1.db.prepare(`DELETE FROM short WHERE slug = 'full-full-full'`).run();
    }
  });

  test('a request that is not the one its root signs is refused before its signature is read', async () => {
    const [a, b] = [await sealed(), await existing()];
    const other = await sealed();
    const { op, items } = await manyOp(list, [a, b]);
    const [one, two] = items as [ManyItem, ManyItem];
    const changed: [string, unknown][] = [
      ['another ciphertext', [{ ...one, ciphertext: encodeBase64Url(other.ciphertext) }, two]],
      ['another wrapped key', [{ ...one, wrappedKey: encodeBase64Url(other.wrappedKey) }, two]],
      ['another digest', [one, { ...two, digest: await digestOf(other.ciphertext) }]],
      ['another slug', [{ ...one, slug: other.slug }, two]],
      ['another expiry', [{ ...one, expiresAt: '2027-03-01T00:00:00.000Z' }, two]],
      ['another order', [two, one]],
      ['one missing', [one]],
      ['one more', [one, two, two]],
      ['a member more', [{ ...one, note: 'x' }, two]],
      ['bytes for a link that exists', [one, { slug: b.slug, expiresAt: null, made: false, wrappedKey: two.wrappedKey, ciphertext: encodeBase64Url(b.ciphertext) }]],
      ['no items', undefined],
    ];
    const before = await tables();
    const signature = { assertion: { authenticatorData: 'AA', clientDataJSON: 'AA', signature: 'AA' } };
    for (const [what, value] of changed) expect([what, (await c.write(me(), op, { items }, { tamper: (request) => Object.assign(request, { items: value }, signature) })).body]).toEqual([what, { error: 'bad-request' }]);
    expect((await c.write(me(), op, { items, ciphertext: a.ciphertext })).body).toEqual({ error: 'bad-request' });
    expect((await c.write(me(), await putOp(a.slug, a.ciphertext), { ciphertext: a.ciphertext, items })).body).toEqual({ error: 'bad-request' });
    // The root is right and the signature is not.
    expect((await c.write(me(), op, { items }, { tamper: (request) => Object.assign(request, signature) })).body).toEqual({ error: 'signature' });
    expect(await tables()).toBe(before);
  });

  test('one slug twice in a request is refused, whether it makes the link or lists it', async () => {
    const [a, b] = [await sealed(), await existing()];
    for (const twice of [[a, { ...a }], [b, { ...b }], [a, { ...b, slug: a.slug }]]) {
      const { op, items } = await manyOp(list, twice);
      expect((await c.write(me(), op, { items })).body).toEqual({ error: 'bad-request' });
    }
  });

  test('the quota counts the whole batch, in rows and in bytes; listing what exists counts nothing', async () => {
    const fill = (rows: number, bytes: number) =>
      d1.db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO short (slug, kind, publisher, bytes, created_at) SELECT 'fill-' || i, 'issue', ?, ?, '' FROM n`).bind(rows, publisher, bytes).run();
    const held = await existing();
    const send = async (...batch: Parameters<typeof manyOp>[1]) => {
      const { op, items } = await manyOp(list, batch);
      return (await c.write(me(), op, { items })).body;
    };
    await fill(QUOTA_ROWS - 2, 0);
    expect(await send(await sealed(), await sealed())).toEqual({ error: 'quota' });
    expect(await send(await sealed(), held)).toEqual({ ok: true });
    expect(await send(held)).toEqual({ ok: true });
    expect(await send(await sealed())).toEqual({ error: 'quota' });
    await d1.db.prepare(`DELETE FROM short WHERE slug LIKE 'fill-%'`).run();
    const used = (await d1.db.prepare(`SELECT SUM(bytes) AS b FROM short WHERE publisher = ?`).bind(publisher).first<{ b: number }>())!.b;
    await fill(1, QUOTA_BYTES - used - 100);
    expect(await send(await sealed(60), await sealed(60))).toEqual({ error: 'quota' });
    expect(await send(await sealed(60), await sealed(40))).toEqual({ ok: true });
  });

  test('fifty issues that fill the body are written by as many statements as one, and each keeps its own proof', async () => {
    let statements: string[] = [];
    const env = c.env;
    const counted = { prepare: (sql: string) => (statements.push(sql), d1.db.prepare(sql)), batch: (all: D1PreparedStatement[]) => d1.db.batch(all) } as unknown as D1Database;
    const send = async (n: number, bytes: number) => {
      const { op, items } = await manyOp(list, await Promise.all(Array.from({ length: n }, () => sealed(bytes))));
      const nonce = await c.nonce(publisher);
      c.env = { ...env, SHORT: counted };
      await c.call('GET', 'reader', `/s/api/${list.slug}`);
      statements = [];
      const answer = await c.write(me(), op, { items }, { nonce });
      c.env = env;
      return { answer, size: c.traffic.requests.at(-1)!.length, statements: statements.length };
    };
    const one = await send(1, 64);
    const fifty = await send(50, 22_200);
    expect([one.answer.status, fifty.answer.status]).toEqual([200, 200]);
    expect(fifty.size).toBeGreaterThan(MAX_BODY_BYTES * 0.98);
    expect(fifty.size).toBeLessThan(MAX_BODY_BYTES);
    expect(fifty.statements).toBe(one.statements);
    const items = (await pages()).filter((item) => item.proof.leaf!.path.length > 0);
    expect(items).toHaveLength(50);
    expect(items.map((item) => item.proof.leaf!.index).sort((x, y) => x - y)).toEqual(Array.from({ length: 50 }, (_, i) => i));
    for (const { proof } of items) expect(parseListingProof(proof)).toEqual(proof);
    expect((await send(51, 64)).answer.body).toEqual({ error: 'bad-request' });
  });
});

describe('the reader takes only what was signed', () => {
  /** The list's items after `issues` were added, and one proof changed: whether the reader still shows that issue. */
  async function added() {
    const { batch } = await prepared();
    expect(await addMany(deps(), publisher, batch!, store())).toBe('added');
    return (await pages()).find((item) => item.proof.leaf!.index === 2)!;
  }
  const passes = async (item: ListItem, proof: unknown) => (await open([{ ...item, proof: proof as ListingProof }]))[0] !== null;
  /** The proof over its own op changed and signed again: only what the change breaks is wrong with it. */
  async function resigned(proof: ListingProof, op: Partial<Record<string, unknown>> | Op, leaf: unknown = proof.leaf) {
    const challenge = challengeJson({ ...JSON.parse(proof.challenge), op });
    return { challenge, ...(await founding.assert(challenge)), ...(leaf === undefined ? {} : { leaf }) };
  }

  test('another root, place, path, expiry or kind of entry fails, and so does a path in another encoding', async () => {
    const item = await added();
    const { proof } = item;
    const leaf = proof.leaf!;
    const op = JSON.parse(proof.challenge).op;
    expect(await passes(item, proof)).toBe(true);
    expect(await passes(item, await resigned(proof, op))).toBe(true);
    expect(leaf.path).toHaveLength(1);
    const [hash] = leaf.path as [string];
    const last = hash.at(-1)!;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    // The same 32 bytes, its last character with an unused bit set.
    const loose = hash.slice(0, -1) + alphabet[alphabet.indexOf(last) + 1];
    expect(Buffer.from(loose, 'base64url').equals(Buffer.from(hash, 'base64url'))).toBe(true);
    for (const path of [[loose], [hash.slice(1)], [`${hash}A`], [1]]) expect(parseListingProof({ ...proof, leaf: { ...leaf, path } })).toBeNull();
    const wrong: [string, unknown][] = [
      ['root', await resigned(proof, { ...op, root: anyId() })],
      ['size', await resigned(proof, { ...op, size: 4 })],
      ['a size over 50', await resigned(proof, { ...op, size: 51 })],
      ['locator', await resigned(proof, { ...op, locator: anyId() })],
      ['index', { ...proof, leaf: { ...leaf, index: 1 } }],
      ['index past the size', { ...proof, leaf: { ...leaf, index: 3 } }],
      ['a longer path', { ...proof, leaf: { ...leaf, path: [hash, hash] } }],
      ['a shorter path', { ...proof, leaf: { ...leaf, path: [] } }],
      ['another path', { ...proof, leaf: { ...leaf, path: [anyId()] } }],
      ['a path in another encoding', { ...proof, leaf: { ...leaf, path: [loose] } }],
      ['expiry', { ...proof, leaf: { ...leaf, expiresAt: '2027-03-01T00:00:00.000Z' } }],
      ['made', { ...proof, leaf: { ...leaf, made: false } }],
      ['a member more', { ...proof, leaf: { ...leaf, slug: item.slug } }],
      ['a member less', { ...proof, leaf: { expiresAt: null, made: true, index: 2 } }],
    ];
    for (const [what, changed] of wrong) expect([what, await passes(item, changed)]).toEqual([what, false]);
  });

  test('a leaf belongs to list-many alone, and list-many has one', async () => {
    const item = await added();
    const { leaf, ...bare } = item.proof;
    expect(await passes(item, bare)).toBe(false);
    const digests = { ciphertext: await digestOf(new Uint8Array(Buffer.from(item.ciphertext, 'base64url'))), wrappedKey: await digestOf(new Uint8Array(Buffer.from(item.wrappedKey, 'base64url'))) };
    const single: Op[] = [
      { kind: 'list-issue', slug: item.slug, locator: list.locator, ...digests, listGeneration: 1 },
      { kind: 'put-issue', slug: item.slug, locator: list.locator, ...digests, expiresAt: null, listGeneration: 1 },
    ];
    for (const op of single) {
      const { leaf: _, ...alone } = await resigned(item.proof, op);
      expect([op.kind, await passes(item, alone), await passes(item, { ...alone, leaf })]).toEqual([op.kind, true, false]);
    }
  });

  test("one issue's proof does not list another: the leaf holds the slug and both digests", async () => {
    const item = await added();
    const others = (await pages()).filter((other) => other.slug !== item.slug);
    for (const other of others) expect(await passes(other, item.proof)).toBe(false);
  });

  test('an issue whose final epoch does not hold the key that signed is refused by the reader, though the Worker took it', async () => {
    const record = await press.publication(seed);
    const [after] = await links(1, 'retired', press.second, undefined, record);
    const [before] = issues;
    const entries = await Promise.all(
      [before!, after!].map(async ({ link }) => {
        const [slug, key] = [randomSlug(), newKey()];
        return { slug, ciphertext: await encryptIssue(key, slug, link.split('#')[1]!), wrappedKey: await wrapKey(list.listKey, slug, key) };
      }),
    );
    const { op, items } = await manyOp(list, entries);
    expect((await c.write(me(), op, { items })).status).toBe(200);
    expect(await pages()).toHaveLength(2);
    expect(await shown()).toEqual([before!.editionId]);
    // The same issue, signed by the key its final epoch holds.
    expect((await c.write({ publisher, signer: second }, op, { items })).status).toBe(409);
    const again = await manyOp(list, entries.map((entry) => ({ ...entry, exists: true })));
    expect((await c.write({ publisher, signer: second }, again.op, { items: again.items })).status).toBe(200);
    expect(await shown()).toEqual([before!.editionId, after!.editionId].sort());
  });

  test('the leaf is frozen: SHA-256 of canonical JSON, its members in order', async () => {
    const leaf = { slug: 'apple-brick-cloud', ciphertext: 'A'.repeat(43), wrappedKey: 'B'.repeat(42) + 'A', expiresAt: null, made: true };
    const text = `{"ciphertext":"${leaf.ciphertext}","expiresAt":null,"made":true,"slug":"apple-brick-cloud","wrappedKey":"${leaf.wrappedKey}"}`;
    expect(await manyLeafHash(leaf)).toEqual(await sha256(new TextEncoder().encode(text)));
  });
});

describe('Studio prepares, sends and settles', () => {
  /** The Worker takes the write, or never sees it, and the page gets no answer. */
  const lost = (reaches: boolean) =>
    (async (input: string, init?: RequestInit) => {
      if (String(input) !== '/s/api/write') return studioFetch(c)(input, init);
      if (reaches) await studioFetch(c)(input, init);
      throw new TypeError('connection lost');
    }) as typeof fetch;
  const read = () => readList(deps(), list.slug, open);
  const minutes = (n: number) => NOW + n * 60_000;

  test('the links it makes are saved, unconfirmed and timed by the tap, before the sheet opens', async () => {
    const { batch } = await prepared();
    expect(kept()).toEqual([]);
    let atSheet: KeptShortLink[] = [];
    const watched = { ...deps(), sign: (challenge: Uint8Array) => ((atSheet = kept()), founding.assertHashed(challenge)) };
    await addMany(watched, publisher, batch!, store(), new Date(minutes(30)));
    expect(atSheet.map(({ unconfirmed, listed, createdAt }) => [unconfirmed, listed, createdAt])).toEqual(Array(3).fill([true, 1, '2026-12-31T12:30:00.000Z']));
    expect(kept().map((link) => link.unconfirmed)).toEqual([undefined, undefined, undefined]);
  });

  test('after the tap nothing is asked of the network before the sheet', async () => {
    const { batch } = await prepared();
    await warm(deps(), publisher);
    const sent = c.traffic.requests.length;
    let atSheet = -1;
    await addMany({ ...deps(), sign: (challenge) => ((atSheet = c.traffic.requests.length), founding.assertHashed(challenge)) }, publisher, batch!, store());
    expect(atSheet).toBe(sent);
  });

  test('a lost answer to a batch that landed: the next read finds its links and confirms them', async () => {
    const { batch } = await prepared();
    expect(await addMany(deps(lost(true)), publisher, batch!, store(), new Date(NOW))).toBe('no-answer');
    expect(isWaiting(kept(), 1, minutes(1))).toBe(true);
    settle(kept(), await read(), 1, minutes(1), store());
    expect(isWaiting(kept(), 1, minutes(1))).toBe(false);
    expect(kept().map(({ unconfirmed, listed }) => [unconfirmed, listed])).toEqual(Array(3).fill([undefined, 1]));
    expect((await read()).issues).toEqual(new Set(ids(issues)));
  });

  test('a lost answer to one that did not: its links are kept for six minutes, then dropped, and the issues are offered again', async () => {
    const first = issues[0]!;
    const reused = await shorten(deps(), { publisher, link: first.link, publicationId: list.publicationId, editionId: first.editionId, expiresAt: null, linkKeys: first.linkKeys, list: null }, store());
    const { batch } = await prepared();
    expect(await addMany(deps(lost(false)), publisher, batch!, store(), new Date(NOW))).toBe('no-answer');
    settle(kept(), await read(), 1, minutes(5), store());
    expect([kept().length, isWaiting(kept(), 1, minutes(5))]).toEqual([3, true]);
    // At another generation of the list nothing says what became of them: they stay.
    settle(kept(), await read(), 2, minutes(7), store());
    expect([kept().length, isWaiting(kept(), 2, minutes(5))]).toEqual([3, false]);
    settle(kept(), await read(), 1, minutes(7), store());
    expect(kept()).toEqual([reused]);
    const next = await prepared();
    expect([next.missing, next.batch!.items.map((item) => item.made)]).toEqual([3, [false, true, true]]);
    expect(await addMany(deps(), publisher, next.batch!, store())).toBe('added');
    expect(await shown()).toEqual(ids(issues));
  });

  test('a refusal and a cancelled sheet take out the links this attempt saved, and no other', async () => {
    const first = issues[0]!;
    const before = await shorten(deps(), { publisher, link: first.link, publicationId: list.publicationId, editionId: first.editionId, expiresAt: null, linkKeys: first.linkKeys, list: null }, store());
    const earlier = { ...before, slug: 'apple-brick-cloud', editionId: 'another', unconfirmed: true as const, listed: 1 };
    store().keep(earlier);
    const cancels = { ...deps(), sign: () => Promise.reject(new DOMException('', 'NotAllowedError')) };
    await expect(addMany(cancels, publisher, (await prepared()).batch!, store())).rejects.toBeInstanceOf(DOMException);
    const both = [before, earlier].sort((a, b) => a.slug.localeCompare(b.slug));
    const now = () => kept().sort((a, b) => a.slug.localeCompare(b.slug));
    expect(now()).toEqual(both);
    const { batch } = await prepared();
    expect((await c.write(me(), { kind: 'delete', slug: before.slug })).status).toBe(200);
    await expect(addMany(deps(), publisher, batch!, store())).rejects.toMatchObject({ code: 'not-found' });
    expect(now()).toEqual(both);
    expect(await pages()).toEqual([]);
  });

  test('a browser that cannot save the links asks for no passkey and sends nothing', async () => {
    const { batch } = await prepared();
    storage.full = true;
    await expect(addMany(deps(), publisher, batch!, store())).rejects.toMatchObject({ code: 'not-kept' });
    expect([sheets, kept(), await pages()]).toEqual([0, [], []]);
  });

  test('a second device that made none of the links sees every issue listed, and has nothing to add', async () => {
    expect(await addMany(deps(), publisher, (await prepared()).batch!, store())).toBe('added');
    storage.held.clear();
    const seen = await readList(deps(studioFetch(c), second), list.slug, open);
    expect([...seen.issues].sort()).toEqual(ids(issues));
    expect([...seen.numbers].sort()).toEqual([1, 2, 3]);
    expect(await prepared(issues.filter((issue) => !seen.issues.has(issue.editionId)))).toEqual({ batch: null, missing: 0, left: 0 });
  });

  test('a list one page of which does not load is not read in part', async () => {
    const { op, items } = await manyOp(list, await Promise.all(Array.from({ length: 50 }, () => sealed(16_000))));
    expect((await c.write(me(), op, { items })).status).toBe(200);
    expect((await read()).slugs.size).toBe(50);
    const cut = (async (input: string, init?: RequestInit) => (String(input).includes('?after=') ? Response.json({ error: 'unavailable' }, { status: 503 }) : studioFetch(c)(input, init))) as typeof fetch;
    await expect(readList(deps(cut), list.slug, open)).rejects.toMatchObject({ code: 'unavailable' });
  });

  test('a batch holds fifty issues in order, within the body the Worker takes; the rest is the next one', async () => {
    const many = (link: string) => Array.from({ length: 60 }, (_, i) => ({ ...issues[0]!, link, editionId: `edition-${i}` }));
    const small = await prepared(many(issues[0]!.link));
    expect([small.missing, small.batch!.items.length, small.batch!.links.map((link) => link.editionId)]).toEqual([60, 50, Array.from({ length: 50 }, (_, i) => `edition-${i}`)]);
    // The longest link there is: 32,768 characters.
    const large = await prepared(many(`${READER}/read#v=2&p=${'x'.repeat(32_733)}`));
    expect(large.missing).toBe(60);
    const held = large.batch!.items.length;
    expect(held).toBeGreaterThan(30);
    expect(held).toBeLessThan(50);
    expect(await addMany(deps(), publisher, large.batch!, store())).toBe('added');
    expect(c.traffic.requests.at(-1)!.length).toBeLessThanOrEqual(MAX_BODY_BYTES);
  });

  test('a batch ends where its issues no longer share a key; an issue with no link, or no key here, is left out and counted', async () => {
    const both: ShortDeps = { ...deps(), keys: [second.key.keyId, founding.key.keyId], sign: (challenge, keyId) => (sheets++, (keyId === second.key.keyId ? second : founding).assertHashed(challenge)) };
    const only = (who: Signer, editionId: string) => ({ ...issues[0]!, editionId, linkKeys: [who.key.keyId] });
    const stranger = await signer();
    const order = [issues[0]!, null, only(founding, 'f1'), only(stranger, 's'), only(second, 'g1'), only(founding, 'f2')];
    const { batch, missing, left } = await prepared(order, [], both);
    expect([missing, left, batch!.links.map((link) => link.editionId), batch!.keys]).toEqual([4, 2, [issues[0]!.editionId, 'f1'], [founding.key.keyId]]);
    expect(await addMany(both, publisher, batch!, store())).toBe('added');
    expect(JSON.parse((await pages())[0]!.proof.challenge).keyId).toBe(founding.key.keyId);
  });

  test('a short link is reused only when it is confirmed and a key here can list it', async () => {
    const link = { ...(await prepared()).batch!.links[0]!, createdAt: '2026-12-31T00:00:00.000Z', listed: null };
    const made = async (held: KeptShortLink) => (await prepared([issues[0]!], [held])).batch!.items[0]!.made;
    expect([await made(link), await made({ ...link, unconfirmed: true }), await made({ ...link, linkKeys: [anyId()] })]).toEqual([false, true, true]);
  });
});
