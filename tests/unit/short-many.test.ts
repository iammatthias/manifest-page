// "Add all issues" with one signature (DESIGN 34.19) over the real handler and a real local D1, with
// real links: the identity press signs each, and what was listed is read back through the check the
// reader's list page runs (short/item.ts, verify-link.ts). Every signature is a software key's: never
// a passkey ceremony.
import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { buildMerkleTree, encodeBase64Url, inclusionProof, sha256 } from '../../packages/protocol/src';
import { encodeLinkUrl } from '../../packages/protocol/src/v2/codec';
import { makeIdentityPress, type IdentityPress } from '../../packages/protocol/test/v2/identity-press';
import { verifiedLinkOf } from '../../packages/reader/src/verify-link';
import { isReady, listOn, removeShortLink, shorten, unlist, warm, type KeptShortLink, type ShortDeps } from '../../packages/short/src/client';
import { digestOf, encryptIssue, listSecretsOf, newKey, randomSlug, wrapKey } from '../../packages/short/src/crypto';
import { exportedLink, verifierOf } from '../../apps/web/src/studio/short/link';
import { openItems } from '../../packages/short/src/item';
import { addMany, isWaiting, lacks, prepareMany, readList, settle, type Missing } from '../../apps/web/src/short/many';
import { manyLeafHash, parseListingProof, verifyListing } from '../../packages/short/src/proof';
import { challengeJson, MAX_BODY_BYTES, QUOTA_BYTES, QUOTA_ROWS, type ListingProof, type ListItem, type ManyItem, type ManyLeaf, type Op } from '../../packages/short/src/shape';
import { keptLinks, linkStore } from '../../apps/web/src/studio/short/kept';
import { adminsText, anyId, client, dumpTables, ENVIRONMENT, interleaved, localD1, manyOp, openLimiter, pageStorage, putOp, READER, RP_ID, signer, STUDIO, studioFetch, type Client, type Signer } from './short-fixtures';

const PROJECT = 'project';
/** To the second, as the press writes times. Real, since the database ends nonces by its own clock. */
const NOW = Math.floor(Date.now() / 1000) * 1000;
const LATER = new Date(NOW + 60 * 86_400_000).toISOString();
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

const bytesOf = (text: string) => new Uint8Array(Buffer.from(text, 'base64url'));
/** What the reader checks of an item whose link this test did not make: its proof, in its shape and against the signed root. */
const listed = async ({ slug, ciphertext, wrappedKey, proof }: ListItem) => {
  const parsed = parseListingProof(proof);
  const child = { head: { publisherId: publisher }, authority: { keys: new Map([[founding.key.keyId, { keyId: founding.key.keyId, publicKey: founding.key }]]) } } as never;
  return parsed !== null && verifyListing(parsed, { slug, locator: list.locator, ciphertext: bytesOf(ciphertext), wrappedKey: bytesOf(wrappedKey) }, child, site);
};

describe('the Worker takes a batch whole or not at all', () => {
  test('a batch that makes two short links and lists one that exists is read back, and every issue passes the reader\'s own check', async () => {
    const expiresAt = LATER;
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
    const lasting = await sealed(64, { expiresAt: LATER });
    expect((await c.write(me(), await putOp(lasting.slug, lasting.ciphertext, { expiresAt: LATER }), { ciphertext: lasting.ciphertext })).status).toBe(200);
    Object.assign(lasting, { exists: true });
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
      ['another expiry than the stored one', [good, held, { ...taken, expiresAt: LATER }], 'changed'],
      ['no expiry, for a short link that has one', [good, held, { ...lasting, expiresAt: null }], 'changed'],
      ['an issue past its expiry', [held, { ...good, expiresAt: new Date(NOW - 300_001).toISOString() }], 'bad-request'],
      ['an earlier generation of the list', [good, held], 'list-changed', 0],
    ];
    const nonce = await c.nonce(publisher);
    const before = await tables();
    for (const [what, batch, error, generation] of bad) {
      const { op, items } = await manyOp({ ...list, generation: generation ?? 1 }, batch);
      expect([what, (await c.write(me(), op, { items }, { nonce })).body]).toEqual([what, { error }]);
      expect([what, (await tables()) === before]).toEqual([what, true]);
    }
    const { op, items } = await manyOp(list, [good, held, lasting]);
    expect((await c.write(me(), op, { items }, { nonce })).status).toBe(200);
    expect((await pages()).map((item) => item.slug).sort()).toEqual([good.slug, held.slug, lasting.slug].sort());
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
      ['another expiry', [{ ...one, expiresAt: LATER }, two]],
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
    for (const item of items) expect(await listed(item)).toBe(true);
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

  const leafOf = async (item: ListItem): Promise<ManyLeaf> => ({ slug: item.slug, ciphertext: await digestOf(bytesOf(item.ciphertext)), wrappedKey: await digestOf(bytesOf(item.wrappedKey)), expiresAt: item.proof.leaf!.expiresAt, made: item.proof.leaf!.made });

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
      ['locator', await resigned(proof, { ...op, locator: anyId() })],
      ['index', { ...proof, leaf: { ...leaf, index: 1 } }],
      ['index past the size', { ...proof, leaf: { ...leaf, index: 3 } }],
      ['a longer path', { ...proof, leaf: { ...leaf, path: [hash, hash] } }],
      ['a shorter path', { ...proof, leaf: { ...leaf, path: [] } }],
      ['another path', { ...proof, leaf: { ...leaf, path: [anyId()] } }],
      ['a path in another encoding', { ...proof, leaf: { ...leaf, path: [loose] } }],
      ['expiry', { ...proof, leaf: { ...leaf, expiresAt: LATER } }],
      ['made', { ...proof, leaf: { ...leaf, made: false } }],
      ['a member more', { ...proof, leaf: { ...leaf, slug: item.slug } }],
      ['a member less', { ...proof, leaf: { expiresAt: null, made: true, index: 2 } }],
    ];
    for (const [what, changed] of wrong) expect([what, await passes(item, changed)]).toEqual([what, false]);
    // A whole tree of its own for each size, and a path in it: only 51 is too many.
    for (const size of [50, 51]) {
      const others = Array.from({ length: size - 1 }, () => crypto.getRandomValues(new Uint8Array(32)));
      const tree = await buildMerkleTree([await manyLeafHash(await leafOf(item)), ...others]);
      const rooted = await resigned(proof, { ...op, size, root: encodeBase64Url(tree.root) }, { ...leaf, index: 0, path: inclusionProof(tree, 0).map(encodeBase64Url) });
      expect([size, await passes(item, rooted)]).toEqual([size, size === 50]);
    }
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

  test('the slug and each digest are signed on their own: a root over any other one does not list the item', async () => {
    const item = await added();
    const own = await leafOf(item);
    const over = async (changed: Partial<ManyLeaf>) => {
      const { root } = await buildMerkleTree([await manyLeafHash({ ...own, ...changed })]);
      return passes(item, await resigned(item.proof, { ...JSON.parse(item.proof.challenge).op, size: 1, root: encodeBase64Url(root) }, { ...item.proof.leaf!, index: 0, path: [] }));
    };
    expect(await over({})).toBe(true);
    for (const changed of [{ slug: randomSlug() }, { ciphertext: anyId() }, { wrappedKey: anyId() }]) expect([Object.keys(changed), await over(changed)]).toEqual([Object.keys(changed), false]);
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
  /** Settles as the setting does `n` minutes from now. */
  const settled = async (n: number, d = deps()) => settle(d, kept, await readList(d, list.slug, open), 1, Date.now() + n * 60_000, store());
  const states = () => kept().map(({ unconfirmed, listed }) => [unconfirmed ?? false, listed]);
  /** The issues as the shelf lists them. */
  const shelf = (some = issues) => some.map((issue, i) => ({ ...issue, number: i + 1, whole: true }));

  test('the links it makes are saved, unconfirmed and timed by the tap, before the sheet opens', async () => {
    const { batch } = await prepared();
    expect(kept()).toEqual([]);
    let atSheet: KeptShortLink[] = [];
    const watched = { ...deps(), sign: (challenge: Uint8Array) => ((atSheet = kept()), founding.assertHashed(challenge)) };
    try {
      setSystemTime(Date.now() + 60_000);
      const tapped = new Date().toISOString();
      setSystemTime(new Date(tapped));
      await addMany(watched, publisher, batch!, store());
      expect(atSheet.map(({ unconfirmed, listed, createdAt }) => [unconfirmed, listed, createdAt.slice(0, 19)])).toEqual(Array(3).fill([true, 1, tapped.slice(0, 19)]));
    } finally {
      setSystemTime();
    }
    expect(kept().map((link) => link.unconfirmed)).toEqual([undefined, undefined, undefined]);
  });

  test('a tap opens the sheet only with a nonce that is here and fresh; otherwise it asks for none, saves nothing and opens nothing', async () => {
    const { batch } = await prepared();
    const sent = c.traffic.requests.length;
    const tap = () => addMany(deps(), publisher, batch!, store());
    try {
      setSystemTime(Date.now() + 5 * 60_000);
      expect([isReady(publisher), await tap()]).toEqual([false, 'not-ready']);
      // One on its way is not here.
      let answer = () => {};
      const slow = (async (input: string, init?: RequestInit) => (await new Promise<void>((done) => (answer = done)), studioFetch(c)(input, init))) as typeof fetch;
      const coming = warm(deps(slow), publisher);
      expect([isReady(publisher), await tap()]).toEqual([false, 'not-ready']);
      expect([sheets, kept(), c.traffic.requests.length]).toEqual([0, [], sent]);
      answer();
      await coming;
      const asked = c.traffic.requests.length;
      let atSheet = -1;
      expect(await addMany({ ...deps(), sign: (challenge) => ((atSheet = c.traffic.requests.length), founding.assertHashed(challenge)) }, publisher, batch!, store())).toBe('added');
      expect(atSheet).toBe(asked);
    } finally {
      setSystemTime();
    }
  });

  test('a lost answer to a batch that landed: the next read finds its links and confirms them', async () => {
    const { batch } = await prepared();
    expect(await addMany(deps(lost(true)), publisher, batch!, store())).toBe('no-answer');
    expect(isWaiting(kept())).toBe(true);
    expect(await settled(0)).toBe(false);
    expect(states()).toEqual(Array(3).fill([false, 1]));
    expect(lacks((await read()).listing, shelf(), [])).toEqual({ missing: [], left: 0 });
  });

  test('a lost answer to one that did not: its links are kept for six minutes, then dropped, and the issues are offered again', async () => {
    const first = issues[0]!;
    const reused = await shorten(deps(), { publisher, link: first.link, publicationId: list.publicationId, editionId: first.editionId, expiresAt: null, linkKeys: first.linkKeys, list: null }, store());
    const { batch } = await prepared();
    expect(await addMany(deps(lost(false)), publisher, batch!, store())).toBe('no-answer');
    expect([await settled(5), kept().length]).toEqual([true, 3]);
    expect(await settled(7)).toBe(false);
    expect(kept()).toEqual([reused]);
    const next = await prepared();
    expect([next.missing, next.batch!.items.map((item) => item.made)]).toEqual([3, [false, true, true]]);
    expect(await addMany(deps(), publisher, next.batch!, store())).toBe('added');
    expect(await shown()).toEqual(ids(issues));
  });

  test('a link that landed and was then taken off the list, or removed, by another device: the first is kept and reused, the second dropped', async () => {
    const { batch } = await prepared();
    expect(await addMany(deps(lost(true)), publisher, batch!, store())).toBe('no-answer');
    const [off, removed] = [batch!.links[0]!.slug, batch!.links[1]!.slug];
    await unlist(deps(), publisher, off);
    await removeShortLink(deps(), publisher, removed);
    expect(await settled(7)).toBe(false);
    const mine = new Map(kept().map((link) => [link.slug, link]));
    expect([mine.size, mine.has(removed), mine.get(off)!.listed, mine.get(off)!.unconfirmed]).toEqual([2, false, null, undefined]);
    const { missing } = lacks((await read()).listing, shelf(), []);
    const next = await prepared(missing);
    expect(next.batch!.items.map(({ slug, made }) => [slug === off, made])).toEqual([[true, false], [false, true]]);
    expect(await addMany(deps(), publisher, next.batch!, store())).toBe('added');
    expect(await shown()).toEqual(ids(issues));
  });

  test('an answer about a row that does not tell keeps the link and is the last one asked for', async () => {
    const { batch } = await prepared();
    expect(await addMany(deps(lost(false)), publisher, batch!, store())).toBe('no-answer');
    const mute: [string, () => Response][] = [
      ['a 200 cut short', () => new Response('{"kind":"issue","ciph', { status: 200 })],
      ['a 200 without its bytes', () => Response.json({ kind: 'issue' })],
      ['offline', () => { throw new TypeError('offline'); }],
      ['a limit', () => Response.json({ error: 'rate-limited' }, { status: 429 })],
      ['a fault', () => new Response('', { status: 500 })],
      ['a 404 that is not the Worker\'s', () => new Response('Not Found', { status: 404 })],
    ];
    for (const [what, answer] of mute) {
      let asked = 0;
      const d = deps((async (input: string, init?: RequestInit) => (String(input).endsWith('/items') ? studioFetch(c)(input, init) : (asked++, answer()))) as typeof fetch);
      expect([what, await settled(7, d), asked, kept().length]).toEqual([what, true, 1, 3]);
    }
  });

  test('words that are another issue\'s in the same list do not confirm a link: its own row has other bytes, so it is dropped', async () => {
    const { batch } = await prepared([issues[0]!]);
    expect(await addMany(deps(), publisher, batch!, store())).toBe('added');
    const theirs = kept()[0]!;
    store().keep({ ...theirs, ciphertext: anyId(), editionId: issues[1]!.editionId, unconfirmed: true, createdAt: new Date().toISOString() });
    expect([await settled(0), states()]).toEqual([true, [[true, 1]]]);
    expect([await settled(7), kept()]).toEqual([false, []]);
  });

  test('a link another tab removed or confirmed while its row was asked for is left as that tab left it', async () => {
    const { batch } = await prepared([issues[0]!, issues[1]!]);
    expect(await addMany(deps(lost(false)), publisher, batch!, store())).toBe('no-answer');
    const [a, b] = batch!.links.map((link) => link.slug);
    const d = deps((async (input: string, init?: RequestInit) => {
      if (String(input) === `/s/api/${a}` || String(input) === `/s/api/${b}`) {
        const { unconfirmed, ...confirmed } = kept().find((link) => link.slug === b) ?? kept()[0]!;
        store().keep(confirmed);
      }
      return studioFetch(c)(input, init);
    }) as typeof fetch);
    await settled(7, d);
    expect(kept().map(({ slug, unconfirmed }) => [slug, unconfirmed])).toEqual([[b, undefined]]);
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
    const { listing } = await readList(deps(studioFetch(c), second), list.slug, open);
    expect([...listing.entries.keys()].sort()).toEqual(ids(issues));
    expect(lacks(listing, shelf(), [])).toEqual({ missing: [], left: 0 });
    // Issues it knows by number alone are listed too; one the list lacks cannot be added from there.
    expect(lacks(listing, [], [1, 2, 3, 4])).toEqual({ missing: [], left: 1 });
  });

  test('the list lacks what the reader does not show: an entry that fails its check, or one of two that claim a number', async () => {
    const offered = async () => {
      const { missing, left } = lacks((await read()).listing, shelf().reverse(), []);
      return [missing.map((issue) => issue.number), left];
    };
    expect(await offered()).toEqual([[1, 2, 3], 0]);
    expect(await addMany(deps(), publisher, (await prepared([issues[0]!, issues[1]!])).batch!, store())).toBe('added');
    expect(await offered()).toEqual([[3], 0]);
    // Another edition under number 2, as a publication continued on two devices makes: the reader shows neither.
    const fork = await links(2, 'added', press.founding, () => LATER, await press.publication(seed));
    expect(await addMany(deps(), publisher, (await prepared([fork[1]!])).batch!, store())).toBe('added');
    expect(await shown()).toEqual(ids([issues[0]!, issues[1]!, fork[1]!]));
    expect(await offered()).toEqual([[3], 1]);
    // A browser that knows the three by number alone counts the hidden one too.
    expect(lacks((await read()).listing, [], [1, 2, 3]).left).toBe(2);
  });

  test('an issue whose text the reader would not show does not count as listed', async () => {
    const record = await press.publication(seed);
    const [edition] = await press.editions(record, 1);
    const document = { ...edition!.document, html: '<p>Hello</p><script>alert(1)</script>' };
    const { recordHash2 } = await import('../../packages/protocol/src/v2/types');
    const bad = { ...edition!, document, edition: { ...edition!.edition, documentHash: await recordHash2(document) } };
    const state = await press.state([bad], { authorityChain: press.chains.added });
    const link = await encodeLinkUrl(await state.link(1));
    // Sound in every other way: only the content policy refuses it. Studio learns that from its own export too, and does not offer it.
    const author = (url: string) => ({ projectId: 'project', call2: async () => ({ url }) }) as never;
    const page = { ...site, readerOrigin: READER } as never;
    expect(await exportedLink(author(link), { publicationId: list.publicationId }, 'edition', page)).toMatchObject({ link, shown: false });
    expect(await exportedLink(author(issues[0]!.link), { publicationId: list.publicationId }, 'edition', page)).toMatchObject({ shown: true });
    expect([await verify(link.split('#')[1]!), await verifierOf(page)(link.split('#')[1]!)]).toEqual([null, null]);
    const { batch } = await prepared([{ ...issues[0]!, link, editionId: state.head.publicationId }]);
    expect(await addMany(deps(), publisher, batch!, store())).toBe('added');
    const { digests, listing } = await read();
    expect([digests.size, listing.entries.size]).toEqual([1, 0]);
  });

  test('a short link made by itself for an issue that expires is reused: its leaf has the expiry its row was made with', async () => {
    const [issue] = await links(1, 'added', press.founding, () => LATER, await press.publication(seed));
    expect(issue!.expiresAt).toBe(LATER);
    const { link, editionId, expiresAt, linkKeys } = issue!;
    const made = await shorten(deps(), { publisher, link, publicationId: list.publicationId, editionId, expiresAt, linkKeys, list: null }, store());
    const { batch } = await prepared([issue!]);
    expect(batch!.items.map(({ slug, made: isNew }) => [slug, isNew])).toEqual([[made.slug, false]]);
    expect(await addMany(deps(), publisher, batch!, store())).toBe('added');
    expect(await shown()).toEqual([editionId]);
  });

  test('a list one page of which does not load is not read in part', async () => {
    const { op, items } = await manyOp(list, await Promise.all(Array.from({ length: 50 }, () => sealed(16_000))));
    expect((await c.write(me(), op, { items })).status).toBe(200);
    expect((await read()).digests.size).toBe(50);
    const cut = (async (input: string, init?: RequestInit) => (String(input).includes('?after=') ? Response.json({ error: 'unavailable' }, { status: 503 }) : studioFetch(c)(input, init))) as typeof fetch;
    await expect(readList(deps(cut), list.slug, open)).rejects.toMatchObject({ code: 'unavailable' });
  });

  test('sixty issues are two batches: fifty in order, and the same button then adds the other ten', async () => {
    const sixty = await links(60, 'added', press.founding, undefined, await press.publication(seed));
    const first = await prepared(lacks((await read()).listing, shelf(sixty), []).missing);
    expect([first.missing, first.batch!.links.map((link) => link.editionId)]).toEqual([60, sixty.slice(0, 50).map((issue) => issue.editionId)]);
    expect(await addMany(deps(), publisher, first.batch!, store())).toBe('added');
    const second = await prepared(lacks((await read()).listing, shelf(sixty), []).missing);
    expect([second.missing, second.batch!.links.map((link) => link.editionId)]).toEqual([10, sixty.slice(50).map((issue) => issue.editionId)]);
    expect(await addMany(deps(), publisher, second.batch!, store())).toBe('added');
    expect(await shown()).toEqual(ids(sixty));
    expect(sheets).toBe(2);
  });

  test('a batch fits the body the Worker takes', async () => {
    const many = (link: string) => Array.from({ length: 60 }, (_, i) => ({ ...issues[0]!, link, editionId: `edition-${i}` }));
    // The longest link there is: 32,768 characters.
    const large = await prepared(many(`${READER}/read#v=2&p=${'x'.repeat(32_733)}`));
    expect(large.missing).toBe(60);
    const held = large.batch!.items.length;
    expect(held).toBeGreaterThan(30);
    expect(held).toBeLessThan(50);
    expect(await addMany(deps(), publisher, large.batch!, store())).toBe('added');
    expect(c.traffic.requests.at(-1)!.length).toBeLessThanOrEqual(MAX_BODY_BYTES);
  });

  test('a batch ends where its issues no longer share a key, and is signed by the one they share; an issue with no link, or no key here, is left out', async () => {
    const both: ShortDeps = { ...deps(), keys: [second.key.keyId, founding.key.keyId], sign: (challenge, keyId) => (sheets++, (keyId === second.key.keyId ? second : founding).assertHashed(challenge)) };
    // Three frozen key histories of one publication: the first key alone, both, the second alone.
    const record = await press.publication(seed);
    const one = (await links(1, 'founded', press.founding, undefined, record))[0]!;
    const two = (await links(2, 'added', press.founding, undefined, record))[1]!;
    const three = (await links(3, 'retired', press.second, undefined, record))[2]!;
    expect([one, two, three].map((issue) => issue.linkKeys.length)).toEqual([1, 2, 1]);
    const stranger = { ...one, editionId: 'stranger', linkKeys: [anyId()] };
    const first = await prepared([two, null, stranger, one, three], [], both);
    expect([first.missing, first.left, first.batch!.links.map((link) => link.editionId)]).toEqual([3, 2, [two.editionId, one.editionId]]);
    expect(await addMany(both, publisher, first.batch!, store())).toBe('added');
    expect(await shown()).toEqual(ids([one, two]));
    const rest = await prepared([three], [], both);
    expect(await addMany(both, publisher, rest.batch!, store())).toBe('added');
    expect(await shown()).toEqual(ids([one, two, three]));
  });

  test('a short link is reused only when it is confirmed and a key here can list it', async () => {
    const link = { ...(await prepared()).batch!.links[0]!, createdAt: '2026-12-31T00:00:00.000Z', listed: null };
    const made = async (held: KeptShortLink) => (await prepared([issues[0]!], [held])).batch!.items[0]!.made;
    expect([await made(link), await made({ ...link, unconfirmed: true }), await made({ ...link, linkKeys: [anyId()] })]).toEqual([false, true, true]);
  });
});
