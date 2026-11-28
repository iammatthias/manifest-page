/**
 * A project in a directory: the command line's implementation of core's storage port. One
 * directory holds one project, one publisher and their publications, drafts, preparations, signed
 * snapshots and receipts, in `manifest-project.json`.
 *
 * Every write takes the directory's lock (lock.ts) across the whole read-check-write, rereads the
 * file under it, checks the revisions the caller expects, and replaces the file atomically (a
 * private temporary file, then rename). `init` creates the file exclusively: it never replaces a
 * project. Every value read or written passes the same shapes the browser adapter applies
 * (`@manifest/adapters-browser/local-data`), and test/store-conformance.test.ts runs one suite
 * against both stores. Expected file-system failures return as storage outcomes.
 *
 * It also implements core's ProjectLogPort (linked passkeys, DESIGN section 24): per publication the head
 * state and the head proof the identity key made, the identity row, its edition rows, head preparations and head receipts, all in the same file and the same
 * lock. One `commitLog` is one compare-and-commit of that file. The file holds public material
 * only. Private keys are in the operating system's key store.
 */
import { existsSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  authorityCertificate2,
  draft as draftShape,
  hashedRecord,
  hashedSnapshot,
  headPreparation as headPreparationShape,
  headReceipt as headReceiptShape,
  importReceipt,
  localId,
  localPublication,
  logRow as logRowShape,
  localPublisher,
  pendingCredential,
  preparation as preparationShape,
  projectMetadata,
  publisherRecord,
  receipt as receiptShape,
  storedAuthority,
  identityRow as identityRowShape,
  storedLog as storedLogShape,
  publicationLogState as logStateShape,
  hash as hashShape,
} from '@manifest/adapters-browser/local-data';
import { array, literal, nullable, object, pattern, ShapeError, text, type Shape } from '@manifest/adapters-browser/shape';
import { canonicalize, recordHash, snapshotHash, type JsonValue, type Snapshot } from '@manifest/protocol';
import { headHash, recordHash2 } from '@manifest/protocol/v2';
import type {
  Committed,
  IdentityRow,
  Draft,
  HeadPreparation,
  HeadReceipt,
  LogCommit,
  LogCommitted,
  LogRow,
  ProjectLogPort,
  PruneInput,
  Pruned,
  PublicationLogState,
  DraftInput,
  Failure,
  HashedRecord,
  HashedSnapshot,
  LocalPublication,
  LocalPublisher,
  Outcome,
  Preparation,
  ProjectMetadata,
  ProjectStorePort,
  PublicationCommit,
  PublicationInput,
  Receipt,
  Saved,
  StoredAuthority,
  StudioStorePort,
} from '@manifest/core';
import type { AuthorityCommit, CustodyStorePort, ImportCommit, ImportReceipt, PendingCredential, ProjectArchive } from '@manifest/core/custody';
import type { AssetChange, DraftAssetsPort } from '@manifest/core/assets';

import type { FoundedSoftwarePublisher } from '@manifest/core/signer';
import { isHeld, lock, lockSync, type Busy } from './lock';
import { FILE_CAPS, readCappedText } from './files';
import { deletionsMade, earlier, earliestExpiry, earliestOf, logReferences, prune, withoutPublications } from './prune';

export const PROJECT_FILE = 'manifest-project.json';
export const LOCK_FILE = 'manifest-project.lock';
/** Held for one signing ceremony, from rechecking a preparation to its commit (API.md MP-API-013). */
export const CEREMONY_FILE = 'manifest-ceremony.lock';
/** Writes take milliseconds; a writer waits this long for another before reporting `locked`. */
const WRITE_WAIT_MS = 10_000;
/** A ceremony can wait on a person reading the review; another waits this long for it. */
const CEREMONY_WAIT_MS = 10 * 60_000;

/** The verifier profiles a credential can be made for. A closed set: no free-form origin. */
export const PROFILES = {
  production: { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' },
  staging: { origin: 'https://studio.staging.manifest.page', rpId: 'studio.staging.manifest.page' },
} as const;
export type ProfileName = keyof typeof PROFILES | `local:${number}`;

export function profileFor(name: ProfileName): { origin: string; rpId: string } {
  if (name === 'production' || name === 'staging') return PROFILES[name];
  const port = Number(name.slice('local:'.length));
  return { origin: `http://studio.manifest.localhost:${port}`, rpId: 'studio.manifest.localhost' };
}

export function parseProfile(text: string): ProfileName | null {
  if (text === 'production' || text === 'staging') return text;
  const local = /^local:(\d{1,5})$/.exec(text);
  return local && Number(local[1]) > 0 && Number(local[1]) < 65536 ? (text as ProfileName) : null;
}

/** The reader a profile's links open. */
export function readerFor(name: ProfileName): string {
  if (name === 'production') return 'https://manifest.page';
  if (name === 'staging') return 'https://staging.manifest.page';
  return `http://manifest.localhost:${name.slice('local:'.length)}`;
}

/** Which credential signs for this project, and for which verifier profile. Public data only. */
export type SignerReference = { adapter: 'software-credential'; vault: string; credentialId: string; profile: ProfileName };

export type State = {
  format: 'manifest-cli-project';
  v: 1;
  project: ProjectMetadata;
  publisher: LocalPublisher | null;
  signer: SignerReference | null;
  publications: Record<string, LocalPublication>;
  drafts: Record<string, Draft>;
  preparations: Record<string, Preparation>;
  receipts: Record<string, Receipt>;
  snapshots: Record<string, HashedSnapshot>;
  records: Record<string, HashedRecord>;
  authorities: Record<string, StoredAuthority>;
  /** Absent in files written before project restore existed. */
  imports?: Record<string, ImportReceipt>;
  pending?: PendingCredential | null;
  /**
   * Publication logs of the current format. Absent in files written before they existed; a file that has them
   * is refused by a build that predates them, which reports it damaged.
   * `logs`: per publication, the state and the hash of its head. `logRows`: per publication, its
   * edition rows by ascending sequence. A file an earlier build wrote (author heads) does not parse
   * and is reported damaged: nothing migrates from it.
   */
  logs?: Record<string, StoredLog>;
  /** The publisher's identity row (one per project); absent before the first write. */
  identity?: IdentityRow;
  logRows?: Record<string, LogRow[]>;
  headPreparations?: Record<string, HeadPreparation>;
  headReceipts?: Record<string, HeadReceipt>;
};

/**
 * `earliest`: a lower bound on the soonest expiresAt of the log's unpruned rows (ports/log.ts earliestExpiry); absent: not known yet.
 * `made`: the entries deleted in this store, by ascending sequence (ports/log.ts deletionsMade); absent: none.
 * `deleted`: a list builds before MP2-213 derived from the rows' marks; accepted so such a file loads, never read or written.
 */
export type StoredLog = { state: PublicationLogState; headHash: string; earliest?: string | null; made?: Array<{ sequence: number; editionHash: string }>; deleted?: Array<{ sequence: number; editionHash: string }> };

/** A JSON object keyed by each value's own identifier. */
function keyed<T>(value: Shape<T>, key: Shape<string>, idOf: (item: T) => string): Shape<Record<string, T>> {
  return {
    describe: { type: 'object', properties: {}, required: [] },
    parse(input, path = '') {
      if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new ShapeError(path, 'object');
      const out: Record<string, T> = {};
      for (const [name, item] of Object.entries(input)) {
        key.parse(name, `${path}.${name}`);
        const parsed = value.parse(item, `${path}.${name}`);
        if (idOf(parsed) !== name) throw new ShapeError(`${path}.${name}`, 'the key of this value');
        out[name] = parsed;
      }
      return out;
    },
  };
}

const signerReference = object({
  adapter: literal('software-credential'),
  vault: text(1, 128),
  credentialId: pattern('^[A-Za-z0-9_-]{2,1366}$'),
  profile: pattern<ProfileName>('^(production|staging|local:\\d{1,5})$'),
});

/** Edition rows by publication, each list in ascending sequence order with no repeated sequence. */
const rowsByPublication: Shape<Record<string, LogRow[]>> = {
  describe: { type: 'object', properties: {}, required: [] },
  parse(input, path = '') {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new ShapeError(path, 'object');
    const rows = array(logRowShape, 0, 65536);
    const out: Record<string, LogRow[]> = {};
    for (const [name, list] of Object.entries(input)) {
      hashShape.parse(name, `${path}.${name}`);
      const parsed = rows.parse(list, `${path}.${name}`);
      parsed.forEach((row, i) => {
        if (i > 0 && row.sequence <= parsed[i - 1]!.sequence) throw new ShapeError(`${path}.${name}[${i}]`, 'rows in ascending sequence order');
      });
      out[name] = parsed;
    }
    return out;
  },
};

const stateShape = object(
  {
    format: literal('manifest-cli-project'),
    v: literal(1),
    project: projectMetadata,
    publisher: nullable(localPublisher),
    signer: nullable(signerReference),
    publications: keyed(localPublication, hashShape, (p) => p.publicationId),
    drafts: keyed(draftShape, localId, (d) => d.id),
    preparations: keyed(preparationShape, hashShape, (p) => p.preparationId),
    receipts: keyed(receiptShape, localId, (r) => r.requestId),
    snapshots: keyed(hashedSnapshot, hashShape, (s) => s.hash),
    records: keyed(hashedRecord, hashShape, (r) => r.hash),
    authorities: keyed(storedAuthority, hashShape, (a) => a.hash),
  },
  {
    imports: keyed(importReceipt, localId, (i) => i.importReceiptId),
    pending: nullable(pendingCredential),
    logs: keyed(storedLogShape, hashShape, (l) => l.state.continuation.head.publicationId),
    identity: identityRowShape,
    logRows: rowsByPublication,
    headPreparations: keyed(headPreparationShape, hashShape, (p) => p.preparationId),
    headReceipts: keyed(headReceiptShape, localId, (r) => r.requestId),
  },
);

const ok = <T>(value: T): Outcome<T> => ({ kind: 'ok', value });
const conflict = (code: 'STALE_REVISION' | 'INVALID_PROOF' | 'REQUEST_CONFLICT' | 'STALE_PREPARATION', reason: string, object: string, target: Record<string, string> = {}): Failure => ({
  kind: 'conflict',
  conflict: { code, reason, target: { object, ...target } },
});
const unavailable = (reason: string): Failure => ({ kind: 'storage-error', error: { code: 'STORAGE_UNAVAILABLE', reason } });
const invalid = (reason: string): Failure => ({ kind: 'invalid', invalid: { code: 'INVALID_ARGUMENT', reason } });
const same = (a: unknown, b: unknown) => canonicalize(a as JsonValue) === canonicalize(b as JsonValue);
const errorCode = (error: unknown) => (typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown');

/** A value built from caller input, checked against its stored shape before it is written. */
function checkInput(shape: Shape<unknown>, value: unknown): Failure | null {
  try {
    shape.parse(value);
    return null;
  } catch (error) {
    if (error instanceof ShapeError) return invalid(error.message);
    throw error;
  }
}

/** A failed write, as the storage outcome core reads. A full disk is a quota failure. */
function writeFailure(error: unknown): Failure {
  const code = errorCode(error);
  if (code === 'ENOSPC' || code === 'EDQUOT') return { kind: 'storage-error', error: { code: 'STORAGE_QUOTA', reason: 'quota-exceeded' } };
  return unavailable('write-failed');
}

const busy = (result: Busy): Failure =>
  result.kind === 'failed' ? writeFailure({ code: result.code }) : unavailable(result.kind === 'unreadable' ? 'locked-unreadable' : 'locked');

/** The certificate must be this publisher's epoch-zero authority; the hashes are computed, never taken. */
async function checkFounding(founded: FoundedSoftwarePublisher): Promise<Failure | { publisherHash: string; authorityHash: string }> {
  // Epoch 0 may carry no approval (DESIGN 24.12).
  const malformed = checkInput(publisherRecord, founded.publisher) ?? checkInput(authorityCertificate2, founded.certificate);
  if (malformed) return malformed;
  const publisherHash = await recordHash(founded.publisher);
  const body = founded.certificate.body;
  if (body.publisherId !== founded.publisher.publisherId) return invalid('certificate is for another publisher');
  if (body.publisherHash !== publisherHash) return invalid('certificate names another publisher record');
  if (body.epoch !== 0 || body.previous !== null) return invalid('certificate is not epoch zero');
  return { publisherHash, authorityHash: await recordHash(body) };
}

/** The keys only the current format writes (State.logs and the rest). */
const VERSION_2_KEYS = ['logs', 'logRows', 'headPreparations', 'headReceipts', 'identity'] as const;

/** Whether a parsed project file holds any current-format data. An empty collection holds none. */
function holdsVersion2Data(file: unknown): boolean {
  if (typeof file !== 'object' || file === null) return false;
  return VERSION_2_KEYS.some((key) => {
    const value = (file as Record<string, unknown>)[key];
    return typeof value === 'object' && value !== null && Object.keys(value).length > 0;
  });
}

/** A record's hash by its version: records of the current format (a PublicationRecord2) hash under their own domain. */
const hashOf = (record: unknown): Promise<string> => ((record as { v?: unknown }).v === 2 ? recordHash2(record as never) : recordHash(record as never));

export class ProjectDirectory implements StudioStorePort, CustodyStorePort {
  readonly file: string;
  readonly lockFile: string;

  /**
   * `protocol` is the format this directory is opened for. The default, 2, has the log port and
   * reads both formats. Format 1 has no log port, so it can never write the log keys, and it
   * refuses a file that holds them.
   */
  constructor(
    readonly directory: string,
    private readonly now: () => string = () => new Date().toISOString(),
    private readonly protocol: 1 | 2 = 2,
  ) {
    this.file = join(directory, PROJECT_FILE);
    this.lockFile = join(directory, LOCK_FILE);
  }

  exists(): boolean {
    return existsSync(this.file);
  }

  /** True when the file holds data only the current format can read: a directory opened for the older format must leave it alone. */
  movedToVersion2(): boolean {
    try {
      const read = readCappedText(this.file, FILE_CAPS.project);
      return read.kind === 'ok' && holdsVersion2Data(JSON.parse(read.text));
    } catch {
      return false;
    }
  }

  /** The project file's size and cap when it is larger than any project can be, else null. */
  oversized(): { size: number; cap: number } | null {
    try {
      const { size } = statSync(this.file);
      return size > FILE_CAPS.project ? { size, cap: FILE_CAPS.project } : null;
    } catch {
      return null;
    }
  }

  /**
   * Creates the project file, under the lock and exclusively: the complete file is linked into
   * place, and linking fails when any project file exists, so a project is never replaced.
   */
  init(id: string, label: string): Outcome<ProjectMetadata> {
    const now = this.now();
    const project: ProjectMetadata = { id, label, revision: 0, createdAt: now, updatedAt: now, selectedSnapshotHash: null };
    const malformed = checkInput(projectMetadata, project);
    if (malformed) return malformed;
    if (this.exists()) return conflict('STALE_REVISION', 'occupied', 'project');
    try {
      mkdirSync(this.directory, { recursive: true });
    } catch (error) {
      return writeFailure(error);
    }
    const held = lockSync(this.lockFile, WRITE_WAIT_MS);
    if (!isHeld(held)) return busy(held);
    try {
      const state: State = { format: 'manifest-cli-project', v: 1, project, publisher: null, signer: null, publications: {}, drafts: {}, preparations: {}, receipts: {}, snapshots: {}, records: {}, authorities: {} };
      const temporary = this.#temporary();
      try {
        writeFileSync(temporary, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        linkSync(temporary, this.file);
      } catch (error) {
        return errorCode(error) === 'EEXIST' ? conflict('STALE_REVISION', 'occupied', 'project') : writeFailure(error);
      } finally {
        rmSync(temporary, { force: true });
      }
      return ok(project);
    } finally {
      held.release();
    }
  }

  #temporary = () => `${this.file}.${crypto.randomUUID()}.tmp`;

  /** Temporary project files a crashed writer left. Called under the lock, when no write is in progress. */
  #removeLeftovers() {
    try {
      for (const name of readdirSync(this.directory)) if (/^manifest-project\.json\.[0-9a-f-]{36}\.tmp$/.test(name)) rmSync(join(this.directory, name), { force: true });
    } catch {}
  }

  /** The parsed and checked file, or a storage failure. Reading takes no lock: the file is replaced whole by rename. */
  #read(): State | Failure {
    let text: string;
    try {
      const read = readCappedText(this.file, FILE_CAPS.project);
      if (read.kind === 'too-large') return unavailable('too-large');
      text = read.text;
    } catch (error) {
      return unavailable(errorCode(error) === 'ENOENT' ? 'no-project' : 'read-failed');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return unavailable('damaged');
    }
    if (this.protocol === 1 && holdsVersion2Data(parsed)) return unavailable('moved-to-version-2');
    try {
      return stateShape.parse(parsed) as State;
    } catch (error) {
      return unavailable('damaged');
    }
  }

  /** Replaces the file whole. The temporary file is private and removed on failure. */
  #write(state: State): Failure | null {
    const text = JSON.stringify(state, null, 2) + '\n';
    // Never write a file the next read would refuse.
    if (Buffer.byteLength(text) > FILE_CAPS.project) return unavailable('too-large');
    const temporary = this.#temporary();
    try {
      writeFileSync(temporary, text, { mode: 0o600, flag: 'wx' });
      renameSync(temporary, this.file);
      return null;
    } catch (error) {
      try {
        unlinkSync(temporary);
      } catch {}
      return writeFailure(error);
    }
  }

  /** Runs one read-check-write under the lock. `body` returns the value and the state to write, or a failure. */
  async #transact<T>(body: (state: State) => Promise<{ value: T; next: State | null; remove?: true } | Failure>): Promise<Outcome<T>> {
    const held = await lock(this.lockFile, WRITE_WAIT_MS);
    if (!isHeld(held)) return busy(held);
    try {
      this.#removeLeftovers();
      const state = this.#read();
      if ('kind' in state) return state;
      const result = await body(state);
      if ('kind' in result) return result;
      if (result.remove) {
        try {
          rmSync(this.file);
        } catch (error) {
          return writeFailure(error);
        }
      } else if (result.next) {
        const failed = this.#write(result.next);
        if (failed) return failed;
      }
      return ok(result.value);
    } finally {
      held.release();
    }
  }

  async #view<T>(read: (state: State) => T): Promise<Outcome<T>> {
    const state = this.#read();
    return 'kind' in state ? state : ok(read(state));
  }

  signer(): Promise<Outcome<SignerReference | null>> {
    return this.#view((s) => s.signer);
  }

  listProjects(): Promise<Outcome<ProjectMetadata[]>> {
    return this.#view((s) => [s.project]);
  }

  getRecord(hash: string): Promise<Outcome<HashedRecord | null>> {
    return this.#view((s) => s.records[hash] ?? null);
  }

  getAuthority(hash: string): Promise<Outcome<StoredAuthority | null>> {
    return this.#view((s) => s.authorities[hash] ?? null);
  }

  /** Saves a founded publisher, its records and its signer reference. One publisher per project. */
  async commitFoundedPublisher(founded: FoundedSoftwarePublisher, signer: SignerReference): Promise<Outcome<{ projectRevision: number; publisher: LocalPublisher }>> {
    const checked = await checkFounding(founded);
    if ('kind' in checked) return checked;
    const { publisherHash, authorityHash } = checked;
    const publisher: LocalPublisher = {
      publisherId: founded.publisher.publisherId,
      publisherHash,
      displayLabel: '',
      userHandle: founded.userHandle,
      selectedAuthorityHash: authorityHash,
      credentials: [{ keyId: founded.publisher.foundingKey.keyId, label: 'manifest command', transports: [] }],
    };
    const malformed = checkInput(localPublisher, publisher) ?? checkInput(signerReference, signer);
    if (malformed) return malformed;
    return this.#transact(async (state) => {
      if (state.publisher) return conflict('STALE_REVISION', 'occupied', 'publisher');
      const project = { ...state.project, revision: state.project.revision + 1, updatedAt: this.now() };
      return {
        value: { projectRevision: project.revision, publisher },
        next: {
          ...state,
          project,
          publisher,
          signer,
          records: { ...state.records, [publisherHash]: { hash: publisherHash, record: founded.publisher } },
          authorities: { ...state.authorities, [authorityHash]: { hash: authorityHash, certificate: founded.certificate } },
        },
      };
    });
  }

  readArchive(projectId: string): Promise<Outcome<ProjectArchive | null>> {
    return this.#view((s) =>
      s.project.id !== projectId
        ? null
        : {
            metadata: s.project,
            publisher: s.publisher,
            publications: Object.values(s.publications),
            drafts: Object.values(s.drafts),
            snapshots: Object.values(s.snapshots),
            receipts: Object.values(s.receipts),
            archivedReceipts: Object.values(s.imports ?? {}).flatMap((i) => i.receipts),
            authorities: Object.values(s.authorities),
          },
    );
  }

  loadPendingCredential(projectId: string): Promise<Outcome<PendingCredential | null>> {
    return this.#view((s) => (s.project.id === projectId ? (s.pending ?? null) : null));
  }

  savePendingCredential(projectId: string, pending: PendingCredential | null): Promise<Outcome<null>> {
    const malformed = pending ? checkInput(pendingCredential, pending) : null;
    if (malformed) return Promise.resolve(malformed);
    return this.#transact(async (state) => (state.project.id !== projectId ? conflict('STALE_REVISION', 'missing', 'project') : { value: null, next: { ...state, pending } }));
  }

  /** Advances the selected authority to `authority`, through the certificates `between`, all in one write. */
  async commitAuthority(projectId: string, input: AuthorityCommit): Promise<Outcome<{ projectRevision: number }>> {
    const added = [...(input.between ?? []), input.authority];
    for (const [i, authority] of added.entries()) {
      const malformed = checkInput(storedAuthority, authority);
      if (malformed) return malformed;
      if ((await recordHash(authority.certificate.body)) !== authority.hash) return conflict('INVALID_PROOF', 'record-mismatch', 'authority');
      if (authority.certificate.body.previous !== (added[i - 1]?.hash ?? input.expectedAuthorityHash)) return invalid('the certificate does not extend the expected authority');
    }
    return this.#transact(async (state) => {
      if (state.project.id !== projectId) return conflict('STALE_REVISION', 'missing', 'project');
      if (state.project.revision !== input.expectedRevision) return conflict('STALE_REVISION', 'stale-revision', 'project');
      if (!state.publisher) return conflict('STALE_REVISION', 'missing', 'publisher');
      const publisherId = state.publisher.publisherId;
      if (state.publisher.selectedAuthorityHash !== input.expectedAuthorityHash || added.some((a) => a.certificate.body.publisherId !== publisherId)) {
        return conflict('STALE_REVISION', 'stale-revision', 'publisher');
      }
      const publisher: LocalPublisher = { ...state.publisher, selectedAuthorityHash: input.authority.hash, credentials: input.credentials };
      const invalidPublisher = checkInput(localPublisher, publisher);
      if (invalidPublisher) return invalidPublisher;
      const authorities = { ...state.authorities };
      for (const authority of added) {
        const existing = authorities[authority.hash];
        if (existing && !same(existing.certificate.body, authority.certificate.body)) return conflict('INVALID_PROOF', 'record-mismatch', 'authority');
        authorities[authority.hash] = existing ?? authority;
      }
      const project = { ...state.project, revision: state.project.revision + 1, updatedAt: this.now() };
      return {
        value: { projectRevision: project.revision },
        next: { ...state, project, publisher, authorities, pending: input.clearPending ? null : (state.pending ?? null) },
      };
    });
  }

  /** A directory holds one project, so a restore can only merge into it; a new project needs a new directory. */
  async commitImport(input: ImportCommit): Promise<Outcome<{ projectId: string; revision: number }>> {
    const malformed =
      checkInput(importReceipt, input.receipt) ??
      (input.publisher ? checkInput(localPublisher, input.publisher) : null) ??
      (input.target.kind === 'new' ? checkInput(projectMetadata, input.target.metadata) : null) ??
      input.publications.map((p) => checkInput(localPublication, p)).find(Boolean) ??
      input.drafts.map((d) => checkInput(draftShape, d)).find(Boolean) ??
      input.records.map((r) => checkInput(hashedRecord, r)).find(Boolean) ??
      input.authorities.map((a) => checkInput(storedAuthority, a)).find(Boolean) ??
      input.snapshots.map((s) => checkInput(hashedSnapshot, s)).find(Boolean) ??
      null;
    if (malformed) return malformed;
    for (const record of input.records) if ((await recordHash(record.record as never)) !== record.hash) return conflict('INVALID_PROOF', 'record-mismatch', 'record');
    for (const authority of input.authorities) if ((await recordHash(authority.certificate.body)) !== authority.hash) return conflict('INVALID_PROOF', 'record-mismatch', 'authority');
    for (const snapshot of input.snapshots) if ((await snapshotHash(snapshot.stored.snapshot as unknown as Snapshot)) !== snapshot.hash) return conflict('INVALID_PROOF', 'record-mismatch', 'snapshot');
    const { target } = input;
    if (target.kind === 'new') return conflict('STALE_REVISION', 'occupied', 'project');
    // A close in the file that counts removes its publication in this same replacement (DESIGN 29.8), with the identity row that records it.
    const { remove = [], identity } = input as ImportCommit & { remove?: string[]; identity?: IdentityRow };
    if (identity) {
      const malformedIdentity = checkInput(identityRowShape, identity);
      if (malformedIdentity) return malformedIdentity;
    }
    if (remove.some((id) => input.publications.some((p) => p.publicationId === id) || input.drafts.some((d) => d.publicationId === id))) return invalid('a commit cannot both write and remove a publication');
    return this.#transact(async (state) => {
      if (state.project.id !== target.projectId) return conflict('STALE_REVISION', 'missing', 'project');
      if (state.project.revision !== target.expectedRevision) return conflict('STALE_REVISION', 'stale-revision', 'project');
      if (input.publisher && state.publisher && state.publisher.publisherId !== input.publisher.publisherId) return conflict('STALE_REVISION', 'occupied', 'publisher');
      const records = { ...state.records };
      for (const record of input.records) {
        if (records[record.hash] && !same(records[record.hash]!.record, record.record)) return conflict('INVALID_PROOF', 'record-mismatch', 'record');
        records[record.hash] ??= record;
      }
      const authorities = { ...state.authorities };
      for (const authority of input.authorities) authorities[authority.hash] ??= authority;
      const snapshots = { ...state.snapshots };
      for (const snapshot of input.snapshots) snapshots[snapshot.hash] ??= snapshot;
      const drafts = { ...state.drafts };
      for (const draft of input.drafts) {
        if (drafts[draft.id]) return conflict('STALE_REVISION', 'stale-revision', 'draft');
        drafts[draft.id] = draft;
      }
      const publications = { ...state.publications };
      for (const publication of input.publications) publications[publication.publicationId] = publication;
      const project = { ...state.project, revision: state.project.revision + 1, updatedAt: this.now(), selectedSnapshotHash: target.selectedSnapshotHash };
      return {
        value: { projectId: project.id, revision: project.revision },
        next: withoutPublications(
          {
            ...state,
            project,
            publisher: input.publisher ?? state.publisher,
            records,
            authorities,
            snapshots,
            drafts,
            publications,
            imports: { ...state.imports, [input.receipt.importReceiptId]: input.receipt },
            ...(identity ? { identity } : {}),
          },
          remove,
        ),
      };
    });
  }

  /**
   * The publication logs of one project (ports/log.ts), with the browser adapter's behaviour
   * (adapters-browser/src/storage/logs.ts): the same checks in the same order, one
   * compare-and-commit under the directory's lock, and nothing written when any comparison fails.
   * One commit changes one log state, its new rows and records, the publication's settings, the
   * project revision and, for a publish, one receipt; it never touches another log's rows. The
   * file is replaced whole like every other write, so its size grows with what it holds.
   */
  #log(projectId: string): ProjectLogPort {
    const owns = (state: State) => state.project.id === projectId;
    const missing = () => conflict('STALE_REVISION', 'missing', 'project');
    return {
      loadLog: (publicationId) => this.#view((s) => (owns(s) ? (s.logs?.[publicationId]?.state ?? null) : null)),
      listLogs: () => this.#view((s) => (owns(s) ? Object.values(s.logs ?? {}).map((l) => l.state) : [])),
      loadIdentity: () => this.#view((s) => (owns(s) ? (s.identity ?? null) : null)),
      readRows: async (publicationId, from, to) => {
        if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0) return invalid('rows are read by sequence range');
        return this.#view((s) => (owns(s) ? (s.logRows?.[publicationId] ?? []).filter((r) => r.sequence >= from && r.sequence <= to) : []));
      },
      loadHeadPreparation: (id) => this.#view((s) => (owns(s) ? (s.headPreparations?.[id] ?? null) : null)),
      loadHeadReceipt: (id) => this.#view((s) => (owns(s) ? (s.headReceipts?.[id] ?? null) : null)),
      loadHeadReceiptOfPreparation: (id) => this.#view((s) => (owns(s) ? (Object.values(s.headReceipts ?? {}).find((r) => r.preparationId === id) ?? null) : null)),

      saveHeadPreparation: async (preparation) => {
        const malformed = checkInput(headPreparationShape, preparation);
        if (malformed) return malformed;
        return this.#transact(async (state) => {
          if (!owns(state)) return missing();
          if (state.headPreparations?.[preparation.preparationId]) return { value: { preparationId: preparation.preparationId }, next: null };
          return { value: { preparationId: preparation.preparationId }, next: { ...state, headPreparations: { ...state.headPreparations, [preparation.preparationId]: preparation } } };
        });
      },

      earliestExpiry: async (publicationId: string) => this.#transact<string | null>(async (state) => (owns(state) ? earliestExpiry(state, publicationId) : missing())),
      deletionsMade: async (publicationId: string) => this.#transact<string[]>(async (state) => (owns(state) ? deletionsMade(state, publicationId) : missing())),
      pruneEditions: async (input: PruneInput) => this.#transact<Pruned>(async (state) => (owns(state) ? prune(state, input) : missing())),

      commitLog: async (input: LogCommit) => {
        const ids = new Set<string>();
        for (const p of input.publications) {
          if (p.state.continuation.head.publicationId !== p.publicationId) return invalid('the state belongs to another publication');
          if (ids.has(p.publicationId)) return invalid('a commit names each publication once');
          ids.add(p.publicationId);
          const malformed =
            checkInput(logStateShape, p.state) ??
            p.rows.map((r) => checkInput(logRowShape, r)).find(Boolean) ??
            (p.revive ?? []).map((r) => checkInput(logRowShape, r)).find(Boolean) ??
            p.records.map((r) => checkInput(hashedRecord, r)).find(Boolean) ??
            (p.publication ? checkInput(localPublication, p.publication.settings) : null) ??
            null;
          if (malformed) return malformed;
          if (p.dropRowsAfter !== undefined && (!Number.isSafeInteger(p.dropRowsAfter) || p.dropRowsAfter < 0)) return invalid('rows are dropped after a sequence');
          if ((p.revive ?? []).some((r) => r.content !== undefined)) return invalid('a revived row is live');
          if ([...(p.deletesHere ?? []), ...(p.deletesSigned ?? [])].some((e) => !Number.isSafeInteger(e.sequence) || e.sequence < 1)) return invalid('an edition is deleted by its sequence');
        }
        const remove = input.remove ?? [];
        if (remove.some((id) => ids.has(id))) return invalid('a commit cannot both write and remove a publication');
        const malformedIdentity = checkInput(identityRowShape, input.identity.row);
        if (malformedIdentity) return malformedIdentity;
        if (input.identity.row.serial <= (input.identity.expected ?? 0)) return invalid('the identity serial only moves forward');
        if (input.publish && !ids.has(input.publish.publicationId)) return invalid('a publish commits its own publication');
        for (const { hash, record } of input.publications.flatMap((p) => p.records)) if ((await hashOf(record)) !== hash) return invalid(`record ${hash} does not have that hash`);
        const nextHeadHashes = new Map(await Promise.all(input.publications.map(async (p) => [p.publicationId, await headHash(p.state.continuation.head)] as const)));

        return this.#transact<LogCommitted>(async (state) => {
          if (!owns(state)) return missing();
          const stalePreparation = (object: string, target: Record<string, string> = {}) => conflict('STALE_PREPARATION', 'stale-preparation', object, target);
          const { publish } = input;
          const receipts = Object.values(state.headReceipts ?? {});
          if (publish) {
            const replay = state.headReceipts?.[publish.requestId] ?? receipts.find((r) => r.preparationId === publish.preparationId);
            if (replay) {
              if (replay.preparationId === publish.preparationId) return { value: { projectRevision: state.project.revision, receipt: replay, replayed: true }, next: null };
              return conflict('REQUEST_CONFLICT', 'request-reused', 'receipt');
            }
            if ((state.identity?.serial ?? null) !== input.identity.expected) return conflict('STALE_PREPARATION', 'identity-moved', 'identity', { projectId });
            if (state.project.revision !== publish.projectRevision) return stalePreparation('project');
            if (publish.draft && state.drafts[publish.draft.id]?.revision !== publish.draft.revision) return stalePreparation('draft');
            if (state.publications[publish.publicationId]?.settingsRevision !== publish.settingsRevision) return stalePreparation('publication');
          }
          if ((state.identity?.serial ?? null) !== input.identity.expected) return conflict('STALE_PREPARATION', 'identity-moved', 'identity', { projectId });

          const records = { ...state.records };
          const publications = { ...state.publications };
          const logs = { ...state.logs };
          const logRows = { ...state.logRows };
          for (const p of input.publications) {
            const { publicationId, state: next } = p;
            if ((state.logs?.[publicationId]?.headHash ?? null) !== p.expectedHead) return stalePreparation('publication');
            const kept = (state.logRows?.[publicationId] ?? []).filter((r) => p.dropRowsAfter === undefined || r.sequence <= p.dropRowsAfter);
            const bySequence = new Map(kept.map((r) => [r.sequence, r.editionHash]));
            const appended: LogRow[] = [];
            for (const row of p.rows) {
              const existing = bySequence.get(row.sequence);
              if (existing === undefined) {
                bySequence.set(row.sequence, row.editionHash);
                appended.push(row);
              } else if (existing !== row.editionHash) return conflict('INVALID_PROOF', 'record-mismatch', 'record');
            }
            // A pruned row held live again (M7): only one stored `pruned` under the same edition hash.
            const revived = new Map<number, LogRow>();
            for (const row of p.revive ?? []) {
              const stored = kept.find((r) => r.sequence === row.sequence);
              if (stored?.content !== 'pruned') continue;
              if (stored.editionHash !== row.editionHash) return conflict('INVALID_PROOF', 'record-mismatch', 'record');
              revived.set(row.sequence, row);
            }
            for (const record of p.records) {
              const existing = records[record.hash];
              if (existing && !same(existing.record, record.record)) return conflict('INVALID_PROOF', 'record-mismatch', 'record');
              records[record.hash] ??= record;
            }

            const current = state.publications[publicationId];
            let settings: LocalPublication;
            if (p.publication) {
              const actual = current?.settingsRevision ?? null;
              if (actual !== p.publication.expectedSettingsRevision) return conflict('STALE_REVISION', 'stale-revision', 'publication');
              settings = { ...p.publication.settings, settingsRevision: current ? current.settingsRevision + 1 : 0 };
            } else if (current) settings = current;
            else return conflict('STALE_REVISION', 'missing', 'publication');
            publications[publicationId] = { ...settings, head: next.continuation.newest, frozenPublicationHash: next.continuation.head.publicationHash };
            // The lower bound on the soonest expiry stays one: a stored log that does not know it stays unknown, a new log has no rows yet.
            const prior = state.logs?.[publicationId];
            const known = prior === undefined ? null : prior.earliest !== undefined ? prior.earliest : undefined;
            const earliest = known === undefined ? undefined : earlier(known, earliestOf([...p.rows, ...revived.values()]));
            // The deletions made here stay as they are, less the rows past dropRowsAfter. A commit never adds one, whatever its rows are marked (MP2-213).
            const made = (prior?.made ?? []).filter((d) => p.dropRowsAfter === undefined || d.sequence <= p.dropRowsAfter);
            logs[publicationId] = { state: next, headHash: nextHeadHashes.get(publicationId)!, ...(earliest === undefined ? {} : { earliest }), made };
            logRows[publicationId] = [...kept.map((r) => revived.get(r.sequence) ?? r), ...appended].sort((a, b) => a.sequence - b.sequence);
          }

          let headReceipts = state.headReceipts;
          let headPreparations = state.headPreparations;

          const project: ProjectMetadata = { ...state.project, revision: state.project.revision + 1, updatedAt: this.now() };
          let receipt: HeadReceipt | null = null;
          if (publish) {
            receipt = { ...publish.output, requestId: publish.requestId, preparationId: publish.preparationId, committedRevision: project.revision, headHash: nextHeadHashes.get(publish.publicationId)!, publicationId: publish.publicationId };
            const invalidReceipt = checkInput(headReceiptShape, receipt);
            if (invalidReceipt) return invalidReceipt;
            headReceipts = { ...headReceipts, [publish.requestId]: receipt };
            const { [publish.preparationId]: _consumed, ...rest } = headPreparations ?? {};
            headPreparations = rest;
          }
          let after: State = withoutPublications(
            {
              ...state,
              project,
              records,
              publications,
              logs,
              logRows,
              identity: input.identity.row,
              ...(headReceipts ? { headReceipts } : {}),
              ...(headPreparations ? { headPreparations } : {}),
            },
            remove,
          );
          // A signed delete (MP2-216): the head just stored names these entries, so their rows, content and place in `made` change with it.
          for (const p of input.publications) {
            if ((p.deletesHere ?? []).length > 0) after = prune(after, { publicationId: p.publicationId, editions: p.deletesHere!, cause: 'deleted-here' }).next ?? after;
            if ((p.deletesSigned ?? []).length > 0) after = prune(after, { publicationId: p.publicationId, editions: p.deletesSigned!, cause: 'signed-deletion' }).next ?? after;
          }
          return { value: { projectRevision: project.revision, receipt, replayed: false }, next: after };
        });
      },
    };
  }

  /** Removes the project file. The directory and the key store are left alone. */
  deleteProject(projectId: string, expectedRevision: number): Promise<Outcome<{ reclaimedBytes: number }>> {
    return this.#transact(async (state) => {
      if (state.project.id !== projectId) return conflict('STALE_REVISION', 'missing', 'project');
      if (state.project.revision !== expectedRevision) return conflict('STALE_REVISION', 'stale-revision', 'project');
      return { value: { reclaimedBytes: statSync(this.file).size }, next: null, remove: true };
    });
  }

  project(projectId: string): ProjectStorePort & DraftAssetsPort {
    const owns = (state: State) => state.project.id === projectId;
    const missing = () => conflict('STALE_REVISION', 'missing', 'project');
    const advance = (state: State): ProjectMetadata => ({ ...state.project, revision: state.project.revision + 1, updatedAt: this.now() });
    return {
      load: () => this.#view((s) => (owns(s) ? { metadata: s.project, publisher: s.publisher } : null)),
      loadPublication: (id) => this.#view((s) => (owns(s) ? (s.publications[id] ?? null) : null)),
      listPublications: () => this.#view((s) => (owns(s) ? Object.values(s.publications) : [])),
      loadDraft: (id) => this.#view((s) => (owns(s) ? (s.drafts[id] ?? null) : null)),
      listDrafts: () => this.#view((s) => (owns(s) ? Object.values(s.drafts) : [])),
      loadPreparation: (id) => this.#view((s) => (owns(s) ? (s.preparations[id] ?? null) : null)),
      loadReceipt: (id) => this.#view((s) => (owns(s) ? (s.receipts[id] ?? null) : null)),
      loadReceiptOfPreparation: (id) => this.#view((s) => (owns(s) ? (Object.values(s.receipts).find((r) => r.preparationId === id) ?? null) : null)),
      loadSnapshot: (hash) => this.#view((s) => (owns(s) ? (s.snapshots[hash] ?? null) : null)),
      ...(this.protocol === 2 ? { log: () => this.#log(projectId) } : {}),

      // One ceremony per project directory across every process; the write lock still guards each write inside it.
      ceremony: async <T>(run: () => Promise<T>): Promise<Outcome<T>> => {
        const held = await lock(join(this.directory, CEREMONY_FILE), CEREMONY_WAIT_MS);
        if (!isHeld(held)) return held.kind === 'held' ? unavailable('ceremony-busy') : busy(held);
        try {
          return ok(await run());
        } finally {
          held.release();
        }
      },

      savePublication: (input: PublicationInput, expected: number | null) =>
        this.#transact<Saved>(async (state) => {
          if (!owns(state)) return missing();
          const current = state.publications[input.publicationId];
          if ((current?.settingsRevision ?? null) !== expected) return conflict('STALE_REVISION', 'stale-revision', 'publication');
          const next: LocalPublication = {
            ...input,
            settingsRevision: current ? current.settingsRevision + 1 : 0,
            frozenPublicationHash: current?.frozenPublicationHash ?? null,
            head: current?.head ?? null,
          };
          const malformed = checkInput(localPublication, next);
          if (malformed) return malformed;
          const project = advance(state);
          return { value: { revision: next.settingsRevision, projectRevision: project.revision }, next: { ...state, project, publications: { ...state.publications, [input.publicationId]: next } } };
        }),

      saveDraft: (input: DraftInput, expected: number | null) =>
        this.#transact<Saved>(async (state) => {
          if (!owns(state)) return missing();
          const current = state.drafts[input.id];
          if ((current?.revision ?? null) !== expected) return conflict('STALE_REVISION', 'stale-revision', 'draft');
          if (input.publicationId !== null && !state.publications[input.publicationId]) return conflict('STALE_REVISION', 'missing', 'publication');
          const now = this.now();
          const next: Draft = { ...input, revision: current ? current.revision + 1 : 0, createdAt: current?.createdAt ?? now, updatedAt: now };
          const malformed = checkInput(draftShape, next);
          if (malformed) return malformed;
          const project = advance(state);
          return { value: { revision: next.revision, projectRevision: project.revision }, next: { ...state, project, drafts: { ...state.drafts, [input.id]: next } } };
        }),

      // A directory holds one project, so reachability is its own drafts, snapshots, preparations and publisher.
      saveDraftAssets: async (input: DraftInput, expected: number, change: AssetChange) => {
        const malformed = change.add.map((r) => checkInput(hashedRecord, r)).find(Boolean);
        if (malformed) return malformed;
        for (const record of change.add) {
          if (record.record.kind !== 'asset') return invalid('only asset records can be attached to a draft');
          if ((await recordHash(record.record as never)) !== record.hash) return conflict('INVALID_PROOF', 'record-mismatch', 'record');
        }
        return this.#transact<Saved & { reclaimedBytes: number }>(async (state) => {
          if (!owns(state)) return missing();
          const current = state.drafts[input.id];
          if ((current?.revision ?? null) !== expected) return conflict('STALE_REVISION', 'stale-revision', 'draft');
          if (input.publicationId !== null && !state.publications[input.publicationId]) return conflict('STALE_REVISION', 'missing', 'publication');
          const now = this.now();
          const next: Draft = { ...input, revision: current!.revision + 1, createdAt: current!.createdAt, updatedAt: now };
          const invalidDraft = checkInput(draftShape, next);
          if (invalidDraft) return invalidDraft;
          const records = { ...state.records };
          for (const record of change.add) {
            if (records[record.hash] && !same(records[record.hash]!.record, record.record)) return conflict('INVALID_PROOF', 'record-mismatch', 'record');
            records[record.hash] ??= record;
          }
          const drafts = { ...state.drafts, [input.id]: next };
          const named = new Set<string>([
            ...Object.values(drafts).flatMap((d) => d.assetHashes),
            ...Object.values(state.snapshots).flatMap((s) => s.stored.recordProofs.map((p) => p.hash)),
            ...Object.values(state.preparations).flatMap((p) => p.records.map((r) => r.hash)),
            ...logReferences(state),
          ]);
          let reclaimedBytes = 0;
          for (const hash of change.release) {
            if (named.has(hash) || records[hash]?.record.kind !== 'asset') continue;
            reclaimedBytes += JSON.stringify(records[hash]).length;
            delete records[hash];
          }
          const project = advance(state);
          return { value: { revision: next.revision, projectRevision: project.revision, reclaimedBytes }, next: { ...state, project, drafts, records } };
        });
      },

      deleteDraft: (draftId: string, expected: number) =>
        this.#transact<{ projectRevision: number; reclaimedBytes: number }>(async (state) => {
          if (!owns(state)) return missing();
          const current = state.drafts[draftId];
          if (!current) return conflict('STALE_REVISION', 'missing', 'draft');
          if (current.revision !== expected) return conflict('STALE_REVISION', 'stale-revision', 'draft');
          const { [draftId]: _removed, ...drafts } = state.drafts;
          const records = { ...state.records };
          const named = new Set<string>([
            ...Object.values(drafts).flatMap((d) => d.assetHashes),
            ...Object.values(state.snapshots).flatMap((s) => s.stored.recordProofs.map((p) => p.hash)),
            ...Object.values(state.preparations).flatMap((p) => p.records.map((r) => r.hash)),
            ...logReferences(state),
          ]);
          let reclaimedBytes = 0;
          for (const hash of current.assetHashes) {
            if (named.has(hash) || records[hash]?.record.kind !== 'asset') continue;
            reclaimedBytes += JSON.stringify(records[hash]).length;
            delete records[hash];
          }
          const project = advance(state);
          return { value: { projectRevision: project.revision, reclaimedBytes }, next: { ...state, project, drafts, records } };
        }),

      savePreparation: async (preparation: Preparation) => {
        const malformed = checkInput(preparationShape, preparation);
        if (malformed) return malformed;
        return this.#transact(async (state) => {
          if (!owns(state)) return missing();
          if (state.preparations[preparation.preparationId]) return { value: { preparationId: preparation.preparationId }, next: null };
          return { value: { preparationId: preparation.preparationId }, next: { ...state, preparations: { ...state.preparations, [preparation.preparationId]: preparation } } };
        });
      },

      commitPublication: async (input: PublicationCommit) => {
        const malformed = checkInput(hashedSnapshot, input.snapshot) ?? input.records.map((r) => checkInput(hashedRecord, r)).find(Boolean) ?? null;
        if (malformed) return malformed;
        for (const record of input.records) if ((await recordHash(record.record as never)) !== record.hash) return conflict('INVALID_PROOF', 'record-mismatch', 'record');
        if ((await snapshotHash(input.snapshot.stored.snapshot as unknown as Snapshot)) !== input.snapshot.hash) return conflict('INVALID_PROOF', 'record-mismatch', 'snapshot');
        return this.#transact<Committed>(async (state) => {
          if (!owns(state)) return missing();
          const receipts = Object.values(state.receipts);
          const byRequest = state.receipts[input.requestId];
          if (byRequest) {
            return byRequest.preparationId === input.preparationId ? { value: { receipt: byRequest, replayed: true }, next: null } : conflict('REQUEST_CONFLICT', 'request-reused', 'receipt');
          }
          const byPreparation = receipts.find((r) => r.preparationId === input.preparationId);
          if (byPreparation) return { value: { receipt: byPreparation, replayed: true }, next: null };

          const stalePreparation = (object: string) => conflict('STALE_PREPARATION', 'stale-preparation', object);
          const { expected } = input;
          if (state.project.revision !== expected.projectRevision) return stalePreparation('project');
          if (expected.draft && state.drafts[expected.draft.id]?.revision !== expected.draft.revision) return stalePreparation('draft');
          // Only publications whose settings and head the preparation observed may advance.
          const observed = new Map<string, LocalPublication>();
          for (const binding of expected.publications) {
            const current = state.publications[binding.publicationId];
            if (!current || current.settingsRevision !== binding.settingsRevision || current.head !== binding.head) return stalePreparation('publication');
            observed.set(binding.publicationId, current);
          }
          const records = { ...state.records };
          for (const record of input.records) {
            const existing = records[record.hash];
            if (existing && !same(existing.record, record.record)) return conflict('INVALID_PROOF', 'record-mismatch', 'record');
            records[record.hash] = record;
          }
          const existingSnapshot = state.snapshots[input.snapshot.hash];
          if (existingSnapshot && !same(existingSnapshot.stored.snapshot, input.snapshot.stored.snapshot)) return conflict('INVALID_PROOF', 'record-mismatch', 'snapshot');

          const publications = { ...state.publications };
          for (const { publicationId, head, frozenPublicationHash } of input.heads) {
            const current = observed.get(publicationId);
            if (!current) return stalePreparation('publication');
            publications[publicationId] = { ...current, head, frozenPublicationHash };
          }
          const project: ProjectMetadata = { ...state.project, revision: state.project.revision + 1, updatedAt: this.now(), selectedSnapshotHash: input.snapshot.hash };
          const receipt: Receipt = { ...input.output, requestId: input.requestId, preparationId: input.preparationId, snapshotHash: input.snapshot.hash, committedRevision: project.revision };
          const invalidReceipt = checkInput(receiptShape, receipt);
          if (invalidReceipt) return invalidReceipt;
          const { [input.preparationId]: _discarded, ...preparations } = state.preparations;
          return {
            value: { receipt, replayed: false },
            next: {
              ...state,
              project,
              publications,
              records,
              preparations,
              snapshots: { ...state.snapshots, [input.snapshot.hash]: input.snapshot },
              receipts: { ...state.receipts, [input.requestId]: receipt },
            },
          };
        });
      },
    };
  }
}
