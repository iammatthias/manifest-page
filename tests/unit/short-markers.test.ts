// Synthetic markers (DESIGN 34.10, 34.13): Studio's client drives the real handler and classifier
// over a real local D1 through every op, and no request, response or stored row carries the issue's
// link text, an issue key, the list key or the publication's seed, in base64url or in hex.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { encodeBase64Url } from '../../packages/protocol/src';
import { classifyShort } from '../../apps/web/src/short/routes';
import { handleShortApi } from '../../apps/web/src/short/server';
import { addToList, adminRead, grant, listOff, listOn, listState, purge, removeShortLink, revoke, shorten, unlist, type ShortDeps } from '../../apps/web/src/short/client';
import { listSecrets } from '../../apps/web/src/short/crypto';
import { adminsText, anyId, dumpTables, ENVIRONMENT, localD1, openLimiter, READER, RP_ID, signer, STUDIO, type Signer } from './short-fixtures';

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
  const wire: string[] = [];
  const studioFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), STUDIO);
    const method = init?.method ?? 'GET';
    if (typeof init?.body === 'string') wire.push(init.body);
    const route = classifyShort('studio', url, method);
    if (route?.kind !== 'api') throw new Error(`${method} ${url.pathname} is not an API route`);
    const response = await handleShortApi(new Request(url, { ...init, headers: { ...(init?.headers as Record<string, string>), Origin: STUDIO } }), route, { env, environment: ENVIRONMENT, studioOrigin: STUDIO, rpId: RP_ID, now: Date.now() });
    const text = await response.text();
    wire.push(text);
    return new Response(text, { status: response.status, headers: response.headers });
  }) as typeof fetch;
  const depsOf = (who: { signer: Signer }): ShortDeps => ({ fetch: studioFetch, environment: ENVIRONMENT, readerOrigin: READER, keys: [who.signer.key.keyId], sign: (challenge) => who.signer.assertHashed(challenge) });
  const asAdmin = depsOf(admin);
  const asWriter = depsOf(writer);

  const marker = `MARKER${encodeBase64Url(crypto.getRandomValues(new Uint8Array(24)))}`;
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const list = await listSecrets(encodeBase64Url(seed), anyId());

  await grant(asAdmin, admin.publisher, { publisher: writer.publisher, keys: [writer.signer.key], epoch: 0 }, 0);
  const on = await listOn(asWriter, writer.publisher, list, 0);
  const issue = (n: number) => ({ publisher: writer.publisher, link: `${READER}/read#v=2&p=${marker}${n}`, publicationId: anyId(), editionId: anyId(), expiresAt: null, linkKeys: [writer.signer.key.keyId] });
  const listed = await shorten(asWriter, { ...issue(1), list: { ...list, generation: on.generation } });
  const unlisted = await shorten(asWriter, { ...issue(2), list: null });
  await addToList(asWriter, writer.publisher, unlisted, { ...list, generation: on.generation }, decodeKey(unlisted.key));
  await unlist(asWriter, writer.publisher, listed.slug);
  expect((await listState(asWriter, writer.publisher, list.locator)).on).toBe(true);
  await removeShortLink(asWriter, writer.publisher, listed.slug);
  await listOff(asWriter, writer.publisher, list, on.generation);
  const grants = await adminRead(asAdmin, admin.publisher);
  const generation = grants.find((row) => row.publisher === writer.publisher)!.generation;
  await revoke(asAdmin, admin.publisher, writer.publisher, generation);
  await purge(asAdmin, admin.publisher, writer.publisher, generation + 1);

  const secrets = { marker, seed: encodeBase64Url(seed), listKey: encodeBase64Url(list.listKey), issueKeys: [listed.key, unlisted.key] };
  const forbidden = [secrets.marker, secrets.seed, hex(seed), secrets.listKey, hex(list.listKey), ...secrets.issueKeys, ...secrets.issueKeys.map((key) => hex(decodeKey(key)))];
  const text = [...wire, await dumpTables(d1.db)].join('\n');
  // Bytes travel and rest in base64url, so every token is also read decoded, at each of its alignments.
  const decoded = [...text.matchAll(/[A-Za-z0-9_-]{8,}/g)].flatMap(([token]) => [0, 1, 2, 3].map((skip) => Buffer.from(token.slice(skip), 'base64url').toString('latin1')));
  const raw = [seed, list.listKey, ...secrets.issueKeys.map(decodeKey)].map((bytes) => Buffer.from(bytes).toString('latin1'));
  const everything = [text, ...decoded].join('\n');
  // The traffic did happen: every op left its bytes, including both ciphertexts.
  expect(wire.length).toBeGreaterThan(20);
  expect(everything).toContain(listed.slug);
  for (const secret of [...forbidden, ...raw]) expect(everything.includes(secret)).toBe(false);
  // And the scan sees a secret when one is there, encoded as the wire encodes bytes.
  expect(decoded.length).toBeGreaterThan(0);
  const planted = encodeBase64Url(new TextEncoder().encode(`xy${marker}`));
  expect([...planted.matchAll(/[A-Za-z0-9_-]{8,}/g)].flatMap(([token]) => [0, 1, 2, 3].map((skip) => Buffer.from(token.slice(skip), 'base64url').toString('latin1'))).some((part) => part.includes(marker))).toBe(true);
});
