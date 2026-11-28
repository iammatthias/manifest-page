/**
 * Boundary parsers for the version 2 shapes (MP2-070 step 3). Like version 1's, each checks an
 * untrusted value in place and returns it typed; nothing is copied or filled in. Every array is
 * bounded before its items are read, and nothing here hashes. Within the step, members are checked
 * in the order the design's schema lists them under `required`, arrays in index order, depth first.
 *
 * Codes: SCHEMA_INVALID with a JSON pointer, UNSUPPORTED_VERSION when `v` is another integer,
 * SIZE_LIMIT for an HTML document over 262,144 UTF-8 bytes (version 1's document parser).
 */
import { compareDigests } from '../authority';
import { fail, pointer, type FieldPath } from '../errors';
import type { ContentRecord, Timestamp } from '../records';
import {
  binary,
  branding,
  constant,
  hash,
  integer,
  lineage,
  members,
  parseContentRecord,
  parseEditionRecord,
  text,
  timestamp,
} from '../schema';
import { EXPIRY_CHOICES } from './expiry';
import { LIMITS2 } from './limits';
import { REVISION_MAX, type EditionRecord2, type Head, type LinkRecord, type PublicationRecord2, type WebAuthnProof2 } from './types';

type Fields = Record<string, unknown>;

const invalid = (path: FieldPath, message: string): never => fail('SCHEMA_INVALID', message, path);

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `kind` first, then `v`, then the member set, as version 1 reads a versioned object. */
function versioned2(value: unknown, path: FieldPath, kind: string, fields: readonly string[], optional: readonly string[] = []): Fields {
  if (!isObject(value)) return invalid(path, 'expected an object');
  if (value['kind'] !== kind) invalid(pointer(path, 'kind'), `expected kind ${kind}`);
  const v = value['v'];
  if (v !== 2) {
    if (Number.isSafeInteger(v)) fail('UNSUPPORTED_VERSION', `unsupported ${kind} version ${String(v)}`, pointer(path, 'v'));
    invalid(pointer(path, 'v'), 'expected version 2');
  }
  return members(value, path, ['v', 'kind', ...fields], optional);
}

/**
 * MP2-013 as revised by MP2-120: the unsigned head of one publication. `revision` is at most
 * REVISION_MAX (DESIGN 29.7); `deleted`, when present, is a hash (MP2-201): absent means no entry is
 * deleted, and null is not a value.
 */
export function parseHead(value: unknown, path: FieldPath = ''): Head {
  const fields = ['publisherId', 'publicationId', 'publicationHash', 'revision', 'size', 'root', 'createdAt'];
  const head = versioned2(value, path, 'head', fields, ['deleted']);
  for (const name of ['publisherId', 'publicationId', 'publicationHash']) hash(head[name], pointer(path, name));
  integer(head['revision'], pointer(path, 'revision'), 1, REVISION_MAX);
  integer(head['size'], pointer(path, 'size'), 0, LIMITS2.headSize);
  hash(head['root'], pointer(path, 'root'));
  timestamp(head['createdAt'], pointer(path, 'createdAt'));
  if (Object.hasOwn(head, 'deleted')) hash(head['deleted'], pointer(path, 'deleted'));
  return value as Head;
}

/** MP2-012. The version 1 revision rule applies: `previous` is null exactly at revision 1. */
export function parsePublicationRecord2(value: unknown, path: FieldPath = ''): PublicationRecord2 {
  const fields = ['publisherId', 'publicationId', 'seed', 'revision', 'previous', 'title', 'description', 'branding'];
  const record = versioned2(value, path, 'publication', fields, ['expiry', 'externalImages']);
  if (Object.hasOwn(record, 'externalImages')) constant(record['externalImages'], pointer(path, 'externalImages'), 'open');
  hash(record['publisherId'], pointer(path, 'publisherId'));
  hash(record['publicationId'], pointer(path, 'publicationId'));
  hash(record['seed'], pointer(path, 'seed'));
  integer(record['revision'], pointer(path, 'revision'), 1, REVISION_MAX);
  lineage(record, path, 'revision', 1);
  text(record['title'], pointer(path, 'title'), 1, 160);
  text(record['description'], pointer(path, 'description'), 0, 1024);
  branding(record['branding'], pointer(path, 'branding'));
  // MP2-153: absent is forever; null is not a value, so "forever" has one encoding and one hash.
  if (Object.hasOwn(record, 'expiry')) constant(record['expiry'], pointer(path, 'expiry'), ...EXPIRY_CHOICES);
  return value as PublicationRecord2;
}

/** WebAuthnProof2: version 1's proof with `publication-head` (MP2-190) and `publication-close` (MP2-196) among the purposes. Which one a slot takes is checked with its proof. */
export function parseWebAuthnProof2(value: unknown, path: FieldPath = ''): WebAuthnProof2 {
  const fields = ['profile', 'purpose', 'commitmentHash', 'keyId', 'nonce', 'credentialId', 'clientDataJSON', 'authenticatorData', 'signature'];
  const proof = members(value, path, fields);
  constant(proof['profile'], pointer(path, 'profile'), 'webauthn-es256-v1');
  constant(proof['purpose'], pointer(path, 'purpose'), 'authority', 'key-accept', 'snapshot', 'publication-head', 'publication-close');
  hash(proof['commitmentHash'], pointer(path, 'commitmentHash'));
  hash(proof['keyId'], pointer(path, 'keyId'));
  hash(proof['nonce'], pointer(path, 'nonce'));
  // Character bounds: 1,024 credential bytes, 4,096 clientDataJSON bytes, 37 authenticatorData bytes, 8-72 DER bytes.
  binary(proof['credentialId'], pointer(path, 'credentialId'), 2, 1366);
  binary(proof['clientDataJSON'], pointer(path, 'clientDataJSON'), 2, 5462);
  binary(proof['authenticatorData'], pointer(path, 'authenticatorData'), 50, 50);
  binary(proof['signature'], pointer(path, 'signature'), 11, 96);
  return value as WebAuthnProof2;
}

/** Version 1 requires assetHashes in raw digest order; version 2 checks it here, before any hashing. */
function sortedAssets(assets: readonly string[], path: FieldPath) {
  if (!assets.every((h, i) => i === 0 || compareDigests(assets[i - 1]!, h) < 0)) invalid(path, 'assetHashes must be sorted by raw digest bytes');
}

/**
 * MP2-153. `expiresAt`, when present, is a Timestamp strictly after `createdAt`. It is read after the
 * members version 1 lists, so every earlier failure keeps its place. null is not a Timestamp (SCHEMA_INVALID).
 */
function expiry(record: Fields, path: FieldPath) {
  if (!Object.hasOwn(record, 'expiresAt')) return;
  const expiresAt: Timestamp = timestamp(record['expiresAt'], pointer(path, 'expiresAt'));
  if (!(Date.parse(expiresAt) > Date.parse(record['createdAt'] as string))) invalid(pointer(path, 'expiresAt'), 'expiresAt must be after createdAt');
}

export function parseEditionRecord2(value: unknown, path: FieldPath): EditionRecord2 {
  const record = parseEditionRecord(value, path, ['expiresAt']) as EditionRecord2;
  sortedAssets(record.assetHashes, pointer(path, 'assetHashes'));
  expiry(record as unknown as Fields, path);
  return record;
}

const LINK_KINDS = ['publisher', 'publication', 'edition', 'document', 'asset', 'source'] as const;

function kindOf(value: unknown, path: FieldPath, allowed: readonly string[]): string {
  const kind = isObject(value) ? value['kind'] : undefined;
  if (typeof kind !== 'string' || !allowed.includes(kind)) invalid(pointer(path, 'kind'), `expected one of ${allowed.join(', ')}`);
  return kind as string;
}

/**
 * A record in a link's `records`. ManifestRecord, Snapshot and Bundle are not version 2 input (MP2-003),
 * and neither is a version 1 PublicationRecord (DESIGN 29.10, L2): every publication record is version 2.
 */
export function linkRecord(value: unknown, path: FieldPath): LinkRecord {
  const kind = kindOf(value, path, LINK_KINDS);
  if (kind === 'publication') return parsePublicationRecord2(value, path);
  return kind === 'edition' ? parseEditionRecord2(value, path) : (parseContentRecord(value, path, 'v2') as Exclude<ContentRecord, { kind: 'manifest' | 'publication' }>);
}
