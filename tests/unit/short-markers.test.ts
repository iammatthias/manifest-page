// Synthetic markers (DESIGN 34.10, 34.13): Studio's client drives the real handler and classifier
// over a real local D1 through every op, and no request, response or stored row carries the issue's
// link text, an issue key, the list key or the publication's seed, in base64url or in hex.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { encodeBase64Url } from '../../packages/protocol/src';
import { addToList, adminRead, grant, listOff, listOn, listState, purge, removeShortLink, revoke, shorten, unlist, warm, type LinkStore, type ShortDeps } from '../../apps/web/src/short/client';
import { addMany, prepareMany } from '../../apps/web/src/short/many';
import { listSecrets } from '../../apps/web/src/short/crypto';
import { adminsText, anyId, client, dumpTables, ENVIRONMENT, localD1, openLimiter, READER, signer, studioFetch, type Signer } from './short-fixtures';

let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
});
afterAll(() => d1.dispose());

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');
const decodeKey = (key: string) => new Uint8Array(Buffer.from(key, 'base64url'));

test('no link text, issue key, list key or seed reaches a request, a response or a row', async () => {
  const admin = { publisher: anyId(), signer: await signer() };
  const writer = { publisher: anyId(), signer: await signer() };
  const env = { SHORT: d1.db, SHORT_LIMIT_WRITE: openLimiter, SHORT_LIMIT_READ: openLimiter, SHORT_NONCE_KEY: 'nonce key for tests', SHORT_LINK_ADMINS: adminsText([{ publisher: admin.publisher, keys: [admin.signer.key] }]) };
  const c = client(env, Date.now());
  const depsOf = (who: { signer: Signer }): ShortDeps => ({ fetch: studioFetch(c), environment: ENVIRONMENT, readerOrigin: READER, keys: [who.signer.key.keyId], sign: (challenge) => who.signer.assertHashed(challenge) });
  const asAdmin = depsOf(admin);
  const asWriter = depsOf(writer);

  const marker = `MARKER${encodeBase64Url(crypto.getRandomValues(new Uint8Array(24)))}`;
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const list = await listSecrets(encodeBase64Url(seed), anyId());

  await grant(asAdmin, admin.publisher, { publisher: writer.publisher, keys: [writer.signer.key], epoch: 0 }, 0);
  const on = await listOn(asWriter, writer.publisher, list, 0);
  const issue = (n: number) => ({ publisher: writer.publisher, link: `${READER}/read#v=2&p=${marker}${n}`, publicationId: anyId(), editionId: anyId(), expiresAt: null, linkKeys: [writer.signer.key.keyId] });
  // Each state of the tables is read while its rows are live: an ended row no longer holds what it held.
  const rows: string[] = [];
  const store: LinkStore = { keep: () => {}, drop: () => {}, has: () => false };
  const listed = await shorten(asWriter, { ...issue(1), list: { ...list, generation: on.generation } }, store);
  rows.push(await dumpTables(d1.db));
  const unlisted = await shorten(asWriter, { ...issue(2), list: null }, store);
  rows.push(await dumpTables(d1.db));
  await addToList(asWriter, writer.publisher, unlisted, { ...list, generation: on.generation }, decodeKey(unlisted.key));
  rows.push(await dumpTables(d1.db));
  // One op that lists the short link above again and makes another.
  const fresh = { ...issue(3), editionId: anyId() };
  const both = (async function* () {
    yield { ...fresh, editionId: unlisted.editionId };
    yield fresh;
  })();
  const granted = { keyIds: [writer.signer.key.keyId], admin: false, nonce: '' };
  const { batch } = await prepareMany(asWriter, granted, { ...list, generation: on.generation, publicationId: anyId() }, both, [unlisted], store);
  expect(batch!.items.map((item) => item.made)).toEqual([false, true]);
  const many = batch!.links[1]!;
  await warm(asWriter, writer.publisher);
  expect(await addMany(asWriter, writer.publisher, batch!, store)).toBe('added');
  rows.push(await dumpTables(d1.db));
  expect(rows.at(-1)).toContain(many.ciphertext);
  await c.call('GET', 'studio', `/s/api/${on.slug}/items`);
  await unlist(asWriter, writer.publisher, listed.slug);
  expect((await listState(asWriter, writer.publisher, list.locator)).on).toBe(true);
  await removeShortLink(asWriter, writer.publisher, listed.slug);
  await listOff(asWriter, writer.publisher, list, on.generation);
  const grants = await adminRead(asAdmin, admin.publisher);
  const generation = grants.find((row) => row.publisher === writer.publisher)!.generation;
  await revoke(asAdmin, admin.publisher, writer.publisher, generation);
  await purge(asAdmin, admin.publisher, writer.publisher, generation + 1);

  const secrets = { marker, seed: encodeBase64Url(seed), listKey: encodeBase64Url(list.listKey), issueKeys: [listed.key, unlisted.key, many.key] };
  const forbidden = [secrets.marker, secrets.seed, hex(seed), secrets.listKey, hex(list.listKey), ...secrets.issueKeys, ...secrets.issueKeys.map((key) => hex(decodeKey(key)))];
  rows.push(await dumpTables(d1.db));
  const wire = [...c.traffic.requests, ...c.traffic.responses];
  const text = [...wire, ...rows].join('\n');
  expect(rows.slice(0, 3).every((state) => state.includes(unlisted.ciphertext) || state.includes(listed.ciphertext))).toBe(true);
  // Bytes travel and rest in base64url, so every token is also read decoded, at each of its alignments.
  const decoded = [...text.matchAll(/[A-Za-z0-9_-]{8,}/g)].flatMap(([token]) => [0, 1, 2, 3].map((skip) => Buffer.from(token.slice(skip), 'base64url').toString('latin1')));
  const raw = [seed, list.listKey, ...secrets.issueKeys.map(decodeKey)].map((bytes) => Buffer.from(bytes).toString('latin1'));
  const everything = [text, ...decoded].join('\n');
  // The traffic did happen: every op left its bytes, including both ciphertexts.
  expect(wire.some((body) => body.includes('"list-many"') && body.includes(many.slug))).toBe(true);
  expect(wire.length).toBeGreaterThan(20);
  expect(everything).toContain(listed.slug);
  for (const secret of [...forbidden, ...raw]) expect(everything.includes(secret)).toBe(false);
  // And the scan sees a secret when one is there, encoded as the wire encodes bytes.
  expect(decoded.length).toBeGreaterThan(0);
  const planted = encodeBase64Url(new TextEncoder().encode(`xy${marker}`));
  expect([...planted.matchAll(/[A-Za-z0-9_-]{8,}/g)].flatMap(([token]) => [0, 1, 2, 3].map((skip) => Buffer.from(token.slice(skip), 'base64url').toString('latin1'))).some((part) => part.includes(marker))).toBe(true);
});
