// Studio's side of a short link (DESIGN 34.4, 34.6, 34.14 item 4, 34.15) over the real handler and a real
// local D1: an answer that is lost, a browser that cannot save, and an account the Worker refused.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { keepLink, keptLinks, putStore, unansweredPut } from '../../apps/web/src/studio/short/kept';
import { ShortError, shorten, warm, type ShortDeps, type ShortenInput } from '../../apps/web/src/short/client';
import { listSecrets } from '../../apps/web/src/short/crypto';
import { adminsText, anyId, client, ENVIRONMENT, localD1, openLimiter, READER, signer, studioFetch, type Client, type Signer } from './short-fixtures';

const PROJECT = 'project';
let d1: Awaited<ReturnType<typeof localD1>>;
let admin: { publisher: string; signer: Signer };
let c: Client;
let signed = 0;
let full = false;
const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

beforeAll(async () => {
  d1 = await localD1();
});
afterAll(async () => {
  if (before) Object.defineProperty(globalThis, 'localStorage', before);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
  await d1.dispose();
});
beforeEach(async () => {
  const held = new Map<string, string>();
  const storage = {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      held.set(key, value);
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  full = false;
  signed = 0;
  admin = { publisher: anyId(), signer: await signer() };
  c = client({ SHORT: d1.db, SHORT_LIMIT_WRITE: openLimiter, SHORT_LIMIT_READ: openLimiter, SHORT_NONCE_KEY: 'nonce key for tests', SHORT_LINK_ADMINS: adminsText([{ publisher: admin.publisher, keys: [admin.signer.key] }]) });
});

const deps = (send = studioFetch(c)): ShortDeps => ({
  fetch: send,
  environment: ENVIRONMENT,
  readerOrigin: READER,
  keys: [admin.signer.key.keyId],
  sign: (challenge) => (signed++, admin.signer.assertHashed(challenge)),
});
const issue = (more: Partial<ShortenInput> = {}): ShortenInput => ({ publisher: admin.publisher, link: `${READER}/read#v=2&p=issue`, publicationId: 'publication', editionId: 'edition', expiresAt: null, linkKeys: [admin.signer.key.keyId], list: null, ...more });
const rows = async () => (await d1.db.prepare('SELECT slug FROM short WHERE publisher = ?').bind(admin.publisher).all<{ slug: string }>()).results.map((row) => row.slug);

test('a put whose answer was lost is sent again as it was: one row, the same link, and no screen shows it before the answer', async () => {
  const real = studioFetch(c);
  const loses = (async (input: string, init?: RequestInit) => {
    const response = await real(input, init);
    if (String(input) === '/s/api/write') throw new TypeError('connection lost');
    return response;
  }) as typeof fetch;
  await expect(shorten(deps(loses), issue(), putStore(PROJECT))).rejects.toMatchObject({ code: 'network' });
  const [made] = await rows();
  const held = unansweredPut(PROJECT, 'edition');
  expect(held?.link.slug).toBe(made!);
  expect(keptLinks(PROJECT)).toEqual([]);
  expect(unansweredPut(PROJECT, 'another edition')).toBeNull();

  const { link, op } = await shorten(deps(), issue({ link: `${READER}/read#v=2&p=issue-exported-again` }), putStore(PROJECT), held);
  keepLink(PROJECT, { ...link, listed: op.listGeneration });
  expect(await rows()).toEqual([made!]);
  expect(keptLinks(PROJECT).map(({ slug, key }) => [slug, key])).toEqual([[made!, held!.link.key]]);
  expect(unansweredPut(PROJECT, 'edition')).toBeNull();
});

test('a browser that cannot save the put sends nothing and asks for no passkey', async () => {
  full = true;
  await expect(shorten(deps(), issue(), putStore(PROJECT))).rejects.toMatchObject({ code: 'not-kept' });
  expect([signed, await rows()]).toEqual([0, []]);
});

test('a link that was made but could not be saved reports so, and its put is still there to send again', async () => {
  const { link } = await shorten(deps(), issue(), putStore(PROJECT));
  full = true;
  expect(() => keepLink(PROJECT, { ...link, listed: null })).toThrow(ShortError);
  expect(unansweredPut(PROJECT, 'edition')?.link.slug).toBe(link.slug);
});

test('a put the Worker never took is dropped, so the next one starts over', async () => {
  const list = { ...(await listSecrets(anyId(), anyId())), generation: 4 };
  await expect(shorten(deps(), issue({ list }), putStore(PROJECT))).rejects.toMatchObject({ code: 'list-changed' });
  expect(unansweredPut(PROJECT, 'edition')).toBeNull();
});

test('a cancelled passkey sheet drops a put that was never sent, and keeps one that may have a row', async () => {
  const cancels = { ...deps(), sign: () => Promise.reject(new DOMException('', 'NotAllowedError')) };
  await expect(shorten(cancels, issue(), putStore(PROJECT))).rejects.toBeInstanceOf(DOMException);
  expect(unansweredPut(PROJECT, 'edition')).toBeNull();
  const put = await shorten(deps(), issue(), putStore(PROJECT));
  await expect(shorten(cancels, issue(), putStore(PROJECT), put)).rejects.toBeInstanceOf(DOMException);
  expect(unansweredPut(PROJECT, 'edition')?.link.slug).toBe(put.link.slug);
});

test('once the Worker has refused an account, by a write or by a nonce, the page asks for no more nonces', async () => {
  await warm(deps(), admin.publisher);
  c.env = { ...c.env, SHORT_LINK_ADMINS: '' };
  await expect(shorten(deps(), issue(), putStore(PROJECT))).rejects.toMatchObject({ code: 'not-allowed' });
  const sent = c.traffic.requests.length;
  expect(await warm(deps(), admin.publisher)).toBeNull();
  expect(c.traffic.requests.length).toBe(sent);

  const stranger = anyId();
  expect(await warm(deps(), stranger)).toBeNull();
  const again = c.traffic.requests.length;
  // The first tap takes the answer that was waiting; the second finds none waiting.
  await expect(shorten(deps(), issue({ publisher: stranger }), putStore(PROJECT))).rejects.toMatchObject({ code: 'not-allowed' });
  await expect(shorten(deps(), issue({ publisher: stranger }), putStore(PROJECT))).rejects.toMatchObject({ code: 'not-allowed' });
  expect(c.traffic.requests.length).toBe(again);
});
