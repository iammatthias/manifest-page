import { GROUND_NAMES, LAYOUT_NAMES, TYPEFACE_NAMES } from '@manifest/protocol';
import type { AuthorityCertificate, AuthorityRecord, Branding as ProtocolBranding, Colour, PublisherRecord, WebAuthnProof } from '@manifest/protocol';
import {
  array,
  boolean,
  integer,
  literal,
  nullable,
  object,
  oneOf,
  pattern,
  protocolObject,
  text,
  union,
  ShapeError,
  type Infer,
  type Shape,
} from './shape';

/**
 * Stored shapes from spec/schemas/local-data.schema.json (and the protocol definitions it
 * references). Each shape is both the type and the validator applied to every disk read.
 * test/schema-parity.test.ts compares them with the schema files.
 */

declare const localIdBrand: unique symbol;
export type LocalId = string & { readonly [localIdBrand]: true };

const BASE64URL = '^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2}|[A-Za-z0-9_-]{3})?$';

export const localId = pattern<LocalId>('^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$');
export const hash = pattern('^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$', { minLength: 43, maxLength: 43 });
export const timestamp = pattern('^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$');
export const revision = integer(0, Number.MAX_SAFE_INTEGER);
const label = text(0, 160);

// Protocol definitions that @manifest/protocol already types.
const publicKey = object({ alg: literal('ES256'), crv: literal('P-256'), x: hash, y: hash });
export const keyDescriptor = object({
  keyId: hash,
  credentialId: pattern(BASE64URL, { minLength: 2, maxLength: 1366 }),
  publicKey,
});
export const publisherRecord = object({
  v: literal(1),
  kind: literal('publisher'),
  publisherId: hash,
  foundingKey: keyDescriptor,
  createdAt: timestamp,
});
const authorityRecord = object({
  v: literal(1),
  kind: literal('authority'),
  publisherId: hash,
  publisherHash: hash,
  epoch: integer(0, 32),
  previous: nullable(hash),
  activeKeys: array(keyDescriptor, 1, 8),
  createdAt: timestamp,
});
export const webAuthnProof = object({
  profile: literal('webauthn-es256-v1'),
  purpose: oneOf(['authority', 'key-accept', 'snapshot']),
  commitmentHash: hash,
  keyId: hash,
  nonce: hash,
  credentialId: pattern(BASE64URL, { minLength: 2, maxLength: 1366 }),
  clientDataJSON: pattern(BASE64URL, { minLength: 2, maxLength: 5462 }),
  authenticatorData: pattern(BASE64URL, { minLength: 50, maxLength: 50 }),
  signature: pattern(BASE64URL, { minLength: 11, maxLength: 96 }),
});
export const authorityCertificate = object({ body: authorityRecord, approvals: array(webAuthnProof, 1, 9) });
/**
 * An AuthorityCertificate whose epoch-0 approvals may be empty (DESIGN 24.12): what Studio's
 * one-prompt gate founds. Every later epoch still needs approvals, which the chain's verifier checks.
 */
export const authorityCertificate2 = object({ body: authorityRecord, approvals: array(webAuthnProof, 0, 9) });

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
/** Each entry fails to compile if its shape and the @manifest/protocol type drift apart. */
export type ProtocolShapesMatch = [
  Assert<Same<Infer<typeof publisherRecord>, PublisherRecord>>,
  Assert<Same<Infer<typeof authorityRecord>, AuthorityRecord>>,
  Assert<Same<Infer<typeof webAuthnProof>, WebAuthnProof>>,
  Assert<Same<Infer<typeof authorityCertificate>, AuthorityCertificate>>,
];

// Protocol definitions @manifest/protocol does not export yet: envelope checks only.
const otherRecord = protocolObject(['publication', 'document', 'source', 'asset', 'edition', 'manifest']);
const snapshot = protocolObject(['snapshot']);
export type ProtocolSnapshot = Infer<typeof snapshot>;

/** MP-CNT-006 as widened by factory/protocol-v2/DESIGN.md section 28: `palette` is a ground name or the ground's colour. */
export const branding = object({
  version: literal(1),
  palette: union([oneOf(GROUND_NAMES), pattern<Colour>('^#[0-9A-F]{6}$')]),
  typeface: oneOf(TYPEFACE_NAMES),
  layout: oneOf(LAYOUT_NAMES),
  accent: pattern('^#[0-9A-F]{6}$'),
  publisherMark: boolean,
});
export type Branding = Infer<typeof branding>;
/** Fails to compile if the stored branding and @manifest/protocol's drift apart. */
export type BrandingShapeMatches = Assert<Same<Branding, ProtocolBranding>>;

const inclusionProof = object({ index: integer(0, 65535), siblings: array(hash, 0, 16) });

// local-data.schema.json $defs.
export const preferences = object({
  textScale: integer(80, 200),
  colorMode: oneOf(['publication', 'light', 'dark']),
  contrast: oneOf(['normal', 'high']),
});
export type Preferences = Infer<typeof preferences>;

export const projectMetadata = object({
  id: localId,
  label: text(0, 160),
  revision,
  createdAt: timestamp,
  updatedAt: timestamp,
  selectedSnapshotHash: nullable(hash),
});
export type ProjectMetadata = Infer<typeof projectMetadata>;

export const collectionMetadata = object({ label, revision, preferencesRevision: revision });
export type CollectionMetadata = Infer<typeof collectionMetadata>;

export const transport = oneOf(['usb', 'nfc', 'ble', 'internal', 'hybrid']);
export type Transport = Infer<typeof transport>;

export const credentialLabel = object({ keyId: hash, label, transports: array(transport, 0, 5) });
export type CredentialLabel = Infer<typeof credentialLabel>;

export const localPublisher = object({
  publisherId: hash,
  publisherHash: hash,
  displayLabel: label,
  userHandle: hash,
  selectedAuthorityHash: hash,
  credentials: array(credentialLabel, 0, 256),
});
export type LocalPublisher = Infer<typeof localPublisher>;

/**
 * MP2-153: how long an entry lasts when its writer says nothing, in seconds. The member is absent
 * for forever, never null: the same value goes into the signed PublicationRecord2.
 */
const expiry = union([literal(86_400), literal(604_800), literal(2_592_000), literal(31_536_000)] as const);

export const localPublication = object(
  {
    publicationId: hash,
    seed: hash,
    settingsRevision: revision,
    title: text(1, 160),
    description: text(0, 1024),
    branding,
    frozenPublicationHash: nullable(hash),
    head: nullable(hash),
  },
  { rssEnabled: boolean, expiry },
);
export type LocalPublication = Infer<typeof localPublication>;

export const draft = object({
  id: localId,
  /** Null until the draft is bound to a publication: a deviation from local-data.schema.json (amendments.md, 2026-11-21). */
  publicationId: nullable(hash),
  title: label,
  markdown: text(0, 1048576),
  assetHashes: array(hash, 0, 3),
  revision,
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Draft = Infer<typeof draft>;

export const hashedRecord = object({ hash, record: { describe: { type: 'protocol-object', kinds: ['record'] }, parse: parseRecord } });
function parseRecord(value: unknown, path = '') {
  const kind = typeof value === 'object' && value !== null && 'kind' in value ? value.kind : undefined;
  return kind === 'publisher' ? publisherRecord.parse(value, path) : otherRecord.parse(value, path);
}
export type HashedRecord = Infer<typeof hashedRecord>;
export type ProtocolRecord = HashedRecord['record'];

const recordProof = object({ hash, proof: inclusionProof });

export const storedSnapshot = object({
  snapshot,
  authorization: webAuthnProof,
  authorityChain: array(authorityCertificate, 1, 33),
  recordProofs: array(recordProof, 1, 512),
});
export type StoredSnapshot = Infer<typeof storedSnapshot>;

export const outputFormat = oneOf(['url', 'file']);
export const receipt = object({
  requestId: localId,
  preparationId: hash,
  snapshotHash: hash,
  editionId: nullable(hash),
  outputFormat,
  outputBytes: pattern('^[A-Za-z0-9_-]*$', { maxLength: 2796203 }),
  outputDigest: hash,
  selectedEditionId: nullable(hash),
  committedRevision: revision,
});
export type Receipt = Infer<typeof receipt>;

export const collectionItem = object({
  id: localId,
  snapshotHash: hash,
  selectedEditionId: nullable(hash),
  savedAt: timestamp,
  label,
});
export type CollectionItem = Infer<typeof collectionItem>;

// Stored shapes DATA.md requires that the schema leaves undefined.

/** An authority certificate indexed by the full hash of its body. */
export const storedAuthority = object({ hash, certificate: authorityCertificate2 });
export type StoredAuthority = Infer<typeof storedAuthority>;

/** A signed snapshot keyed by its full hash. */
export const hashedSnapshot = object({ hash, stored: storedSnapshot });
export type HashedSnapshot = Infer<typeof hashedSnapshot>;

/** MP-LOC-003 binding object. */
export const preparationBinding = object({
  snapshotHash: hash,
  draftId: nullable(localId),
  draftRevision: nullable(revision),
  projectRevision: revision,
  settingsRevisions: array(object({ publicationId: hash, revision }), 0, 1024),
  authorityHash: hash,
  expectedHead: nullable(hash),
  policyVersion: text(1, 64),
  outputFormat,
});
export type PreparationBinding = Infer<typeof preparationBinding>;

/** A frozen preparation: its ID, binding, and the exact records and Snapshot it froze. */
export const preparation = object({
  preparationId: hash,
  binding: preparationBinding,
  records: array(hashedRecord, 0, 65536),
  snapshot,
  createdAt: timestamp,
});
export type Preparation = Infer<typeof preparation>;

/** A credential created for publisher.addCredential whose addition has not committed. Device-local. */
export const pendingCredential = object({
  publisherId: hash,
  key: keyDescriptor,
  label,
  transports: array(transport, 0, 5),
  createdAt: timestamp,
});
export type PendingCredential = Infer<typeof pendingCredential>;

/** What one restore committed: the original ids and the backup's receipts, archived (MP-LOC-006). */
export const importReceipt = object({
  importReceiptId: localId,
  checksum: hash,
  importedAt: timestamp,
  strategy: oneOf(['new', 'merge']),
  source: object({ projectId: localId, revision }),
  renamedDrafts: array(object({ imported: localId, stored: localId }), 0, 4096),
  receipts: array(receipt, 0, 4096),
});
export type ImportReceipt = Infer<typeof importReceipt>;

// Protocol version 2 (factory/protocol-v2/DESIGN.md sections 14, 19, 20, 23, 27): the publication log and the identity row.


/** WebAuthnProof2 (MP2-190, MP2-196): version 1's proof with `publication-head` and `publication-close` among the purposes. */
export const webAuthnProof2 = object({
  profile: literal('webauthn-es256-v1'),
  purpose: oneOf(['authority', 'key-accept', 'snapshot', 'publication-head', 'publication-close']),
  commitmentHash: hash,
  keyId: hash,
  nonce: hash,
  credentialId: pattern(BASE64URL, { minLength: 2, maxLength: 1366 }),
  clientDataJSON: pattern(BASE64URL, { minLength: 2, maxLength: 5462 }),
  authenticatorData: pattern(BASE64URL, { minLength: 50, maxLength: 50 }),
  signature: pattern(BASE64URL, { minLength: 11, maxLength: 96 }),
});

/** MP2-120, with DESIGN 29.6's optional `deleted` and 29.7's revision bound. */
export const head2 = object(
  {
    v: literal(2),
    kind: literal('head'),
    publisherId: hash,
    publicationId: hash,
    publicationHash: hash,
    revision: integer(1, 4_294_967_295),
    size: integer(0, 65536),
    root: hash,
    createdAt: timestamp,
  },
  { deleted: hash },
);

/** MP2-012. */
export const publicationRecord2 = object({
  v: literal(2),
  kind: literal('publication'),
  publisherId: hash,
  publicationId: hash,
  seed: hash,
  revision: integer(1, 4_294_967_295),
  previous: nullable(hash),
  title: text(1, 160),
  description: text(0, 1024),
  branding,
}, { expiry });

/** Continuation v3 (core's ports/log.ts): the head and its proof by an identity key. */
export const continuation = object({
  v: literal(3),
  head: head2,
  authorization: nullable(webAuthnProof2),
  publication: publicationRecord2,
  edge: array(hash, 0, 17),
  newest: nullable(hash),
}, { deleted: array(hash, 1, 65536) });
export type Continuation = Infer<typeof continuation>;

export const piece = object({ start: integer(0, 65535), size: integer(1, 65536), hash });
export const held = object({ from: integer(0, 65536), previous: nullable(hash), pieces: array(piece, 0, 4096) });
export type Held = Infer<typeof held>;

export const origin = union([
  object({ kind: literal('published') }),
  object({ kind: literal('adopted'), fromLink: oneOf(['edition', 'publication', 'file']) }),
  object({ kind: literal('value') }),
]);
export type Origin = Infer<typeof origin>;

const copyState = oneOf(['current', 'stale', 'unsupported', 'ahead']);

/** A head with its proof and record (core's Proven, DESIGN 29.3). */
const proven = object({ head: head2, proof: webAuthnProof2, publication: publicationRecord2 }, { deleted: array(hash, 1, 65536) });
/** A vouch (core's Vouched, DESIGN 32.4): the head it is about and the key ids behind it. */
const vouched = object({ head: head2, keys: array(hash, 1, 8) });
const storedLogState = object({ continuation, held, origin, proven: nullable(proven) }, { vouched: nullable(vouched) });
export type PublicationLogState = Omit<Infer<typeof storedLogState>, 'vouched'> & { vouched: Infer<typeof vouched> | null };
/** The log state as read from disk: `vouched` is null when absent (a state stored before it). */
export const publicationLogState: Shape<PublicationLogState> = {
  describe: storedLogState.describe,
  parse(value, path) {
    const parsed = storedLogState.parse(value, path);
    return { ...parsed, vouched: parsed.vouched ?? null };
  },
};

/** What this browser remembers of each passkey's stored value, by credential id (core's ValueMemory, DESIGN 32.16). */
const valueMemory = object({ last: hash, taken: boolean, seen: array(hash, 0, 64) });
const valueMemories: Shape<Record<string, Infer<typeof valueMemory>>> = {
  describe: { type: 'object', properties: {}, required: [] },
  parse(value, path = '') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ShapeError(path, 'object');
    const entries = Object.entries(value);
    if (entries.length > 64) throw new ShapeError(path, 'at most 64 passkeys');
    return Object.fromEntries(entries.map(([credentialId, memory]) => [credentialId, valueMemory.parse(memory, `${path}.${credentialId}`)]));
  },
};

/** The identity row (core's IdentityRow): one per project, keyed by projectId. */
export const identityRow = object({
  v: literal(3),
  serial: integer(1, Number.MAX_SAFE_INTEGER),
  closed: array(object({ publicationId: hash, proof: webAuthnProof2 }, { origin: oneOf(['made', 'taken']) }), 0, 65536),
  passkey: copyState,
}, { unread: nullable(oneOf(['newer-format', 'older-format', 'unreadable', 'unvouched', 'passkey-retired', 'another-publisher', 'diverged', 'retires-this-key', 'unrelated', 'shared-key'])), values: valueMemories });
type StoredIdentity = Infer<typeof identityRow>;
type StoredClose = StoredIdentity['closed'][number];
/** As core's IdentityRow: `unread` is null when absent, and a close's `origin` is `taken` when absent (a row stored before them). */
export type IdentityRow = Omit<StoredIdentity, 'unread' | 'closed'> & { unread: NonNullable<StoredIdentity['unread']> | null; closed: Array<Omit<StoredClose, 'origin'> & { origin: NonNullable<StoredClose['origin']> }> };

/**
 * The identity row as read from disk. A close with no proof counts for nothing (MP2-196), so one a
 * stored row lists as a bare id is left out, and the rest of the row is read as it is.
 */
export const storedIdentityRow: Shape<IdentityRow> = {
  describe: identityRow.describe,
  parse(value, path) {
    const row = value as { closed?: unknown } | null;
    const signed = typeof row === 'object' && row !== null && Array.isArray(row.closed) ? { ...row, closed: row.closed.filter((close) => typeof close !== 'string') } : value;
    const parsed = identityRow.parse(signed, path);
    return { ...parsed, unread: parsed.unread ?? null, closed: parsed.closed.map((close) => ({ ...close, origin: close.origin ?? 'taken' })) };
  },
};

/**
 * One row of the edition log, stored beside the state under [projectId, publicationId, sequence].
 * `expiresAt` is the edition's own (MP2-153), kept here so a sweep never reads a record to find what
 * is due. `content: 'pruned'` is a row whose edition this browser dropped after it expired
 * (MP2-156), `content: 'deleted'` one its author deleted: the row stays, so the tree and every later
 * edition's path still derive.
 */
export const logRow = object({ sequence: integer(1, 65536), editionHash: hash }, { expiresAt: timestamp, content: oneOf(['pruned', 'deleted']) });
export type LogRow = Infer<typeof logRow>;

/**
 * The stored form of a log state: the state plus the hash of its head, so a commit compares two
 * strings inside its transaction (hashing awaits crypto, which a transaction cannot do).
 *
 * `earliest` is a lower bound on the soonest expiresAt among the log's unpruned rows (MP2-156), kept
 * by every commit and prune so a sweep reads no row until something may be due. null: no unpruned
 * row has an expiresAt. Absent: not known yet (a log stored before it, or restored), so one read of
 * the rows finds it.
 *
 * `made` lists the entries the person deleted in this browser, by ascending sequence (MP2-213). Only
 * `pruneEditions` with the cause `deleted-here` adds to it; a commit only drops the rows a lost fork
 * removed. It is beside the state, never in it, so no backup or value carries it. Absent: none.
 *
 * `deleted` is a list builds before MP2-213 derived from the rows' marks. It is still accepted so a
 * log stored then loads, and it is never read or written: a row's mark does not say who deleted it.
 */
const deletion = object({ sequence: integer(1, 65536), editionHash: hash });
export const storedLog = object({ state: publicationLogState, headHash: hash }, { earliest: nullable(timestamp), made: array(deletion, 0, 65536), deleted: array(deletion, 0, 65536) });
export type StoredLog = Infer<typeof storedLog>;

export const headReceipt = object({
  requestId: localId,
  preparationId: hash,
  editionId: nullable(hash),
  outputFormat,
  outputBytes: pattern('^[A-Za-z0-9_-]*$', { maxLength: 2796203 }),
  outputDigest: hash,
  selectedEditionId: nullable(hash),
  committedRevision: revision,
  headHash: hash,
  publicationId: hash,
});
export type HeadReceipt = Infer<typeof headReceipt>;

export const headBinding = object({
  headHash: hash,
  publicationId: hash,
  draftId: nullable(localId),
  draftRevision: nullable(revision),
  projectRevision: revision,
  settingsRevision: revision,
  authorityHash: hash,
  expectedHead: nullable(hash),
  policyVersion: text(1, 64),
  outputFormat,
});
export type HeadBinding = Infer<typeof headBinding>;

export const headPreparation = object({
  preparationId: hash,
  binding: headBinding,
  records: array(hashedRecord, 0, 65536),
  next: publicationLogState,
  rows: array(logRow, 0, 65536),
  createdAt: timestamp,
});
export type HeadPreparation = Infer<typeof headPreparation>;
