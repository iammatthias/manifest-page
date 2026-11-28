/**
 * Boundary parsers for protocol.schema.json. Each parser checks an untrusted value in place and
 * returns it with its protocol type; nothing is copied or filled in, so hashing the result hashes
 * exactly the received members. Every failure is SCHEMA_INVALID with a JSON pointer, except a
 * `v` that is a different integer, which is UNSUPPORTED_VERSION.
 */
import { decodeBase64Url } from './base64url';
import { fail, pointer, type FieldPath } from './errors';
import { canonicalize, type JsonValue } from './json';
import { LIMITS } from './limits';
import type { DraftShare } from './draft';
import { DITHER_METHODS, isExternalImageUrl, TREATMENT_LIMITS, type AssetRecord2, type Treatment } from './treatment';
import { GROUND_NAMES, LAYOUT_NAMES, TYPEFACE_NAMES } from './records';
import type {
  AssetRecord,
  AuthorityCertificate,
  AuthorityRecord,
  Branding,
  Bundle,
  ContentRecord,
  Digest,
  DocumentRecord,
  EditionListing,
  EditionRecord,
  InclusionProof,
  KeyDescriptor,
  ManifestRecord,
  PublicationListing,
  PublicationRecord,
  PublicKey,
  PublisherRecord,
  RecordEntry,
  Snapshot,
  SourceRecord,
  WebAuthnProof,
} from './records';

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const HASH = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const BASE64URL = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2}|[A-Za-z0-9_-]{3})?$/;
const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.\d{3}Z$/;
const ACCENT = /^#[0-9A-F]{6}$/;

type Fields = Record<string, unknown>;

const invalid = (path: FieldPath, message: string): never => fail('SCHEMA_INVALID', message, path);

export function members(value: unknown, path: FieldPath, required: readonly string[], optional: readonly string[] = []): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return invalid(path, 'expected an object');
  const fields = value as Fields;
  for (const key of Object.keys(fields)) {
    if (!required.includes(key) && !optional.includes(key)) invalid(pointer(path, key), 'unknown property');
  }
  for (const key of required) if (!Object.hasOwn(fields, key)) invalid(pointer(path, key), 'missing property');
  return fields;
}

function versioned(value: unknown, path: FieldPath, kind: string, fields: readonly string[], optional: readonly string[] = []) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return invalid(path, 'expected an object');
  const { kind: actual, v } = value as Fields;
  if (actual !== kind) invalid(pointer(path, 'kind'), `expected kind ${kind}`);
  // The version is read before the member set, since another version may have other members.
  if (v !== 1) {
    if (Number.isSafeInteger(v)) fail('UNSUPPORTED_VERSION', `unsupported ${kind} version ${String(v)}`, pointer(path, 'v'));
    invalid(pointer(path, 'v'), 'expected version 1');
  }
  return members(value, path, ['v', 'kind', ...fields], optional);
}

export function constant<T extends string | number>(value: unknown, path: FieldPath, ...allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) invalid(path, `expected one of ${allowed.join(', ')}`);
  return value as T;
}

export function integer(value: unknown, path: FieldPath, minimum: number, maximum = MAX_SAFE): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    invalid(path, `expected an integer from ${minimum} to ${maximum}`);
  }
  return value as number;
}

export function boolean(value: unknown, path: FieldPath): boolean {
  if (typeof value !== 'boolean') invalid(path, 'expected a boolean');
  return value as boolean;
}

/** Lengths count Unicode scalar values, as JSON Schema does. */
export function text(value: unknown, path: FieldPath, minimum: number, maximum: number): string {
  if (typeof value !== 'string') return invalid(path, 'expected a string');
  if (value.length > maximum * 2) invalid(path, `longer than ${maximum} characters`);
  let length = 0;
  for (const _ of value) length++;
  if (length < minimum || length > maximum) invalid(path, `expected ${minimum} to ${maximum} characters`);
  return value;
}

export function hash(value: unknown, path: FieldPath): Digest {
  if (typeof value !== 'string' || !HASH.test(value)) invalid(path, 'expected a complete SHA-256 digest');
  return value as Digest;
}

export function nullableHash(value: unknown, path: FieldPath): Digest | null {
  return value === null ? null : hash(value, path);
}

/** Base64url with the schema's character bounds, also rejecting nonzero unused bits. */
export function binary(value: unknown, path: FieldPath, minimum: number, maximum: number): string {
  const encoded = text(value, path, minimum, maximum);
  if (!BASE64URL.test(encoded)) invalid(path, 'expected unpadded Base64url');
  try {
    decodeBase64Url(encoded);
  } catch {
    invalid(path, 'noncanonical Base64url');
  }
  return encoded;
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function timestamp(value: unknown, path: FieldPath): string {
  const parts = typeof value === 'string' ? TIMESTAMP.exec(value) : null;
  if (!parts) return invalid(path, 'expected YYYY-MM-DDTHH:mm:ss.SSSZ');
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number) as [number, number, number, number, number, number];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = month === 2 && leap ? 29 : DAYS_IN_MONTH[month - 1];
  if (days === undefined || day < 1 || day > days || hour > 23 || minute > 59 || second > 59) {
    invalid(path, 'not a real UTC date and time');
  }
  return value as string;
}

export function array<T>(value: unknown, path: FieldPath, minimum: number, maximum: number, item: (value: unknown, path: FieldPath) => T): T[] {
  if (!Array.isArray(value)) return invalid(path, 'expected an array');
  if (value.length < minimum || value.length > maximum) invalid(path, `expected ${minimum} to ${maximum} items`);
  value.forEach((element, index) => item(element, pointer(path, index)));
  return value as T[];
}

export function unique(values: readonly JsonValue[], path: FieldPath) {
  const seen = new Set(values.map((value) => canonicalize(value)));
  if (seen.size !== values.length) invalid(path, 'items must be unique');
}

/** `previous` is null exactly when the counter holds its first value. */
export function lineage(object: Fields, path: FieldPath, counter: string, first: number) {
  if (object[counter] === first) {
    if (object['previous'] !== null) invalid(pointer(path, 'previous'), `previous must be null when ${counter} is ${first}`);
  } else {
    hash(object['previous'], pointer(path, 'previous'));
  }
}

function publicKey(value: unknown, path: FieldPath): PublicKey {
  const key = members(value, path, ['alg', 'crv', 'x', 'y']);
  constant(key['alg'], pointer(path, 'alg'), 'ES256');
  constant(key['crv'], pointer(path, 'crv'), 'P-256');
  hash(key['x'], pointer(path, 'x'));
  hash(key['y'], pointer(path, 'y'));
  return value as PublicKey;
}

export function keyDescriptor(value: unknown, path: FieldPath): KeyDescriptor {
  const key = members(value, path, ['keyId', 'credentialId', 'publicKey']);
  hash(key['keyId'], pointer(path, 'keyId'));
  binary(key['credentialId'], pointer(path, 'credentialId'), 2, 1366);
  publicKey(key['publicKey'], pointer(path, 'publicKey'));
  return value as KeyDescriptor;
}

export function branding(value: unknown, path: FieldPath): Branding {
  const style = members(value, path, ['version', 'palette', 'typeface', 'layout', 'accent', 'publisherMark']);
  constant(style['version'], pointer(path, 'version'), 1);
  const ground = style['palette'];
  if (!(GROUND_NAMES as readonly unknown[]).includes(ground) && !(typeof ground === 'string' && ACCENT.test(ground))) {
    invalid(pointer(path, 'palette'), `expected one of ${GROUND_NAMES.join(', ')}, or #RRGGBB`);
  }
  constant(style['typeface'], pointer(path, 'typeface'), ...TYPEFACE_NAMES);
  constant(style['layout'], pointer(path, 'layout'), ...LAYOUT_NAMES);
  if (typeof style['accent'] !== 'string' || !ACCENT.test(style['accent'])) invalid(pointer(path, 'accent'), 'expected #RRGGBB');
  boolean(style['publisherMark'], pointer(path, 'publisherMark'));
  return value as Branding;
}

function publisher(value: unknown, path: FieldPath): PublisherRecord {
  const record = versioned(value, path, 'publisher', ['publisherId', 'foundingKey', 'createdAt']);
  hash(record['publisherId'], pointer(path, 'publisherId'));
  keyDescriptor(record['foundingKey'], pointer(path, 'foundingKey'));
  timestamp(record['createdAt'], pointer(path, 'createdAt'));
  return value as PublisherRecord;
}

function publication(value: unknown, path: FieldPath): PublicationRecord {
  const fields = ['publisherId', 'publicationId', 'seed', 'revision', 'previous', 'title', 'description', 'branding'];
  const record = versioned(value, path, 'publication', fields, ['rssEnabled']);
  hash(record['publisherId'], pointer(path, 'publisherId'));
  hash(record['publicationId'], pointer(path, 'publicationId'));
  hash(record['seed'], pointer(path, 'seed'));
  integer(record['revision'], pointer(path, 'revision'), 1);
  lineage(record, path, 'revision', 1);
  text(record['title'], pointer(path, 'title'), 1, 160);
  text(record['description'], pointer(path, 'description'), 0, 1024);
  branding(record['branding'], pointer(path, 'branding'));
  if (Object.hasOwn(record, 'rssEnabled')) boolean(record['rssEnabled'], pointer(path, 'rssEnabled'));
  return value as PublicationRecord;
}

/**
 * Which bound an HTML document meets first. Version 1 follows its reference, whose JSON Schema bounds
 * the characters (SCHEMA_INVALID) before the runtime bounds the bytes (SIZE_LIMIT). Version 2 gives
 * SIZE_LIMIT for any document over 262,144 UTF-8 bytes, whatever its characters (DESIGN 8, MP2-070 step 3).
 */
export type HtmlBound = 'v1' | 'v2';

function document(value: unknown, path: FieldPath, bound: HtmlBound = 'v1'): DocumentRecord {
  const record = versioned(value, path, 'document', ['mediaType', 'policy', 'html']);
  constant(record['mediaType'], pointer(path, 'mediaType'), 'text/html');
  constant(record['policy'], pointer(path, 'policy'), 'manifest-html/1');
  const raw = record['html'];
  // A string longer in UTF-16 units than the bound is longer in UTF-8 bytes too, so it is refused without encoding it.
  if (bound === 'v2' && typeof raw === 'string' && raw.length > LIMITS.documentUtf8Bytes) {
    fail('SIZE_LIMIT', 'document exceeds 262,144 UTF-8 bytes', pointer(path, 'html'));
  }
  const html = text(raw, pointer(path, 'html'), 0, LIMITS.documentUtf8Bytes);
  if (new TextEncoder().encode(html).length > LIMITS.documentUtf8Bytes) {
    fail('SIZE_LIMIT', 'document exceeds 262,144 UTF-8 bytes', pointer(path, 'html'));
  }
  return value as DocumentRecord;
}

function source(value: unknown, path: FieldPath): SourceRecord {
  const record = versioned(value, path, 'source', ['mediaType', 'dialect', 'text']);
  constant(record['mediaType'], pointer(path, 'mediaType'), 'text/markdown');
  constant(record['dialect'], pointer(path, 'dialect'), 'manifest-markdown/1');
  text(record['text'], pointer(path, 'text'), 0, LIMITS.bundleDecodedBytes);
  return value as SourceRecord;
}

function asset(value: unknown, path: FieldPath): AssetRecord {
  if (typeof value === 'object' && value !== null && (value as Fields)['v'] === 2 && (value as Fields)['kind'] === 'asset') return asset2(value, path);
  const record = versioned(value, path, 'asset', ['mediaType', 'width', 'height', 'byteLength', 'data']);
  raster(record, path);
  return value as AssetRecord;
}

function raster(record: Fields, path: FieldPath) {
  constant(record['mediaType'], pointer(path, 'mediaType'), 'image/png', 'image/jpeg', 'image/webp');
  integer(record['width'], pointer(path, 'width'), 1, LIMITS.assetMaxEdge);
  integer(record['height'], pointer(path, 'height'), 1, LIMITS.assetMaxEdge);
  integer(record['byteLength'], pointer(path, 'byteLength'), 1, LIMITS.assetBytes);
  binary(record['data'], pointer(path, 'data'), 2, 21846);
}

/** DESIGN.md section 25: an asset that says how it is drawn, and may stand for an image on another site. */
function asset2(value: unknown, path: FieldPath): AssetRecord2 {
  const record = members(value, path, ['v', 'kind', 'treatment', 'mediaType', 'width', 'height', 'byteLength', 'data', 'external']);
  raster(record, path);
  const treatment = parseTreatment(record['treatment'], pointer(path, 'treatment'));
  const edge = Math.max(record['width'] as number, record['height'] as number);
  if (treatment.kind === 'dots' && edge > TREATMENT_LIMITS.dotsMaxEdge) invalid(pointer(path, 'width'), `a tone map is at most ${TREATMENT_LIMITS.dotsMaxEdge} pixels on its longer edge`);
  if (treatment.kind === 'dither' && record['mediaType'] === 'image/jpeg') invalid(pointer(path, 'mediaType'), 'a dithered bitmap is PNG or WebP');
  if (record['external'] !== null) {
    externalImage(record['external'], pointer(path, 'external'));
    if (treatment.kind !== 'dots') invalid(pointer(path, 'treatment'), 'an external image is drawn as dots until it is loaded');
    if (edge > TREATMENT_LIMITS.placeholderMaxEdge) invalid(pointer(path, 'width'), `a placeholder is at most ${TREATMENT_LIMITS.placeholderMaxEdge} pixels on its longer edge`);
  }
  return value as AssetRecord2;
}

export function parseTreatment(value: unknown, path: FieldPath): Treatment {
  const kind = (value as Fields | null)?.['kind'];
  if (kind === 'dither') {
    const fields = members(value, path, ['kind', 'method', 'tones']);
    constant(fields['method'], pointer(path, 'method'), ...DITHER_METHODS);
    constant(fields['tones'], pointer(path, 'tones'), 2, 4);
  } else {
    members(value, path, ['kind']);
    constant(kind, pointer(path, 'kind'), 'dots', 'duotone', 'photo');
  }
  return value as Treatment;
}

function externalImage(value: unknown, path: FieldPath) {
  const fields = members(value, path, ['url', 'sha256', 'mediaType', 'width', 'height', 'byteLength']);
  const url = text(fields['url'], pointer(path, 'url'), 1, TREATMENT_LIMITS.urlCharacters);
  if (!isExternalImageUrl(url)) invalid(pointer(path, 'url'), 'expected an https address with a host, no user, no fragment, in normal form');
  hash(fields['sha256'], pointer(path, 'sha256'));
  constant(fields['mediaType'], pointer(path, 'mediaType'), 'image/png', 'image/jpeg', 'image/webp');
  const width = integer(fields['width'], pointer(path, 'width'), 1, TREATMENT_LIMITS.externalPixels);
  const height = integer(fields['height'], pointer(path, 'height'), 1, TREATMENT_LIMITS.externalPixels);
  if (width * height > TREATMENT_LIMITS.externalPixels) invalid(pointer(path, 'width'), 'an external image is at most 50 megapixels');
  integer(fields['byteLength'], pointer(path, 'byteLength'), 1, TREATMENT_LIMITS.externalBytes);
}

/** Version 1's EditionRecord. A later version that adds optional members (version 2's `expiresAt`) names them in `optional` and checks them itself. */
export function parseEditionRecord(value: unknown, path: FieldPath, optional: readonly string[] = []): EditionRecord {
  const fields = ['publisherId', 'publicationId', 'sequence', 'previous', 'title', 'createdAt', 'publicationHash', 'documentHash', 'assetHashes', 'sourceHash'];
  const record = versioned(value, path, 'edition', fields, optional);
  hash(record['publisherId'], pointer(path, 'publisherId'));
  hash(record['publicationId'], pointer(path, 'publicationId'));
  integer(record['sequence'], pointer(path, 'sequence'), 1);
  lineage(record, path, 'sequence', 1);
  text(record['title'], pointer(path, 'title'), 1, 160);
  timestamp(record['createdAt'], pointer(path, 'createdAt'));
  hash(record['publicationHash'], pointer(path, 'publicationHash'));
  hash(record['documentHash'], pointer(path, 'documentHash'));
  const assets = array(record['assetHashes'], pointer(path, 'assetHashes'), 0, LIMITS.editionAssets, hash);
  unique(assets, pointer(path, 'assetHashes'));
  nullableHash(record['sourceHash'], pointer(path, 'sourceHash'));
  return value as EditionRecord;
}

function editionListing(value: unknown, path: FieldPath): EditionListing {
  const listing = members(value, path, ['editionHash', 'sequence', 'title', 'createdAt']);
  hash(listing['editionHash'], pointer(path, 'editionHash'));
  integer(listing['sequence'], pointer(path, 'sequence'), 1);
  text(listing['title'], pointer(path, 'title'), 1, 160);
  timestamp(listing['createdAt'], pointer(path, 'createdAt'));
  return value as EditionListing;
}

function publicationListing(value: unknown, path: FieldPath): PublicationListing {
  const listing = members(value, path, ['publicationId', 'publicationHash', 'head', 'editions']);
  hash(listing['publicationId'], pointer(path, 'publicationId'));
  hash(listing['publicationHash'], pointer(path, 'publicationHash'));
  nullableHash(listing['head'], pointer(path, 'head'));
  array(listing['editions'], pointer(path, 'editions'), 0, LIMITS.manifestEditions, editionListing);
  return value as PublicationListing;
}

function manifest(value: unknown, path: FieldPath): ManifestRecord {
  const record = versioned(value, path, 'manifest', ['publisherId', 'createdAt', 'publications', 'featuredEdition']);
  hash(record['publisherId'], pointer(path, 'publisherId'));
  timestamp(record['createdAt'], pointer(path, 'createdAt'));
  const publications = array(record['publications'], pointer(path, 'publications'), 0, LIMITS.manifestPublications, publicationListing);
  if (publications.reduce((total, listing) => total + listing.editions.length, 0) > LIMITS.manifestEditions) {
    fail('SIZE_LIMIT', 'catalog exceeds 2,048 edition listings', pointer(path, 'publications'));
  }
  nullableHash(record['featuredEdition'], pointer(path, 'featuredEdition'));
  return value as ManifestRecord;
}

const CONTENT_PARSERS = { publisher, publication, document, source, asset, edition: (value: unknown, path: FieldPath) => parseEditionRecord(value, path), manifest } as const;

export function parseContentRecord(value: unknown, path: FieldPath = '', bound: HtmlBound = 'v1'): ContentRecord {
  const kind = (value as { kind?: unknown } | null)?.kind;
  if (typeof kind !== 'string' || !Object.hasOwn(CONTENT_PARSERS, kind)) {
    return invalid(pointer(path, 'kind'), 'expected a content record kind');
  }
  if (kind === 'document') return document(value, path, bound);
  return CONTENT_PARSERS[kind as keyof typeof CONTENT_PARSERS](value, path);
}

export function parseAuthorityRecord(value: unknown, path: FieldPath = ''): AuthorityRecord {
  const record = versioned(value, path, 'authority', ['publisherId', 'publisherHash', 'epoch', 'previous', 'activeKeys', 'createdAt']);
  hash(record['publisherId'], pointer(path, 'publisherId'));
  hash(record['publisherHash'], pointer(path, 'publisherHash'));
  const epoch = integer(record['epoch'], pointer(path, 'epoch'), 0, LIMITS.authorityTransitions);
  lineage(record, path, 'epoch', 0);
  const keys = array(record['activeKeys'], pointer(path, 'activeKeys'), 1, epoch === 0 ? 1 : LIMITS.activeCredentials, keyDescriptor);
  unique(keys, pointer(path, 'activeKeys'));
  timestamp(record['createdAt'], pointer(path, 'createdAt'));
  return value as AuthorityRecord;
}

export function parseSnapshot(value: unknown, path: FieldPath = ''): Snapshot {
  const fields = ['publisherId', 'publisherHash', 'authorityHash', 'manifestHash', 'treeRoot', 'leafCount', 'sequence', 'previous', 'createdAt'];
  const record = versioned(value, path, 'snapshot', fields);
  for (const name of ['publisherId', 'publisherHash', 'authorityHash', 'manifestHash', 'treeRoot']) {
    hash(record[name], pointer(path, name));
  }
  integer(record['leafCount'], pointer(path, 'leafCount'), 1, LIMITS.snapshotLeaves);
  integer(record['sequence'], pointer(path, 'sequence'), 1);
  lineage(record, path, 'sequence', 1);
  timestamp(record['createdAt'], pointer(path, 'createdAt'));
  return value as Snapshot;
}

export function parseWebAuthnProof(value: unknown, path: FieldPath = ''): WebAuthnProof {
  const fields = ['profile', 'purpose', 'commitmentHash', 'keyId', 'nonce', 'credentialId', 'clientDataJSON', 'authenticatorData', 'signature'];
  const proof = members(value, path, fields);
  constant(proof['profile'], pointer(path, 'profile'), 'webauthn-es256-v1');
  constant(proof['purpose'], pointer(path, 'purpose'), 'authority', 'key-accept', 'snapshot');
  hash(proof['commitmentHash'], pointer(path, 'commitmentHash'));
  hash(proof['keyId'], pointer(path, 'keyId'));
  hash(proof['nonce'], pointer(path, 'nonce'));
  binary(proof['credentialId'], pointer(path, 'credentialId'), 2, 1366);
  binary(proof['clientDataJSON'], pointer(path, 'clientDataJSON'), 2, 5462);
  binary(proof['authenticatorData'], pointer(path, 'authenticatorData'), 50, 50);
  binary(proof['signature'], pointer(path, 'signature'), 11, 96);
  return value as WebAuthnProof;
}

/** One AuthorityCertificate: its body and one to nine approvals, as the Bundle schema has them. */
export function parseAuthorityCertificate(value: unknown, path: FieldPath = ''): AuthorityCertificate {
  const object = members(value, path, ['body', 'approvals']);
  parseAuthorityRecord(object['body'], pointer(path, 'body'));
  array(object['approvals'], pointer(path, 'approvals'), 1, LIMITS.authorityApprovals, parseWebAuthnProof);
  return value as AuthorityCertificate;
}

function inclusionProof(value: unknown, path: FieldPath): InclusionProof {
  const proof = members(value, path, ['index', 'siblings']);
  integer(proof['index'], pointer(path, 'index'), 0, LIMITS.snapshotLeaves - 1);
  array(proof['siblings'], pointer(path, 'siblings'), 0, LIMITS.proofSiblings, hash);
  return value as InclusionProof;
}

function recordEntry(value: unknown, path: FieldPath): RecordEntry {
  const entry = members(value, path, ['hash', 'record', 'proof']);
  hash(entry['hash'], pointer(path, 'hash'));
  parseContentRecord(entry['record'], pointer(path, 'record'));
  inclusionProof(entry['proof'], pointer(path, 'proof'));
  return value as RecordEntry;
}

/** Validates a decoded value against the v1 Bundle schema. A `draft` payload is never a bundle. */
export function parseBundle(value: unknown): Bundle {
  const bundle = versioned(value, '', 'bundle', ['snapshot', 'authorization', 'authorityChain', 'records']);
  parseSnapshot(bundle['snapshot'], '/snapshot');
  parseWebAuthnProof(bundle['authorization'], '/authorization');
  array(bundle['authorityChain'], '/authorityChain', 1, LIMITS.authorityCertificates, parseAuthorityCertificate);
  array(bundle['records'], '/records', 1, LIMITS.transportedRecords, recordEntry);
  return value as Bundle;
}

/**
 * Validates a decoded value against draft.schema.json. Its kind is `draft`, never `bundle`, and
 * it carries no identity, signature or history members, so a draft is never a bundle.
 */
const DRAFT_MARKDOWN_CHARACTERS = 1_048_576;

export function parseDraftShare(value: unknown): DraftShare {
  const share = versioned(value, '', 'draft', ['draft', 'createdAt', 'title', 'markdown', 'publication', 'assets']);
  if (share['draft'] !== true) invalid('/draft', 'expected true');
  timestamp(share['createdAt'], '/createdAt');
  text(share['title'], '/title', 0, 160);
  text(share['markdown'], '/markdown', 0, DRAFT_MARKDOWN_CHARACTERS);
  const publication = members(share['publication'], '/publication', ['title', 'description', 'branding']);
  text(publication['title'], '/publication/title', 1, 160);
  text(publication['description'], '/publication/description', 0, 1024);
  branding(publication['branding'], '/publication/branding');
  array(share['assets'], '/assets', 0, LIMITS.editionAssets, (item, path) => {
    const entry = members(item, path, ['hash', 'record']);
    hash(entry['hash'], pointer(path, 'hash'));
    asset(entry['record'], pointer(path, 'record'));
  });
  return value as DraftShare;
}
