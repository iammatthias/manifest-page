// Short links through the built Worker (DESIGN 34.5, 34.13): the route table on both hosts before
// document negotiation, the /s/ page's headers, and one write and read over HTTP into the Worker's
// own local D1. Starts its own `wrangler dev` on SHORT_PORT (default 8881) from the local build
// (`bun run build`), with a synthetic admin key and nonce secret passed as variables, and stops it.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Subprocess } from 'bun';
import { encodeBase64Url } from '../../packages/protocol/src';
import { invitedTag } from '../../apps/web/src/short/invited';
import { decryptIssue, encryptIssue, newKey, randomSlug } from '../../apps/web/src/short/crypto';
import { challengeJson } from '../../apps/web/src/short/shape';
import { shorten, type LinkStore, type ShortDeps } from '../../apps/web/src/short/client';
import { putOp, signer, type Signer } from '../unit/short-fixtures';

type Row = { kind: string; ciphertext: string };

const PORT = Number(process.env['SHORT_PORT'] ?? 8881);
const reader = `http://manifest.localhost:${PORT}`;
const studio = `http://studio.manifest.localhost:${PORT}`;
const WEB = join(import.meta.dir, '../../apps/web');
// Synthetic: made for this test, never a passkey.
const ADMIN_KEY = { d: '4FLPf3ap1qRhpjVpbJoCI-u-Vrngz6G83pSdvjiE8Sw', x: '2TNS1ABS5deSTdcT9kyBeQQfEti2A7dpxy3MQllvcvE', y: 'bqpjo32484N2A3gcwjaAEGmvDEoo9wvCWny2kkTMNx4' };
const ADMIN = 'QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE';
const MARKDOWN = { Accept: 'text/markdown' };

let server: Subprocess;
let state: string;
let admin: Signer;

beforeAll(async () => {
  admin = await signer(ADMIN_KEY, { origin: studio, rpId: 'studio.manifest.localhost' });
  state = mkdtempSync(join(tmpdir(), 'manifest-short-worker-'));
  const admins = JSON.stringify([{ publisher: ADMIN, keys: [admin.key] }]);
  server = Bun.spawn(
    ['./node_modules/.bin/wrangler', 'dev', '--config', 'dist/server/wrangler.json', '--ip', '127.0.0.1', '--port', String(PORT), '--inspector-port', String(PORT + 1000), '--persist-to', state, '--var', `SHORT_LINK_ADMINS:${admins}`, '--var', 'SHORT_NONCE_KEY:synthetic nonce key'],
    { cwd: WEB, stdout: 'ignore', stderr: 'ignore' },
  );
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${reader}/`).then(() => true, () => false)) return;
    await Bun.sleep(1000);
  }
  throw new Error(`wrangler dev did not answer on ${PORT}`);
}, 90_000);

afterAll(async () => {
  server?.kill();
  await server?.exited;
  rmSync(state, { recursive: true, force: true });
});

const get = (url: string, init: RequestInit = {}) => fetch(url, { redirect: 'manual', ...init });
const post = (url: string, body: unknown, origin: string | null = studio) =>
  get(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body) });

describe('the /s/ page', () => {
  test('is HTML under the /read policy and noindex, even when Markdown is asked for', async () => {
    const slug = randomSlug();
    const page = await get(`${reader}/s/${slug}`, { headers: MARKDOWN });
    const read = await get(`${reader}/read`);
    expect(page.status).toBe(200);
    expect(page.headers.get('Content-Type')).toStartWith('text/html');
    expect(await page.text()).toContain('data-short');
    expect(page.headers.get('Content-Security-Policy')).toBe(read.headers.get('Content-Security-Policy'));
    expect(page.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    expect((await get(`${reader}/s/${slug}`, { method: 'HEAD' })).status).toBe(200);
    expect((await get(`${reader}/s/${slug}`, { method: 'POST' })).status).toBe(405);
  });

  test('every other /s/ path is a plain 404, never a negotiated document', async () => {
    for (const path of ['/s', '/s/', '/s/apple-brick', '/s/Apple-brick-cloud', '/s/apple-brick-cloud/', '/s/api/nonce']) {
      const response = await get(reader + path, { headers: MARKDOWN });
      expect([path, response.status, response.headers.get('Content-Type')]).toEqual([path, 404, 'text/plain; charset=utf-8']);
    }
    expect((await get(`${studio}/s/${randomSlug()}`, { headers: MARKDOWN })).status).toBe(404);
  });
});

describe('the API', () => {
  test('answers JSON with no-store, whatever Accept says', async () => {
    const missing = await get(`${reader}/s/api/${randomSlug()}`, { headers: MARKDOWN });
    expect(missing.status).toBe(404);
    expect(missing.headers.get('Cache-Control')).toBe('no-store');
    expect(missing.headers.get('Content-Type')).toStartWith('application/json');
    expect(await missing.json()).toEqual({ error: 'not-found' });
    expect((await get(`${reader}/s/api/${randomSlug()}?x=1`, { headers: MARKDOWN })).status).toBe(400);
  });

  test('the list of who is invited is on Studio alone', async () => {
    expect((await get(`${reader}/s/api/invited`)).status).toBe(404);
    expect(await (await get(`${studio}/s/api/invited`)).json()).toEqual({ invited: [await invitedTag(ADMIN)] });
  });

  test('takes nonces and writes on Studio alone, from its own origin, for a publisher it knows', async () => {
    expect((await post(`${reader}/s/api/nonce`, { publisher: ADMIN })).status).toBe(404);
    expect((await post(`${studio}/s/api/nonce`, { publisher: ADMIN }, null)).status).toBe(403);
    expect((await post(`${studio}/s/api/nonce`, { publisher: ADMIN }, reader)).status).toBe(403);
    expect(await (await post(`${studio}/s/api/nonce`, { publisher: encodeBase64Url(new Uint8Array(32)) })).json()).toEqual({ error: 'not-allowed' });
    expect(await (await post(`${studio}/s/api/nonce`, { publisher: ADMIN })).json()).toMatchObject({ admin: true, keyIds: [admin.key.keyId] });
  });

  test('an issue written through Studio is read back through the reader host, and the key never travelled', async () => {
    const slug = randomSlug();
    const key = newKey();
    const fragment = 'v=2&p=synthetic-fragment';
    const ciphertext = await encryptIssue(key, slug, fragment);
    const op = await putOp(slug, ciphertext);
    const { nonce } = (await (await post(`${studio}/s/api/nonce`, { publisher: ADMIN })).json()) as { nonce: string };
    const challenge = challengeJson({ purpose: 'short-write', v: 1, environment: 'local', publisher: ADMIN, keyId: admin.key.keyId, nonce, op });
    const body = { publisher: ADMIN, keyId: admin.key.keyId, nonce, op, ciphertext: encodeBase64Url(ciphertext), assertion: await admin.assert(challenge) };
    expect(JSON.stringify(body)).not.toContain(encodeBase64Url(key));
    const written = await post(`${studio}/s/api/write`, body);
    expect(written.status).toBe(200);
    expect((await post(`${studio}/s/api/write`, body)).status).toBe(401);
    const row = (await (await get(`${reader}/s/api/${slug}`)).json()) as Row;
    expect(row.kind).toBe('issue');
    expect(await decryptIssue(key, slug, new Uint8Array(Buffer.from(row.ciphertext, 'base64url')))).toBe(fragment);
    // Studio asks for a row by itself when an answer was lost.
    expect(await (await get(`${studio}/s/api/${slug}`)).json()).toEqual(row);
  });
});

test("Studio's own client shortens a link the reader host gives back, and no request it makes holds the key, the link or what it links to", async () => {
  const sent: string[] = [];
  const fragment = 'v=2&p=synthetic-secret-fragment';
  const deps: ShortDeps = {
    fetch: (async (path: string, init: RequestInit) => {
      const request = new Request(studio + path, { ...init, headers: { ...(init.headers as Record<string, string>), Origin: studio } });
      sent.push(`${request.method} ${request.url}\n${[...request.headers].map((pair) => pair.join(': ')).join('\n')}\n${await request.clone().text()}`);
      return fetch(request);
    }) as unknown as typeof fetch,
    environment: 'local',
    readerOrigin: reader,
    keys: [admin.key.keyId],
    sign: (challenge) => admin.assertHashed(challenge),
  };
  const store: LinkStore = { keep: () => {}, drop: () => {}, has: () => false };
  const link = await shorten(deps, { publisher: ADMIN, link: `${reader}/read#${fragment}`, publicationId: 'local-publication', editionId: 'local-edition', expiresAt: null, linkKeys: [admin.key.keyId], list: null }, store);
  const url = new URL(link.url);
  expect(`${url.origin}${url.pathname}`).toBe(`${reader}/s/${link.slug}`);
  const row = (await (await get(`${reader}/s/api/${link.slug}`)).json()) as Row;
  const key = new Uint8Array(Buffer.from(url.hash.slice('#k='.length), 'base64url'));
  expect(await decryptIssue(key, link.slug, new Uint8Array(Buffer.from(row.ciphertext, 'base64url')))).toBe(fragment);
  expect(sent.map((request) => request.split('\n')[0])).toEqual([`POST ${studio}/s/api/nonce`, `POST ${studio}/s/api/write`]);
  for (const secret of [link.key, Buffer.from(key).toString('hex'), Buffer.from(key).toString('base64'), fragment, encodeBase64Url(new TextEncoder().encode(fragment)), 'local-publication', 'local-edition']) expect(sent.join('\n')).not.toContain(secret);
});

describe('/admin', () => {
  test('is a Studio page, noindex, with no trailing slash and nothing on the reader host', async () => {
    const page = await get(`${studio}/admin`);
    expect(page.status).toBe(200);
    expect(page.headers.get('Content-Type')).toStartWith('text/html');
    expect(page.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    expect((await get(`${studio}/admin/`)).status).toBe(404);
    expect((await get(`${reader}/admin`)).status).toBe(404);
  });
});
