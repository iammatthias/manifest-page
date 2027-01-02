// The shapes of short links (factory/protocol-v2/DESIGN.md section 34, as amended by 34.13 and
// 34.14), shared by the Worker, the reader's /s/ page, Studio and /admin. An operation is what a
// passkey signs: one per request, inside the challenge `challengeJson` builds. The server rebuilds
// that challenge from what it parsed, and the reader rebuilds nothing: it checks a listing proof
// against the challenge text it was given and the bytes it received.
import { canonicalize, decodeBase64Url, type JsonValue } from '@manifest/protocol';

/** A slug: three words of the frozen vocabulary (words.ts) joined by hyphens. */
export const SLUG = /^[a-z]{3,9}(-[a-z]{3,9}){2}$/;
export const isSlug = (value: unknown): value is string => typeof value === 'string' && SLUG.test(value);

/** An unpadded Base64url digest or identifier of 32 bytes. */
const DIGEST = /^[A-Za-z0-9_-]{43}$/;
export const isDigest = (value: unknown): value is string => typeof value === 'string' && DIGEST.test(value) && decodes(value, 32);

/** The fragment key `k`: exactly 22 Base64url characters that decode to 16 bytes. */
const FRAGMENT_KEY = /^[A-Za-z0-9_-]{22}$/;
export const isFragmentKey = (value: unknown): value is string => typeof value === 'string' && FRAGMENT_KEY.test(value) && decodes(value, 16);

function decodes(value: string, bytes: number): boolean {
  try {
    return decodeBase64Url(value).length === bytes;
  } catch {
    return false;
  }
}

export type Environment = 'local' | 'staging' | 'production';
/** The environment whose Studio is at `origin`, as its Worker names itself. */
export const environmentOf = (studioOrigin: string): Environment =>
  studioOrigin === 'https://studio.manifest.page' ? 'production' : studioOrigin === 'https://studio.staging.manifest.page' ? 'staging' : 'local';

/** Sizes (DESIGN 34.4, 34.13): a request body, an issue ciphertext, a wrapped key, a whole listing proof as JSON. */
export const MAX_BODY_BYTES = 1_500_000;
export const MAX_CIPHERTEXT_BYTES = 1_100_000;
export const WRAPPED_KEY_BYTES = 44;
export const MAX_PROOF_BYTES = 4_096;
/** One items page: at most this many rows, or this many bytes of JSON, whichever comes first; always at least one row. */
export const ITEMS_PAGE_ROWS = 50;
export const ITEMS_PAGE_BYTES = 1_000_000;
/** How many issues one `list-many` lists (34.19). */
export const MANY_ITEMS = 50;
/** Quota per publisher: live issue rows and their ciphertext bytes (34.13). */
export const QUOTA_ROWS = 2_000;
export const QUOTA_BYTES = 200_000_000;
/** How long a nonce token lives. */
export const NONCE_SECONDS = 300;
/** How long past its expiry a spent nonce is remembered (34.16 item 5). */
export const SPENT_NONCE_SECONDS = 3_600;
/** A nonce token's form: 24 bytes and a 32-byte HMAC, each as the Worker itself encodes it. */
function isNonceToken(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const [payload = '', mac = '', extra] = value.split('.');
  return extra === undefined && decodes(payload, 24) && decodes(mac, 32);
}
/** Keys one grant may enrol. An authority epoch holds few; this only bounds the request. */
export const MAX_GRANT_KEYS = 16;

/** A P-256 key as a grant enrols it and `SHORT_LINK_ADMINS` names it: no credential ID. */
export interface ShortKey {
  keyId: string;
  x: string;
  y: string;
}

/** The slug and fragment key of the current list, or off. */
export interface ListState {
  on: boolean;
  generation: number;
  slug: string | null;
}

/**
 * Every operation a write carries. Digests are SHA-256 of the bytes sent beside the op, unpadded
 * Base64url. A listed put and `list-issue` sign both digests, so a listing names its content (34.14 item 1).
 * `list-many` signs them too, for each of its issues, through the Merkle root of their `ManyLeaf`s (34.19).
 */
export type Op =
  | { kind: 'put-issue'; slug: string; ciphertext: string; expiresAt: string | null; locator: string | null; wrappedKey: string | null; listGeneration: number | null }
  | { kind: 'list-issue'; slug: string; locator: string; ciphertext: string; wrappedKey: string; listGeneration: number }
  | { kind: 'list-many'; locator: string; listGeneration: number; size: number; root: string }
  | { kind: 'unlist-issue'; slug: string }
  | { kind: 'list-on'; locator: string; slug: string; expectedGeneration: number }
  | { kind: 'list-off'; locator: string; expectedGeneration: number }
  | { kind: 'delete'; slug: string }
  | { kind: 'grant'; publisher: string; keys: ShortKey[]; epoch: number; expectedGeneration: number }
  | { kind: 'revoke'; publisher: string; expectedGeneration: number }
  | { kind: 'purge'; publisher: string; expectedGeneration: number }
  | { kind: 'admin-read' };

export type OpKind = Op['kind'];
export const ADMIN_OPS: readonly OpKind[] = Object.freeze<OpKind[]>(['grant', 'revoke', 'purge', 'admin-read']);
export const isAdminOp = (op: Op): op is Extract<Op, { kind: 'grant' | 'revoke' | 'purge' | 'admin-read' }> => ADMIN_OPS.includes(op.kind);

/** What a passkey signs: SHA-256 of this object's canonical JSON is the WebAuthn challenge (34.4 step 2). */
export interface Challenge {
  purpose: 'short-write';
  v: 1;
  environment: Environment;
  publisher: string;
  keyId: string;
  nonce: string;
  op: Op;
}

export const challengeJson = (challenge: Challenge): string => canonicalize(challenge as unknown as JsonValue);

/** The challenge `text` is, when it is exactly one this site's own Worker would build in `environment`; else null. */
export function parseChallenge(text: string, environment: Environment): Challenge | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
    if (!isObject(value) || canonicalize(value as JsonValue) !== text) return null;
  } catch {
    return null;
  }
  if (!exactly(value, ['purpose', 'v', 'environment', 'publisher', 'keyId', 'nonce', 'op'])) return null;
  const op = parseOp(value['op']);
  if (value['purpose'] !== 'short-write' || value['v'] !== 1 || value['environment'] !== environment || !op) return null;
  if (!isDigest(value['publisher']) || !isDigest(value['keyId']) || !isNonceToken(value['nonce'])) return null;
  return { purpose: 'short-write', v: 1, environment, publisher: value['publisher'], keyId: value['keyId'], nonce: value['nonce'], op };
}

/** An assertion as a write and a listing proof carry it: never the credential ID or `rawId`. */
export interface Assertion {
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
}

/** One issue of a `list-many`: SHA-256 of its canonical JSON is a leaf of the op's root. `made`: the op makes the short link, and does not only list it. */
export interface ManyLeaf {
  slug: string;
  ciphertext: string;
  wrappedKey: string;
  expiresAt: string | null;
  made: boolean;
}

/** Where a `list-many` proof's issue is in the signed root: what of its leaf the item itself does not give, its place and its audit path. */
export interface LeafProof {
  expiresAt: string | null;
  made: boolean;
  index: number;
  path: string[];
}

/** A listing proof (34.13): the listing request's canonical challenge text and its assertion; with `leaf` when the op is `list-many`, and only then. */
export interface ListingProof extends Assertion {
  challenge: string;
  leaf?: LeafProof;
}

/** One issue beside a `list-many`, in its leaf's place: the ciphertext of a short link it makes, or the digest of one that exists. */
export type ManyItem = { slug: string; expiresAt: string | null; wrappedKey: string } & ({ made: true; ciphertext: string } | { made: false; digest: string });

/** The body of `POST /s/api/write`. `ciphertext` and `wrappedKey` are the bytes the op's digests name; `items` are the issues under a `list-many`'s root. */
export interface WriteRequest {
  publisher: string;
  keyId: string;
  nonce: string;
  op: Op;
  ciphertext?: string;
  wrappedKey?: string;
  items?: ManyItem[];
  assertion: Assertion;
}

/** One listed issue as the items answer gives it. */
export interface ListItem {
  slug: string;
  ciphertext: string;
  wrappedKey: string;
  proof: ListingProof;
}

/** A grant as `admin-read` answers it. */
export interface GrantRow {
  publisher: string;
  generation: number;
  epoch: number;
  revoked: boolean;
  grantedBy: string | null;
  grantedAt: string | null;
  revokedAt: string | null;
  keys: ShortKey[];
}

/** Every refusal's code. Each answer is JSON `{ "error": <code> }` with `Cache-Control: no-store`. */
export type ErrorCode =
  | 'bad-request'
  | 'too-large'
  | 'origin'
  | 'rate-limited'
  | 'unavailable'
  | 'not-allowed'
  | 'nonce'
  | 'signature'
  | 'not-found'
  | 'expired'
  | 'slug-taken'
  | 'not-yours'
  | 'quota'
  | 'list-changed'
  | 'generation'
  | 'epoch'
  | 'changed';

// ---- Parsing what arrives ----

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const exactly = (value: Record<string, unknown>, members: readonly string[]) => Object.keys(value).length === members.length && members.every((member) => member in value);
const isGeneration = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isSize = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= MANY_ITEMS;
/** An ISO instant as `Date.prototype.toISOString` writes it, so stored times compare as text. */
export const isInstant = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && new Date(value).toISOString() === value;

export function parseKey(value: unknown): ShortKey | null {
  if (!isObject(value) || !exactly(value, ['keyId', 'x', 'y']) || !isDigest(value['keyId']) || !isDigest(value['x']) || !isDigest(value['y'])) return null;
  return { keyId: value['keyId'], x: value['x'], y: value['y'] };
}

/** An op of exactly one kind with exactly its members, or null. Whether its keys are on the curve is the server's next check. */
export function parseOp(value: unknown): Op | null {
  if (!isObject(value)) return null;
  const has = (...members: string[]) => exactly(value, ['kind', ...members]);
  const v = value as Record<string, unknown>;
  switch (v['kind']) {
    case 'put-issue': {
      if (!has('slug', 'ciphertext', 'expiresAt', 'locator', 'wrappedKey', 'listGeneration') || !isSlug(v['slug']) || !isDigest(v['ciphertext'])) return null;
      if (v['expiresAt'] !== null && !isInstant(v['expiresAt'])) return null;
      const listed = v['locator'] !== null;
      if (listed ? !isDigest(v['locator']) || !isDigest(v['wrappedKey']) || !isGeneration(v['listGeneration']) : v['wrappedKey'] !== null || v['listGeneration'] !== null) return null;
      return v as Op;
    }
    case 'list-issue':
      return has('slug', 'locator', 'ciphertext', 'wrappedKey', 'listGeneration') && isSlug(v['slug']) && isDigest(v['locator']) && isDigest(v['ciphertext']) && isDigest(v['wrappedKey']) && isGeneration(v['listGeneration']) ? (v as Op) : null;
    case 'list-many':
      return has('locator', 'listGeneration', 'size', 'root') && isDigest(v['locator']) && isGeneration(v['listGeneration']) && isSize(v['size']) && isDigest(v['root']) ? (v as Op) : null;
    case 'unlist-issue':
    case 'delete':
      return has('slug') && isSlug(v['slug']) ? (v as Op) : null;
    case 'list-on':
      return has('locator', 'slug', 'expectedGeneration') && isDigest(v['locator']) && isSlug(v['slug']) && isGeneration(v['expectedGeneration']) ? (v as Op) : null;
    case 'list-off':
      return has('locator', 'expectedGeneration') && isDigest(v['locator']) && isGeneration(v['expectedGeneration']) ? (v as Op) : null;
    case 'grant': {
      if (!has('publisher', 'keys', 'epoch', 'expectedGeneration') || !isDigest(v['publisher']) || !isGeneration(v['epoch']) || !isGeneration(v['expectedGeneration'])) return null;
      const keys = v['keys'];
      if (!Array.isArray(keys) || keys.length < 1 || keys.length > MAX_GRANT_KEYS) return null;
      const parsed = keys.map(parseKey);
      if (parsed.some((key) => key === null) || new Set(parsed.map((key) => key!.keyId)).size !== parsed.length) return null;
      return { kind: 'grant', publisher: v['publisher'], keys: parsed as ShortKey[], epoch: v['epoch'], expectedGeneration: v['expectedGeneration'] };
    }
    case 'revoke':
    case 'purge':
      return has('publisher', 'expectedGeneration') && isDigest(v['publisher']) && isGeneration(v['expectedGeneration']) ? (v as Op) : null;
    case 'admin-read':
      return has() ? (v as Op) : null;
    default:
      return null;
  }
}

export function parseAssertion(value: unknown, members: readonly string[] = ['authenticatorData', 'clientDataJSON', 'signature']): Assertion | null {
  if (!isObject(value) || !exactly(value, members)) return null;
  for (const member of ['authenticatorData', 'clientDataJSON', 'signature']) {
    const text = value[member];
    if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text) || text.length > 8_192) return null;
  }
  return value as unknown as Assertion;
}

const BYTES = /^[A-Za-z0-9_-]*$/;
const isBytes = (value: unknown): value is string => typeof value === 'string' && BYTES.test(value);

export function parseLeafProof(value: unknown): LeafProof | null {
  if (!isObject(value) || !exactly(value, ['expiresAt', 'made', 'index', 'path'])) return null;
  const { expiresAt, made, index, path } = value;
  if ((expiresAt !== null && !isInstant(expiresAt)) || typeof made !== 'boolean' || !isGeneration(index) || !Array.isArray(path) || !path.every(isDigest)) return null;
  return { expiresAt, made, index, path };
}

function parseManyItem(value: unknown): ManyItem | null {
  if (!isObject(value) || typeof value['made'] !== 'boolean') return null;
  const { slug, expiresAt, made, wrappedKey, ciphertext, digest } = value;
  if (!exactly(value, ['slug', 'expiresAt', 'made', 'wrappedKey', made ? 'ciphertext' : 'digest'])) return null;
  if (!isSlug(slug) || (expiresAt !== null && !isInstant(expiresAt)) || !isBytes(wrappedKey)) return null;
  if (made) return isBytes(ciphertext) ? { slug, expiresAt, made, wrappedKey, ciphertext } : null;
  return isDigest(digest) ? { slug, expiresAt, made: false, wrappedKey, digest } : null;
}

/** A `list-many`'s issues, as many as it signs and none named twice, or null. */
function parseManyItems(value: unknown, size: number): ManyItem[] | null {
  if (!Array.isArray(value) || value.length !== size) return null;
  const items = value.map(parseManyItem).filter((item) => item !== null);
  return new Set(items.map((item) => item.slug)).size === size ? items : null;
}

/** A write's body, or null when any member is outside its shape. */
export function parseWriteRequest(text: string): WriteRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(value)) return null;
  const op = parseOp(value['op']);
  const many = op?.kind === 'list-many';
  const optional = many ? [] : ['ciphertext', 'wrappedKey'].filter((member) => member in value);
  if (!exactly(value, ['publisher', 'keyId', 'nonce', 'op', 'assertion', ...(many ? ['items'] : optional)])) return null;
  const assertion = parseAssertion(value['assertion']);
  if (!op || !assertion || !isDigest(value['publisher']) || !isDigest(value['keyId']) || typeof value['nonce'] !== 'string' || value['nonce'].length > 200) return null;
  const items = many ? parseManyItems(value['items'], op.size) : undefined;
  if (items === null || !optional.every((member) => isBytes(value[member]))) return null;
  return { publisher: value['publisher'], keyId: value['keyId'], nonce: value['nonce'], op, assertion, ...(optional.includes('ciphertext') ? { ciphertext: value['ciphertext'] as string } : {}), ...(optional.includes('wrappedKey') ? { wrappedKey: value['wrappedKey'] as string } : {}), ...(items ? { items } : {}) };
}

/** `SHORT_LINK_ADMINS`: a JSON list of `{ publisher, keys }`. Shape only; `adminsOf` in server.ts checks the keys. */
export interface AdminEntry {
  publisher: string;
  keys: ShortKey[];
}

export function parseAdminsShape(text: string | undefined): AdminEntry[] | null {
  if (text === undefined || text.trim() === '') return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(value)) return null;
  const admins: AdminEntry[] = [];
  for (const entry of value) {
    if (!isObject(entry) || !exactly(entry, ['publisher', 'keys']) || !isDigest(entry['publisher']) || !Array.isArray(entry['keys']) || entry['keys'].length < 1) return null;
    const keys = entry['keys'].map(parseKey);
    if (keys.some((key) => key === null)) return null;
    admins.push({ publisher: entry['publisher'], keys: keys as ShortKey[] });
  }
  return admins;
}
