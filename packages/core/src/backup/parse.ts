/**
 * The structural check of a project backup against local-data.schema.json ProjectBackup, with
 * Draft.publicationId nullable as amended (amendments.md, 2026-11-21). Array bounds are checked
 * first, as SIZE_LIMIT, before any member is parsed. Signed objects are parsed by the protocol
 * package here and verified in import.ts.
 */
import type { Continuation, Held, IdentityRow, LogRow, Origin } from '../ports/log';
import type { Draft, HashedRecord, LocalPublication, LocalPublisher, ProjectMetadata, Receipt, StoredSnapshot } from '../ports/store';
import { parseAuthorityCertificate, parseAuthorityRecord, parseSnapshot, parseWebAuthnProof, ProtocolError, type AuthorityCertificate } from '@manifest/protocol';
import { parseHead, parsePublicationRecord2, parseWebAuthnProof2 } from '@manifest/protocol/v2';
import { fromProtocol } from '../boundary';
import { parseStoredRecord } from '../records';
import { ApiFailure, apiError, fail } from '../envelope';
import { array, base64url, boolean, branding, expirySeconds, hash, integer, localId, nullable, object, oneOf, revision, text, type Parser } from '../params';
import { BACKUP_LIMITS, COMPONENTS, COMPONENTS_2, type Component, type Component2, type FileLogState, type LogBackup, type ProjectBackup, type ProjectInventory, type ProjectInventory2 } from './format';

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const timestamp: Parser<string> = (value, path) =>
  typeof value === 'string' && TIMESTAMP.test(value) ? value : fail('INVALID_ARGUMENT', 'expected a UTC timestamp', { fieldPath: path });
const constant =
  <const T extends string | number>(expected: T): Parser<T> =>
  (value, path) =>
    value === expected ? expected : fail('INVALID_ARGUMENT', `expected ${String(expected)}`, { fieldPath: path });

/** A protocol parser as a params parser. */
const protocol =
  <T>(parse: (value: unknown, path: string) => T): Parser<T> =>
  (value, path) =>
    parse(value, path);

const label = text(0, 160);
const transport = oneOf(['usb', 'nfc', 'ble', 'internal', 'hybrid'] as const);

const metadata: Parser<ProjectMetadata> = object({ id: localId, label, revision, createdAt: timestamp, updatedAt: timestamp, selectedSnapshotHash: nullable(hash) });

const publisher: Parser<LocalPublisher> = object({
  publisherId: hash,
  publisherHash: hash,
  displayLabel: label,
  userHandle: hash,
  selectedAuthorityHash: hash,
  credentials: array(object({ keyId: hash, label, transports: array(transport, 5) }), 256),
});

const publication: Parser<LocalPublication> = object(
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
  { rssEnabled: boolean },
);

/** Format 2 adds the local expiry default (MP2-153): a length in seconds, absent for forever. */
const publication2: Parser<LocalPublication> = object(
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
  { rssEnabled: boolean, expiry: expirySeconds },
);

const draft: Parser<Draft> = object({
  id: localId,
  publicationId: nullable(hash),
  title: label,
  markdown: text(0, 1_048_576),
  assetHashes: array(hash, 3),
  revision,
  createdAt: timestamp,
  updatedAt: timestamp,
});

const record = object({ hash, record: protocol(parseStoredRecord) }) as Parser<HashedRecord>;
/** Format 2 records may be a PublicationRecord2 (MP2-012), which parseContentRecord refuses. */
const record2 = object({
  hash,
  record: protocol((value, path) =>
    (value as { v?: unknown; kind?: unknown } | null)?.v === 2 && (value as { kind?: unknown }).kind === 'publication' ? parsePublicationRecord2(value, path) : parseStoredRecord(value, path),
  ),
}) as Parser<HashedRecord>;

const nonEmpty =
  <T>(inner: Parser<T[]>): Parser<T[]> =>
  (value, path) => {
    const items = inner(value, path);
    return items.length > 0 ? items : fail('INVALID_ARGUMENT', 'expected at least one item', { fieldPath: path });
  };

const certificate = protocol(parseAuthorityCertificate);
const chain = nonEmpty(array(certificate, 33));
/** A certificate whose epoch-0 approvals may be empty (DESIGN 24.12): format 2 only. */
const certificate2: Parser<AuthorityCertificate> = (value, path) => {
  const object = value as { body?: { epoch?: unknown }; approvals?: unknown } | null;
  if (object?.body?.epoch === 0 && Array.isArray(object.approvals) && object.approvals.length === 0 && Object.keys(object).length === 2) {
    parseAuthorityRecord(object.body, `${path}/body`);
    return value as AuthorityCertificate;
  }
  return parseAuthorityCertificate(value, path);
};
const chain2 = nonEmpty(array(certificate2, 33));

const snapshot = object({
  snapshot: protocol(parseSnapshot),
  authorization: protocol(parseWebAuthnProof),
  authorityChain: chain,
  recordProofs: nonEmpty(array(object({ hash, proof: object({ index: integer(0, 65_535), siblings: array(hash, 16) }) }), 512)),
}) as unknown as Parser<StoredSnapshot>;

const receipt: Parser<Receipt> = object({
  requestId: localId,
  preparationId: hash,
  snapshotHash: hash,
  editionId: nullable(hash),
  outputFormat: oneOf(['url', 'file'] as const),
  outputBytes: base64url(2_796_203),
  outputDigest: hash,
  selectedEditionId: nullable(hash),
  committedRevision: revision,
});

const count = (max: number) => integer(0, max);
const componentHashes = object(Object.fromEntries(COMPONENTS.map((name) => [name, hash])) as Record<Component, Parser<string>>);
const inventory: Parser<ProjectInventory> = object({
  counts: object({
    records: count(BACKUP_LIMITS.records),
    snapshots: count(BACKUP_LIMITS.snapshots),
    drafts: count(BACKUP_LIMITS.drafts),
    publications: count(BACKUP_LIMITS.publications),
    items: count(4_096),
  }),
  componentHashes,
});

const inventory2: Parser<ProjectInventory2> = object({
  counts: object({
    records: count(BACKUP_LIMITS.records),
    snapshots: count(BACKUP_LIMITS.snapshots),
    drafts: count(BACKUP_LIMITS.drafts),
    publications: count(BACKUP_LIMITS.publications),
    items: count(4_096),
    logs: count(BACKUP_LIMITS.logs),
    logRows: count(BACKUP_LIMITS.records),
  }),
  componentHashes: object(Object.fromEntries(COMPONENTS_2.map((name) => [name, hash])) as Record<Component2, Parser<string>>),
});

// The shapes of ports/log.ts, with the bounds the Studio store enforces on each (local-data.ts).
const origin: Parser<Origin> = (value, path) => {
  const kind = (value as { kind?: unknown } | null)?.kind;
  if (kind === 'published') return object({ kind: constant('published') })(value, path);
  if (kind === 'adopted') return object({ kind: constant('adopted'), fromLink: oneOf(['edition', 'publication', 'file'] as const) })(value, path);
  if (kind === 'value') return object({ kind: constant('value') })(value, path);
  return fail('INVALID_ARGUMENT', 'expected published | adopted | value', { fieldPath: `${path}/kind` });
};
const piece = object({ start: integer(0, 65_535), size: integer(1, 65_536), hash });
const held: Parser<Held> = object({ from: integer(0, 65_536), previous: nullable(hash), pieces: array(piece, 4_096) });
const continuation = object({
  v: constant(3),
  head: protocol(parseHead),
  authorization: nullable(protocol(parseWebAuthnProof2)),
  publication: protocol(parsePublicationRecord2),
  edge: array(hash, 17),
  newest: nullable(hash),
}, { deleted: array(hash, 65_536) }) as unknown as Parser<Continuation>;
const copyState = oneOf(['current', 'stale', 'unsupported', 'ahead'] as const);
const proven = object({ head: protocol(parseHead), proof: protocol(parseWebAuthnProof2), publication: protocol(parsePublicationRecord2) }, { deleted: array(hash, 65_536) });
/** A file carries no vouch (DESIGN 32.4, 32.19 part 4). It is parsed as written, so the checksum is over the bytes the file holds. */
const logState = object({ continuation, held, origin, proven: nullable(proven) }) as unknown as Parser<FileLogState>;
const UNREAD = ['newer-format', 'older-format', 'unreadable', 'unvouched', 'passkey-retired', 'another-publisher', 'diverged', 'retires-this-key', 'unrelated', 'shared-key'] as const;
const identityRowOf = object(
  { v: constant(3), serial: integer(1, Number.MAX_SAFE_INTEGER), closed: array(object({ publicationId: hash, proof: protocol(parseWebAuthnProof2) }, { origin: oneOf(['made', 'taken'] as const) }), 65_536), passkey: copyState },
  { unread: nullable(oneOf(UNREAD)) },
) as unknown as Parser<Omit<IdentityRow, 'unread'> & { unread?: IdentityRow['unread'] }>;
/** `unread` is absent in a file written before it. */
const identityRow: Parser<IdentityRow> = (value, path) => {
  const row = identityRowOf(value, path);
  return { ...row, unread: row.unread ?? null };
};
const logRow: Parser<LogRow> = object({ sequence: integer(1, 65_536), editionHash: hash }, { expiresAt: timestamp, content: oneOf(['pruned', 'deleted'] as const) });
const logBackup: Parser<LogBackup> = object({ publicationId: hash, rows: array(logRow, 65_536) });

const common = {
  kind: constant('project-backup'),
  createdAt: timestamp,
  metadata,
  publisher: nullable(publisher),
  drafts: array(draft, BACKUP_LIMITS.drafts),
  snapshots: array(snapshot, BACKUP_LIMITS.snapshots),
  authorityChains: array(chain, BACKUP_LIMITS.authorityChains) as Parser<AuthorityCertificate[][]>,
  receipts: array(receipt, BACKUP_LIMITS.receipts),
};

const body2 = object({
  ...common,
  v: constant(2),
  publications: array(publication2, BACKUP_LIMITS.publications),
  records: array(record2, BACKUP_LIMITS.records),
  authorityChains: array(chain2, BACKUP_LIMITS.authorityChains) as Parser<AuthorityCertificate[][]>,
  logs: array(logState, BACKUP_LIMITS.logs),
  logRows: array(logBackup, BACKUP_LIMITS.logs),
  identity: nullable(identityRow),
  inventory: inventory2,
});

const body = object({
  v: constant(1),
  kind: constant('project-backup'),
  createdAt: timestamp,
  metadata,
  publisher: nullable(publisher),
  publications: array(publication, BACKUP_LIMITS.publications),
  drafts: array(draft, BACKUP_LIMITS.drafts),
  records: array(record, BACKUP_LIMITS.records),
  snapshots: array(snapshot, BACKUP_LIMITS.snapshots),
  authorityChains: array(chain, BACKUP_LIMITS.authorityChains) as Parser<AuthorityCertificate[][]>,
  receipts: array(receipt, BACKUP_LIMITS.receipts),
  inventory,
});

const envelope = object({ body, checksum: hash });
const envelope2 = object({ body: body2, checksum: hash });

const BOUNDS: readonly [keyof typeof BACKUP_LIMITS & string, 'records' | 'items'][] = [
  ['records', 'records'],
  ['snapshots', 'items'],
  ['drafts', 'items'],
  ['publications', 'items'],
  ['receipts', 'items'],
  ['authorityChains', 'items'],
];

/** The bounds of each array, before anything inside it is parsed. */
function checkBounds(value: unknown, newest: 1 | 2) {
  const body = (value as { body?: Record<string, unknown> } | null)?.body;
  if (typeof body !== 'object' || body === null) return;
  if (Number.isSafeInteger(body['v']) && body['v'] !== 1 && !(body['v'] === 2 && newest === 2)) {
    fail('UNSUPPORTED_VERSION', `this build reads version ${newest === 2 ? '1 and 2' : '1'} project backups, not version ${String(body['v'])}`, { fieldPath: '/params/bytes', diagnosticCode: 'backup-version' });
  }
  if (body['kind'] === 'collection-backup') fail('INVALID_ARGUMENT', 'this is a reader collection backup, not a Studio project backup', { fieldPath: '/params/bytes', diagnosticCode: 'collection-backup' });
  for (const [name, unit] of body['v'] === 2 ? [...BOUNDS, ['logs', 'items'] as const] : BOUNDS) {
    const items = body[name];
    const allowed = BACKUP_LIMITS[name];
    if (Array.isArray(items) && items.length > allowed) {
      fail('SIZE_LIMIT', `the backup holds ${items.length} ${name}, more than ${allowed}`, {
        fieldPath: '/params/bytes',
        diagnosticCode: `backup-${name}`,
        resolution: 'split-project',
        limitDetails: { resource: `backup-${name}`, measured: items.length, allowed, unit },
      });
    }
  }
  const rows = Array.isArray(body['logRows']) ? (body['logRows'] as { rows?: unknown }[]).reduce((sum, entry) => sum + (Array.isArray(entry?.rows) ? entry.rows.length : 0), 0) : 0;
  if (body['v'] === 2 && rows > BACKUP_LIMITS.records) {
    fail('SIZE_LIMIT', `the backup holds ${rows} log rows, more than ${BACKUP_LIMITS.records}`, {
      fieldPath: '/params/bytes',
      diagnosticCode: 'backup-logRows',
      resolution: 'split-project',
      limitDetails: { resource: 'backup-logRows', measured: rows, allowed: BACKUP_LIMITS.records, unit: 'items' },
    });
  }
}

/** Parses the decoded JSON as a ProjectBackup. Every failure points at /params/bytes and names the place in the file. */
export function parseProjectBackup(value: unknown, newest: 1 | 2 = 2): ProjectBackup {
  checkBounds(value, newest);
  try {
    const version = (value as { body?: { v?: unknown } } | null)?.body?.v;
    return (version === 2 ? envelope2(value, '') : envelope(value, '')) as ProjectBackup;
  } catch (error) {
    const cause = error instanceof ApiFailure ? error.error : error instanceof ProtocolError ? fromProtocol(error) : null;
    if (!cause) throw error;
    const at = cause.fieldPath ?? '';
    const code = cause.code === 'UNSUPPORTED_VERSION' ? 'UNSUPPORTED_VERSION' : 'INVALID_ARGUMENT';
    throw new ApiFailure(
      apiError(code, `the file is not a project backup this build can read (${at || 'top level'}: ${cause.message})`.slice(0, 2048), {
        fieldPath: '/params/bytes',
        diagnosticCode: 'backup-schema',
        resolution: 'request-new-copy',
      }),
    );
  }
}
