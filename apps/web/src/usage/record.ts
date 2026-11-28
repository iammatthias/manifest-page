// The Worker's side of usage counts (DESIGN.md section 30): one POST on the Studio origin. A
// report is a head, a close or an account deletion that a passkey signed, and the Worker checks
// each signature with the protocol's own verifiers before it counts anything. One signed head
// counts at most one entry. The Worker keeps, under keyed hashes, the size it has seen for each
// publication and whether each key is deleted, so a report sent twice, late or by someone else
// adds nothing twice. Nothing else of a request is kept: no address, header, key, identifier,
// signature or time. Every answer has an empty body, and a verified request runs the same
// statements and gets the same 204 whatever the tables hold. A missing database, secret or
// limiter, or a database error, still answers 204.
import { decodeBase64Url, encodeBase64Url, keyIdOf, type VerifierProfile } from '@manifest/protocol';
import { deletedDigest, parseClaimProof, parseHeadClaim, verifyCloseClaim, verifyHeadClaim, type HeadClaim } from '@manifest/protocol/v2';
import { MAX_DELETED, MAX_LINES, MAX_N, MAX_REPORTS, dayOf, type Day, type UsageKey, type UsageReport } from './shape';

/** The part of D1's binding this uses, so a test can put SQLite behind it. */
export interface UsageStatement {
  bind(...values: unknown[]): UsageStatement;
}
export interface UsageDatabase {
  prepare(query: string): UsageStatement;
  /** One transaction: every statement or none. */
  batch(statements: UsageStatement[]): Promise<unknown>;
}

/** The part of the Workers Rate Limiting binding this uses. */
export interface UsageLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/**
 * The tables. The endpoint creates them on first use in each isolate, so no environment needs a
 * migration step. `usage` holds the counters. `usage_key` has one row per passkey seen: its hash
 * and whether it reported its own deletion. `usage_publication` has one row per publication and
 * signing key: the hash of the publication's identity and the key, the key's hash, the size of the largest head seen, the entries
 * and deletions counted, and whether it is closed. No row is added per report, and no table holds
 * a time but the counters' day.
 */
export const USAGE_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, kind TEXT NOT NULL, expiry TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (day, kind, expiry)) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS usage_key (key TEXT PRIMARY KEY, deleted INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE TABLE IF NOT EXISTS usage_publication (id TEXT PRIMARY KEY, key TEXT NOT NULL, size INTEGER NOT NULL, counted INTEGER NOT NULL, deleted INTEGER NOT NULL, closed INTEGER NOT NULL) WITHOUT ROWID',
  'CREATE INDEX IF NOT EXISTS usage_publication_key ON usage_publication (key)',
] as const;

/** The expiry bucket of an entry that never expires, and of every kind that has no expiry. */
export const NO_EXPIRY = 'none';
/** The bucket of a day already past when the report arrives. */
export const EXPIRED = 'expired';
/** The bucket of a counted deletion whose expiry the report did not say. */
export const UNKNOWN = 'unknown';
/**
 * The furthest day an entry can expire: the longest choice is 365 days after its signing time
 * (protocol EXPIRY_CHOICES), plus a day for a fast clock and a day for the UTC date line.
 */
export const MAX_EXPIRY_DAYS = 367;

const MAX_BODY_BYTES = 65_536;
const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HASH = /^[A-Za-z0-9_-]{43}$/;

/** Some entries in one expiry bucket. */
interface Bucket {
  expiry: string;
  n: number;
}

/** A report whose shape, lengths and expiry days are checked. `newest` and `gone` are buckets now; the rest is as sent. */
export interface ParsedReport {
  report: UsageReport;
  newest: string;
  gone: Bucket[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasOnly = (value: Record<string, unknown>, members: readonly string[], optional: readonly string[] = []) =>
  members.every((member) => member in value) && Object.keys(value).every((member) => members.includes(member) || optional.includes(member));
const isHash = (value: unknown): value is string => typeof value === 'string' && HASH.test(value);

/** Whether a Base64url member decodes to between `min` and `max` bytes. */
function hasBytes(value: unknown, min: number, max = min): boolean {
  if (typeof value !== 'string' || value.length > Math.ceil((max * 4) / 3)) return false;
  try {
    const { length } = decodeBase64Url(value);
    return length >= min && length <= max;
  } catch {
    return false;
  }
}

/** The bucket of an expiry day as the server sees it today, or null for a day off the calendar or too far ahead. */
function bucketOf(expires: unknown, today: number): string | null {
  if (typeof expires !== 'string' || !DAY.test(expires)) return null;
  const ms = Date.parse(expires + 'T00:00:00.000Z');
  if (!Number.isFinite(ms) || dayOf(ms) !== expires || ms > today + MAX_EXPIRY_DAYS * DAY_MS) return null;
  return ms < today ? EXPIRED : expires;
}

function parseGone(lines: unknown, today: number): Bucket[] | null {
  if (!Array.isArray(lines) || lines.length > MAX_LINES) return null;
  const gone: Bucket[] = [];
  for (const line of lines as unknown[]) {
    if (!isObject(line) || !hasOnly(line, ['n'], ['expires'])) return null;
    const { expires, n } = line;
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_N) return null;
    const expiry = expires === undefined ? NO_EXPIRY : bucketOf(expires, today);
    if (expiry === null) return null;
    gone.push({ expiry, n: n as number });
  }
  return gone;
}

function parseOne(report: unknown, today: number): ParsedReport | null {
  if (!isObject(report)) return null;
  const { kind, key, proof } = report;
  const members = kind === 'head' ? ['claim', 'newest'] : kind === 'close' ? ['identity'] : kind === 'account' ? [] : null;
  if (!members || !hasOnly(report, ['kind', 'key', 'proof', 'gone', ...members], kind === 'head' ? ['deleted'] : [])) return null;
  if (!isObject(key) || !hasOnly(key, ['x', 'y']) || !hasBytes(key['x'], 32) || !hasBytes(key['y'], 32)) return null;
  const gone = parseGone(report['gone'], today);
  if (!gone) return null;
  let newest = NO_EXPIRY;
  try {
    parseClaimProof(proof);
    if (kind === 'head') parseHeadClaim(report['claim']);
  } catch {
    return null;
  }
  if (kind === 'head') {
    const { claim, deleted } = report;
    // A list is the one the head names, so a head that names none has none.
    if (deleted !== undefined && (!Array.isArray(deleted) || deleted.length < 1 || deleted.length > MAX_DELETED || !deleted.every(isHash) || (claim as HeadClaim).deleted === undefined)) return null;
    const day = report['newest'];
    const bucket = day === null ? NO_EXPIRY : bucketOf(day, today);
    if (bucket === null) return null;
    newest = bucket;
  } else if (kind === 'close' && !isHash(report['identity'])) return null;
  return { report: report as unknown as UsageReport, newest, gone };
}

/** The reports in a request body, or null when any part of it is outside the shape, the lengths or the ranges. Whether they are signed is `verifyReport`'s question. */
export function parseRequest(body: string, now: number): ParsedReport[] | null {
  let request: unknown;
  try {
    request = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isObject(request) || !hasOnly(request, ['reports'])) return null;
  const reports = request['reports'];
  if (!Array.isArray(reports) || reports.length < 1 || reports.length > MAX_REPORTS) return null;
  const today = Date.parse(dayOf(now) + 'T00:00:00.000Z');
  const parsed = (reports as unknown[]).map((report) => parseOne(report, today));
  return parsed.every((report) => report !== null) ? parsed : null;
}

/**
 * What a verified report establishes. `identity` stands for the publication: the digest of its id,
 * its publisher's id and the first key history record, which is all the endpoint ever sees of them.
 * `deleted` is null when the head names deleted entries and the report did not list them.
 */
export type Verified = { kind: 'head'; identity: string; size: number; deleted: number | null } | { kind: 'close'; identity: string } | { kind: 'account' };

/**
 * The fact a report proves, or null. This is the one place that reads what arrived; the tables and
 * statements take only its result. The checks are the protocol's partial form (MP2-211, MP2-212):
 * `verifyHeadClaim` for a head, `verifyCloseClaim` for a close and for an account deletion, whose
 * commitment is the signing key's own key id. They need no credential id and no key history, so
 * they prove that the key signed this and not that the key may sign for any publisher.
 */
export async function verifyReport(report: UsageReport, profile: VerifierProfile): Promise<Verified | null> {
  try {
    const publicKey = { alg: 'ES256', crv: 'P-256', ...report.key } as const;
    if (report.kind === 'head') {
      const { claim } = report;
      await verifyHeadClaim(claim, report.proof, publicKey, profile);
      let deleted: number | null = claim.deleted === undefined ? 0 : null;
      if (report.deleted) {
        if (new Set(report.deleted).size !== report.deleted.length || (await deletedDigest(report.deleted)) !== claim.deleted) return null;
        deleted = report.deleted.length;
      }
      return { kind: 'head', identity: claim.identity, size: claim.size, deleted };
    }
    if (report.kind === 'close') {
      await verifyCloseClaim(report.identity, report.proof, publicKey, profile);
      return { kind: 'close', identity: report.identity };
    }
    await verifyCloseClaim(await keyIdOf(publicKey), report.proof, publicKey, profile);
    return { kind: 'account' };
  } catch {
    return null;
  }
}

/** The keyed hashes the tables hold in place of a public key and a publication's identity: HMAC-SHA-256 under the Worker's secret. */
export async function hashesOf(secret: string, key: UsageKey, identity: string | null): Promise<{ key: string; publication: string | null }> {
  const hmac = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const point = [...decodeBase64Url(key.x), ...decodeBase64Url(key.y)];
  const hash = async (label: string, bytes: number[]) => encodeBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', hmac, new Uint8Array([...new TextEncoder().encode(label), 0, ...bytes]))));
  return { key: await hash('key', point), publication: identity === null ? null : await hash('publication', [...decodeBase64Url(identity), ...point]) };
}

// ---- The statements ----
//
// Every condition reads the rows inside the statement that acts on it, and a request's statements
// run as one transaction, so nothing is read and then written across a gap. In each list the
// counters come before the row they depend on moves.

const ADD = 'INSERT INTO usage (day, kind, expiry, count)';
const SUM = 'ON CONFLICT (day, kind, expiry) DO UPDATE SET count = count + excluded.count';
/** The key has not reported its own deletion. */
const KEY_LIVE = '(SELECT deleted FROM usage_key WHERE key = ?2) = 0';

// ?1 the day, ?2 the key's hash.
const FIRST_SIGHT = `${ADD} SELECT ?1, 'passkey_created', '${NO_EXPIRY}', 1 WHERE NOT EXISTS (SELECT 1 FROM usage_key WHERE key = ?2) ${SUM}`;
const SEE_KEY = 'INSERT INTO usage_key (key, deleted) VALUES (?2, 0) ON CONFLICT (key) DO NOTHING';
const PASSKEY_DELETED = `${ADD} SELECT ?1, 'passkey_deleted', '${NO_EXPIRY}', 1 WHERE ${KEY_LIVE} ${SUM}`;
const PUBLICATIONS_DELETED = `${ADD} SELECT ?1, 'publication_deleted', '${NO_EXPIRY}', c FROM (SELECT COUNT(*) AS c FROM usage_publication WHERE key = ?2 AND closed = 0) WHERE c > 0 AND ${KEY_LIVE} ${SUM}`;
const CLOSE_ALL = 'UPDATE usage_publication SET closed = 1, deleted = counted WHERE key = ?2 AND closed = 0';
const DELETE_KEY = 'UPDATE usage_key SET deleted = 1 WHERE key = ?2';

// And ?3 the publication's hash.
const PUBLICATION_CREATED = `${ADD} SELECT ?1, 'publication_created', '${NO_EXPIRY}', 1 WHERE ${KEY_LIVE} AND NOT EXISTS (SELECT 1 FROM usage_publication WHERE id = ?3) ${SUM}`;
const PUBLICATION_DELETED = `${ADD} SELECT ?1, 'publication_deleted', '${NO_EXPIRY}', 1 WHERE ${KEY_LIVE} AND EXISTS (SELECT 1 FROM usage_publication WHERE id = ?3 AND closed = 0) ${SUM}`;
const CLOSE = `UPDATE usage_publication SET closed = 1, deleted = counted WHERE id = ?3 AND closed = 0 AND ${KEY_LIVE}`;

// And ?4 the head's size, ?5 the bucket of the entry it appended. One entry, when the size is past the largest seen and the publication is open.
const ENTRY_CREATED = `${ADD} SELECT ?1, 'entry_created', ?5, 1 WHERE ${KEY_LIVE} AND ?4 > COALESCE((SELECT size FROM usage_publication WHERE id = ?3), 0) AND NOT EXISTS (SELECT 1 FROM usage_publication WHERE id = ?3 AND closed = 1) ${SUM}`;
const SEE_HEAD = `INSERT INTO usage_publication (id, key, size, counted, deleted, closed) SELECT ?3, ?2, ?4, MIN(?4, 1), 0, 0 WHERE ${KEY_LIVE}
  ON CONFLICT (id) DO UPDATE SET counted = counted + (excluded.size > size), size = MAX(size, excluded.size) WHERE closed = 0`;

// Deletions. `d` is how many a report adds; ?4 is the length of a head's verified list, NULL when it sent none.
const HEAD_GONE = `SELECT MAX(0, MIN(?4, counted) - deleted) AS d FROM usage_publication WHERE id = ?3 AND closed = 0 AND ${KEY_LIVE}`;
const SEE_DELETED = `UPDATE usage_publication SET deleted = MAX(deleted, MIN(?4, counted)) WHERE id = ?3 AND closed = 0 AND ?4 IS NOT NULL AND ${KEY_LIVE}`;
const CLOSE_GONE = `SELECT counted - deleted AS d FROM usage_publication WHERE id = ?3 AND closed = 0 AND ${KEY_LIVE}`;
const ACCOUNT_GONE = `SELECT COALESCE(SUM(counted - deleted), 0) AS d FROM usage_publication WHERE key = ?2 AND closed = 0`;
/** More than any table can hold: the line that takes whatever the report's own lines left. */
const REST = 1_000_000_000;
/** Of the `d` deletions, the ones after the first ?6, at most ?7, in bucket ?5. */
const goneLine = (from: string) => `${ADD} SELECT ?1, 'entry_deleted', ?5, MIN(?7, d - ?6) FROM (${from}) WHERE MIN(?7, d - ?6) > 0 ${SUM}`;

/**
 * The statements one verified report runs, always the same for its kind and its number of `gone`
 * lines. A key seen for the first time is `passkey_created`. A head counts its publication when no
 * row exists, one entry when its size is past the largest seen, and the deletions its list adds. A
 * close counts the publication and the entries still counted in it. An account deletion counts the
 * passkey and every open publication of the key. A deleted key and a closed publication count
 * nothing more. Only this function knows the tables; what it is given is what `verifyReport` proved.
 */
export function statementsFor(db: UsageDatabase, hashes: { key: string; publication: string | null }, verified: Verified, parsed: Pick<ParsedReport, 'newest' | 'gone'>, today: Day): UsageStatement[] {
  const { key, publication } = hashes;
  const run = (query: string, ...more: unknown[]) => db.prepare(query).bind(today, key, ...more);
  const gone = (from: string, listed: number | null) => {
    let before = 0;
    return [...parsed.gone, { expiry: UNKNOWN, n: REST }].map((line) => {
      const statement = run(goneLine(from), publication, listed, line.expiry, before, line.n);
      before += line.n;
      return statement;
    });
  };
  const seen = [run(FIRST_SIGHT), run(SEE_KEY)];
  if (verified.kind === 'head') {
    const { size, deleted } = verified;
    return [...seen, run(PUBLICATION_CREATED, publication), run(ENTRY_CREATED, publication, size, parsed.newest), run(SEE_HEAD, publication, size), ...gone(HEAD_GONE, deleted), run(SEE_DELETED, publication, deleted)];
  }
  if (verified.kind === 'close') return [...seen, run(PUBLICATION_DELETED, publication), ...gone(CLOSE_GONE, null), run(CLOSE, publication)];
  return [...seen, run(PASSKEY_DELETED), run(PUBLICATIONS_DELETED), ...gone(ACCOUNT_GONE, null), run(CLOSE_ALL), run(DELETE_KEY)];
}

const ready = new WeakMap<UsageDatabase, Promise<unknown>>();
/** Creates the tables once per isolate. A failure is forgotten, so the next request tries again. */
function schemaReady(db: UsageDatabase): Promise<unknown> {
  let made = ready.get(db);
  if (!made) {
    made = db.batch(USAGE_SCHEMA.map((statement) => db.prepare(statement)));
    ready.set(db, made);
    made.catch(() => ready.delete(db));
  }
  return made;
}

export interface UsageContext {
  /** Absent when the environment has no database: the request is still answered 204. */
  db: UsageDatabase | undefined;
  limiter: UsageLimiter | undefined;
  /** The Worker secret that keys the hashes. Absent or empty: nothing is counted, and the answer is still 204. */
  secret: string | undefined;
  /** The Studio origin of the address the browser used. A request from any other origin is refused, and so is a signature made on one. */
  studioOrigin: string;
  /** The relying party ID of Studio's passkeys at that address. */
  rpId: string;
  now: number;
}

const empty = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

/** Whether Cloudflare's limiter lets this address report now. The address goes to the limiter and nowhere else; a limiter that fails lets the request through. */
async function allowed(request: Request, limiter: UsageLimiter | undefined): Promise<boolean> {
  if (!limiter) return true;
  try {
    return (await limiter.limit({ key: request.headers.get('cf-connecting-ip') ?? '' })).success;
  } catch {
    return true;
  }
}

/**
 * POST /usage on Studio. 403 another origin, 429 too many from one address, 413 or 400 a body
 * outside the shape, 401 when any report's signature or deleted list does not verify, else 204.
 * The reports of one request are counted in order in one transaction, all or none.
 */
export async function recordUsage(request: Request, context: UsageContext): Promise<Response> {
  if (request.headers.get('Origin') !== context.studioOrigin) return empty(403);
  if (!(await allowed(request, context.limiter))) return empty(429);
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY_BYTES) return empty(413);
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return empty(413);
  const reports = parseRequest(body, context.now);
  if (!reports) return empty(400);
  const profile = { origin: context.studioOrigin, rpId: context.rpId };
  const verified: Verified[] = [];
  for (const { report } of reports) {
    const fact = await verifyReport(report, profile);
    if (!fact) return empty(401);
    verified.push(fact);
  }
  const { db, secret } = context;
  if (db && secret) {
    try {
      const today = dayOf(context.now);
      const statements: UsageStatement[] = [];
      for (const [i, fact] of verified.entries()) {
        const hashes = await hashesOf(secret, reports[i]!.report.key, fact.kind === 'account' ? null : fact.identity);
        statements.push(...statementsFor(db, hashes, fact, reports[i]!, today));
      }
      await schemaReady(db);
      await db.batch(statements);
    } catch {
      // Counts are approximate by design; a lost one must never reach the writer.
    }
  }
  return empty(204);
}
