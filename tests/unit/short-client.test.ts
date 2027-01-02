// Studio's side of a short link (DESIGN 34.4, 34.6, 34.15, 34.17 items 1 to 3) over the real handler and a real
// local D1: an answer that is lost, a browser that cannot save, and an account the Worker refused.
import { afterAll, beforeAll, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { dropLink, keptLinks, linkStore } from '../../apps/web/src/studio/short/kept';
import { isSettled, listOn, ShortError, shorten, warm, type ShortDeps, type ShortenInput } from '../../packages/short/src/client';
import { listSecrets } from '../../packages/short/src/crypto';
import { adminsText, anyId, client, ENVIRONMENT, localD1, openLimiter, pageStorage, READER, signer, studioFetch, type Client, type Signer } from './short-fixtures';

const PROJECT = 'project';
let d1: Awaited<ReturnType<typeof localD1>>;
let admin: { publisher: string; signer: Signer };
let c: Client;
let signed = 0;
let storage: ReturnType<typeof pageStorage>;

beforeAll(async () => {
  d1 = await localD1();
  storage = pageStorage();
});
afterAll(async () => {
  storage.restore();
  await d1.dispose();
});
beforeEach(async () => {
  storage.held.clear();
  storage.full = false;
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

const store = () => linkStore(PROJECT);
const kept = () => keptLinks(PROJECT).map(({ slug, unconfirmed }) => [slug, unconfirmed ?? false]);
/** The Worker takes each write, and the page sees `after` in place of its answer. */
const wire = (after: () => Response) => (async (input: string, init?: RequestInit) => {
  const response = await studioFetch(c)(input, init);
  return String(input) === '/s/api/write' ? after() : response;
}) as typeof fetch;
const lost = () => {
  throw new TypeError('connection lost');
};

test('a link is saved with its key before it is sent, and confirmed by the answer', async () => {
  const real = studioFetch(c);
  let atSend: unknown;
  const watched = (async (input: string, init?: RequestInit) => {
    if (String(input) === '/s/api/write') atSend = keptLinks(PROJECT);
    return real(input, init);
  }) as typeof fetch;
  const link = await shorten(deps(watched), issue(), store());
  expect(atSend).toEqual([{ ...link, unconfirmed: true }]);
  expect(keptLinks(PROJECT)).toEqual([link]);
  expect(link.unconfirmed).toBeUndefined();
});

test.each([
  ['no answer', lost],
  ['a fault with no code', () => new Response('Internal Server Error', { status: 500 })],
  ['the Worker saying it is unavailable', () => Response.json({ error: 'unavailable' }, { status: 503 })],
])('%s: the link stays, unconfirmed, and is not sent again; the next tap makes another beside it', async (_, after) => {
  const first = await shorten(deps(wire(after)), issue(), store());
  expect([first.unconfirmed, signed, await rows()]).toEqual([true, 1, [first.slug]]);
  const second = await shorten(deps(), issue(), store());
  expect(signed).toBe(2);
  expect((await rows()).sort()).toEqual([first.slug, second.slug].sort());
  expect(Object.fromEntries(kept())).toEqual({ [first.slug]: true, [second.slug]: false });
});

test('a refusal takes the link out again', async () => {
  const list = { ...(await listSecrets(anyId(), anyId())), generation: 4 };
  await expect(shorten(deps(), issue({ list }), store())).rejects.toMatchObject({ code: 'list-changed' });
  expect([signed, kept(), await rows()]).toEqual([1, [], []]);
});

test('words already used are given up for new ones, and only the link that was made is kept', async () => {
  let refusals = 0;
  const real = studioFetch(c);
  const taken = (async (input: string, init?: RequestInit) => (String(input) === '/s/api/write' && refusals++ === 0 ? Response.json({ error: 'slug-taken' }, { status: 409 }) : real(input, init))) as typeof fetch;
  const link = await shorten(deps(taken), issue(), store());
  expect([signed, kept(), await rows()]).toEqual([2, [[link.slug, false]], [link.slug]]);
});

test('words this device already has a link for are never saved over', async () => {
  const first = await shorten(deps(), issue(), store());
  const asked: string[] = [];
  const clashing = { ...store(), has: (slug: string) => asked.push(slug) === 1 };
  const second = await shorten(deps(), issue(), clashing);
  expect(asked).toHaveLength(2);
  expect(second.slug).toBe(asked[1]!);
  expect([store().has(first.slug), store().has(asked[0]!)]).toEqual([true, false]);
});

test('an unconfirmed link is not known to be gone until its nonce has run out', async () => {
  const link = await shorten(deps(wire(lost)), issue(), store());
  const made = Date.parse(link.createdAt);
  expect([isSettled(link, made + 5 * 60_000), isSettled(link, made + 7 * 60_000)]).toEqual([false, true]);
  const { unconfirmed: _, ...confirmed } = link;
  expect(isSettled(confirmed, made)).toBe(true);
});

test('each attempt is timed once its nonce is here, so a slow nonce, or new words after a clash, cannot make a link look settled while it may still land', async () => {
  const start = Date.parse('2026-12-31T12:00:00.000Z');
  const answered: number[] = [];
  const stamped: string[] = [];
  let refusals = 0;
  const slow = (async (input: string, init?: RequestInit) => {
    if (String(input) === '/s/api/write' && refusals++ === 0) return Response.json({ error: 'slug-taken' }, { status: 409 });
    const response = await studioFetch(c)(input, init);
    if (String(input) === '/s/api/nonce') {
      setSystemTime(Date.now() + 7 * 60_000);
      answered.push(Date.now());
    }
    return response;
  }) as typeof fetch;
  try {
    setSystemTime(start);
    const real = store();
    const link = await shorten(deps(slow), issue(), { ...real, keep: (kept) => (kept.unconfirmed && stamped.push(kept.createdAt), real.keep(kept)) });
    expect(answered).toEqual([start + 7 * 60_000, start + 14 * 60_000]);
    expect(stamped.map(Date.parse)).toEqual(answered);
    expect(Date.parse(link.createdAt)).toBe(answered[1]!);
  } finally {
    setSystemTime();
  }
});

test('a link whose second save fails is given as unconfirmed, with its key kept', async () => {
  const real = store();
  const link = await shorten(deps(), issue(), { ...real, keep: (kept) => { if (!kept.unconfirmed) throw new ShortError('not-kept', 0); real.keep(kept); } });
  expect(link.unconfirmed).toBe(true);
  expect(kept()).toEqual([[link.slug, true]]);
  expect((await rows()).length).toBe(1);
});

test('a cancelled passkey sheet leaves nothing', async () => {
  const cancels = { ...deps(), sign: () => Promise.reject(new DOMException('', 'NotAllowedError')) };
  await expect(shorten(cancels, issue(), store())).rejects.toBeInstanceOf(DOMException);
  expect([kept(), await rows()]).toEqual([[], []]);
});

test('a listed link is signed by a key its issue names, when the device has another too', async () => {
  const other = await signer();
  c.env = { ...c.env, SHORT_LINK_ADMINS: adminsText([{ publisher: admin.publisher, keys: [other.key, admin.signer.key] }]) };
  const asked: string[] = [];
  const both: ShortDeps = { ...deps(), keys: [other.key.keyId, admin.signer.key.keyId], sign: (challenge, keyId) => (asked.push(keyId), admin.signer.assertHashed(challenge)) };
  const list = await listSecrets(anyId(), anyId());
  const on = await listOn({ ...both, keys: [admin.signer.key.keyId] }, admin.publisher, list, 0);
  asked.length = 0;
  const link = await shorten(both, issue({ list: { ...list, generation: on.generation } }), store());
  expect([asked, link.listed]).toEqual([[admin.signer.key.keyId], on.generation]);
});

test('a browser that cannot save the link sends nothing and asks for no passkey', async () => {
  storage.full = true;
  await expect(shorten(deps(), issue(), store())).rejects.toMatchObject({ code: 'not-kept' });
  expect([signed, await rows()]).toEqual([0, []]);
});

test('each link has a storage key of its own, so what one tab saves does not depend on what it read before', async () => {
  const [a, b] = [await shorten(deps(), issue(), store()), await shorten(deps(), issue({ editionId: 'other' }), store())];
  expect([...storage.held.keys()].sort()).toEqual([a, b].map(({ slug }) => `manifest.studio.short-links.${PROJECT}.${slug}`).sort());
  dropLink(PROJECT, a.slug);
  expect(keptLinks(PROJECT)).toEqual([b]);
  expect(keptLinks('another')).toEqual([]);
});

test('once the Worker has refused an account, by a write or by a nonce, the page asks for no more nonces', async () => {
  await warm(deps(), admin.publisher);
  c.env = { ...c.env, SHORT_LINK_ADMINS: '' };
  await expect(shorten(deps(), issue(), store())).rejects.toMatchObject({ code: 'not-allowed' });
  const sent = c.traffic.requests.length;
  expect(await warm(deps(), admin.publisher)).toBeNull();
  expect(c.traffic.requests.length).toBe(sent);

  const stranger = anyId();
  expect(await warm(deps(), stranger)).toBeNull();
  const again = c.traffic.requests.length;
  // The first tap takes the answer that was waiting; the second finds none waiting.
  await expect(shorten(deps(), issue({ publisher: stranger }), store())).rejects.toMatchObject({ code: 'not-allowed' });
  await expect(shorten(deps(), issue({ publisher: stranger }), store())).rejects.toMatchObject({ code: 'not-allowed' });
  expect(c.traffic.requests.length).toBe(again);
});
