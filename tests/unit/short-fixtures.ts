// Shared by the short-link tests: a real local D1 (wrangler's getPlatformProxy, the same workerd
// SQLite the Worker uses), software P-256 keys that make WebAuthn assertions over a short-link
// challenge, and a client that sends each op to the real handler through the real classifier. Every
// signature here is made by a software key: synthetic, never a passkey ceremony.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildMerkleTree, encodeBase64Url, keyIdOf, sha256 } from '../../packages/protocol/src';
import { rawSignatureToDer } from '../../packages/protocol/test/software-authenticator';
import { getPlatformProxy } from '../../apps/web/node_modules/wrangler';
import { digestOf } from '../../packages/short/src/crypto';
import { classifyShort } from '../../apps/web/src/short/routes';
import { handleShortApi, type ShortContext, type ShortEnv } from '../../apps/web/src/short/server';
import { manyLeafHash } from '../../packages/short/src/proof';
import { challengeJson, type Assertion, type Environment, type ManyItem, type Op, type ShortKey } from '../../packages/short/src/shape';

export const STUDIO = 'https://studio.manifest.page';
export const READER = 'https://manifest.page';
export const RP_ID = 'studio.manifest.page';
export const ENVIRONMENT: Environment = 'production';

/** A fresh local D1 database in a temporary folder, removed by `dispose`. */
export async function localD1(): Promise<{ db: D1Database; dispose(): Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-short-d1-'));
  writeFileSync(join(dir, 'wrangler.json'), JSON.stringify({ name: 'short-test', compatibility_date: '2026-11-01', d1_databases: [{ binding: 'SHORT', database_name: 'short', database_id: 'local' }] }));
  const proxy = await getPlatformProxy<{ SHORT: D1Database }>({ configPath: join(dir, 'wrangler.json'), persist: { path: join(dir, 'state') } });
  return {
    db: proxy.env.SHORT,
    async dispose() {
      await proxy.dispose();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export interface Signer {
  key: ShortKey;
  /** An assertion over `challengeText` as a browser on `origin` returns it. `pad`: spaces added to the client data's JSON. */
  assert(challengeText: string, overrides?: { origin?: string; rpId?: string; flags?: number; type?: string; pad?: number }): Promise<Assertion>;
  /** An assertion over a challenge already hashed, as a browser's get() takes it. */
  assertHashed(challenge: Uint8Array, overrides?: { origin?: string; rpId?: string; flags?: number; type?: string; pad?: number }): Promise<Assertion>;
}

/** A new software key, or the one `fixed` names. `origin` and `rpId` are the defaults its assertions claim. */
export async function signer(fixed?: { d: string; x: string; y: string }, where: { origin: string; rpId: string } = { origin: STUDIO, rpId: RP_ID }): Promise<Signer> {
  const privateKey = fixed
    ? await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', ...fixed }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
    : (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).privateKey;
  const jwk = fixed ?? (await crypto.subtle.exportKey('jwk', privateKey));
  const pair = { privateKey };
  const keyId = await keyIdOf({ alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! });
  const self: Signer = {
    key: { keyId, x: jwk.x!, y: jwk.y! },
    assert: async (challengeText, overrides = {}) => self.assertHashed(await sha256(new TextEncoder().encode(challengeText)), overrides),
    async assertHashed(challenge, overrides = {}) {
      const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: overrides.type ?? 'webauthn.get', challenge: encodeBase64Url(challenge), origin: overrides.origin ?? where.origin, crossOrigin: false }).replace('{', `{${' '.repeat(overrides.pad ?? 0)}`));
      const authenticatorData = new Uint8Array([...(await sha256(new TextEncoder().encode(overrides.rpId ?? where.rpId))), overrides.flags ?? 0x05, 0, 0, 0, 1]);
      const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new Uint8Array([...authenticatorData, ...(await sha256(clientDataJSON))])));
      return { authenticatorData: encodeBase64Url(authenticatorData), clientDataJSON: encodeBase64Url(clientDataJSON), signature: encodeBase64Url(rawSignatureToDer(raw)) };
    },
  };
  return self;
}

/** A publisher ID: any 32 bytes. The server never derives one. */
export const anyId = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));

export const adminsText = (entries: { publisher: string; keys: ShortKey[] }[]) => JSON.stringify(entries);

/** Every request and response body one client saw, for the synthetic-marker scans. */
export interface Traffic {
  requests: string[];
  responses: string[];
}

export interface Client {
  env: ShortEnv;
  traffic: Traffic;
  /** The clock every request reads, epoch milliseconds. Tests move it forward; the database keeps the real one, which ends nonces too. */
  now: number;
  /** Sends any request through the real classifier and handler. */
  handle(host: 'reader' | 'studio', request: Request): Promise<Response>;
  call(method: string, host: 'reader' | 'studio', path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: any }>;
  nonce(publisher: string): Promise<string>;
  /** Signs and sends one op. `bytes` go beside it; `tamper` changes the request after signing. */
  write(who: { publisher: string; signer: Signer }, op: Op, bytes?: { ciphertext?: Uint8Array; wrappedKey?: Uint8Array; items?: ManyItem[] }, options?: { nonce?: string; origin?: string; tamper?: (request: Record<string, unknown>) => void; assertion?: Partial<Parameters<Signer['assert']>[1]> }): Promise<{ status: number; body: any }>;
}

export function client(env: ShortEnv, now = Date.now()): Client {
  const traffic: Traffic = { requests: [], responses: [] };
  const self: Client = {
    env,
    traffic,
    now,
    async handle(host, request) {
      const route = classifyShort(host, new URL(request.url), request.method);
      if (route?.kind !== 'api') throw new Error(`${request.method} ${request.url} on ${host} is not an API route: ${JSON.stringify(route)}`);
      const context: ShortContext = { env: self.env, environment: ENVIRONMENT, studioOrigin: STUDIO, rpId: RP_ID, now: () => self.now };
      return handleShortApi(request, route, context);
    },
    async call(method, host, path, body, headers = {}) {
      const origin = host === 'reader' ? READER : STUDIO;
      const text = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
      if (text) traffic.requests.push(text);
      const request = new Request(new URL(path, origin), { method, body: text ?? null, headers: { 'Content-Type': 'application/json', Origin: STUDIO, ...headers } });
      const response = await self.handle(host, request);
      const answer = await response.text();
      traffic.responses.push(answer);
      if (response.headers.get('Cache-Control') !== 'no-store') throw new Error(`${path} answered without no-store`);
      return { status: response.status, body: answer ? JSON.parse(answer) : null };
    },
    async nonce(publisher) {
      const { status, body } = await self.call('POST', 'studio', '/s/api/nonce', { publisher });
      if (status !== 200) throw new Error(`the nonce was refused: ${status} ${JSON.stringify(body)}`);
      return body.nonce;
    },
    async write(who, op, bytes = {}, options = {}) {
      const nonce = options.nonce ?? (await self.nonce(who.publisher));
      const challenge = challengeJson({ purpose: 'short-write', v: 1, environment: ENVIRONMENT, publisher: who.publisher, keyId: who.signer.key.keyId, nonce, op });
      const request: Record<string, unknown> = {
        publisher: who.publisher,
        keyId: who.signer.key.keyId,
        nonce,
        op,
        ...(bytes.ciphertext ? { ciphertext: encodeBase64Url(bytes.ciphertext) } : {}),
        ...(bytes.wrappedKey ? { wrappedKey: encodeBase64Url(bytes.wrappedKey) } : {}),
        ...(bytes.items ? { items: bytes.items } : {}),
        assertion: await who.signer.assert(challenge, options.assertion ?? {}),
      };
      options.tamper?.(request);
      return self.call('POST', 'studio', '/s/api/write', request, options.origin ? { Origin: options.origin } : {});
    },
  };
  return self;
}

/** Studio's own fetch, answered by the real handler. */
export const studioFetch = (c: Client): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const { status, body } = await c.call(init?.method ?? 'GET', 'studio', String(input), init?.body ?? undefined);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;

/** `db`, calling `then` once, right after the first round trip whose SQL matches `after`: what another request did in between. */
export function interleaved(db: D1Database, after: RegExp, then: () => Promise<unknown>): D1Database {
  let waiting = true;
  const real = new WeakMap<object, { statement: D1PreparedStatement; sql: string }>();
  const trip = async <T>(sql: string, answer: Promise<T>): Promise<T> => {
    const result = await answer;
    if (waiting && after.test(sql)) {
      waiting = false;
      await then();
    }
    return result;
  };
  const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const wrapped = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values), sql),
      first: (...column: [string]) => trip(sql, statement.first(...column)),
      all: () => trip(sql, statement.all()),
      run: () => trip(sql, statement.run()),
    } as unknown as D1PreparedStatement;
    real.set(wrapped, { statement, sql });
    return wrapped;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql), sql),
    batch: (statements: D1PreparedStatement[]) => {
      const inner = statements.map((statement) => real.get(statement)!);
      return trip(inner.map(({ sql }) => sql).join(';'), db.batch(inner.map(({ statement }) => statement)));
    },
  } as unknown as D1Database;
}

/** A localStorage for kept.ts, in place of any the runtime has until `restore`. `full` makes it refuse what it is given. */
export function pageStorage() {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const held = new Map<string, string>();
  const self = {
    held,
    full: false,
    restore() {
      if (before) Object.defineProperty(globalThis, 'localStorage', before);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    },
  };
  const storage = {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (self.full) throw new DOMException('full', 'QuotaExceededError');
      held.set(key, value);
    },
    removeItem: (key: string) => void held.delete(key),
    key: (i: number) => [...held.keys()][i] ?? null,
    get length() {
      return held.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  return self;
}

/** A limiter that always lets the request through, standing in for Cloudflare's binding. */
export const openLimiter = { limit: async () => ({ success: true }) } as unknown as RateLimit;

/** A put-issue op over some ciphertext. */
export async function putOp(slug: string, ciphertext: Uint8Array, more: { expiresAt?: string | null; locator?: string; wrappedKey?: Uint8Array; listGeneration?: number } = {}): Promise<Extract<Op, { kind: 'put-issue' }>> {
  return {
    kind: 'put-issue',
    slug,
    ciphertext: await digestOf(ciphertext),
    expiresAt: more.expiresAt ?? null,
    locator: more.locator ?? null,
    wrappedKey: more.wrappedKey ? await digestOf(more.wrappedKey) : null,
    listGeneration: more.locator ? (more.listGeneration ?? 1) : null,
  };
}

/** A list-many over `issues`, and the items that go beside it: each makes its short link unless `exists`. */
export async function manyOp(list: { locator: string; generation?: number }, issues: { slug: string; ciphertext: Uint8Array; wrappedKey: Uint8Array; expiresAt?: string | null; exists?: boolean }[]): Promise<{ op: Extract<Op, { kind: 'list-many' }>; items: ManyItem[] }> {
  const leaves = await Promise.all(
    issues.map(async ({ slug, ciphertext, wrappedKey, expiresAt = null, exists }) => ({ slug, ciphertext: await digestOf(ciphertext), wrappedKey: await digestOf(wrappedKey), expiresAt, made: !exists })),
  );
  const { root } = await buildMerkleTree(await Promise.all(leaves.map(manyLeafHash)));
  const items = issues.map(({ slug, ciphertext, wrappedKey, expiresAt = null, exists }, i): ManyItem => {
    const beside = { slug, expiresAt, wrappedKey: encodeBase64Url(wrappedKey) };
    return exists ? { ...beside, made: false, digest: leaves[i]!.ciphertext } : { ...beside, made: true, ciphertext: encodeBase64Url(ciphertext) };
  });
  return { op: { kind: 'list-many', locator: list.locator, listGeneration: list.generation ?? 1, size: issues.length, root: encodeBase64Url(root) }, items };
}

/** Every row of every short-link table, as text, for the marker scans. */
export async function dumpTables(db: D1Database, tables = ['short', 'short_grant', 'short_key', 'short_list', 'short_member', 'short_nonce']): Promise<string> {
  const rows = await Promise.all(tables.map(async (table) => JSON.stringify((await db.prepare(`SELECT * FROM ${table}`).all()).results)));
  return rows.join('\n');
}
