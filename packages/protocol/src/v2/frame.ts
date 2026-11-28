/**
 * The pack frame (DESIGN.md section 21): a canonical Link as one deterministic
 * CBOR map, with member names replaced by numbers, Base64url strings carried as raw bytes, and every
 * member that the rest of the link determines replaced by `undefined` (derive it) or a short tagged
 * form. Unpacking rebuilds exactly the JSON value that was packed; packing it again must give the
 * same frame bytes, so each link has exactly one frame.
 *
 * Derivation never decides validity. A member is replaced only when the packer recomputed it and
 * found it equal, so any value parseLink accepts, valid or not, packs and unpacks unchanged, and
 * inspectLink then verifies it as before. Members 60 to 62 and shapes 14 and 15 belonged to the
 * withdrawn author head; they keep their numbers so no other number moves.
 */
import { decodeBase64Url, encodeBase64Url } from '../base64url';
import { fail, ProtocolError } from '../errors';
import { canonicalize, type JsonValue } from '../json';
import { challengeFor, keyIdOf, publicationIdOf, publisherIdOf, sha256, type PublicKey } from '../records';
import { compareBytes, decodeCbor, encodeCbor, Tagged, UNDEFINED, type CborMap, type CborValue } from './cbor';
import { inclusionRanges, leafHash, rootFrom, type Range } from './tree';
import { LIMITS2 } from './limits';
import { DOMAINS, domainDigest, headCommitment, type Head } from './types';

type Bytes = Uint8Array<ArrayBuffer>;
type Json = JsonValue;
type Obj = { [key: string]: Json | Hole };

/** Member numbers. The order is fixed by DESIGN.md section 21.3; 0 to 23 take one byte. */
export const MEMBERS = [
  'v', 'kind', 'title', 'createdAt', 'publicationHash', 'documentHash', 'assetHashes', 'sourceHash',
  'publisherId', 'publicationId', 'previous', 'keyId', 'credentialId', 'publicKey', 'alg', 'crv',
  'x', 'y', 'profile', 'purpose', 'commitmentHash', 'nonce', 'clientDataJSON', 'authenticatorData',
  'signature', 'publisherHash', 'authorityHash', 'revision', 'size', 'root', 'head', 'authorization',
  'authorityChain', 'records', 'path', 'body',
  'approvals', 'epoch', 'activeKeys', 'foundingKey', 'seed', 'description', 'branding', 'version',
  'palette', 'typeface', 'layout', 'accent', 'publisherMark', 'rssEnabled', 'mediaType', 'policy',
  'html', 'dialect', 'text', 'width', 'height', 'byteLength', 'data', 'sequence',
  'authorHead', 'authorIndex', 'authorPath',
  // Section 25: image treatments and external images.
  'treatment', 'external', 'method', 'tones', 'url', 'sha256', 'externalImages',
  // Appended for MP2-153.
  'expiresAt', 'expiry',
  // Appended for MP2-201.
  'deleted',
] as const;

/**
 * Object shapes (section 21.3): an object whose member set is exactly one of these travels as
 * tag 9 holding [shape number, ...member values in the members' sorted order].
 */
export const SHAPES: ReadonlyArray<readonly string[]> = [
  ['assetHashes', 'createdAt', 'documentHash', 'kind', 'previous', 'publicationHash', 'publicationId', 'publisherId', 'sequence', 'sourceHash', 'title', 'v'],
  ['authenticatorData', 'clientDataJSON', 'commitmentHash', 'credentialId', 'keyId', 'nonce', 'profile', 'purpose', 'signature'],
  ['alg', 'crv', 'x', 'y'],
  ['credentialId', 'keyId', 'publicKey'],
  ['approvals', 'body'],
  ['activeKeys', 'createdAt', 'epoch', 'kind', 'previous', 'publisherHash', 'publisherId', 'v'],
  ['createdAt', 'foundingKey', 'kind', 'publisherId', 'v'],
  ['branding', 'description', 'kind', 'previous', 'publicationId', 'publisherId', 'revision', 'seed', 'title', 'v'],
  ['branding', 'description', 'kind', 'previous', 'publicationId', 'publisherId', 'revision', 'rssEnabled', 'seed', 'title', 'v'],
  ['accent', 'layout', 'palette', 'publisherMark', 'typeface', 'version'],
  ['html', 'kind', 'mediaType', 'policy', 'v'],
  ['byteLength', 'data', 'height', 'kind', 'mediaType', 'v', 'width'],
  ['dialect', 'kind', 'mediaType', 'text', 'v'],
  ['createdAt', 'kind', 'publicationHash', 'publicationId', 'publisherId', 'revision', 'root', 'size', 'v'],
  ['authorHead', 'authorIndex', 'authorPath', 'authorityChain', 'authorization', 'head', 'kind', 'path', 'records', 'v'],
  ['authorityHash', 'createdAt', 'kind', 'publisherId', 'revision', 'root', 'size', 'v'],
  // Section 25.
  ['byteLength', 'data', 'external', 'height', 'kind', 'mediaType', 'treatment', 'v', 'width'],
  ['kind', 'method', 'tones'],
  ['byteLength', 'height', 'mediaType', 'sha256', 'url', 'width'],
  ['branding', 'description', 'externalImages', 'kind', 'previous', 'publicationId', 'publisherId', 'revision', 'seed', 'title', 'v'],
  // Appended for MP2-153. An edition with `expiresAt`, a publication with `expiry`.
  ['assetHashes', 'createdAt', 'documentHash', 'expiresAt', 'kind', 'previous', 'publicationHash', 'publicationId', 'publisherId', 'sequence', 'sourceHash', 'title', 'v'],
  ['branding', 'description', 'expiry', 'kind', 'previous', 'publicationId', 'publisherId', 'revision', 'seed', 'title', 'v'],
  // Section 25 with MP2-153: a publication that sets both.
  ['branding', 'description', 'expiry', 'externalImages', 'kind', 'previous', 'publicationId', 'publisherId', 'revision', 'seed', 'title', 'v'],
  // Link format 4 (MP2-190).
  ['authorityChain', 'authorization', 'head', 'kind', 'path', 'records', 'v'],
  // Appended for MP2-201: a head that names deleted entries.
  ['createdAt', 'deleted', 'kind', 'publicationHash', 'publicationId', 'publisherId', 'revision', 'root', 'size', 'v'],
];
const SHAPE_NUMBER = new Map(SHAPES.map((members, i) => [members.join(','), i]));
for (const members of SHAPES) if ([...members].sort().join(',') !== members.join(',')) throw new Error('a shape lists its members out of order');
const MEMBER_NUMBER = new Map<string, number>(MEMBERS.map((name, i) => [name, i]));

/** Tags (section 21.4). */
export const TAG = { clientData: 6, authenticatorData: 7, signature: 8, shaped: 9, timestamp: 10 } as const;
export const FRAME_TAGS: ReadonlySet<number> = new Set(Object.values(TAG));

/** clientDataJSON forms: the members a browser writes after `type` and `challenge`. */
const CLIENT_DATA_TAILS = [
  (origin: string) => `,"origin":${JSON.stringify(origin)},"crossOrigin":false}`,
  (origin: string) => `,"origin":${JSON.stringify(origin)}}`,
  (origin: string) => `,"origin":${JSON.stringify(origin)},"crossOrigin":false,"other_keys_can_be_added_here":"do not compare clientDataJSON against a template. See https://goo.gl/yabPex"}`,
];

/** A frame value that is not JSON yet: `undefined` or a tagged form waiting for its derivation. */
type Hole = typeof UNDEFINED | Tagged;
const isHole = (value: unknown): value is Hole => value === UNDEFINED || value instanceof Tagged;

const malformed = (message: string): never => fail('INVALID_JSON', `pack frame: ${message}`);

// ---- Generic mapping between JSON and CBOR ----

const BASE64URL = /^[A-Za-z0-9_-]{22,}$/;

/** A string travels as bytes when it is canonical unpadded Base64url of at least 16 bytes. */
function asBytes(text: string): Bytes | null {
  if (!BASE64URL.test(text) || text.length % 4 === 1) return null;
  try {
    const bytes = decodeBase64Url(text);
    return encodeBase64Url(bytes) === text ? bytes : null;
  } catch {
    return null;
  }
}

const TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const FIRST_MS = 0;
const LAST_MS = 253402300799999;

/** Milliseconds since 1970 for a protocol timestamp from 1970 on that names a real instant, else null. */
function asMilliseconds(text: string): number | null {
  if (!TIMESTAMP.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isSafeInteger(ms) && ms >= FIRST_MS && new Date(ms).toISOString() === text ? ms : null;
}

/** Holes by parent and member name, for writing a resolved value back with its holes in place. */
type Holes = Map<object, Map<string, Hole>>;

function toCbor(value: Json | Hole, holes?: Holes): CborValue {
  if (isHole(value)) return value;
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    const ms = asMilliseconds(value);
    return ms === null ? (asBytes(value) ?? value) : new Tagged(TAG.timestamp, ms);
  }
  const at = holes?.get(value);
  const member = (name: string, item: Json | Hole) => toCbor(at?.get(name) ?? item, holes);
  if (Array.isArray(value)) return value.map((item, i) => member(String(i), item));
  const names = Object.keys(value).sort();
  const shape = SHAPE_NUMBER.get(names.join(','));
  if (shape !== undefined) return new Tagged(TAG.shaped, [shape, ...names.map((name) => member(name, (value as Obj)[name]!))]);
  const map: CborMap = new Map();
  for (const [name, item] of Object.entries(value as Obj)) map.set(MEMBER_NUMBER.get(name) ?? name, member(name, item));
  return map;
}

function fromCbor(value: CborValue): Json | Hole {
  if (value instanceof Tagged && value.tag === TAG.timestamp) {
    const ms = value.value;
    if (typeof ms !== 'number' || ms < FIRST_MS || ms > LAST_MS) return malformed('timestamp out of range');
    return new Date(ms).toISOString();
  }
  if (value instanceof Tagged && value.tag === TAG.shaped) {
    const [shape, ...values] = Array.isArray(value.value) ? value.value : malformed('a shaped object is not an array');
    const members = typeof shape === 'number' ? SHAPES[shape] : undefined;
    if (!members || members.length !== values.length) return malformed('unknown shape or wrong member count');
    const object: Obj = {};
    members.forEach((name, i) => (object[name] = fromCbor(values[i]!)));
    return object as Json;
  }
  if (isHole(value) || value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return value;
  if (value instanceof Uint8Array) {
    if (value.length < 16) malformed('a byte string shorter than 16 bytes outside a tagged form');
    return encodeBase64Url(value);
  }
  if (Array.isArray(value)) return value.map(fromCbor) as Json[];
  const object: Obj = {};
  for (const [key, member] of value) {
    const name = typeof key === 'number' ? (MEMBERS[key] ?? malformed(`unknown member number ${key}`)) : key;
    if (Object.hasOwn(object, name)) malformed(`member ${name} given twice`);
    // Defined, not assigned: assigning `__proto__` would set the prototype instead of adding the member.
    Object.defineProperty(object, name, { value: fromCbor(member), enumerable: true, writable: true, configurable: true });
  }
  return object as Json;
}

// ---- Reading a partly resolved link ----

class Unavailable extends Error {}
const missing = (): never => {
  throw new Unavailable();
};
const obj = (value: unknown): Obj => (typeof value === 'object' && value !== null && !Array.isArray(value) && !isHole(value) ? (value as Obj) : missing());
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : missing());
const str = (value: unknown): string => (typeof value === 'string' ? value : missing());
const int = (value: unknown): number => (Number.isSafeInteger(value) ? (value as number) : missing());
/** A member whose subtree holds no hole, so it can be hashed. */
function solid(value: unknown): Json {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const next = stack.pop();
    if (isHole(next)) missing();
    if (typeof next === 'object' && next !== null) stack.push(...Object.values(next));
  }
  return value as Json;
}
const digest = (value: unknown): Bytes => {
  const bytes = asBytes(str(value));
  return bytes && bytes.length === 32 ? bytes : missing();
};

const recordHash = (record: unknown) => domainDigest(DOMAINS.record, solid(record));
const publicKeyOf = (value: unknown): PublicKey => {
  const key = obj(value);
  return { alg: str(key['alg']), crv: str(key['crv']), x: str(key['x']), y: str(key['y']) } as PublicKey;
};

/** One member the rest of the link may determine. */
type Slot = {
  parent: Obj;
  name: string;
  /** The value to put in the frame for `actual`, or null to carry it as it is. */
  pack(actual: Json): Promise<CborValue | null>;
  /** The JSON value for the frame's hole. */
  unpack(hole: Hole): Promise<Json>;
};

const derived = (parent: Obj, name: string, derive: () => Promise<Json>): Slot => ({
  parent,
  name,
  async pack(actual) {
    const value = await attempt(derive);
    return value !== undefined && canonicalize(value) === canonicalize(actual) ? UNDEFINED : null;
  },
  async unpack(hole) {
    if (hole !== UNDEFINED) malformed(`${name} holds a tagged form`);
    const value = await attempt(derive);
    return value === undefined ? malformed(`${name} cannot be derived here`) : value;
  },
});

/** Runs a derivation. Any failure means the value cannot be derived here, except a protocol error such as cancellation. */
async function attempt<T>(run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ProtocolError) throw error;
    return undefined;
  }
}

// ---- WebAuthn forms (section 21.4) ----

const derSignature = (raw: Uint8Array): Bytes => {
  const integer = (bytes: Uint8Array) => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    const body = bytes.subarray(start);
    return body[0]! & 0x80 ? [0x02, body.length + 1, 0, ...body] : [0x02, body.length, ...body];
  };
  const content = [...integer(raw.subarray(0, 32)), ...integer(raw.subarray(32))];
  return Uint8Array.from([0x30, content.length, ...content]);
};

function rawSignature(der: Uint8Array): Bytes | null {
  if (der.length < 8 || der[0] !== 0x30 || der[1] !== der.length - 2 || der[2] !== 0x02) return null;
  const rLength = der[3]!;
  const sAt = 4 + rLength;
  if (der[sAt] !== 0x02 || sAt + 2 + der[sAt + 1]! !== der.length) return null;
  const fit = (bytes: Uint8Array) => {
    const trimmed = bytes[0] === 0 ? bytes.subarray(1) : bytes;
    if (trimmed.length > 32) return null;
    const out = new Uint8Array(32);
    out.set(trimmed, 32 - trimmed.length);
    return out;
  };
  const r = fit(der.subarray(4, sAt));
  const s = fit(der.subarray(sAt + 2));
  if (!r || !s) return null;
  const raw = new Uint8Array(64);
  raw.set(r);
  raw.set(s, 32);
  return compareBytes(derSignature(raw), der) === 0 ? raw : null;
}

const prefix = (challenge: Uint8Array) => `{"type":"webauthn.get","challenge":"${encodeBase64Url(challenge)}"`;
const utf8 = (text: string) => new TextEncoder().encode(text);

/**
 * `keys` are the key descriptors a proof may name, already resolved: its keyId is the keyId of the
 * one key whose credentialId the proof gives.
 */
function proofSlots(proof: Obj, commitment: () => Promise<string>, keys: () => unknown[]): Slot[] {
  const keyId = derived(proof, 'keyId', async () => {
    const credential = str(proof['credentialId']);
    const ids = new Set(keys().filter((key) => obj(key)['credentialId'] === credential).map((key) => str(obj(key)['keyId'])));
    return ids.size === 1 ? [...ids][0]! : missing();
  });
  const challenge = async () => challengeFor({ purpose: str(proof['purpose']), commitmentHash: str(proof['commitmentHash']), keyId: str(proof['keyId']), nonce: str(proof['nonce']) } as never);
  const clientData: Slot = {
    parent: proof,
    name: 'clientDataJSON',
    async pack(actual) {
      // A leading byte order mark is part of the signed bytes, so decoding keeps it and the frame gives them back.
      const bytes = decodeBase64Url(str(actual));
      const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
      const start = prefix(await challenge());
      if (!text.startsWith(start)) return null;
      const origin = /^,"origin":("(?:[^"\\]|\\.)*")/.exec(text.slice(start.length));
      if (!origin) return null;
      const value = JSON.parse(origin[1]!) as string;
      // The form must give back these bytes, not only this text: bytes that are not UTF-8 decode to text that re-encodes differently.
      const form = CLIENT_DATA_TAILS.findIndex((tail) => compareBytes(utf8(start + tail(value)), bytes) === 0);
      return form < 0 ? null : new Tagged(TAG.clientData, [form, value]);
    },
    async unpack(hole) {
      if (!(hole instanceof Tagged) || hole.tag !== TAG.clientData) return malformed('clientDataJSON holds the wrong form');
      const [form, origin] = Array.isArray(hole.value) && hole.value.length === 2 ? hole.value : malformed('clientDataJSON form is not [form, origin]');
      const tail = typeof form === 'number' ? CLIENT_DATA_TAILS[form] : undefined;
      if (!tail || typeof origin !== 'string') return malformed('unknown clientDataJSON form');
      const value = await attempt(challenge);
      return value === undefined ? malformed('clientDataJSON challenge cannot be derived') : encodeBase64Url(utf8(prefix(value) + tail(origin)));
    },
  };
  const authenticatorData: Slot = {
    parent: proof,
    name: 'authenticatorData',
    async pack(actual) {
      const bytes = decodeBase64Url(str(actual));
      const text = new TextDecoder().decode(decodeBase64Url(str(proof['clientDataJSON'])));
      const host = /"origin":"[a-z]+:\/\/([^/:"]+)/.exec(text)?.[1];
      if (bytes.length !== 37 || host === undefined || compareBytes(await sha256(utf8(host)), bytes.subarray(0, 32)) !== 0) return null;
      const counter = ((bytes[33]! << 24) | (bytes[34]! << 16) | (bytes[35]! << 8) | bytes[36]!) >>> 0;
      return new Tagged(TAG.authenticatorData, [host, bytes[32]!, counter]);
    },
    async unpack(hole) {
      if (!(hole instanceof Tagged) || hole.tag !== TAG.authenticatorData || !Array.isArray(hole.value) || hole.value.length !== 3) return malformed('authenticatorData holds the wrong form');
      const [rpId, flags, counter] = hole.value;
      if (typeof rpId !== 'string' || typeof flags !== 'number' || flags > 0xff || typeof counter !== 'number' || counter > 0xffffffff || counter < 0 || flags < 0) {
        return malformed('authenticatorData form out of range');
      }
      const out = new Uint8Array(37);
      out.set(await sha256(utf8(rpId)));
      out.set([flags, counter >>> 24, (counter >>> 16) & 0xff, (counter >>> 8) & 0xff, counter & 0xff], 32);
      return encodeBase64Url(out);
    },
  };
  const signature: Slot = {
    parent: proof,
    name: 'signature',
    async pack(actual) {
      const raw = rawSignature(decodeBase64Url(str(actual)));
      return raw ? new Tagged(TAG.signature, raw) : null;
    },
    async unpack(hole) {
      if (!(hole instanceof Tagged) || hole.tag !== TAG.signature || !(hole.value instanceof Uint8Array) || hole.value.length !== 64) return malformed('signature holds the wrong form');
      return encodeBase64Url(derSignature(hole.value));
    },
  };
  return [keyId, derived(proof, 'commitmentHash', commitment), clientData, authenticatorData, signature];
}

// ---- The slots of a link, in resolution order (section 21.5) ----

const isKind = (value: unknown, kind: string) => typeof value === 'object' && value !== null && (value as Obj)['kind'] === kind;
const only = <T>(items: T[]): T | undefined => (items.length === 1 ? items[0] : undefined);

/**
 * Every derivable member of `link`, in the order they are resolved. Each slot's derivation reads only
 * members that earlier slots resolve or that are never derived. Structure (kinds, arrays) is never a
 * hole, so the list is the same before and after resolution.
 */
/** Counts the frame bounds by MP2-070 step 3's limits; past any of them nothing is derived (MP2-105). */
function withinBounds(link: Obj): boolean {
  const length = (value: unknown) => (Array.isArray(value) ? value.length : 0);
  const head = link['head'];
  if (length(link['records']) > (head === undefined ? 1_024 : 9) || length(link['authorityChain']) > 33 || length(link['path']) > 16) return false;
  const tooLarge = (value: unknown) => typeof value === 'number' && value > LIMITS2.headSize;
  if (typeof head === 'object' && head !== null && tooLarge((head as Obj)['size'])) return false;
  if (Array.isArray(link['records']) && link['records'].some((r) => typeof r === 'object' && r !== null && tooLarge((r as Obj)['sequence']))) return false;
  for (const certificate of Array.isArray(link['authorityChain']) ? link['authorityChain'] : []) {
    if (typeof certificate !== 'object' || certificate === null) continue;
    const { body, approvals } = certificate as Obj;
    if (length(approvals) > 9 || (typeof body === 'object' && body !== null && length((body as Obj)['activeKeys']) > 8)) return false;
  }
  return true;
}

function* slots(link: Obj): Generator<Slot> {
  if (!withinBounds(link)) return;
  const records = Array.isArray(link['records']) ? (link['records'] as unknown[]) : [];
  const chain = Array.isArray(link['authorityChain']) ? (link['authorityChain'] as unknown[]) : [];
  const head = typeof link['head'] === 'object' && link['head'] !== null && !isHole(link['head']) ? (link['head'] as Obj) : null;
  const publisher = only(records.filter((r) => isKind(r, 'publisher'))) as Obj | undefined;
  const publisherId = () => Promise.resolve(str(obj(publisher)['publisherId']));
  const publisherHash = once(() => recordHash(publisher));
  const bodyHashes = new Map<number, () => Promise<string>>();
  const bodyHash = (i: number) => {
    if (!bodyHashes.has(i)) bodyHashes.set(i, once(() => recordHash(obj(chain[i])['body'])));
    return bodyHashes.get(i)!();
  };
  /** A key descriptor that is a hole, not an object, has no keyId slot. */
  const isDescriptor = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value) && !isHole(value);
  const keySlot = (key: Obj) => derived(key, 'keyId', () => keyIdOf(publicKeyOf(key['publicKey'])));

  if (publisher) {
    if (isDescriptor(publisher['foundingKey'])) yield keySlot(publisher['foundingKey']);
    yield derived(publisher, 'publisherId', () => publisherIdOf(publicKeyOf(obj(publisher['foundingKey'])['publicKey'])));
  }
  /** Key descriptors of the founding key and of bodies 0 to `last`, the keys a proof there may name. */
  const keysUpTo = (last: number) => () => [
    ...(publisher ? [publisher['foundingKey']] : []),
    ...chain.slice(0, last + 1).flatMap((c) => attemptSync(() => arr(obj(obj(c)['body'])['activeKeys'])) ?? []),
  ];
  for (const [i, certificate] of chain.entries()) {
    const body = attemptSync(() => obj(obj(certificate)['body']));
    if (!body) continue;
    const activeKeys = Array.isArray(body['activeKeys']) ? (body['activeKeys'] as unknown[]) : [];
    // The founding key is usually epoch 0's first active key, whole.
    if (i === 0 && publisher && activeKeys.length > 0) yield derived(activeKeys as unknown as Obj, '0', () => Promise.resolve(solid(publisher['foundingKey'])));
    for (const key of activeKeys) if (isDescriptor(key)) yield keySlot(key);
    if (publisher) yield derived(body, 'publisherId', publisherId);
    if (publisher) yield derived(body, 'publisherHash', publisherHash);
    if (i > 0) yield derived(body, 'previous', () => bodyHash(i - 1));
    for (const approval of Array.isArray(obj(certificate)['approvals']) ? (obj(certificate)['approvals'] as unknown[]) : []) {
      if (typeof approval === 'object' && approval !== null) yield* proofSlots(approval as Obj, () => bodyHash(i), keysUpTo(i));
    }
  }
  for (const record of records) {
    if (!isKind(record, 'publication')) continue;
    const publication = record as Obj;
    if (publisher) yield derived(publication, 'publisherId', publisherId);
    yield derived(publication, 'publicationId', () => publicationIdOf(str(publication['publisherId']), str(publication['seed'])));
  }
  const current = only(records.filter((r) => isKind(r, 'publication') && (r as Obj)['v'] === 2)) as Obj | undefined;
  if (!head) return;
  if (publisher) yield derived(head, 'publisherId', publisherId);
  if (current) yield derived(head, 'publicationHash', () => recordHash(current));
  if (current) yield derived(head, 'publicationId', () => Promise.resolve(str(current['publicationId'])));

  const entry = only(records.filter((r) => isKind(r, 'edition'))) as Obj | undefined;
  const document = only(records.filter((r) => isKind(r, 'document')));
  if (entry) {
    yield derived(entry, 'publisherId', () => Promise.resolve(str(head['publisherId'])));
    yield derived(entry, 'publicationId', () => Promise.resolve(str(head['publicationId'])));
    yield derived(entry, 'publicationHash', () => Promise.resolve(str(head['publicationHash'])));
    if (document) yield derived(entry, 'documentHash', () => recordHash(document));
  }
  const path = Array.isArray(link['path']) ? (link['path'] as unknown[]) : [];
  yield derived(head, 'root', async () => {
    const size = int(head['size']);
    if (!entry) return missing();
    const index = int(entry['sequence']) - 1;
    const ranges = inclusionRanges(size, index);
    if (ranges.length !== path.length) missing();
    const leaf = await leafHash(digest(await recordHash(entry)));
    const pieces: Array<[Range, Uint8Array]> = [[{ start: index, size: 1 }, leaf], ...ranges.map((r, j) => [r, digest(path[j])] as [Range, Uint8Array])];
    return encodeBase64Url((await rootFrom(size, pieces)) ?? missing());
  });
  // MP2-190: the head proof's key is one of the last key-history epoch's active keys, and it commits to epoch 0 and the head (DESIGN 31).
  const active = (): unknown[] => (chain.length === 0 ? [] : (attemptSync(() => arr(obj(obj(chain.at(-1))['body'])['activeKeys'])) ?? []));
  const commitment = async () => headCommitment(await bodyHash(0), solid(head) as unknown as Head);
  if (typeof link['authorization'] === 'object' && link['authorization'] !== null) yield* proofSlots(link['authorization'] as Obj, commitment, active);
}

function attemptSync<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch (error) {
    if (error instanceof Unavailable) return undefined;
    throw error;
  }
}

function once<T>(run: () => Promise<T>): () => Promise<T> {
  let result: Promise<T> | undefined;
  return () => (result ??= run());
}

// ---- Packing and unpacking ----

const WEBAUTHN_FORMS: ReadonlySet<string> = new Set(['clientDataJSON', 'authenticatorData', 'signature']);

export type FrameLimits = { maxDepth: number; maxItems: number };

/**
 * The frame bytes for a JSON link value. `derive` exists for measurement: false carries every member,
 * 'hashes' rebuilds hashes but carries the WebAuthn members whole. Only the default is a valid frame.
 */
export async function packFrame(link: Json, options: { derive?: boolean | 'hashes' } = {}): Promise<Bytes> {
  // A copy with no shared objects, so a replacement lands in exactly one place.
  const copy = JSON.parse(canonicalize(link)) as Obj;
  if (typeof copy !== 'object' || copy === null || Array.isArray(copy) || options.derive === false) return encodeCbor(toCbor(copy as Json));
  // Slots are found on the original and applied to the copy at the same place.
  const original = slots(link as Obj);
  const targets = slots(copy);
  const replacements: Array<[Obj, string, CborValue]> = [];
  for (let slot = original.next(), target = targets.next(); !slot.done && !target.done; slot = original.next(), target = targets.next()) {
    const actual = slot.value.parent[slot.value.name];
    if (actual === undefined || isHole(actual)) continue;
    if (options.derive === 'hashes' && WEBAUTHN_FORMS.has(slot.value.name)) continue;
    const form = await attempt(() => slot.value.pack(actual));
    if (form !== undefined && form !== null) replacements.push([target.value.parent, target.value.name, form]);
  }
  for (const [parent, name, form] of replacements) parent[name] = form as Hole;
  return encodeCbor(toCbor(copy as Json));
}

/**
 * The JSON value of a frame. INVALID_JSON for malformed, noncanonical or underivable frames,
 * INVALID_UTF8 for a malformed text string, SIZE_LIMIT past `maxItems`. Only a ProtocolError leaves
 * it: any other failure while unpacking hostile bytes is INVALID_JSON (L4).
 */
export async function unpackFrame(frame: Uint8Array, limits: FrameLimits, checkpoint: () => void = () => {}): Promise<Json> {
  try {
    return await unpackChecked(frame, limits, checkpoint);
  } catch (error) {
    if (error instanceof ProtocolError) throw error;
    return malformed('the frame cannot be unpacked');
  }
}

async function unpackChecked(frame: Uint8Array, limits: FrameLimits, checkpoint: () => void): Promise<Json> {
  const value = fromCbor(decodeCbor(frame, { ...limits, tags: FRAME_TAGS }));
  if (isHole(value)) malformed('the frame is a hole');
  const holes: Holes = new Map();
  const isLink = typeof value === 'object' && value !== null && !Array.isArray(value);
  if (isLink) {
    for (const slot of slots(value as Obj)) {
      checkpoint();
      const hole = slot.parent[slot.name];
      if (!isHole(hole)) continue;
      slot.parent[slot.name] = await slot.unpack(hole);
      if (!holes.has(slot.parent)) holes.set(slot.parent, new Map());
      holes.get(slot.parent)!.set(slot.name, hole);
    }
  }
  try {
    solid(value);
  } catch {
    malformed('a hole where nothing can be derived');
  }
  // One frame per link: a member carried whole must not be one the packer would derive, and the
  // frame written back with the same holes must be these bytes.
  if (isLink) {
    for (const slot of slots(value as Obj)) {
      checkpoint();
      const actual = slot.parent[slot.name];
      const hole = holes.get(slot.parent)?.get(slot.name);
      if (actual === undefined || hole === UNDEFINED) continue;
      const form = await attempt(() => slot.pack(actual as Json));
      // A tagged form must be the one the packer writes; a carried member must be one it would carry.
      if (hole === undefined ? form != null : form == null || compareBytes(encodeCbor(form), encodeCbor(hole)) !== 0) {
        malformed(`${slot.name} is not in the form the packer writes`);
      }
    }
  }
  if (compareBytes(encodeCbor(toCbor(value, holes)), frame) !== 0) malformed('not the canonical frame of the link it encodes');
  return value as Json;
}
