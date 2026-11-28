/**
 * project.export (MP-DAT-003, MP-LOC-004): the whole project as a .manifest-project file. It
 * holds drafts, publications, every signed snapshot with its records, every known authority
 * branch and the committed receipts. It holds public key material only: a passkey's private key
 * never leaves its authenticator, so a backup cannot restore a passkey (MP-ACT-007).
 */
import type { IdentityRow } from '../ports/log';
import type { CustodyStorePort, ProjectArchive } from '../ports/custody';
import type { HashedRecord, Receipt, StoredAuthority, StudioStorePort } from '../ports/store';
import { encodeBase64Url, sha256, type AuthorityCertificate } from '@manifest/protocol';
import { unwrap } from '../boundary';
import type { Host } from '../deps';
import { fail } from '../envelope';
import { backupChecksum, BACKUP_EXTENSION, BACKUP_LIMITS, encodeBackup, inventoryOf, type FileLogState, type LogBackup, type ProjectBackupBody, type ProjectBackupBody1, type ProjectBackupBody2 } from './format';
import { editionRecordHashes, logRecordHashes, type LoggedArchive } from './logs';
import { isPruned } from '../v2/expiry';
import { heldSequences } from '../v2/state';

export type FileResult = { bytes: string; digest: string; byteLength: number; filename: string; revision: number };

export type CustodyStore = StudioStorePort & CustodyStorePort;

const byKey = <T>(key: (item: T) => string) => (a: T, b: T) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);

export async function readArchive(store: CustodyStore, projectId: string): Promise<ProjectArchive> {
  return unwrap(await store.readArchive(projectId)) ?? fail('INVALID_ARGUMENT', 'no such project', { fieldPath: '/params/projectId', diagnosticCode: 'project-not-found' });
}

/**
 * Each known branch from epoch zero to a leaf: a certificate no other certificate continues.
 * A branch whose predecessor is missing fails rather than being truncated (MP-LOC-007).
 */
export function authorityBranches(authorities: readonly StoredAuthority[]): AuthorityCertificate[][] {
  const byHash = new Map(authorities.map((a) => [a.hash, a]));
  const continued = new Set(authorities.map((a) => a.certificate.body.previous).filter((p): p is string => p !== null));
  return authorities
    .filter((a) => !continued.has(a.hash))
    .sort(byKey((a) => a.hash))
    .map((leaf) => {
      const chain: AuthorityCertificate[] = [];
      for (let at: StoredAuthority | undefined = leaf; at; ) {
        chain.unshift(at.certificate);
        const previous: string | null = at.certificate.body.previous;
        if (previous === null) break;
        at = byHash.get(previous) ?? fail('MISSING_CONTENT', 'an authority certificate is not stored locally', { diagnosticCode: 'authority-missing' });
      }
      return chain;
    });
}

/**
 * The records the project's retained objects reference: its publisher, every snapshot's records
 * and draft assets, and for each log (format 2) its head's records, every row's edition and what
 * that edition names. A source record is optional: a link never carries one.
 */
async function referencedRecords(store: StudioStorePort, archive: ProjectArchive, logs: LogsToWrite | null): Promise<HashedRecord[]> {
  const hashes = new Set<string>();
  const optional = new Set<string>();
  if (archive.publisher) hashes.add(archive.publisher.publisherHash);
  for (const { stored } of archive.snapshots) for (const { hash } of stored.recordProofs) hashes.add(hash);
  for (const draft of archive.drafts) for (const hash of draft.assetHashes) hashes.add(hash);
  const get = async (hash: string) => unwrap(await store.getRecord(hash));
  if (logs) {
    for (const hash of logRecordHashes(logs.states, new Map(logs.rows.map((entry) => [entry.publicationId, entry.rows])))) hashes.add(hash);
    for (const { rows } of logs.rows) {
      for (const row of rows) {
        if (isPruned(row)) continue;
        const edition = await get(row.editionHash);
        if (!edition) continue;
        const named = editionRecordHashes(edition.record);
        for (const hash of named.required) hashes.add(hash);
        for (const hash of named.optional) optional.add(hash);
      }
    }
  }
  const records: HashedRecord[] = [];
  for (const hash of [...new Set([...hashes, ...optional])].sort()) {
    const record = await get(hash);
    if (record) records.push(record);
    else if (hashes.has(hash)) fail('MISSING_CONTENT', 'a record of this project is not stored locally', { diagnosticCode: 'record-missing' });
  }
  return records;
}

const receiptsOf = (archive: ProjectArchive): Receipt[] => {
  const all = new Map<string, Receipt>();
  for (const receipt of [...archive.archivedReceipts, ...archive.receipts]) all.set(receipt.requestId, receipt);
  return [...all.values()].sort(byKey((r) => r.requestId));
};

/** A file name from the first publication's title, or "studio", and the date. */
export function backupFilename(archive: ProjectArchive, now: string): string {
  const title = [...archive.publications].sort(byKey((p) => p.publicationId))[0]?.title ?? archive.metadata.label;
  const slug = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'studio';
  return `${slug}-${now.slice(0, 10)}${BACKUP_EXTENSION}`;
}

type LogsToWrite = { states: FileLogState[]; rows: LogBackup[]; identity: IdentityRow | null };

/**
 * The version 2 members of this project's backup, or null when it is a format 1 backup: the host
 * is not format 2, or the project has no log and no local expiry default. A store whose archive
 * does not carry its logs (the command line's) is asked through its log port instead.
 */
async function logsOf(deps: Pick<Host, 'format'> & { store: CustodyStore }, archive: LoggedArchive): Promise<LogsToWrite | null> {
  if (deps.format !== 2) return null;
  let held = archive.logs;
  let heldRows = archive.logRows;
  let identity = archive.identity ?? null;
  if (held === undefined) {
    const port = deps.store.project(archive.metadata.id).log?.();
    identity = port ? unwrap(await port.loadIdentity()) : null;
    held = port ? unwrap(await port.listLogs()) : [];
    heldRows = [];
    for (const { continuation } of held) {
      const publicationId = continuation.head.publicationId;
      heldRows.push({ publicationId, rows: unwrap(await port!.readRows(publicationId, 1, 65_536)) });
    }
  }
  const states = [...held].sort(byKey((s) => s.continuation.head.publicationId));
  // A publisher founded with one prompt has an epoch-0 certificate with no approval (DESIGN 24.12), which only format 2 carries.
  const bare = archive.authorities.some((a) => a.certificate.approvals.length === 0);
  if (states.length === 0 && identity === null && !bare && !archive.publications.some((p) => p.expiry !== undefined)) return null;
  // An unsigned head taken from a passkey value is checked by nothing a backup can carry (its editions only check against that same unsigned head), so a backup cannot vouch for it.
  const stuck = states.find((s) => s.continuation.authorization === null && s.origin.kind === 'value' && s.vouched === null);
  if (stuck) {
    fail('INVALID_ARGUMENT', `"${stuck.continuation.publication.title}" was taken from its passkey and waits for its next signature, so a backup cannot carry it yet. Publish or sign once (publication.prepareSign), then back up again.`, {
      diagnosticCode: 'backup-log-unsigned',
      resolution: 'sign-first',
    });
  }
  const byPublication = new Map((heldRows ?? []).map((entry) => [entry.publicationId, entry.rows]));
  // Only the rows a log holds (heldSequences): an older row left in storage past a newer head taken from elsewhere is not part of it.
  const rows = states.map((s) => {
    const sequences = new Set(heldSequences(s.held, s.continuation.head.size));
    return { publicationId: s.continuation.head.publicationId, rows: [...(byPublication.get(s.continuation.head.publicationId) ?? [])].filter((r) => sequences.has(r.sequence)).sort((a, b) => a.sequence - b.sequence) };
  });
  // A file carries no vouch and no memory of a passkey's values (32.4, 32.19 part 4): a head held vouched restores as unsigned
  // input, shown before it is signed (29.8).
  const carried: FileLogState[] = states.map(({ vouched: _, ...state }) => state);
  return { states: carried, rows, identity: identity && { v: identity.v, serial: identity.serial, closed: identity.closed, passkey: identity.passkey, unread: identity.unread } };
}

export async function backupBody(store: CustodyStore, archive: ProjectArchive, now: string, logs: LogsToWrite | null = null): Promise<ProjectBackupBody> {
  const content = {
    kind: 'project-backup' as const,
    createdAt: now,
    metadata: archive.metadata,
    publisher: archive.publisher,
    publications: [...archive.publications].sort(byKey((p) => p.publicationId)),
    drafts: [...archive.drafts].sort(byKey((d) => d.id)),
    records: await referencedRecords(store, archive, logs),
    snapshots: [...archive.snapshots].sort(byKey((s) => s.hash)).map((s) => s.stored),
    authorityChains: authorityBranches(archive.authorities),
    receipts: receiptsOf(archive),
  };
  if (logs === null) {
    const body = { v: 1 as const, ...content };
    return { ...body, inventory: await inventoryOf(body) } satisfies ProjectBackupBody1;
  }
  const body = { v: 2 as const, ...content, logs: logs.states, logRows: logs.rows, identity: logs.identity };
  return { ...body, inventory: await inventoryOf(body) } satisfies ProjectBackupBody2;
}

export async function exportProject(deps: Pick<Host, 'now' | 'format'> & { store: CustodyStore }, params: { projectId: string; expectedRevision: number }): Promise<FileResult> {
  const archive = await readArchive(deps.store, params.projectId);
  if (archive.metadata.revision !== params.expectedRevision) {
    fail('STALE_REVISION', `the project is at revision ${archive.metadata.revision}`, { fieldPath: '/params/expectedRevision', diagnosticCode: 'stale-revision' });
  }
  const now = deps.now();
  const body = await backupBody(deps.store, archive, now, await logsOf(deps, archive));
  for (const name of ['records', 'snapshots', 'drafts', 'publications', 'receipts', 'authorityChains', ...(body.v === 2 ? (['logs'] as const) : [])] as const) {
    const allowed = BACKUP_LIMITS[name];
    const held = (body as unknown as Record<typeof name, unknown[]>)[name].length;
    if (held > allowed) {
      fail('SIZE_LIMIT', `the project holds ${held} ${name}, more than one backup can hold (${allowed})`, {
        diagnosticCode: `backup-${name}`,
        resolution: 'split-project',
        limitDetails: { resource: `backup-${name}`, measured: held, allowed, unit: name === 'records' ? 'records' : 'items' },
      });
    }
  }
  const file = await encodeBackup({ body, checksum: await backupChecksum(body) });
  return {
    bytes: encodeBase64Url(file),
    digest: encodeBase64Url(await sha256(file)),
    byteLength: file.length,
    filename: backupFilename(archive, now),
    revision: archive.metadata.revision,
  };
}
