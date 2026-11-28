/**
 * project.import (MP-DAT-004, MP-LOC-005, MP-LOC-006, MP-API-005). Both modes run the same
 * staging: bounds, gzip, canonical JSON, schema, checksum, inventory, references, then every
 * signature. Preview reports what the file holds and how it differs from the destination and
 * writes nothing. Apply repeats the staging on the same bytes, requires the preview digest that
 * binds the file checksum to the destination and its revision, and commits in one transaction.
 *
 * Restore never makes a key: a backup holds public key material only.
 */
import type { ImportCommit, ProjectArchive } from '../ports/custody';
import type { Draft, HashedRecord, HashedSnapshot, LocalPublication, LocalPublisher, StoredAuthority } from '../ports/store';
import {
  canonicalize,
  decodeBase64Url,
  encodeBase64Url,
  encodeBundleFile,
  inspectBundle,
  LIMITS,
  ProtocolError,
  publicationIdOf,
  recordHash,
  sha256,
  verifyAuthorityChain,
  type AuthorityCertificate,
  type Bundle,
  type ContentRecord,
  type JsonValue,
  type PublisherRecord,
} from '@manifest/protocol';
import { fromProtocol, fromStorage } from '../boundary';
import { inertContentPolicy } from '../content-policy';
import { signingKey } from '../freeze';
import type { Close } from '../ports/log';
import { isPruned, withoutPruned } from '../v2/expiry';
import { isActive, withClosed } from '../v2/identity';
import { inertLinkPolicy } from '../v2/link';
import { followRecord, settingsMatch } from '../v2/state';
import type { PublicationRecord2 } from '@manifest/protocol/v2';
import { newLocalId, type Host } from '../deps';
import { ApiFailure, fail } from '../envelope';
import type { Diagnostic } from '../wire';
import { backupChecksum, componentHash, COMPONENTS, COMPONENTS_2, formatOf, gunzipBackup, headerFor, parseBackupJson, type BackupHeader, type Component2, type ProjectBackupBody } from './format';
import { parseProjectBackup } from './parse';
import { readArchive, type CustodyStore } from './export';
import { judgeLogs, noteHeldLog, planLogs, verifyLogs, type Kept, type LoggedArchive, type LoggedCommit, type LogPlan, type VerifiedLog } from './logs';
import { absent, altered, AT_FILE, malformed, same, verifying } from './refuse';

export type ImportParams = {
  bytes: string;
  mode: 'preview' | 'apply';
  destinationProjectId: string | null;
  expectedRevision: number;
  previewDigest: string | null;
  strategy: 'new' | 'merge';
};

export type ImportConflict = { kind: 'draft' | 'settings' | 'authority' | 'history' | 'id'; localId: string | null; identity: string | null; message: string };

export type ImportSummary = {
  previewDigest: string;
  destinationRevision: number;
  publisherIds: string[];
  counts: { records: number; snapshots: number; drafts: number; publications: number; items: number };
  conflicts: ImportConflict[];
  diagnostics: Diagnostic[];
};

export type ImportResult =
  | { mode: 'preview'; summary: ImportSummary }
  | { mode: 'apply'; summary: ImportSummary; projectId: string | null; revision: number; importReceiptId: string };

type Deps = Pick<Host, 'profile' | 'now' | 'random' | 'format'> & { store: CustodyStore };

/** Conflicts that stop apply. Draft and history differences are kept side by side instead. */
const BLOCKING: ReadonlySet<ImportConflict['kind']> = new Set(['id', 'settings', 'authority']);

function unique<T>(items: readonly T[], key: (item: T) => string, what: string) {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(key(item))) malformed(`duplicate-${what}`, `the backup lists the ${what} ${key(item)} twice`);
    seen.add(key(item));
  }
}

/** A backup whose every part checked out. Nothing here has been stored. */
export type Staged = {
  checksum: string;
  body: ProjectBackupBody;
  snapshots: HashedSnapshot[];
  authorities: StoredAuthority[];
  /** The hashes of the publisher's selected authority branch, epoch zero first. */
  selectedHashes: string[];
  publisherRecord: PublisherRecord | null;
  /** Format 2: every log of the file, verified. Empty for format 1. */
  logs: VerifiedLog[];
};

/** MP-LOC-005: every check that a damaged or forged file fails, cheapest first. */
export async function stage(bytes: string, profile: Host['profile'], supported: BackupHeader = headerFor(1)): Promise<Staged> {
  let file: Uint8Array;
  try {
    file = decodeBase64Url(bytes);
  } catch {
    return fail('INVALID_ENCODING', 'the file bytes are not canonical Base64url', { ...AT_FILE, diagnosticCode: 'INVALID_TRANSPORT' });
  }
  const inflated = await gunzipBackup(file, supported);
  const { body, checksum } = parseProjectBackup(parseBackupJson(inflated), supported.format === 2 ? 2 : 1);
  if (formatOf(file) !== body.v) malformed('backup-format-mismatch', `the file header says backup format ${formatOf(file)} but its body is version ${body.v}`);
  if ((await backupChecksum(body)) !== checksum) altered('backup-checksum', 'the backup was changed after it was made: its checksum does not match');
  const counts = { records: body.records.length, snapshots: body.snapshots.length, drafts: body.drafts.length, publications: body.publications.length, items: 0 };
  const inventoried = body.v === 2 ? { ...counts, logs: body.logs.length, logRows: body.logRows.reduce((sum, { rows }) => sum + rows.length, 0) } : counts;
  if (!same(inventoried, body.inventory.counts)) altered('backup-inventory', 'the backup inventory does not match its contents');
  for (const name of body.v === 2 ? COMPONENTS_2 : COMPONENTS) {
    const hashes = body.inventory.componentHashes as Record<Component2, string>;
    if ((await componentHash(name, (body as unknown as Record<Component2, unknown>)[name])) !== hashes[name]) altered('backup-inventory', `the backup inventory digest for ${name} does not match`);
  }

  unique(body.records, (r) => r.hash, 'record');
  unique(body.publications, (p) => p.publicationId, 'publication');
  unique(body.drafts, (d) => d.id, 'draft');
  unique(body.receipts, (r) => r.requestId, 'receipt');
  const records = new Map<string, ContentRecord>();
  for (const { hash, record } of body.records) {
    if ((await recordHash(record as ContentRecord)) !== hash) altered('record-hash', `the record ${hash} does not have that hash`);
    records.set(hash, record as ContentRecord);
    // Every document passes the policy a link's document passes, signed or not (29.8): a file is unsigned input.
    if ((record as ContentRecord).kind === 'document') {
      const verdict = await inertLinkPolicy({ hash, document: record as never, editions: [] });
      if (!verdict.ok) fail('UNSAFE_CONTENT', `the document ${hash} is not allowed: ${verdict.message}`, { ...AT_FILE, diagnosticCode: 'backup-content-policy' });
    }
  }
  const recordOf = (hash: string, kind: ContentRecord['kind'], what: string) => {
    const record = records.get(hash);
    return record?.kind === kind ? record : absent('record-missing', `the backup lacks the ${what} ${hash}`);
  };

  const { publisher } = body;
  let publisherRecord: PublisherRecord | null = null;
  if (publisher) {
    const found = recordOf(publisher.publisherHash, 'publisher', 'publisher record');
    if (found.kind !== 'publisher' || found.publisherId !== publisher.publisherId) return malformed('publisher-mismatch', 'the publisher record names another publisher');
    publisherRecord = found;
  } else if (body.publications.length + body.snapshots.length + body.authorityChains.length + body.receipts.length + (body.v === 2 ? body.logs.length : 0) > 0) {
    malformed('publisher-missing', 'the backup holds signed history but no publisher');
  }

  const logHeads = new Map(body.v === 2 ? body.logs.map((s) => [s.continuation.head.publicationId, s.continuation.newest] as const) : []);
  for (const publication of body.publications) {
    if ((await publicationIdOf(publisher!.publisherId, publication.seed)) !== publication.publicationId) malformed('publication-id', 'a publication id does not belong to this publisher');
    if (publication.frozenPublicationHash !== null) {
      const frozen = recordOf(publication.frozenPublicationHash, 'publication', 'publication record');
      if (frozen.kind === 'publication' && frozen.publicationId !== publication.publicationId) malformed('publication-mismatch', 'a frozen publication record belongs to another publication');
    }
    // A log decides its publication's head; a restored pointer holds the newest edition without its record (log checks below).
    if (publication.head !== null && logHeads.get(publication.publicationId) !== publication.head) {
      const head = recordOf(publication.head, 'edition', 'edition record');
      if (head.kind === 'edition' && head.publicationId !== publication.publicationId) malformed('publication-mismatch', 'a publication head belongs to another publication');
    }
  }
  const publicationIds = new Set(body.publications.map((p) => p.publicationId));
  for (const draft of body.drafts) {
    if (draft.publicationId !== null && !publicationIds.has(draft.publicationId)) malformed('draft-publication', `the draft ${draft.id} names a publication the backup lacks`);
    for (const asset of draft.assetHashes) recordOf(asset, 'asset', 'asset record');
  }

  // Authority branches: each verified from epoch zero; one of them ends at the selected authority.
  const authorities = new Map<string, StoredAuthority>();
  const addChain = async (chain: readonly AuthorityCertificate[]) => {
    const hashes: string[] = [];
    for (const certificate of chain) {
      const hash = await recordHash(certificate.body);
      hashes.push(hash);
      if (!authorities.has(hash)) authorities.set(hash, { hash, certificate });
    }
    return hashes;
  };
  let selectedHashes: string[] = [];
  for (const chain of body.authorityChains) {
    // Epoch 0 may carry no approval in a format 2 backup (DESIGN 24.12): Studio's gate founds with one prompt.
    await verifying(() => verifyAuthorityChain(publisherRecord!, chain, profile, '/authorityChain', '/publisher', body.v === 2 ? { epochZeroApproval: 'optional' } : {}));
    const hashes = await addChain(chain);
    if (hashes.at(-1) === publisher!.selectedAuthorityHash) selectedHashes = hashes;
  }
  if (publisher && selectedHashes.length === 0) absent('authority-missing', 'the backup lacks the authority history of its selected passkeys');

  // Signed snapshots, verified as a reader would verify their bundles.
  const snapshots: HashedSnapshot[] = [];
  for (const stored of body.snapshots) {
    const bundle: Bundle = {
      v: 1,
      kind: 'bundle',
      snapshot: stored.snapshot as never,
      authorization: stored.authorization,
      authorityChain: stored.authorityChain,
      records: stored.recordProofs.map(({ hash, proof }) => ({ hash, proof, record: records.get(hash) ?? absent('record-missing', `a snapshot needs the record ${hash}, which the backup lacks`) })),
    };
    const inspection = await verifying(async () => inspectBundle({ form: 'file', bytes: await encodeBundleFile(bundle) }, { profile, contentPolicy: inertContentPolicy }));
    if (inspection.status !== 'verified') throw new ApiFailure({ ...fromProtocol(inspection.error), fieldPath: '/params/bytes' });
    if (inspection.verified.publisherId !== publisher!.publisherId) malformed('snapshot-publisher', 'a snapshot belongs to another publisher');
    await addChain(stored.authorityChain);
    snapshots.push({ hash: inspection.verified.snapshotHash, stored });
  }
  unique(snapshots, (s) => s.hash, 'snapshot');
  const snapshotHashes = new Set(snapshots.map((s) => s.hash));
  const selected = body.metadata.selectedSnapshotHash;
  if (selected !== null && !snapshotHashes.has(selected)) absent('snapshot-missing', 'the selected snapshot is not in the backup');

  // Receipts are history: each must be the exact verified output it claims (DATA.md receipt guards).
  for (const receipt of body.receipts) {
    const output = decodeBase64Url(receipt.outputBytes);
    if (encodeBase64Url(await sha256(output)) !== receipt.outputDigest) altered('receipt-digest', `the receipt ${receipt.requestId} does not match its output`);
    if (receipt.outputFormat === 'url' && output.length > LIMITS.urlCompressedBytes) malformed('receipt-format', `the receipt ${receipt.requestId} is too large for a link`);
    const inspection = await verifying(() => inspectBundle({ form: 'file', bytes: output }, { profile, contentPolicy: inertContentPolicy }));
    if (inspection.status !== 'verified') throw new ApiFailure({ ...fromProtocol(inspection.error), fieldPath: '/params/bytes' });
    const { verified } = inspection;
    if (verified.snapshotHash !== receipt.snapshotHash || verified.publisherId !== publisher!.publisherId) malformed('receipt-snapshot', `the receipt ${receipt.requestId} names another snapshot`);
    const listed = new Set(verified.manifest.publications.flatMap((p) => p.editions.map((e) => e.editionHash)));
    for (const edition of [receipt.editionId, receipt.selectedEditionId]) {
      if (edition !== null && !listed.has(edition)) malformed('receipt-edition', `the receipt ${receipt.requestId} names an edition its output does not list`);
    }
  }

  // Format 2: every log, against the publisher, the authority branch and the records verified above.
  const logs = body.v === 2 ? await verifyLogs({ body, records, publisherRecord }) : [];

  return { checksum, body, snapshots, authorities: [...authorities.values()], selectedHashes, publisherRecord, logs };
}

// ---- Comparing with the destination ----

const info = (code: string, message: string): Diagnostic => ({ code, message, fieldPath: null, severity: 'info' });

const NO_PASSKEY = info('backup-holds-no-passkey', 'A backup holds no passkey. Publishing after a restore needs a passkey of this publisher.');

/** Hashes of the destination's selected branch, epoch zero first. */
function localBranch(archive: ProjectArchive): string[] {
  const byHash = new Map(archive.authorities.map((a) => [a.hash, a.certificate]));
  const hashes: string[] = [];
  for (let at: string | null = archive.publisher?.selectedAuthorityHash ?? null; at !== null; at = byHash.get(at)?.body.previous ?? null) hashes.unshift(at);
  return hashes;
}

/** Whether `head` reaches `ancestor` (or null, the start) through the editions' previous links in `records`. */
function descends(records: ReadonlyMap<string, ContentRecord>, head: string, ancestor: string | null): boolean {
  for (let at: string | null = head, steps = 0; at !== null && steps <= 2048; steps++) {
    const edition = records.get(at);
    if (edition?.kind !== 'edition') return false;
    if (edition.previous === ancestor) return true;
    at = edition.previous;
  }
  return false;
}

const extends_ = (longer: readonly string[], shorter: readonly string[]) => longer.length >= shorter.length && shorter.every((hash, i) => longer[i] === hash);

const settingsOf = ({ title, description, branding, rssEnabled, expiry }: LocalPublication) => ({ title, description, branding, rssEnabled: rssEnabled ?? false, expiry: expiry ?? null });
const draftContent = ({ publicationId, title, markdown, assetHashes }: Draft) => ({ publicationId, title, markdown, assetHashes });

type Destination = { kind: 'new' } | { kind: 'merge'; archive: LoggedArchive };

type Plan = {
  conflicts: ImportConflict[];
  /** Conflicts that stop apply besides BLOCKING kinds: a log older than, forked from or unprovable against one held. */
  refusals: ImportConflict[];
  diagnostics: Diagnostic[];
  build: (deps: Deps, importReceiptId: string) => ImportCommit;
};

/** The logs a restore writes and the identity row, in the commit's members. Nothing for a format 1 file. */
const logMembers = (staged: Staged, plan: Pick<LogPlan, 'logs' | 'logRows' | 'identity'>) => (staged.body.v === 2 ? { logs: plan.logs, logRows: plan.logRows, identity: plan.identity } : {});

/** The certificates `hashes` name, epoch zero first. */
const chainOf = (hashes: readonly string[], authorities: readonly StoredAuthority[]): AuthorityCertificate[] => {
  const byHash = new Map(authorities.map((a) => [a.hash, a.certificate]));
  return hashes.map((h) => byHash.get(h)!);
};

/** The closes a format 2 file carries, before they are judged. */
const fileCloses = (staged: Staged): Close[] => (staged.body.v === 2 ? (staged.body.identity?.closed ?? []) : []);

/** A file's settings that differ from the record its written log names are kept unsigned, waiting for a signature like a rename made here (29.8); the preview says so. */
const settingsNote = (publication: LocalPublication): ImportConflict => ({
  kind: 'history',
  localId: null,
  identity: publication.publicationId,
  message: `"${publication.title}" has other settings in this backup. They are not signed.`,
});

/** The record a log written by this restore names for `publicationId`, or null. */
const writtenRecord = (logs: LogPlan, publicationId: string): PublicationRecord2 | null => logs.logs.find((s) => s.continuation.head.publicationId === publicationId)?.continuation.publication ?? null;

async function projectHolding(store: CustodyStore, publisherId: string): Promise<string | null> {
  const projects = await store.listProjects();
  if (projects.kind !== 'ok') throw new ApiFailure(fromStorage(projects));
  for (const { id } of projects.value) {
    const loaded = await store.project(id).load();
    if (loaded.kind === 'ok' && loaded.value?.publisher?.publisherId === publisherId) return id;
  }
  return null;
}

function receiptOf(staged: Staged, strategy: 'new' | 'merge', importReceiptId: string, importedAt: string, renamedDrafts: { imported: string; stored: string }[]) {
  const { metadata, receipts } = staged.body;
  return { importReceiptId, checksum: staged.checksum, importedAt, strategy, source: { projectId: metadata.id, revision: metadata.revision }, renamedDrafts, receipts };
}

/**
 * What a restore stores that cannot be undone by a sweep: the records, less those of editions this
 * project already dropped after they expired (MP2-156). A backup taken before the expiry names them;
 * the row stays pruned (the held row wins in planLogs), and their content must not return.
 */
function recordsToStore(staged: Staged, archive: LoggedArchive | null, dropped: ReadonlySet<string>): HashedRecord[] {
  // Also the editions of logs this restore leaves out (closed, or unsigned over a proven log): their content is not stored.
  const pruned = new Set([...(archive?.logRows ?? []).flatMap((entry) => entry.rows.filter(isPruned).map((row) => row.editionHash)), ...dropped]);
  const named = new Set([
    ...staged.body.drafts.flatMap((d) => d.assetHashes),
    ...(archive?.drafts ?? []).flatMap((d) => d.assetHashes),
    ...staged.snapshots.flatMap((s) => s.stored.recordProofs.map((p) => p.hash)),
  ]);
  return withoutPruned(staged.body.records as HashedRecord[], pruned, named);
}

const immutables = (staged: Staged, archive: LoggedArchive | null, dropped: ReadonlySet<string>) => ({
  records: recordsToStore(staged, archive, dropped),
  authorities: staged.authorities,
  snapshots: staged.snapshots,
});

/** A browser that holds no publisher takes the file's, and its key history: what counts under it is signed state from then on (29.8). */
const fileKept = (staged: Staged): Kept | null => (staged.publisherRecord ? { record: staged.publisherRecord, chain: chainOf(staged.selectedHashes, staged.authorities) } : null);

async function planNew(deps: Deps, staged: Staged): Promise<Plan> {
  const { body } = staged;
  const conflicts: ImportConflict[] = [];
  const holder = body.publisher ? await projectHolding(deps.store, body.publisher.publisherId) : null;
  if (holder) {
    conflicts.push({ kind: 'id', localId: holder, identity: body.publisher!.publisherId, message: 'This browser already has this publisher. Restore into its project instead of a new one.' });
  }
  const kept = fileKept(staged);
  const logs = await planLogs(await judgeLogs(staged.logs, fileCloses(staged), kept, deps.profile), null, kept?.chain ?? []);
  const publications = body.publications.filter((p) => !logs.closed.has(p.publicationId) && !logs.leftOut.has(p.publicationId));
  for (const publication of publications) {
    const record = writtenRecord(logs, publication.publicationId);
    if (record && !settingsMatch(publication, record)) conflicts.push(settingsNote(publication));
  }
  conflicts.push(...logs.notes);
  return {
    conflicts,
    refusals: [],
    diagnostics: [NO_PASSKEY],
    build: (deps, importReceiptId) => {
      const now = deps.now();
      return {
        target: { kind: 'new', metadata: { ...body.metadata, id: newLocalId(deps), revision: 1, updatedAt: now } },
        publisher: body.publisher,
        publications,
        drafts: body.drafts.filter((d) => d.publicationId === null || publications.some((p) => p.publicationId === d.publicationId)),
        ...immutables(staged, null, logs.dropped),
        ...logMembers(staged, logs),
        receipt: receiptOf(staged, 'new', importReceiptId, now, []),
      } satisfies LoggedCommit;
    },
  };
}

async function planMerge(deps: Deps, staged: Staged, archive: LoggedArchive): Promise<Plan> {
  const { body } = staged;
  const conflicts: ImportConflict[] = [];
  const diagnostics = [NO_PASSKEY];
  const local = archive.publisher;
  const imported = body.publisher;

  // The key history every proof and close in the file is judged under (29.8): this browser's, or the file's longer one
  // when this browser's signing key stays active in it (29.5); a browser with no publisher takes the file's. What this
  // browser holds is judged under its own history whenever the file's is not taken, a file with no publisher included.
  const held = local ? chainOf(localBranch(archive), archive.authorities) : [];
  let kept: Kept | null = null;
  let publisher: LocalPublisher | null = null;
  if (imported && local && local.publisherId !== imported.publisherId) {
    conflicts.push({ kind: 'id', localId: archive.metadata.id, identity: imported.publisherId, message: 'This project belongs to another publisher. Restore the backup as a new project.' });
  } else if (imported && !local) {
    publisher = imported;
    kept = fileKept(staged);
  } else if (imported && local) {
    const ours = localBranch(archive);
    const theirs = staged.selectedHashes;
    kept = { record: staged.publisherRecord!, chain: held };
    const known = new Set(local.credentials.map((c) => c.keyId));
    const credentials = [...local.credentials, ...imported.credentials.filter((c) => !known.has(c.keyId))];
    if (extends_(theirs, ours) && theirs.length > ours.length && !isActive(signingKey(held, local), chainOf(theirs, staged.authorities))) {
      conflicts.push({ kind: 'authority', localId: archive.metadata.id, identity: imported.selectedAuthorityHash, message: 'This backup removes the passkey this browser signs with. Nothing was changed.' });
    } else if (extends_(theirs, ours)) {
      if (theirs.length > ours.length) diagnostics.push(info('passkey-history-newer', 'The backup has newer passkey changes. This project will use them.'));
      publisher = { ...local, selectedAuthorityHash: imported.selectedAuthorityHash, credentials };
      kept = fileKept(staged);
    } else if (extends_(ours, theirs)) {
      publisher = { ...local, credentials };
    } else {
      conflicts.push({
        kind: 'authority',
        localId: archive.metadata.id,
        identity: imported.selectedAuthorityHash,
        message: 'The backup and this browser changed the passkeys in different ways. Choose which history to keep before restoring.',
      });
    }
  }

  const records = new Map(body.records.map((r) => [r.hash, r.record as ContentRecord]));
  // Version 2: a log on either side decides its publication's head; the version 1 head rule below must not move it.
  const logs = await planLogs(await judgeLogs(staged.logs, fileCloses(staged), kept, deps.profile), archive, kept?.chain ?? held);
  let advanced = false;
  const localPublications = new Map(archive.publications.map((p) => [p.publicationId, p]));
  const publications: LocalPublication[] = [];
  for (const publication of body.publications) {
    if (logs.closed.has(publication.publicationId)) continue;
    const ours = localPublications.get(publication.publicationId);
    const followed = logs.followed.get(publication.publicationId);
    const heldLog = archive.logs?.find((state) => state.continuation.head.publicationId === publication.publicationId);
    const backupLog = staged.logs.find((v) => v.state.continuation.head.publicationId === publication.publicationId);
    const record = writtenRecord(logs, publication.publicationId);
    if (!ours) {
      if (logs.leftOut.has(publication.publicationId)) continue;
      publications.push(publication);
      if (record && !settingsMatch(publication, record)) conflicts.push(settingsNote(publication));
    } else if (heldLog && backupLog) {
      // Two logs: the log relation decides, and settings follow it as adopt.ts's absorbCandidate does. Local
      // settings that match the held record take the backup's; unsigned local edits stay for the next head.
      // The file's own unsigned settings, when this browser has none, wait for a signature like a rename made here,
      // also when the file's log has the head held here and nothing of it is written (29.8).
      const target = followed && record
        ? { record, head: followed.head, frozen: followed.frozen }
        : logs.same.has(publication.publicationId) ? { record: heldLog.continuation.publication, head: ours.head, frozen: ours.frozenPublicationHash } : null;
      if (target) {
        const follows = settingsMatch(ours, heldLog.continuation.publication) && !settingsMatch(ours, target.record);
        let settings = follows ? { ...followRecord(ours, target.record), settingsRevision: ours.settingsRevision + 1 } : ours;
        if (settingsMatch(settings, target.record) && !settingsMatch(publication, target.record)) {
          const { expiry: _, ...rest } = settings;
          const { title, description, branding, expiry } = publication;
          settings = { ...rest, title, description, branding, ...(expiry === undefined ? {} : { expiry }), settingsRevision: ours.settingsRevision + 1 };
          conflicts.push(settingsNote(publication));
        }
        if (followed || settings !== ours) publications.push({ ...settings, head: target.head, frozenPublicationHash: target.frozen });
      }
    } else if (!same(settingsOf(ours), settingsOf(publication))) {
      conflicts.push({ kind: 'settings', localId: null, identity: publication.publicationId, message: `"${publication.title}" has different settings here. Restore the backup as a new project.` });
    } else if (logs.settled.has(publication.publicationId)) {
      if (followed) publications.push({ ...ours, head: followed.head, frozenPublicationHash: followed.frozen });
      else if (!staged.logs.some((v) => v.state.continuation.head.publicationId === publication.publicationId)) noteHeldLog(logs, archive, publication);
    } else if (publication.head !== null && descends(records, publication.head, ours.head)) {
      // The backup is strictly ahead on this publication: continue from its head, or the next edition would fork.
      publications.push({ ...ours, head: publication.head, frozenPublicationHash: publication.frozenPublicationHash });
      advanced = true;
    } else if (ours.head !== publication.head && !(ours.head !== null && descends(records, ours.head, publication.head))) {
      conflicts.push({ kind: 'history', localId: null, identity: publication.publicationId, message: `"${publication.title}" has other issues here. This browser's newest issue stays selected.` });
    }
  }

  const localDrafts = new Map(archive.drafts.map((d) => [d.id, d]));
  // A draft comes with its publication: not for one closed, nor for one new here whose log was left out.
  const comesWith = ({ publicationId: id }: Draft) => id === null || (localPublications.has(id) ? !logs.closed.has(id) : publications.some((p) => p.publicationId === id));
  const incoming = body.drafts.filter(comesWith);
  const clashes = incoming.filter((d) => localDrafts.has(d.id) && !same(draftContent(localDrafts.get(d.id)!), draftContent(d)));
  for (const draft of clashes) {
    conflicts.push({ kind: 'draft', localId: draft.id, identity: null, message: `The draft "${draft.title || 'Untitled'}" differs here. The backup's copy is kept as a separate draft.` });
  }
  const selected = archive.metadata.selectedSnapshotHash;
  const nextSelected = advanced || selected === null ? body.metadata.selectedSnapshotHash : selected;
  if (!advanced && selected !== null && body.metadata.selectedSnapshotHash !== null && selected !== body.metadata.selectedSnapshotHash) {
    conflicts.push({ kind: 'history', localId: null, identity: body.metadata.selectedSnapshotHash, message: "The backup's latest catalog differs from this browser's. This browser's stays selected." });
  }

  conflicts.push(...logs.refusals, ...logs.notes);
  const identity = logs.removal ? { ...logs.identity, closed: logs.removal.closes.reduce(withClosed, logs.identity.closed) } : logs.identity;
  return {
    conflicts,
    refusals: logs.refusals,
    diagnostics,
    build: (deps, importReceiptId) => {
      const renamed = clashes.map((d) => ({ imported: d.id, stored: newLocalId(deps) }));
      const storedId = new Map(renamed.map((r) => [r.imported, r.stored]));
      const drafts = incoming.filter((d) => !localDrafts.has(d.id) || storedId.has(d.id)).map((d) => ({ ...d, id: storedId.get(d.id) ?? d.id }));
      return {
        target: { kind: 'merge', projectId: archive.metadata.id, expectedRevision: archive.metadata.revision, selectedSnapshotHash: nextSelected },
        publisher,
        publications,
        drafts,
        ...immutables(staged, archive, logs.dropped),
        ...logMembers(staged, { ...logs, identity }),
        // A close in the file that counts removes the publication here with its data, in the import's one transaction (29.4, 29.8).
        ...(logs.removal ? { remove: logs.removal.ids } : {}),
        receipt: receiptOf(staged, 'merge', importReceiptId, deps.now(), renamed),
      } satisfies LoggedCommit;
    },
  };
}

const previewDigestOf = async (checksum: string, strategy: string, destinationProjectId: string | null, destinationRevision: number) =>
  encodeBase64Url(await sha256(new TextEncoder().encode(`manifest:import-preview:1\u0000${canonicalize({ checksum, strategy, destinationProjectId, destinationRevision })}`)));

async function destinationOf(deps: Deps, params: ImportParams): Promise<Destination> {
  if (params.strategy === 'new') return { kind: 'new' };
  const archive = await readArchive(deps.store, params.destinationProjectId!).catch((error: unknown) => {
    if (error instanceof ApiFailure) fail('INVALID_ARGUMENT', 'no such project', { fieldPath: '/params/destinationProjectId', diagnosticCode: 'project-not-found' });
    throw error;
  });
  if (archive.metadata.revision !== params.expectedRevision) {
    fail('STALE_REVISION', `the project is at revision ${archive.metadata.revision}`, { fieldPath: '/params/expectedRevision', diagnosticCode: 'stale-revision' });
  }
  return { kind: 'merge', archive };
}

/**
 * DESIGN 33.4: the publisher and the selected key history a backup file names, from its staging (every
 * record, hash and chain checked as an import checks them), with nothing stored. Null when the file
 * names no publisher. A login on a gate that holds no account counts the file by them, or does not.
 */
export async function backupClaim(bytes: string, profile: Host['profile']): Promise<{ publisher: PublisherRecord; chain: AuthorityCertificate[] } | null> {
  const staged = await stage(bytes, profile, headerFor(2));
  return staged.publisherRecord ? { publisher: staged.publisherRecord, chain: chainOf(staged.selectedHashes, staged.authorities) } : null;
}

export async function importProject(deps: Deps, params: ImportParams): Promise<ImportResult> {
  const staged = await stage(params.bytes, deps.profile, headerFor(deps.format));
  const destination = await destinationOf(deps, params);
  const plan = destination.kind === 'new' ? await planNew(deps, staged) : await planMerge(deps, staged, destination.archive);
  const destinationRevision = destination.kind === 'new' ? 0 : destination.archive.metadata.revision;
  const { body } = staged;
  const summary: ImportSummary = {
    previewDigest: await previewDigestOf(staged.checksum, params.strategy, params.destinationProjectId, destinationRevision),
    destinationRevision,
    publisherIds: body.publisher ? [body.publisher.publisherId] : [],
    counts: (({ records, snapshots, drafts, publications, items }) => ({ records, snapshots, drafts, publications, items }))(body.inventory.counts),
    conflicts: plan.conflicts,
    diagnostics: plan.diagnostics,
  };
  if (params.mode === 'preview') return { mode: 'preview', summary };

  if (params.previewDigest !== summary.previewDigest) {
    fail('INVALID_ARGUMENT', 'the preview was made for another file or destination; preview again', { fieldPath: '/params/previewDigest', diagnosticCode: 'preview-mismatch', resolution: 'preview-again' });
  }
  const blocking = [...plan.conflicts.filter((c) => BLOCKING.has(c.kind)), ...plan.refusals];
  if (blocking.length > 0) {
    fail('IMPORT_CONFLICT', blocking.map((c) => c.message).join(' ').slice(0, 2048), { diagnosticCode: plan.refusals.length > 0 && blocking[0] === plan.refusals[0] ? 'conflict-log' : `conflict-${blocking[0]!.kind}`, resolution: 'review-preview' });
  }
  const importReceiptId = newLocalId(deps);
  const committed = await deps.store.commitImport(plan.build(deps, importReceiptId));
  if (committed.kind === 'conflict' && 'reason' in committed.conflict && committed.conflict.reason === 'occupied') {
    fail('IMPORT_CONFLICT', 'This browser already has this publisher. Restore into its project instead of a new one.', { diagnosticCode: 'conflict-id', resolution: 'review-preview' });
  }
  if (committed.kind !== 'ok') throw new ApiFailure(fromStorage(committed));
  const { projectId, revision } = committed.value;
  return { mode: 'apply', summary, projectId, revision, importReceiptId };
}
