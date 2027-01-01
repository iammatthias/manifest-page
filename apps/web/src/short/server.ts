// The Worker's side of short links (DESIGN 34, with 34.13 and 34.14 overriding 34.2 to 34.8). It
// stores ciphertext it cannot read, the public keys an admin enrolled, list state and listing proofs.
// It never sees an issue key, a list key, a seed, a title or a credential ID.
//
// Every write is one op under one passkey assertion. The Worker checks the origin, the nonce, which of
// the two authorization branches the op belongs to, and the assertion, then reads the op's
// preconditions to name a refusal, then runs one D1 batch in which every precondition is a statement
// that raises an error when false (`json('x')` on malformed JSON), so a batch that races another
// rolls back whole, nonce included, and answers 409 "changed". A missing binding or a database error
// refuses the request; nothing here fails open.
import { canonicalize, decodeBase64Url, encodeBase64Url, isValidPublicKey, sha256, type JsonValue } from '@manifest/protocol';
import { invitedTag } from './invited';
import { proofFits, verifyAssertion } from './proof';
import {
  ITEMS_PAGE_BYTES,
  ITEMS_PAGE_ROWS,
  MAX_BODY_BYTES,
  MAX_CIPHERTEXT_BYTES,
  NONCE_SECONDS,
  SPENT_NONCE_SECONDS,
  QUOTA_BYTES,
  QUOTA_ROWS,
  WRAPPED_KEY_BYTES,
  challengeJson,
  isAdminOp,
  isDigest,
  parseAdminsShape,
  parseWriteRequest,
  type AdminEntry,
  type Environment,
  type ErrorCode,
  type GrantRow,
  type ListItem,
  type ListState,
  type Op,
  type ShortKey,
  type WriteRequest,
} from './shape';
import type { ShortRoute } from './routes';
import { EXPIRY_ALLOWANCE_SECONDS } from '@manifest/protocol/v2';

/** The bindings this feature reads (wrangler.jsonc). Any of them may be missing; then the request is refused. */
export interface ShortEnv {
  SHORT?: D1Database;
  SHORT_LIMIT_WRITE?: RateLimit;
  SHORT_LIMIT_READ?: RateLimit;
  SHORT_NONCE_KEY?: string;
  SHORT_LINK_ADMINS?: string;
}

export interface ShortContext {
  env: ShortEnv;
  environment: Environment;
  /** The Studio origin of the address the browser used: the only origin a write may come from and be signed on. */
  studioOrigin: string;
  rpId: string;
  /** The clock, epoch milliseconds. A write reads it after its body has arrived (34.16 item 5). */
  now(): number;
}

/** The tables, created on first use in each isolate as the usage tables are, so no environment needs a migration step. */
export const SHORT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS short (slug TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('issue', 'list')), publisher TEXT NOT NULL, locator TEXT,
     ciphertext TEXT, digest TEXT, bytes INTEGER NOT NULL DEFAULT 0, commitment TEXT, expires_at TEXT, created_at TEXT NOT NULL, deleted_at TEXT)`,
  'CREATE INDEX IF NOT EXISTS short_live ON short (publisher, kind) WHERE deleted_at IS NULL',
  'CREATE INDEX IF NOT EXISTS short_expiry ON short (expires_at) WHERE deleted_at IS NULL AND expires_at IS NOT NULL',
  'CREATE TABLE IF NOT EXISTS short_grant (publisher TEXT PRIMARY KEY, generation INTEGER NOT NULL, epoch INTEGER NOT NULL, revoked INTEGER NOT NULL, granted_by TEXT, granted_at TEXT, revoked_at TEXT)',
  'CREATE TABLE IF NOT EXISTS short_key (publisher TEXT NOT NULL, generation INTEGER NOT NULL, key_id TEXT NOT NULL, x TEXT NOT NULL, y TEXT NOT NULL, PRIMARY KEY (publisher, generation, key_id))',
  // `enabled`, not 34.13's `on`: ON is an SQL keyword, and D1 refuses it as a column name.
  'CREATE TABLE IF NOT EXISTS short_list (publisher TEXT NOT NULL, locator TEXT NOT NULL, generation INTEGER NOT NULL, enabled INTEGER NOT NULL, slug TEXT, PRIMARY KEY (publisher, locator))',
  'CREATE TABLE IF NOT EXISTS short_member (slug TEXT PRIMARY KEY, publisher TEXT NOT NULL, locator TEXT NOT NULL, generation INTEGER NOT NULL, wrapped_key TEXT NOT NULL, proof TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS short_member_list ON short_member (publisher, locator, generation, slug)',
  'CREATE TABLE IF NOT EXISTS short_nonce (nonce TEXT PRIMARY KEY, expires_at TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS short_nonce_expiry ON short_nonce (expires_at)',
] as const;

const ready = new WeakMap<D1Database, Promise<unknown>>();
function schemaReady(db: D1Database): Promise<unknown> {
  let made = ready.get(db);
  if (!made) {
    made = db.batch(SHORT_SCHEMA.map((statement) => db.prepare(statement)));
    ready.set(db, made);
    made.catch(() => ready.delete(db));
  }
  return made;
}

// ---- Answers ----

const json = (status: number, body: unknown, method = 'GET') =>
  new Response(method === 'HEAD' ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const STATUS: Record<ErrorCode, number> = {
  'bad-request': 400,
  'too-large': 413,
  origin: 403,
  'rate-limited': 429,
  unavailable: 503,
  'not-allowed': 403,
  nonce: 401,
  signature: 401,
  'not-found': 404,
  expired: 410,
  'slug-taken': 409,
  'not-yours': 409,
  quota: 409,
  'list-changed': 409,
  generation: 409,
  epoch: 409,
  changed: 409,
};
export const refuse = (error: ErrorCode, method = 'GET') => json(STATUS[error], { error }, method);

class Refusal extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
  }
}
const stop = (code: ErrorCode): never => {
  throw new Refusal(code);
};

// ---- Time ----

const iso = (ms: number) => new Date(ms).toISOString();
/** A row is served until its expiry plus the reader's grace (34.7). */
const cutoffOf = (now: number) => iso(now - EXPIRY_ALLOWANCE_SECONDS * 1000);
/** Live: not tombstoned, and not past its expiry and grace. `?C` is the cutoff. */
const LIVE = (alias = '') => `${alias}deleted_at IS NULL AND (${alias}expires_at IS NULL OR ${alias}expires_at >= ?C)`;

// ---- Limits and bindings ----

/** Cloudflare's limiter, approximate and counted per location. A missing binding or a failure refuses. */
async function limited(limiter: RateLimit | undefined, request: Request): Promise<boolean> {
  if (!limiter) return true;
  try {
    return !(await limiter.limit({ key: request.headers.get('cf-connecting-ip') ?? '' })).success;
  } catch {
    return true;
  }
}

/** The body as text, read as it streams and refused past `max` bytes. */
async function bodyText(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get('Content-Length') ?? 0) > max) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(all);
  } catch {
    return null;
  }
}

// ---- Admins ----

export type Admins = { ok: true; entries: AdminEntry[] } | { ok: false };
const admins = new Map<string, Promise<Admins>>();

/**
 * `SHORT_LINK_ADMINS`, checked on every request (34.13): JSON shape, every key a P-256 point whose
 * key ID recomputes, no publisher or key named twice. Any defect refuses every admin op, and no
 * configured key then writes on the admin's behalf. An empty or absent variable means no admin.
 */
export function adminsOf(text: string | undefined): Promise<Admins> {
  const key = text ?? '';
  let checked = admins.get(key);
  if (!checked) {
    checked = (async (): Promise<Admins> => {
      const entries = parseAdminsShape(text);
      if (!entries) return { ok: false };
      const keys = entries.flatMap((entry) => entry.keys);
      if (new Set(entries.map((entry) => entry.publisher)).size !== entries.length || new Set(keys.map((k) => k.keyId)).size !== keys.length) return { ok: false };
      for (const k of keys) if (!(await isValidPublicKey({ alg: 'ES256', crv: 'P-256', x: k.x, y: k.y }, k.keyId))) return { ok: false };
      return { ok: true, entries };
    })();
    admins.set(key, checked);
  }
  return checked;
}

const adminKey = (config: Admins, publisher: string, keyId: string): ShortKey | null =>
  (config.ok && config.entries.find((entry) => entry.publisher === publisher)?.keys.find((k) => k.keyId === keyId)) || null;
const isAdmin = (config: Admins, publisher: string) => config.ok && config.entries.some((entry) => entry.publisher === publisher);

// ---- Nonces ----

const NONCE_LABEL = 'mp-short-nonce-v1';
const nonceKey = (secret: string) => crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
const nonceInput = (environment: Environment, payload: string) => new TextEncoder().encode(`${NONCE_LABEL}|${environment}|short-write|${payload}`);

/** A token: 16 random bytes and the issue time in milliseconds, under an HMAC that names the purpose and environment. */
export async function issueNonce(secret: string, environment: Environment, now: number): Promise<string> {
  const payload = new Uint8Array(24);
  payload.set(crypto.getRandomValues(new Uint8Array(16)));
  new DataView(payload.buffer).setBigUint64(16, BigInt(now));
  const text = encodeBase64Url(payload);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await nonceKey(secret), nonceInput(environment, text)));
  return `${text}.${encodeBase64Url(mac)}`;
}

/** The token's id and expiry when its HMAC holds and it was issued in the last five minutes, not in the future; else null. */
export async function checkNonce(secret: string, environment: Environment, token: string, now: number): Promise<{ id: string; expiresAt: string } | null> {
  const [text, mac, extra] = token.split('.');
  if (!text || !mac || extra !== undefined) return null;
  try {
    const payload = decodeBase64Url(text);
    if (payload.length !== 24) return null;
    if (!(await crypto.subtle.verify('HMAC', await nonceKey(secret), decodeBase64Url(mac) as Uint8Array<ArrayBuffer>, nonceInput(environment, text)))) return null;
    const issued = Number(new DataView(payload.buffer, payload.byteOffset).getBigUint64(16));
    if (issued > now || now - issued > NONCE_SECONDS * 1000) return null;
    return { id: text, expiresAt: iso(issued + NONCE_SECONDS * 1000) };
  } catch {
    return null;
  }
}

// ---- Statements ----

type Bound = { sql: string; params: Record<string, unknown> };
/** A precondition: raises an error (malformed JSON) when false, so the whole batch rolls back. */
const guard = (condition: string, params: Record<string, unknown>): Bound => ({ sql: `SELECT CASE WHEN ${condition} THEN 1 ELSE json('x') END`, params });
const run = (sql: string, params: Record<string, unknown>): Bound => ({ sql, params });

/** Named `?X` parameters rewritten to D1's numbered ones, binding only the names the statement uses. */
function prepare(db: D1Database, { sql, params }: Bound): D1PreparedStatement {
  const names: string[] = [];
  const numbered = sql.replace(/\?([A-Z]\w*)/g, (_, name: string) => {
    if (!(name in params)) throw new Error(`no parameter ${name}`);
    if (!names.includes(name)) names.push(name);
    return `?${names.indexOf(name) + 1}`;
  });
  return db.prepare(numbered).bind(...names.map((name) => params[name] ?? null));
}

/**
 * An ended row stays for good, so its words are never used again (34.16 item 3). It keeps its expiry
 * only when it ended by expiring: an ended row with an expiry answers "expired", one without "not found".
 */
const TOMBSTONE = `locator = NULL, ciphertext = NULL, digest = NULL, bytes = 0, commitment = NULL, deleted_at = ?N`;
const REMOVED = `${TOMBSTONE}, expires_at = NULL`;
/** Up to `limit` issue rows past their expiry and grace, oldest first. */
const EXPIRED = (limit: number) => `SELECT slug FROM short WHERE kind = 'issue' AND deleted_at IS NULL AND expires_at IS NOT NULL AND expires_at < ?C ORDER BY expires_at, slug LIMIT ${limit}`;
const collect = (limit: number, params: { C: string; N: string }): Bound[] => [
  run(`DELETE FROM short_member WHERE slug IN (${EXPIRED(limit)})`, params),
  run(`UPDATE short SET ${TOMBSTONE} WHERE slug IN (${EXPIRED(limit)})`, params),
];

/** The writer branch's key check inside the batch: the exact enrolled tuple at the publisher's current generation, or the publisher's configured admin key. */
const WRITER_KEY = `(?A = 1 OR EXISTS (SELECT 1 FROM short_grant g JOIN short_key k ON k.publisher = g.publisher AND k.generation = g.generation
  WHERE g.publisher = ?P AND g.revoked = 0 AND k.key_id = ?K AND k.x = ?X AND k.y = ?Y))`;

/** The creation commitment (34.13): every put field, so an exact retry is recognised and anything else is a conflict. */
export async function commitmentOf(publisher: string, op: Extract<Op, { kind: 'put-issue' }>): Promise<string> {
  const value = { kind: 'issue', publisher, slug: op.slug, ciphertext: op.ciphertext, expiresAt: op.expiresAt, locator: op.locator, wrappedKey: op.wrappedKey, listGeneration: op.listGeneration };
  return encodeBase64Url(await sha256(new TextEncoder().encode(canonicalize(value as unknown as JsonValue))));
}

// ---- Reads that name a refusal ----

type RowFacts = { kind: string; publisher: string; digest: string | null; commitment: string | null; live: number };
const rowOf = (db: D1Database, slug: string, cutoff: string) =>
  prepare(db, run(`SELECT kind, publisher, digest, commitment, (${LIVE()}) AS live FROM short WHERE slug = ?S`, { S: slug, C: cutoff })).first<RowFacts>();
const listOf = (db: D1Database, publisher: string, locator: string) =>
  prepare(db, run('SELECT generation, enabled, slug FROM short_list WHERE publisher = ?P AND locator = ?L', { P: publisher, L: locator })).first<{ generation: number; enabled: number; slug: string | null }>();
const grantOf = (db: D1Database, publisher: string) =>
  prepare(db, run('SELECT generation, epoch, revoked FROM short_grant WHERE publisher = ?P', { P: publisher })).first<{ generation: number; epoch: number; revoked: number }>();

/** The publisher's enrolled keys at its current generation, or none when it was never granted or is revoked. */
async function enrolledKeys(db: D1Database, publisher: string): Promise<ShortKey[]> {
  const { results } = await prepare(
    db,
    run('SELECT k.key_id AS keyId, k.x AS x, k.y AS y FROM short_grant g JOIN short_key k ON k.publisher = g.publisher AND k.generation = g.generation WHERE g.publisher = ?P AND g.revoked = 0 ORDER BY k.key_id', { P: publisher }),
  ).all<ShortKey>();
  return results;
}

async function issueRow(db: D1Database, publisher: string, slug: string, cutoff: string): Promise<RowFacts> {
  const row = await rowOf(db, slug, cutoff);
  if (!row || row.kind !== 'issue' || !row.live) stop('not-found');
  if (row!.publisher !== publisher) stop('not-yours');
  return row!;
}

async function requireListAt(db: D1Database, publisher: string, locator: string, generation: number) {
  const list = await listOf(db, publisher, locator);
  if (!list?.enabled || list.generation !== generation) stop('list-changed');
}

// ---- The op table (34.13, 34.14) ----

interface Plan {
  statements: Bound[];
  /** What the answer carries after the batch. */
  answer?: (db: D1Database) => Promise<Record<string, unknown>>;
}

interface Signed {
  request: WriteRequest;
  ciphertext: Uint8Array | null;
  wrappedKey: Uint8Array | null;
  /** The key the assertion verified under, and whether it is the publisher's configured admin key. */
  key: ShortKey;
  viaAdmin: boolean;
  now: number;
  environment: Environment;
}

/**
 * The statements of one op after the nonce and the authorization guard, with the plain reads that
 * name a refusal first. Each guard below repeats its read inside the batch.
 */
async function planOp(db: D1Database, signed: Signed): Promise<Plan> {
  const { request, now } = signed;
  const { op, publisher } = request;
  const C = cutoffOf(now);
  const N = iso(now);
  const P = publisher;
  switch (op.kind) {
    case 'put-issue': {
      const M = await commitmentOf(publisher, op);
      const row = await rowOf(db, op.slug, C);
      // An exact retry succeeds with no change and no further check (34.14 item 4).
      if (row) {
        if (!(row.live && row.publisher === publisher && row.commitment === M)) stop('slug-taken');
      } else {
        const usage = await prepare(db, run(`SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS b FROM short WHERE publisher = ?P AND kind = 'issue' AND ${LIVE()}`, { P, C })).first<{ n: number; b: number }>();
        if (usage!.n >= QUOTA_ROWS || usage!.b + signed.ciphertext!.length > QUOTA_BYTES) stop('quota');
        if (op.locator !== null) await requireListAt(db, publisher, op.locator, op.listGeneration!);
      }
      const p = { S: op.slug, P, M, C, N, L: op.locator, G: op.listGeneration, T: encodeBase64Url(signed.ciphertext!), D: op.ciphertext, B: signed.ciphertext!.length, E: op.expiresAt, W: signed.wrappedKey ? encodeBase64Url(signed.wrappedKey) : null, R: op.locator === null ? null : proofOf(signed), Q: QUOTA_ROWS, Z: QUOTA_BYTES };
      const exists = 'EXISTS (SELECT 1 FROM short WHERE slug = ?S)';
      return {
        statements: [
          guard(`(NOT ${exists} OR EXISTS (SELECT 1 FROM short WHERE slug = ?S AND publisher = ?P AND commitment = ?M AND ${LIVE()}))`, p),
          guard(`(${exists} OR ((SELECT COUNT(*) FROM short WHERE publisher = ?P AND kind = 'issue' AND ${LIVE()}) < ?Q
            AND (SELECT COALESCE(SUM(bytes), 0) FROM short WHERE publisher = ?P AND kind = 'issue' AND ${LIVE()}) + ?B <= ?Z))`, p),
          ...(op.locator === null
            ? []
            : [
                guard(`(${exists} OR EXISTS (SELECT 1 FROM short_list WHERE publisher = ?P AND locator = ?L AND enabled = 1 AND generation = ?G))`, p),
                run(`INSERT INTO short_member (slug, publisher, locator, generation, wrapped_key, proof) SELECT ?S, ?P, ?L, ?G, ?W, ?R WHERE NOT ${exists}`, p),
              ]),
          run(`INSERT INTO short (slug, kind, publisher, ciphertext, digest, bytes, commitment, expires_at, created_at) VALUES (?S, 'issue', ?P, ?T, ?D, ?B, ?M, ?E, ?N) ON CONFLICT (slug) DO NOTHING`, p),
        ],
      };
    }
    case 'list-issue': {
      const row = await issueRow(db, publisher, op.slug, C);
      if (row.digest !== op.ciphertext) stop('changed');
      await requireListAt(db, publisher, op.locator, op.listGeneration);
      const p = { S: op.slug, P, C, D: op.ciphertext, L: op.locator, G: op.listGeneration, W: encodeBase64Url(signed.wrappedKey!), R: proofOf(signed) };
      return {
        statements: [
          guard(`EXISTS (SELECT 1 FROM short WHERE slug = ?S AND kind = 'issue' AND publisher = ?P AND digest = ?D AND ${LIVE()})`, p),
          guard('EXISTS (SELECT 1 FROM short_list WHERE publisher = ?P AND locator = ?L AND enabled = 1 AND generation = ?G)', p),
          run(`INSERT INTO short_member (slug, publisher, locator, generation, wrapped_key, proof) VALUES (?S, ?P, ?L, ?G, ?W, ?R)
            ON CONFLICT (slug) DO UPDATE SET publisher = excluded.publisher, locator = excluded.locator, generation = excluded.generation, wrapped_key = excluded.wrapped_key, proof = excluded.proof`, p),
        ],
      };
    }
    case 'unlist-issue': {
      await issueRow(db, publisher, op.slug, C);
      const p = { S: op.slug, P, C };
      return { statements: [guard(`EXISTS (SELECT 1 FROM short WHERE slug = ?S AND kind = 'issue' AND publisher = ?P AND ${LIVE()})`, p), run('DELETE FROM short_member WHERE slug = ?S', p)] };
    }
    case 'delete': {
      // A list is removed only by list-off (34.14 item 3).
      const row = await rowOf(db, op.slug, C);
      if (!row || row.kind !== 'issue' || row.live === 0) stop('not-found');
      if (row!.publisher !== publisher) stop('not-yours');
      const p = { S: op.slug, P, C, N };
      return {
        statements: [
          guard(`EXISTS (SELECT 1 FROM short WHERE slug = ?S AND kind = 'issue' AND publisher = ?P AND ${LIVE()})`, p),
          run('DELETE FROM short_member WHERE slug = ?S', p),
          run(`UPDATE short SET ${REMOVED} WHERE slug = ?S`, p),
        ],
      };
    }
    case 'list-on': {
      const list = await listOf(db, publisher, op.locator);
      if ((list?.generation ?? 0) !== op.expectedGeneration || list?.enabled) stop('generation');
      if (await rowOf(db, op.slug, C)) stop('slug-taken');
      const p = { S: op.slug, P, L: op.locator, E: op.expectedGeneration, N };
      return {
        statements: [
          guard('(COALESCE((SELECT generation FROM short_list WHERE publisher = ?P AND locator = ?L), 0) = ?E AND COALESCE((SELECT enabled FROM short_list WHERE publisher = ?P AND locator = ?L), 0) = 0)', p),
          guard('NOT EXISTS (SELECT 1 FROM short WHERE slug = ?S)', p),
          run(`INSERT INTO short (slug, kind, publisher, locator, created_at) VALUES (?S, 'list', ?P, ?L, ?N)`, p),
          run('DELETE FROM short_member WHERE publisher = ?P AND locator = ?L', p),
          run(`INSERT INTO short_list (publisher, locator, generation, enabled, slug) VALUES (?P, ?L, ?E + 1, 1, ?S)
            ON CONFLICT (publisher, locator) DO UPDATE SET generation = excluded.generation, enabled = 1, slug = excluded.slug`, p),
        ],
        answer: async () => ({ list: { on: true, generation: op.expectedGeneration + 1, slug: op.slug } satisfies ListState }),
      };
    }
    case 'list-off': {
      const list = await listOf(db, publisher, op.locator);
      if (!list?.enabled || list.generation !== op.expectedGeneration) stop('generation');
      const p = { P, L: op.locator, E: op.expectedGeneration, N };
      return {
        statements: [
          guard('EXISTS (SELECT 1 FROM short_list WHERE publisher = ?P AND locator = ?L AND enabled = 1 AND generation = ?E)', p),
          run(`UPDATE short SET ${REMOVED} WHERE slug = (SELECT slug FROM short_list WHERE publisher = ?P AND locator = ?L)`, p),
          // A stale device's listing can no longer land, and old memberships do not come back (34.13).
          run('DELETE FROM short_member WHERE publisher = ?P AND locator = ?L', p),
          run('UPDATE short_list SET generation = generation + 1, enabled = 0, slug = NULL WHERE publisher = ?P AND locator = ?L', p),
        ],
        answer: async () => ({ list: { on: false, generation: op.expectedGeneration + 1, slug: null } satisfies ListState }),
      };
    }
    case 'grant': {
      for (const k of op.keys) if (!(await isValidPublicKey({ alg: 'ES256', crv: 'P-256', x: k.x, y: k.y }, k.keyId))) stop('bad-request');
      const grant = await grantOf(db, op.publisher);
      if ((grant?.generation ?? 0) !== op.expectedGeneration) stop('generation');
      if ((grant?.epoch ?? 0) > op.epoch) stop('epoch');
      const p = { T: op.publisher, E: op.expectedGeneration, H: op.epoch, P, N };
      return {
        statements: [
          guard('(COALESCE((SELECT generation FROM short_grant WHERE publisher = ?T), 0) = ?E AND COALESCE((SELECT epoch FROM short_grant WHERE publisher = ?T), 0) <= ?H)', p),
          run('DELETE FROM short_key WHERE publisher = ?T', p),
          ...op.keys.map((k) => run('INSERT INTO short_key (publisher, generation, key_id, x, y) VALUES (?T, ?E + 1, ?K, ?X, ?Y)', { ...p, K: k.keyId, X: k.x, Y: k.y })),
          run(`INSERT INTO short_grant (publisher, generation, epoch, revoked, granted_by, granted_at, revoked_at) VALUES (?T, ?E + 1, ?H, 0, ?P, ?N, NULL)
            ON CONFLICT (publisher) DO UPDATE SET generation = excluded.generation, epoch = excluded.epoch, revoked = 0, granted_by = excluded.granted_by, granted_at = excluded.granted_at, revoked_at = NULL`, p),
        ],
      };
    }
    case 'revoke': {
      const grant = await grantOf(db, op.publisher);
      if (!grant) stop('not-found');
      if (grant!.generation !== op.expectedGeneration) stop('generation');
      const p = { T: op.publisher, E: op.expectedGeneration, N };
      return {
        statements: [
          guard('EXISTS (SELECT 1 FROM short_grant WHERE publisher = ?T AND generation = ?E)', p),
          run('UPDATE short_grant SET generation = generation + 1, revoked = 1, revoked_at = ?N WHERE publisher = ?T', p),
        ],
      };
    }
    case 'purge': {
      // The epoch floor goes too: after a purge an admin may grant keys from an older link (34.13).
      const grant = await grantOf(db, op.publisher);
      if ((grant?.generation ?? 0) !== op.expectedGeneration) stop('generation');
      const p = { T: op.publisher, E: op.expectedGeneration, C, N };
      return {
        statements: [
          guard('COALESCE((SELECT generation FROM short_grant WHERE publisher = ?T), 0) = ?E', p),
          run(`INSERT INTO short_grant (publisher, generation, epoch, revoked, granted_by, granted_at, revoked_at) VALUES (?T, ?E + 1, 0, 1, NULL, NULL, ?N)
            ON CONFLICT (publisher) DO UPDATE SET generation = short_grant.generation + 1, epoch = 0, revoked = 1, revoked_at = COALESCE(short_grant.revoked_at, excluded.revoked_at)`, p),
          run('DELETE FROM short_member WHERE publisher = ?T', p),
          run(`UPDATE short SET ${REMOVED} WHERE publisher = ?T AND ${LIVE()}`, p),
          // What is left had expired before the purge, so it still answers "expired".
          run(`UPDATE short SET ${TOMBSTONE} WHERE publisher = ?T AND deleted_at IS NULL`, p),
          // Every list of the publisher goes off with its generation moved on (34.14 item 3).
          run('UPDATE short_list SET generation = generation + 1, enabled = 0, slug = NULL WHERE publisher = ?T', p),
        ],
      };
    }
    case 'admin-read':
      return { statements: [], answer: async (database) => ({ grants: await grantList(database) }) };
  }
}

/** What a listing stores as its proof: the request's own canonical challenge and assertion, within the bound the reader checks too. */
function proofOf(signed: Signed): string {
  const proof = { challenge: challengeOf(signed.request, signed.environment), ...signed.request.assertion };
  if (!proofFits(proof)) stop('too-large');
  return JSON.stringify(proof);
}

const challengeOf = (request: WriteRequest, environment: Environment) =>
  challengeJson({ purpose: 'short-write', v: 1, environment, publisher: request.publisher, keyId: request.keyId, nonce: request.nonce, op: request.op });

async function grantList(db: D1Database): Promise<GrantRow[]> {
  const grants = (
    await db.prepare('SELECT publisher, generation, epoch, revoked, granted_by AS grantedBy, granted_at AS grantedAt, revoked_at AS revokedAt FROM short_grant ORDER BY granted_at DESC, publisher').all<Omit<GrantRow, 'keys' | 'revoked'> & { revoked: number }>()
  ).results;
  const keys = (await db.prepare('SELECT k.publisher, k.key_id AS keyId, k.x, k.y FROM short_key k JOIN short_grant g ON g.publisher = k.publisher AND g.generation = k.generation ORDER BY k.key_id').all<ShortKey & { publisher: string }>()).results;
  return grants.map((grant) => ({ ...grant, revoked: grant.revoked === 1, keys: keys.filter((k) => k.publisher === grant.publisher).map(({ keyId, x, y }) => ({ keyId, x, y })) }));
}

// ---- Bytes beside the op ----

function decodeBytes(text: string | undefined): Uint8Array | null {
  if (text === undefined) return null;
  try {
    return decodeBase64Url(text);
  } catch {
    return stop('bad-request');
  }
}

/** The ciphertext and wrapped key a write carries, each within its bounds and matching the digest its op signs; nothing for any other op. */
async function bytesOf(request: WriteRequest, now: number): Promise<{ ciphertext: Uint8Array | null; wrappedKey: Uint8Array | null }> {
  const { op } = request;
  const ciphertext = decodeBytes(request.ciphertext);
  const wrappedKey = decodeBytes(request.wrappedKey);
  const wantsCiphertext = op.kind === 'put-issue';
  const wantsWrapped = (op.kind === 'put-issue' && op.locator !== null) || op.kind === 'list-issue';
  if (Boolean(ciphertext) !== wantsCiphertext || Boolean(wrappedKey) !== wantsWrapped) stop('bad-request');
  if (ciphertext) {
    if (ciphertext.length > MAX_CIPHERTEXT_BYTES) stop('too-large');
    if (ciphertext.length < 12 + 16 || encodeBase64Url(await sha256(ciphertext)) !== (op as { ciphertext: string }).ciphertext) stop('bad-request');
  }
  if (wrappedKey && (wrappedKey.length !== WRAPPED_KEY_BYTES || encodeBase64Url(await sha256(wrappedKey)) !== (op as { wrappedKey: string }).wrappedKey)) stop('bad-request');
  // A put already past its expiry and grace would be collected by its own batch.
  if (op.kind === 'put-issue' && op.expiresAt !== null && op.expiresAt < cutoffOf(now)) stop('bad-request');
  return { ciphertext, wrappedKey };
}

// ---- Endpoints ----

async function handleNonce(request: Request, context: ShortContext, db: D1Database, secret: string): Promise<Response> {
  const text = await bodyText(request, 1_024);
  if (text === null) return refuse('too-large');
  let publisher: unknown;
  try {
    publisher = (JSON.parse(text) as { publisher?: unknown }).publisher;
  } catch {
    return refuse('bad-request');
  }
  if (!isDigest(publisher)) return refuse('bad-request');
  const config = await adminsOf(context.env.SHORT_LINK_ADMINS);
  const admin = isAdmin(config, publisher);
  const keys = [...new Set([...(await enrolledKeys(db, publisher)).map((k) => k.keyId), ...(admin && config.ok ? config.entries.find((entry) => entry.publisher === publisher)!.keys.map((k) => k.keyId) : [])])];
  if (keys.length === 0) return refuse('not-allowed');
  return json(200, { nonce: await issueNonce(secret, context.environment, context.now()), keyIds: keys, admin });
}

/** The tags of every admin and every publisher with a grant, sorted so their order says nothing. It takes no publisher. */
async function handleInvited(context: ShortContext, db: D1Database): Promise<Response> {
  const config = await adminsOf(context.env.SHORT_LINK_ADMINS);
  const { results } = await db.prepare('SELECT publisher FROM short_grant WHERE revoked = 0').all<{ publisher: string }>();
  const publishers = new Set([...results.map((row) => row.publisher), ...(config.ok ? config.entries.map((entry) => entry.publisher) : [])]);
  return json(200, { invited: (await Promise.all([...publishers].map(invitedTag))).sort() });
}

async function handleWrite(request: Request, context: ShortContext, db: D1Database, secret: string): Promise<Response> {
  const text = await bodyText(request, MAX_BODY_BYTES);
  if (text === null) return refuse('too-large');
  const parsed = parseWriteRequest(text);
  if (!parsed) return refuse('bad-request');
  const now = context.now();
  const nonce = await checkNonce(secret, context.environment, parsed.nonce, now);
  if (!nonce) return refuse('nonce');
  const { ciphertext, wrappedKey } = await bytesOf(parsed, now);

  // Two authorization branches, never mixed (34.13).
  const config = await adminsOf(context.env.SHORT_LINK_ADMINS);
  const configured = adminKey(config, parsed.publisher, parsed.keyId);
  let key: ShortKey | null;
  if (isAdminOp(parsed.op)) key = configured;
  else key = configured ?? (await enrolledKeys(db, parsed.publisher)).find((k) => k.keyId === parsed.keyId) ?? null;
  if (!key) return refuse('not-allowed');
  const signed: Signed = { request: parsed, ciphertext, wrappedKey, key, viaAdmin: configured !== null, now, environment: context.environment };
  if (!(await verifyAssertion(challengeOf(parsed, context.environment), parsed.assertion, key, { origin: context.studioOrigin, rpId: context.rpId }))) return refuse('signature');

  const used = await prepare(db, run('SELECT 1 AS used FROM short_nonce WHERE nonce = ?I', { I: nonce.id })).first();
  if (used) return refuse('nonce');
  const plan = await planOp(db, signed);
  const C = cutoffOf(now);
  const auth = { A: signed.viaAdmin ? 1 : 0, P: parsed.publisher, K: key.keyId, X: key.x, Y: key.y };
  const statements: Bound[] = [
    run('INSERT INTO short_nonce (nonce, expires_at) VALUES (?I, ?V)', { I: nonce.id, V: nonce.expiresAt }),
    guard('?V > ?W', { V: nonce.expiresAt, W: iso(now) }),
    ...(isAdminOp(parsed.op) ? [] : [guard(WRITER_KEY, auth)]),
    ...plan.statements,
    ...collect(20, { C, N: iso(now) }),
  ];
  try {
    await db.batch(statements.map((statement) => prepare(db, statement)));
  } catch (error) {
    return /malformed JSON|constraint/i.test(String(error)) ? refuse('changed') : refuse('unavailable');
  }
  return json(200, { ok: true, ...(plan.answer ? await plan.answer(db) : {}) });
}

async function handleListState(request: Request, db: D1Database): Promise<Response> {
  const text = await bodyText(request, 1_024);
  if (text === null) return refuse('too-large');
  let body: { publisher?: unknown; locator?: unknown };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    return refuse('bad-request');
  }
  if (!isDigest(body.publisher) || !isDigest(body.locator) || Object.keys(body).length !== 2) return refuse('bad-request');
  const list = await listOf(db, body.publisher, body.locator);
  return json(200, { on: list?.enabled === 1, generation: list?.generation ?? 0, slug: list?.enabled ? list.slug : null } satisfies ListState);
}

async function handleRead(request: Request, slug: string, context: ShortContext, db: D1Database): Promise<Response> {
  const row = await prepare(db, run(`SELECT kind, ciphertext, expires_at AS expiresAt, (${LIVE()}) AS live FROM short WHERE slug = ?S`, { S: slug, C: cutoffOf(context.now()) })).first<{
    kind: 'issue' | 'list';
    ciphertext: string | null;
    expiresAt: string | null;
    live: number;
  }>();
  if (row && !row.live && row.expiresAt !== null) return json(STATUS.expired, { error: 'expired', expiresAt: row.expiresAt }, request.method);
  if (!row?.live) return refuse('not-found', request.method);
  return json(200, row.kind === 'issue' ? { kind: 'issue', ciphertext: row.ciphertext } : { kind: 'list' }, request.method);
}

/**
 * One page of a list. The list and its rows are read in one batch, which D1 runs as one transaction,
 * so a row listed elsewhere meanwhile is never answered here with its other listing's key and proof.
 */
async function handleItems(request: Request, slug: string, after: string | null, context: ShortContext, db: D1Database): Promise<Response> {
  const p = { S: slug, C: cutoffOf(context.now()), A: after ?? '' };
  const list = `FROM short l JOIN short_list g ON g.slug = l.slug AND g.enabled = 1 WHERE l.slug = ?S AND l.kind = 'list' AND l.deleted_at IS NULL`;
  // At most 50 rows or 1 MB, whichever comes first, and always one row, or a list with a larger issue would never move on.
  const [found, page] = await db.batch<Record<string, string | number>>(
    [
      run(`SELECT 1 ${list}`, p),
      run(`WITH member AS (SELECT m.slug, m.wrapped_key, m.proof, s.bytes FROM short_member m JOIN short s ON s.slug = m.slug
          JOIN (SELECT g.publisher, g.locator, g.generation ${list}) n ON n.publisher = m.publisher AND n.locator = m.locator AND n.generation = m.generation
          WHERE s.kind = 'issue' AND s.publisher = m.publisher AND ${LIVE('s.')} AND m.slug > ?A ORDER BY m.slug LIMIT ${ITEMS_PAGE_ROWS + 1}),
        sized AS (SELECT *, ROW_NUMBER() OVER (ORDER BY slug) AS place, SUM(bytes) OVER (ORDER BY slug) AS total, COUNT(*) OVER () AS found FROM member)
        SELECT sized.slug, s.ciphertext, sized.wrapped_key AS wrappedKey, sized.proof, sized.found FROM sized JOIN short s ON s.slug = sized.slug
        WHERE place = 1 OR (place <= ${ITEMS_PAGE_ROWS} AND total <= ${ITEMS_PAGE_BYTES}) ORDER BY sized.slug`, p),
    ].map((statement) => prepare(db, statement)),
  );
  if (found!.results.length === 0) return refuse('not-found', request.method);
  const rows = page!.results as { slug: string; ciphertext: string; wrappedKey: string; proof: string; found: number }[];
  const items: ListItem[] = rows.map((row) => ({ slug: row.slug, ciphertext: row.ciphertext, wrappedKey: row.wrappedKey, proof: JSON.parse(row.proof) }));
  const more = rows.length > 0 && rows[0]!.found > rows.length;
  return json(200, { items, next: more ? rows.at(-1)!.slug : null }, request.method);
}

/** One `/s/api/` request the classifier (routes.ts) named. */
export async function handleShortApi(request: Request, route: Extract<ShortRoute, { kind: 'api' }>, context: ShortContext): Promise<Response> {
  const { env } = context;
  const write = route.endpoint === 'nonce' || route.endpoint === 'write' || route.endpoint === 'list-state';
  if ((route.endpoint === 'nonce' || route.endpoint === 'write') && request.headers.get('Origin') !== context.studioOrigin) return refuse('origin');
  if (await limited(write ? env.SHORT_LIMIT_WRITE : env.SHORT_LIMIT_READ, request)) return refuse('rate-limited', request.method);
  const db = env.SHORT;
  const secret = env.SHORT_NONCE_KEY;
  if (!db || ((route.endpoint === 'nonce' || route.endpoint === 'write') && !secret)) return refuse('unavailable', request.method);
  try {
    await schemaReady(db);
    switch (route.endpoint) {
      case 'invited':
        return await handleInvited(context, db);
      case 'nonce':
        return await handleNonce(request, context, db, secret!);
      case 'write':
        return await handleWrite(request, context, db, secret!);
      case 'list-state':
        return await handleListState(request, db);
      case 'read':
        return await handleRead(request, route.slug, context, db);
      case 'items':
        return await handleItems(request, route.slug, route.after, context, db);
    }
  } catch (error) {
    if (error instanceof Refusal) return refuse(error.code, request.method);
    return refuse('unavailable', request.method);
  }
}

/**
 * The daily Cron Trigger (34.7, 34.13): tombstones every issue row past its expiry and grace, and
 * deletes nonces an hour past their expiry (34.16 item 5), in bounded pages, so collection does not
 * wait for writes.
 */
export async function collectShort(db: D1Database, now: number): Promise<{ rows: number; nonces: number }> {
  await schemaReady(db);
  const params = { C: cutoffOf(now), N: iso(now) };
  let rows = 0;
  let nonces = 0;
  for (let page = 0; page < 200; page++) {
    const [, tombstoned] = await db.batch(collect(500, params).map((statement) => prepare(db, statement)));
    const changed = tombstoned!.meta.changes;
    rows += changed;
    if (changed === 0) break;
  }
  for (let page = 0; page < 200; page++) {
    const result = await prepare(db, run('DELETE FROM short_nonce WHERE nonce IN (SELECT nonce FROM short_nonce WHERE expires_at < ?H LIMIT 1000)', { H: iso(now - SPENT_NONCE_SECONDS * 1000) })).run();
    nonces += result.meta.changes;
    if (result.meta.changes === 0) break;
  }
  return { rows, nonces };
}

