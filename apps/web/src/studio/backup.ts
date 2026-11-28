/**
 * Backing a project up to a .manifest-project file and restoring one (DATA.md MP-LOC-004 to
 * MP-LOC-006), for Studio's screens. Each function returns a plain state the screen shows with
 * its `message`; none throws for an expected failure. The file never holds a passkey.
 *
 *   downloadBackup(service, projectId)   ─▶ { kind: 'saved' } | { kind: 'failed' }
 *   previewRestore(service, file, profile) ─▶ { kind: 'ready', canRestore } | { kind: 'refused' }
 *   applyRestore(service, preview)       ─▶ { kind: 'restored' } | { kind: 'failed' }
 *
 * previewRestore picks the destination itself: a new project, or the project of this browser
 * that already holds the file's publisher (for example after "Use a passkey you already have").
 */
import { decodeBase64Url, encodeBase64Url, type AuthorityCertificate, type VerifierProfile } from '@manifest/protocol';
import type { ApiError, AuthorService, DataOf, OperationName, ParamsOf } from '@manifest/core';
import { BACKUP_LIMITS, backupClaim } from '@manifest/core/custody';

type ImportSummary = Extract<DataOf['project.import'], { mode: 'preview' }>['summary'];
export type ImportConflict = ImportSummary['conflicts'][number];

/** Shown beside the backup and restore actions. Explanations live in the docs (rule 9). */
export const BACKUP_COPY = {
  saved: (filename: string) => `Saved ${filename}.`,
  asNew: 'Adds these to this browser.',
  intoExisting: 'Adds what is missing here and keeps the rest.',
  restored: 'Restored.',
  /** A head taken from the passkey's value lacks its proof (27.4): its first share or a publish signs it. */
  signFirst: (title: string) => `Share or publish to “${title}” first, then back up.`,
} as const;

export type BackupState = { kind: 'saved'; filename: string; byteLength: number; message: string } | { kind: 'failed'; error: ApiError; message: string };

export type RestorePreview =
  | {
      kind: 'ready';
      /** False while a conflict blocks the restore; `blocking` says which. */
      canRestore: boolean;
      strategy: 'new' | 'merge';
      destinationProjectId: string | null;
      expectedRevision: number;
      bytes: string;
      summary: ImportSummary;
      /** The counts of what the file holds, then one line on where it goes. */
      lines: string[];
      blocking: ImportConflict[];
      /** Differences that do not block: both copies of a draft are kept, this browser's latest edition stays. */
      notes: ImportConflict[];
    }
  | { kind: 'refused'; error: ApiError | null; message: string };

export type RestoreResult = { kind: 'restored'; projectId: string; revision: number; publisherId: string | null; message: string } | { kind: 'failed'; error: ApiError; message: string };

const BLOCKING = new Set(['id', 'settings', 'authority']);
const MIB = 1024 * 1024;

class CallError extends Error {
  constructor(readonly error: ApiError) {
    super(error.message);
  }
}

async function call<Op extends OperationName>(service: AuthorService, operation: Op, params: ParamsOf<Op>): Promise<DataOf[Op]> {
  const response = await service.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
  if (!response.ok) throw new CallError(response.error);
  return response.data;
}

/** S1 (DESIGN 33.9): the file's key history names a key or a passkey another publisher here holds. */
export const SHARED_KEY = 'Another publisher here uses this passkey. Use another browser profile for it.';

/** The sentence for a refused file or a failed restore. Every one of them changed nothing. */
export function restoreMessage(error: ApiError): string {
  switch (error.diagnosticCode) {
    case 'shared-key':
      return SHARED_KEY;
    case 'collection-backup':
      return 'This is not a Studio backup. Nothing was changed.';
    case 'preview-mismatch':
      return 'The file changed. Choose it again.';
  }
  switch (error.code) {
    case 'INVALID_ENCODING':
    case 'INVALID_ARGUMENT':
      return 'This file is not a Studio backup, or it is damaged. Nothing was changed.';
    case 'INVALID_PROOF':
      return 'This backup is damaged. Nothing was changed.';
    case 'MISSING_CONTENT':
      return 'This backup is incomplete. Nothing was changed.';
    case 'UNSAFE_CONTENT':
      return 'This backup has content Studio does not allow. Nothing was changed.';
    case 'SIZE_LIMIT':
      return 'This file is larger than a backup can be. Nothing was changed.';
    case 'UNSUPPORTED_VERSION':
      return 'A newer Studio made this backup. Reload Studio, then try again.';
    case 'STALE_REVISION':
      return 'Studio changed in another tab. Choose the file again.';
    case 'IMPORT_CONFLICT':
      console.warn(error.code, error.message);
      return 'This backup could not be restored. Nothing was changed.';
    case 'STORAGE_QUOTA':
      return 'This browser is out of space. Free some, then try again.';
    case 'STORAGE_UNAVAILABLE':
      return 'Storage is not available. Nothing was changed.';
    default:
      console.warn(error.code, error.message);
      return 'This backup could not be restored. Nothing was changed.';
  }
}

/** The backup file's bytes and name, without saving it anywhere. */
export async function backupFile(service: AuthorService, projectId: string): Promise<{ bytes: Uint8Array; filename: string } | { error: ApiError }> {
  const exportAt = async () => {
    const { revision } = await call(service, 'project.open', { projectId });
    return call(service, 'project.export', { projectId, expectedRevision: revision });
  };
  try {
    // An autosave can land between the read and the export, so a stale revision is tried once more.
    const file = await exportAt().catch((error: unknown) => {
      if (error instanceof CallError && error.error.code === 'STALE_REVISION') return exportAt();
      throw error;
    });
    return { bytes: decodeBase64Url(file.bytes), filename: file.filename };
  } catch (error) {
    if (error instanceof CallError) return { error: error.error };
    throw error;
  }
}

/** Saves bytes as a download through a temporary link. */
export function saveDownload(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Long enough for the browser to start the download; the URL is then released.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function backupMessage(error: ApiError): string {
  if (error.code === 'SIZE_LIMIT') return 'Too much for one backup file. No file was made.';
  if (error.code === 'STORAGE_UNAVAILABLE') return 'Storage is not available. Try again.';
  console.warn(error.code, error.message);
  return 'The backup could not be made. Try again.';
}

/** The title of the first publication whose head lacks its proof here, or null. */
async function unsignedTitle(service: AuthorService, projectId: string): Promise<string | null> {
  const identity = await service.call2({ apiVersion: 1, operation: 'identity.read', requestId: crypto.randomUUID(), params: { projectId } });
  const first = identity.ok ? identity.data.unsigned[0] : undefined;
  if (first === undefined) return null;
  const listed = await service.call2({ apiVersion: 1, operation: 'publication.list', requestId: crypto.randomUUID(), params: { projectId, cursor: null, limit: 50 } });
  const item = listed.ok ? listed.data.items.find((p) => p.publicationId === first) : undefined;
  return item ? (item.publication?.title ?? item.title) : null;
}

/**
 * Makes the backup file and saves it. `save` defaults to a download. A backup cannot carry a head
 * taken from the passkey's value without its proof (`backup-log-unsigned`): the message names that
 * publication, whose first share or next publish signs it.
 */
export async function downloadBackup(service: AuthorService, projectId: string, save: (bytes: Uint8Array, filename: string) => void = saveDownload): Promise<BackupState> {
  const file = await backupFile(service, projectId);
  if ('error' in file) {
    const title = file.error.diagnosticCode === 'backup-log-unsigned' ? await unsignedTitle(service, projectId).catch(() => null) : null;
    return { kind: 'failed', error: file.error, message: title === null ? backupMessage(file.error) : BACKUP_COPY.signFirst(title) };
  }
  save(file.bytes, file.filename);
  return { kind: 'saved', filename: file.filename, byteLength: file.bytes.length, message: BACKUP_COPY.saved(file.filename) };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What the file holds, as short counts: "3 drafts", "1 publication". The summary's counts are the
 * spec's (spec/schemas/api.schema.json), whose `snapshots` a backup made now leaves at 0: its
 * editions are publication log rows, which the summary does not count. So no edition count is shown.
 */
export function contentsOf(summary: ImportSummary): string[] {
  const { drafts, publications } = summary.counts;
  return [plural(drafts, 'draft', 'drafts'), plural(publications, 'publication', 'publications')];
}

/** One line for a conflict that blocks the restore. Nothing was changed. */
export function blockedMessage(conflict: ImportConflict): string {
  switch (conflict.kind) {
    // Core raises two: a key list that no longer lists the passkey this browser signs with, and two key lists that differ.
    case 'authority':
      return conflict.message.startsWith('This backup removes the passkey') ? 'This backup does not list the passkey this browser uses. Nothing was changed.' : 'The passkeys changed both here and in this backup. Nothing was changed.';
    case 'settings':
      return 'A publication has different settings here. Nothing was changed.';
    default:
      return 'This backup was made with another passkey. Nothing was changed.';
  }
}

type Destination = { strategy: 'new' | 'merge'; destinationProjectId: string | null; expectedRevision: number };

async function preview(service: AuthorService, bytes: string, to: Destination) {
  const data = await call(service, 'project.import', { bytes, mode: 'preview', previewDigest: null, ...to });
  if (data.mode !== 'preview') throw new Error('expected a preview');
  return data.summary;
}

const keysOf = (chain: readonly AuthorityCertificate[]) => chain.flatMap((c) => c.body.activeKeys.flatMap((k) => [k.keyId, k.credentialId]));

/**
 * S1 before Restore (DESIGN 33.9): whether the file's selected key history names, in any epoch, a key or
 * a passkey that another project here names. The commit refuses such a restore (`shared-key`); this says
 * so before the person taps Restore.
 */
async function sharesKey(service: AuthorService, bytes: string, profile: VerifierProfile, destination: string | null): Promise<boolean> {
  const claim = await backupClaim(bytes, profile);
  if (!claim) return false;
  const ours = new Set(keysOf(claim.chain));
  let cursor: string | null = null;
  do {
    const listed: DataOf['project.list'] = await call(service, 'project.list', { cursor, limit: 50 });
    for (const { projectId } of listed.items) {
      if (projectId === destination) continue;
      const { selectedAuthorityChain } = await call(service, 'publisher.read', { projectId });
      if (keysOf(selectedAuthorityChain).some((id) => ours.has(id))) return true;
    }
    cursor = listed.nextCursor;
  } while (cursor !== null);
  return false;
}

/** Reads and checks the chosen file and says what restoring it would do. Nothing is written. */
export async function previewRestore(service: AuthorService, file: Blob, profile: VerifierProfile): Promise<RestorePreview> {
  if (file.size > BACKUP_LIMITS.compressedBytes) {
    return { kind: 'refused', error: null, message: `This file is larger than a backup can be (${BACKUP_LIMITS.compressedBytes / MIB} MB). Nothing was changed.` };
  }
  const bytes = encodeBase64Url(new Uint8Array(await file.arrayBuffer()));
  try {
    let to: Destination = { strategy: 'new', destinationProjectId: null, expectedRevision: 0 };
    let summary = await preview(service, bytes, to);
    const holder = summary.conflicts.find((c) => c.kind === 'id' && c.localId !== null);
    if (holder) {
      const { revision } = await call(service, 'project.open', { projectId: holder.localId! });
      to = { strategy: 'merge', destinationProjectId: holder.localId, expectedRevision: revision };
      summary = await preview(service, bytes, to);
    }
    if (await sharesKey(service, bytes, profile, to.destinationProjectId)) return { kind: 'refused', error: null, message: SHARED_KEY };
    const blocking = summary.conflicts.filter((c) => BLOCKING.has(c.kind));
    return {
      kind: 'ready',
      canRestore: blocking.length === 0,
      ...to,
      bytes,
      summary,
      lines: [...contentsOf(summary), to.strategy === 'new' ? BACKUP_COPY.asNew : BACKUP_COPY.intoExisting],
      blocking,
      notes: summary.conflicts.filter((c) => !BLOCKING.has(c.kind)),
    };
  } catch (error) {
    if (error instanceof CallError) return { kind: 'refused', error: error.error, message: restoreMessage(error.error) };
    throw error;
  }
}

/** Restores exactly what previewRestore checked, in one step, or nothing. */
export async function applyRestore(service: AuthorService, checked: Extract<RestorePreview, { kind: 'ready' }>): Promise<RestoreResult> {
  try {
    const data = await call(service, 'project.import', {
      bytes: checked.bytes,
      mode: 'apply',
      strategy: checked.strategy,
      destinationProjectId: checked.destinationProjectId,
      expectedRevision: checked.expectedRevision,
      previewDigest: checked.summary.previewDigest,
    });
    if (data.mode !== 'apply' || data.projectId === null) throw new Error('expected an applied restore');
    return { kind: 'restored', projectId: data.projectId, revision: data.revision, publisherId: data.summary.publisherIds[0] ?? null, message: BACKUP_COPY.restored };
  } catch (error) {
    if (error instanceof CallError) return { kind: 'failed', error: error.error, message: restoreMessage(error.error) };
    throw error;
  }
}
