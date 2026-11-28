import { recordHash, type AuthorityCertificate, type PublisherRecord } from '@manifest/protocol';
import { channelFor, STUDIO_CHANNEL, type Change } from './announce';
import { openDatabase, transact, under, type DatabaseSchema, type Migration, type Tx } from './database';
import { addCustodyStores, Custody, type AuthorityCommit, type ImportCommit, type ProjectArchive } from './custody';
import { putImmutable, verifyHashes } from './immutable';
import { addLogs, LOG_STORE_LIST, logReferences, ProjectLogs, type LogCommitInput, type PruneInput } from './logs';
import {
  authorityCertificate2,
  draft as draftShape,
  hashedRecord,
  hashedSnapshot,
  preparation as preparationShape,
  receipt as receiptShape,
  localPublication,
  localPublisher,
  projectMetadata,
  publisherRecord,
  storedAuthority,
  type Draft,
  type HashedRecord,
  type HeadPreparation,
  type HashedSnapshot,
  type Preparation,
  type Receipt,
  type LocalId,
  type LocalPublication,
  type LocalPublisher,
  type ProjectMetadata,
  type StoredAuthority,
  type Transport,
} from './local-data';
import { newLocalId, isoNow, type StoreOptions } from './options';
import { sharedKey } from './one-key';
import { checkInput, conflict, invalid, ok, stale, type Failure, type Outcome, type Target } from './outcome';
import { text } from './shape';

export const STUDIO_DATABASE = 'manifest-studio-author';
/**
 * The database of protocol version 2 with one identity passkey (DESIGN section 27). A new name, so
 * data an earlier build wrote (version 1 snapshots, author heads, linked passkeys) is never read and
 * that browser shows the first-visit gate; nothing migrates from it.
 */
export const STUDIO_DATABASE_2 = 'manifest-studio-identity';

/** Object store names of the Studio author database. */
export const S = {
  projects: 'projects',
  publishers: 'publishers',
  publications: 'publications',
  drafts: 'drafts',
  records: 'records',
  authorities: 'authorities',
  snapshots: 'snapshots',
  preparations: 'preparations',
  receipts: 'receipts',
} as const;

/**
 * Version 1. Keys are out of line so every stored value is exactly its schema shape:
 * projects by id; publishers by projectId; publications, drafts, snapshots, preparations and
 * receipts by [projectId, id]; records and authorities by full hash.
 */
const createV1: Migration = (db) => {
  db.createObjectStore(S.projects);
  db.createObjectStore(S.publishers).createIndex('publisherId', 'publisherId', { unique: true });
  db.createObjectStore(S.publications);
  db.createObjectStore(S.drafts);
  db.createObjectStore(S.records);
  db.createObjectStore(S.authorities).createIndex('publisherId', 'certificate.body.publisherId');
  db.createObjectStore(S.snapshots);
  db.createObjectStore(S.preparations);
  db.createObjectStore(S.receipts);
};

/**
 * Version 2: a draft's publicationId may be null until the draft is bound (amendments.md,
 * 2026-11-21). Every version 1 draft names a publication, which is a valid version 2 draft, so
 * stored data is kept as it is. The version number is the change: a version 1 build refuses this
 * database as newer-schema instead of failing on the first unbound draft it reads. A damaged value
 * is still reported when it is read, so one bad draft does not lock the whole store.
 */
const allowUnboundDrafts: Migration = () => {};

/** Version 3: custody stores (custody.ts). Existing data is untouched. */
const addCustody: Migration = (db) => addCustodyStores(db);

export const studioMigrations: readonly Migration[] = [createV1, allowUnboundDrafts, addCustody];

/**
 * Version 4 adds the publication log stores and the identity rows (logs.ts). Opening with these
 * migrations opens STUDIO_DATABASE_2, never the older database.
 */
export const studioMigrationsV2: readonly Migration[] = [...studioMigrations, addLogs];

/** A newly founded publisher, as the enrollment ceremony returns it. */
export interface FoundedPublisher {
  publisher: PublisherRecord;
  /** The epoch-zero authority certificate. */
  certificate: AuthorityCertificate;
  /** The epochs after it, oldest first, verified by the caller: stored with it in one transaction, the last one selected (DESIGN 33.9, L4). */
  later?: readonly AuthorityCertificate[];
  /** Base64url of the random 32-byte WebAuthn user handle. */
  userHandle: string;
  displayLabel: string;
  credential: { label: string; transports: Transport[] };
}

export type FoundingTarget =
  | { project: 'new'; label: string }
  | { project: 'existing'; projectId: LocalId; expectedRevision: number };

export interface FoundingResult {
  projectId: LocalId;
  projectRevision: number;
  publisher: LocalPublisher;
  /** False when this publisher was already committed; nothing was written. */
  created: boolean;
}

export type PublicationInput = Omit<LocalPublication, 'settingsRevision' | 'frozenPublicationHash' | 'head' | 'rssEnabled'> & {
  rssEnabled: boolean;
};
export type DraftInput = Omit<Draft, 'revision' | 'createdAt' | 'updatedAt'>;
export type Saved = { revision: number; projectRevision: number };

/** Everything one publication commit writes, with the revisions its preparation observed (MP-PRO-060). */
export interface PublicationCommit {
  preparationId: string;
  requestId: LocalId;
  expected: {
    projectRevision: number;
    draft: { id: LocalId; revision: number } | null;
    publications: { publicationId: string; settingsRevision: number; head: string | null }[];
  };
  records: HashedRecord[];
  snapshot: HashedSnapshot;
  /** New heads; settings revisions do not change. */
  heads: { publicationId: string; head: string; frozenPublicationHash: string }[];
  output: Pick<Receipt, 'editionId' | 'outputFormat' | 'outputBytes' | 'outputDigest' | 'selectedEditionId'>;
}

export type Committed = { receipt: Receipt; replayed: boolean };

export async function openStudio(options: StoreOptions = {}): Promise<Outcome<StudioStore>> {
  const migrations = options.migrations ?? studioMigrations;
  const schema: DatabaseSchema = { name: migrations === studioMigrationsV2 ? STUDIO_DATABASE_2 : STUDIO_DATABASE, migrations };
  const opened = await openDatabase(options.factory ?? globalThis.indexedDB, schema, options.onClose);
  if (opened.kind !== 'ok') return opened;
  return ok(new StudioStore(opened.value, options));
}

export class StudioStore {
  private readonly announcer;
  private readonly now: () => string;
  private readonly newId: () => LocalId;
  private readonly custody: Custody;
  private readonly logStores: readonly string[];

  constructor(
    private readonly db: IDBDatabase,
    options: StoreOptions,
  ) {
    this.announcer = channelFor(STUDIO_CHANNEL, options.channel);
    this.now = options.now ?? isoNow;
    this.newId = options.newId ?? newLocalId;
    const read = <T>(stores: readonly string[], body: (tx: Tx) => Promise<T>) => transact(this.db, stores, 'readonly', async (tx) => ok(await body(tx)));
    this.logStores = db.objectStoreNames.contains('logs') ? LOG_STORE_LIST : [];
    this.custody = new Custody(S, read, (stores, body) => this.commit(stores, body), this.now, this.logStores, (tx) => referencedRecords(tx, true));
  }

  // Custody (custody.ts): backup, restore, deletion and authority transitions.
  readArchive = (projectId: string): Promise<Outcome<ProjectArchive | null>> => this.custody.readArchive(projectId);
  loadPendingCredential = (projectId: string) => this.custody.loadPendingCredential(projectId);
  savePendingCredential: Custody['savePendingCredential'] = (projectId, pending) => this.custody.savePendingCredential(projectId, pending);
  preferCredential = (projectId: string, keyId: string) => this.custody.preferCredential(projectId, keyId);
  commitAuthority = (projectId: string, commit: AuthorityCommit) => this.custody.commitAuthority(projectId, commit);
  commitImport = (commit: ImportCommit) => this.custody.commitImport(commit);
  deleteProject = (projectId: string, expectedRevision: number) => this.custody.deleteProject(projectId, expectedRevision);

  close() {
    this.db.close();
    this.announcer.close();
  }

  /**
   * Runs a write transaction and, only after it commits, announces the changes the body
   * reported. A body reports null changes when it wrote nothing.
   */
  private async commit<T>(stores: readonly string[], body: CommitBody<T>): Promise<Outcome<T>> {
    const result = await transact(this.db, stores, 'readwrite', body);
    if (result.kind !== 'ok') return result;
    const { value, project, changes } = result.value;
    if (changes) {
      this.announcer.channel?.postMessage({ database: 'studio', projectId: project.id, projectRevision: project.revision, changes });
    }
    return ok(value);
  }

  listProjects(): Promise<Outcome<ProjectMetadata[]>> {
    return transact(this.db, [S.projects], 'readonly', async (tx) => ok(await tx.getAll(S.projects, projectMetadata)));
  }

  async createProject(label: string): Promise<Outcome<ProjectMetadata>> {
    if (!validLabel(label)) return invalid('label');
    const now = this.now();
    const project: ProjectMetadata = { id: this.newId(), label, revision: 0, createdAt: now, updatedAt: now, selectedSnapshotHash: null };
    return this.commit([S.projects], async (tx) => {
      await tx.put(S.projects, project, project.id);
      return ok({ value: project, project, changes: [{ target: { object: 'project', projectId: project.id }, revision: 0 }] });
    });
  }

  /**
   * Saves a founded publisher with its publisher record, epoch-zero certificate and user
   * handle in one transaction. Committing the same publisher again returns the stored
   * result without writing, even when the caller's expected revision is now stale.
   */
  async commitFoundedPublisher(founded: FoundedPublisher, target: FoundingTarget): Promise<Outcome<FoundingResult>> {
    const checked = await checkFounding(founded);
    if ('kind' in checked) return checked;
    const { publisherHash, chain } = checked;
    // checkFounding computed every hash from the input, so none is a caller's claim.
    const record: HashedRecord = { hash: publisherHash, record: founded.publisher };
    const selected = chain.at(-1)!.hash;
    const local: LocalPublisher = {
      publisherId: founded.publisher.publisherId,
      publisherHash,
      displayLabel: founded.displayLabel,
      userHandle: founded.userHandle,
      selectedAuthorityHash: selected,
      credentials: [{ keyId: founded.publisher.foundingKey.keyId, ...founded.credential }],
    };
    const malformed = checkInput(localPublisher, local);
    if (malformed) return malformed;
    if (target.project === 'new' && !validLabel(target.label)) return invalid('label');
    const now = this.now();

    return this.commit<FoundingResult>([S.projects, S.publishers, S.records, S.authorities], async (tx) => {
      const known = await tx.getByIndex(S.publishers, 'publisherId', local.publisherId, localPublisher);
      if (known) {
        const project = await tx.get(S.projects, known.primaryKey, projectMetadata);
        if (!project) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'project', projectId: String(known.primaryKey) } });
        if (known.value.publisherHash !== publisherHash) {
          return conflict({ code: 'INVALID_PROOF', reason: 'record-mismatch', target: { object: 'record', hash: publisherHash } });
        }
        return ok({ value: { projectId: project.id, projectRevision: project.revision, publisher: known.value, created: false }, project, changes: null });
      }

      let project: ProjectMetadata;
      if (target.project === 'existing') {
        const current = await tx.get(S.projects, target.projectId, projectMetadata);
        const projectTarget = { object: 'project', projectId: target.projectId } as const;
        if (!current) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: projectTarget });
        if (current.revision !== target.expectedRevision) return stale(projectTarget, target.expectedRevision, current.revision);
        const occupant = await tx.get(S.publishers, current.id, localPublisher);
        if (occupant) {
          return conflict({ code: 'STALE_REVISION', reason: 'occupied', target: { object: 'publisher', projectId: current.id }, publisherId: occupant.publisherId });
        }
        project = { ...current, revision: current.revision + 1, updatedAt: now };
      } else {
        // Revision 0 means an empty project, so one created with its publisher starts at 1.
        project = { id: this.newId(), label: target.label, revision: 1, createdAt: now, updatedAt: now, selectedSnapshotHash: null };
      }

      let duplicate = await putImmutable(tx, S.records, record.hash, hashedRecord, record, (r) => r.record);
      for (const authority of chain) duplicate ??= await putImmutable(tx, S.authorities, authority.hash, storedAuthority, authority, (a) => a.certificate.body);
      duplicate ??= await sharedKey(tx, S, local.publisherId, selected, { object: 'publisher', projectId: project.id });
      if (duplicate) return duplicate;
      await tx.put(S.publishers, local, project.id);
      await tx.put(S.projects, project, project.id);
      return ok({
        value: { projectId: project.id, projectRevision: project.revision, publisher: local, created: true },
        project,
        changes: [
          { target: { object: 'publisher', projectId: project.id }, revision: null },
          { target: { object: 'project', projectId: project.id }, revision: project.revision },
        ],
      });
    });
  }

  getRecord(recordHashValue: string): Promise<Outcome<HashedRecord | null>> {
    return transact(this.db, [S.records], 'readonly', async (tx) => ok((await tx.get(S.records, recordHashValue, hashedRecord)) ?? null));
  }

  getAuthority(authorityHash: string): Promise<Outcome<StoredAuthority | null>> {
    return transact(this.db, [S.authorities], 'readonly', async (tx) =>
      ok((await tx.get(S.authorities, authorityHash, storedAuthority)) ?? null),
    );
  }

  /** DESIGN 33.8: a record as one project sees it, held only while that project references it (the reachability a removal keeps). */
  projectRecord(projectId: string, hash: string): Promise<Outcome<HashedRecord | null>> {
    return transact(this.db, [S.records, S.snapshots, S.drafts, S.preparations, S.publishers, ...this.logStores], 'readonly', async (tx) =>
      ok((await projectReferences(tx, projectId, this.logStores.length > 0)).has(hash) ? ((await tx.get(S.records, hash, hashedRecord)) ?? null) : null),
    );
  }

  /** DESIGN 33.8: a certificate as one project sees it, held only when it is of that project's publisher. */
  projectAuthority(projectId: string, hash: string): Promise<Outcome<StoredAuthority | null>> {
    return transact(this.db, [S.authorities, S.publishers], 'readonly', async (tx) => {
      const authority = await tx.get(S.authorities, hash, storedAuthority);
      return ok(authority && authority.certificate.body.publisherId === (await tx.get(S.publishers, projectId, localPublisher))?.publisherId ? authority : null);
    });
  }

  /** Operations scoped to one project. */
  project(projectId: LocalId): ProjectStore {
    return new ProjectStore(this.db, (stores, body) => this.commit(stores, body), projectId, this.now, this.logStores);
  }
}

type CommitBody<T> = (tx: Tx) => Promise<Outcome<{ value: T; project: ProjectMetadata; changes: Change[] | null }>>;
type Commit = <T>(stores: readonly string[], body: CommitBody<T>) => Promise<Outcome<T>>;

export class ProjectStore {
  constructor(
    private readonly db: IDBDatabase,
    private readonly commit: Commit,
    readonly projectId: LocalId,
    private readonly now: () => string,
    private readonly logStores: readonly string[] = [],
  ) {
    const read = <T>(stores: readonly string[], body: (tx: Tx) => Promise<T>) => this.read(stores, body);
    this.logs = new ProjectLogs(projectId, S, read, commit, logStores.length > 0, now, { stores: [S.snapshots, S.drafts, S.preparations, S.publishers], referenced: (tx) => referencedRecords(tx, true) });
  }

  private readonly logs: ProjectLogs;

  /** The version 2 log port (core's `ProjectStorePort.log`). */
  log = () => this;

  // The version 2 log port (core's ProjectLogPort); see logs.ts. Without the log stores each fails with STORAGE_UNAVAILABLE.
  loadLog = (publicationId: string) => this.logs.loadLog(publicationId);
  listLogs = () => this.logs.listLogs();
  loadIdentity = () => this.logs.loadIdentity();
  readRows = (publicationId: string, from: number, to: number) => this.logs.readRows(publicationId, from, to);
  commitLog = (commit: LogCommitInput) => this.logs.commitLog(commit);
  earliestExpiry = (publicationId: string) => this.logs.earliestExpiry(publicationId);
  deletionsMade = (publicationId: string) => this.logs.deletionsMade(publicationId);
  pruneEditions = (input: PruneInput) => this.logs.pruneEditions(input);
  saveHeadPreparation = (preparation: HeadPreparation) => this.logs.saveHeadPreparation(preparation);
  loadHeadPreparation = (preparationId: string) => this.logs.loadHeadPreparation(preparationId);
  loadHeadReceipt = (requestId: string) => this.logs.loadHeadReceipt(requestId);
  loadHeadReceiptOfPreparation = (preparationId: string) => this.logs.loadHeadReceiptOfPreparation(preparationId);

  private read<T>(stores: readonly string[], body: (tx: Tx) => Promise<T>): Promise<Outcome<T>> {
    return transact(this.db, stores, 'readonly', async (tx) => ok(await body(tx)));
  }

  load(): Promise<Outcome<{ metadata: ProjectMetadata; publisher: LocalPublisher | null } | null>> {
    return this.read([S.projects, S.publishers], async (tx) => {
      const metadata = await tx.get(S.projects, this.projectId, projectMetadata);
      if (!metadata) return null;
      return { metadata, publisher: (await tx.get(S.publishers, this.projectId, localPublisher)) ?? null };
    });
  }

  loadPublication(publicationId: string) {
    return this.read([S.publications], async (tx) => (await tx.get(S.publications, [this.projectId, publicationId], localPublication)) ?? null);
  }

  listPublications() {
    return this.read([S.publications], (tx) => tx.getAll(S.publications, localPublication, under(this.projectId)));
  }

  loadDraft(draftId: string) {
    return this.read([S.drafts], async (tx) => (await tx.get(S.drafts, [this.projectId, draftId], draftShape)) ?? null);
  }

  listDrafts() {
    return this.read([S.drafts], (tx) => tx.getAll(S.drafts, draftShape, under(this.projectId)));
  }

  /** Bumps the project revision inside tx, or reports the project missing. */
  private async advance(tx: Tx): Promise<ProjectMetadata | Failure> {
    const current = await tx.get(S.projects, this.projectId, projectMetadata);
    if (!current) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'project', projectId: this.projectId } });
    const next = { ...current, revision: current.revision + 1, updatedAt: this.now() };
    await tx.put(S.projects, next, this.projectId);
    return next;
  }

  /**
   * Creates (expectedSettingsRevision null) or updates a publication's local settings. The
   * frozen record hash and head change only through a publication commit.
   */
  async savePublication(input: PublicationInput, expectedSettingsRevision: number | null): Promise<Outcome<Saved>> {
    const key = [this.projectId, input.publicationId];
    const target = { object: 'publication', projectId: this.projectId, publicationId: input.publicationId } as const;
    return this.commit([S.projects, S.publications], async (tx) => {
      const current = await tx.get(S.publications, key, localPublication);
      const actual = current?.settingsRevision ?? null;
      if (actual !== expectedSettingsRevision) return stale(target, expectedSettingsRevision, actual);
      const next: LocalPublication = {
        ...input,
        settingsRevision: current ? current.settingsRevision + 1 : 0,
        frozenPublicationHash: current?.frozenPublicationHash ?? null,
        head: current?.head ?? null,
      };
      const parsed = checkInput(localPublication, next);
      if (parsed) return parsed;
      const project = await this.advance(tx);
      if ('kind' in project) return project;
      await tx.put(S.publications, next, key);
      return ok({
        value: { revision: next.settingsRevision, projectRevision: project.revision },
        project,
        changes: [{ target, revision: next.settingsRevision }],
      });
    });
  }

  /**
   * Creates (expectedRevision null) or replaces a draft when its stored revision equals
   * expectedRevision. Every save also advances the project revision (MP-LOC-001).
   */
  saveDraft(input: DraftInput, expectedRevision: number | null): Promise<Outcome<Saved>> {
    return this.writeDraft(input, expectedRevision, [], null);
  }

  /**
   * Saves a draft together with the asset records it now shows (API.md MP-API-032): `add` is
   * stored by hash in the same transaction, and each `release` hash that no draft, snapshot or
   * preparation of any project still names is deleted, so a detached image leaves no bytes behind.
   */
  async saveDraftAssets(input: DraftInput, expectedRevision: number, change: { add: HashedRecord[]; release: string[] }): Promise<Outcome<Saved & { reclaimedBytes: number }>> {
    const malformed = change.add.map((r) => checkInput(hashedRecord, r)).find((f) => f !== null) ?? (await verifyHashes({ records: change.add }));
    if (malformed) return malformed;
    if (change.add.some((r) => r.record.kind !== 'asset')) return invalid('only asset records can be attached to a draft');
    return this.writeDraft(input, expectedRevision, [S.records, S.snapshots, S.preparations, S.publishers, ...this.logStores], async (tx) => {
      for (const record of change.add) {
        const mismatch = await putImmutable(tx, S.records, record.hash, hashedRecord, record, (r) => r.record);
        if (mismatch) return mismatch;
      }
      const named = change.release.length > 0 ? await referencedRecords(tx, this.logStores.length > 0) : new Set<string>();
      let reclaimedBytes = 0;
      for (const hash of change.release) {
        if (named.has(hash)) continue;
        const record = await tx.get(S.records, hash, hashedRecord);
        if (record?.record.kind !== 'asset') continue;
        reclaimedBytes += new TextEncoder().encode(JSON.stringify(record)).length;
        await tx.delete(S.records, hash);
      }
      return { reclaimedBytes };
    });
  }

  /**
   * Removes a draft in one transaction, and each asset it held that no draft, snapshot or
   * preparation of any project still names, so a deleted draft leaves no image bytes behind.
   */
  deleteDraft(draftId: string, expectedRevision: number): Promise<Outcome<{ projectRevision: number; reclaimedBytes: number }>> {
    const key = [this.projectId, draftId];
    const target = { object: 'draft', projectId: this.projectId, draftId } as const;
    return this.commit([S.projects, S.drafts, S.records, S.snapshots, S.preparations, S.publishers, ...this.logStores], async (tx) => {
      const current = await tx.get(S.drafts, key, draftShape);
      if (!current) return conflict({ code: 'STALE_REVISION', reason: 'missing', target });
      if (current.revision !== expectedRevision) return stale(target, expectedRevision, current.revision);
      const project = await this.advance(tx);
      if ('kind' in project) return project;
      await tx.delete(S.drafts, key);
      const named = current.assetHashes.length > 0 ? await referencedRecords(tx, this.logStores.length > 0) : new Set<string>();
      let reclaimedBytes = 0;
      for (const hash of current.assetHashes) {
        if (named.has(hash)) continue;
        const record = await tx.get(S.records, hash, hashedRecord);
        if (record?.record.kind !== 'asset') continue;
        reclaimedBytes += new TextEncoder().encode(JSON.stringify(record)).length;
        await tx.delete(S.records, hash);
      }
      return ok({ value: { projectRevision: project.revision, reclaimedBytes }, project, changes: [{ target, revision: null }] });
    });
  }

  private async writeDraft<Extra extends object = {}>(
    input: DraftInput,
    expectedRevision: number | null,
    stores: readonly string[],
    after: ((tx: Tx) => Promise<Extra | Failure>) | null,
  ): Promise<Outcome<Saved & Extra>> {
    const key = [this.projectId, input.id];
    const target = { object: 'draft', projectId: this.projectId, draftId: input.id } as const;
    const now = this.now();
    return this.commit([S.projects, S.publications, S.drafts, ...stores], async (tx) => {
      const current = await tx.get(S.drafts, key, draftShape);
      const actual = current?.revision ?? null;
      if (actual !== expectedRevision) return stale(target, expectedRevision, actual);
      if (input.publicationId !== null && !(await tx.get(S.publications, [this.projectId, input.publicationId], localPublication))) {
        const missing = { object: 'publication', projectId: this.projectId, publicationId: input.publicationId } as const;
        return conflict({ code: 'STALE_REVISION', reason: 'missing', target: missing });
      }
      const next: Draft = { ...input, revision: current ? current.revision + 1 : 0, createdAt: current?.createdAt ?? now, updatedAt: now };
      const parsed = checkInput(draftShape, next);
      if (parsed) return parsed;
      const project = await this.advance(tx);
      if ('kind' in project) return project;
      await tx.put(S.drafts, next, key);
      const extra = after ? await after(tx) : ({} as Extra);
      if ('kind' in extra) return extra as Failure;
      const value = { ...extra, revision: next.revision, projectRevision: project.revision };
      return ok({ value, project, changes: [{ target, revision: next.revision }] });
    });
  }

  /** Stores a frozen preparation. It does not change the project revision (MP-LOC-001). */
  async savePreparation(preparation: Preparation): Promise<Outcome<{ preparationId: string }>> {
    const malformed = checkInput(preparationShape, preparation);
    if (malformed) return malformed;
    const key = [this.projectId, preparation.preparationId];
    return this.commit([S.projects, S.preparations], async (tx) => {
      const project = await tx.get(S.projects, this.projectId, projectMetadata);
      if (!project) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'project', projectId: this.projectId } });
      const existing = await tx.get(S.preparations, key, preparationShape);
      if (!existing) await tx.put(S.preparations, preparation, key);
      const target = { object: 'preparation', projectId: this.projectId, preparationId: preparation.preparationId } as const;
      return ok({ value: { preparationId: preparation.preparationId }, project, changes: existing ? null : [{ target, revision: null }] });
    });
  }

  loadPreparation(preparationId: string) {
    return this.read([S.preparations], async (tx) => (await tx.get(S.preparations, [this.projectId, preparationId], preparationShape)) ?? null);
  }

  loadReceipt(requestId: string) {
    return this.read([S.receipts], async (tx) => (await tx.get(S.receipts, [this.projectId, requestId], receiptShape)) ?? null);
  }

  loadReceiptOfPreparation(preparationId: string) {
    return this.read([S.receipts], async (tx) => (await tx.getAll(S.receipts, receiptShape, under(this.projectId))).find((r) => r.preparationId === preparationId) ?? null);
  }

  loadSnapshot(snapshotHash: string) {
    return this.read([S.snapshots], async (tx) => (await tx.get(S.snapshots, [this.projectId, snapshotHash], hashedSnapshot)) ?? null);
  }

  /**
   * The final publication transaction: compares every revision the preparation observed,
   * then writes records, the signed snapshot, new heads and the receipt, and removes the
   * preparation. A request that already committed returns its receipt without writing.
   */
  async commitPublication(input: PublicationCommit): Promise<Outcome<Committed>> {
    const malformed =
      checkInput(hashedSnapshot, input.snapshot) ?? input.records.map((r) => checkInput(hashedRecord, r)).find((f) => f !== null) ?? null;
    if (malformed) return malformed;
    const forged = await verifyHashes({ records: input.records, snapshot: input.snapshot });
    if (forged) return forged;
    const stores = [S.projects, S.publications, S.drafts, S.records, S.snapshots, S.receipts, S.preparations];
    const now = this.now();
    return this.commit<Committed>(stores, async (tx) => {
      const project = await tx.get(S.projects, this.projectId, projectMetadata);
      if (!project) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'project', projectId: this.projectId } });

      const replay = await this.priorReceipt(tx, input);
      if (replay) return replay.kind === 'ok' ? ok({ value: { receipt: replay.value, replayed: true }, project, changes: null }) : replay;

      const stalePreparation = (target: Target) => conflict({ code: 'STALE_PREPARATION', reason: 'stale-preparation', target });
      const { expected } = input;
      if (project.revision !== expected.projectRevision) return stalePreparation({ object: 'project', projectId: this.projectId });
      if (expected.draft) {
        const current = await tx.get(S.drafts, [this.projectId, expected.draft.id], draftShape);
        if (current?.revision !== expected.draft.revision) return stalePreparation({ object: 'draft', projectId: this.projectId, draftId: expected.draft.id });
      }
      const publications = new Map<string, LocalPublication>();
      for (const observed of expected.publications) {
        const current = await tx.get(S.publications, [this.projectId, observed.publicationId], localPublication);
        const target = { object: 'publication', projectId: this.projectId, publicationId: observed.publicationId } as const;
        if (!current || current.settingsRevision !== observed.settingsRevision || current.head !== observed.head) return stalePreparation(target);
        publications.set(observed.publicationId, current);
      }

      for (const record of input.records) {
        const mismatch = await putImmutable(tx, S.records, record.hash, hashedRecord, record, (r) => r.record);
        if (mismatch) return mismatch;
      }
      const snapshotKey = [this.projectId, input.snapshot.hash];
      const mismatch = await putImmutable(tx, S.snapshots, snapshotKey, hashedSnapshot, input.snapshot, (s) => s.stored.snapshot);
      if (mismatch) return mismatch;

      const changes: Change[] = [];
      for (const { publicationId, head, frozenPublicationHash } of input.heads) {
        const current = publications.get(publicationId);
        if (!current) return stalePreparation({ object: 'publication', projectId: this.projectId, publicationId });
        await tx.put(S.publications, { ...current, head, frozenPublicationHash }, [this.projectId, publicationId]);
        changes.push({ target: { object: 'publication', projectId: this.projectId, publicationId }, revision: current.settingsRevision });
      }
      const next: ProjectMetadata = { ...project, revision: project.revision + 1, updatedAt: now, selectedSnapshotHash: input.snapshot.hash };
      const receipt: Receipt = {
        ...input.output,
        requestId: input.requestId,
        preparationId: input.preparationId,
        snapshotHash: input.snapshot.hash,
        committedRevision: next.revision,
      };
      const invalidReceipt = checkInput(receiptShape, receipt);
      if (invalidReceipt) return invalidReceipt;
      await tx.put(S.receipts, receipt, [this.projectId, input.requestId]);
      await tx.delete(S.preparations, [this.projectId, input.preparationId]);
      await tx.put(S.projects, next, this.projectId);
      changes.push(
        { target: { object: 'snapshot', projectId: this.projectId, snapshotHash: input.snapshot.hash }, revision: null },
        { target: { object: 'receipt', projectId: this.projectId, requestId: input.requestId }, revision: next.revision },
      );
      return ok({ value: { receipt, replayed: false }, project: next, changes });
    });
  }

  /** A committed receipt for this request or preparation (MP-LOC-003), or REQUEST_CONFLICT. */
  private async priorReceipt(tx: Tx, input: PublicationCommit): Promise<Outcome<Receipt> | null> {
    const byRequest = await tx.get(S.receipts, [this.projectId, input.requestId], receiptShape);
    if (byRequest) {
      if (byRequest.preparationId === input.preparationId) return ok(byRequest);
      const target = { object: 'receipt', projectId: this.projectId, requestId: input.requestId } as const;
      return conflict({ code: 'REQUEST_CONFLICT', reason: 'request-reused', target, preparationId: byRequest.preparationId });
    }
    const receipts = await tx.getAll(S.receipts, receiptShape, under(this.projectId));
    const byPreparation = receipts.find((r) => r.preparationId === input.preparationId);
    return byPreparation ? ok(byPreparation) : null;
  }
}

const validLabel = (label: string) => checkInput(text(0, 160), label) === null;

/** Confirms the chain is this publisher's, from epoch zero on, and hashes the record and each certificate. */
async function checkFounding(founded: FoundedPublisher): Promise<Failure | { publisherHash: string; chain: StoredAuthority[] }> {
  const malformed = checkInput(publisherRecord, founded.publisher);
  if (malformed) return malformed;
  const publisherHash = await recordHash(founded.publisher);
  const chain: StoredAuthority[] = [];
  // Epoch 0 may carry no approval (DESIGN 24.12): Studio's gate founds with one prompt, the create(). Each later epoch extends the one before.
  for (const certificate of [founded.certificate, ...(founded.later ?? [])]) {
    const malformed = checkInput(authorityCertificate2, certificate);
    if (malformed) return malformed;
    const { body } = certificate;
    if (body.publisherId !== founded.publisher.publisherId) return invalid('certificate is for another publisher');
    if (body.publisherHash !== publisherHash) return invalid('certificate names another publisher record');
    if (body.epoch !== chain.length || body.previous !== (chain.at(-1)?.hash ?? null)) return invalid(chain.length === 0 ? 'certificate is not epoch zero' : 'certificate does not extend the one before');
    chain.push({ hash: await recordHash(body), certificate });
  }
  return { publisherHash, chain };
}

/**
 * Every record hash one project needs, added to `named`: its publisher, the records of its signed
 * snapshots, its preparations, its drafts' assets and its logs (the reachability deleteProject uses).
 */
async function projectReferences(tx: Tx, projectId: string, withLogs: boolean, named = new Set<string>()): Promise<Set<string>> {
  for (const s of await tx.getAll(S.snapshots, hashedSnapshot, under(projectId))) for (const p of s.stored.recordProofs) named.add(p.hash);
  for (const d of await tx.getAll(S.drafts, draftShape, under(projectId))) for (const h of d.assetHashes) named.add(h);
  for (const p of await tx.getAll(S.preparations, preparationShape, under(projectId))) for (const r of p.records) named.add(r.hash);
  const publisher = await tx.get(S.publishers, projectId, localPublisher);
  if (publisher) named.add(publisher.publisherHash);
  if (withLogs) for (const h of await logReferences(tx, S.records, projectId)) named.add(h);
  return named;
}

/** Every record hash some project still needs. */
async function referencedRecords(tx: Tx, withLogs: boolean): Promise<Set<string>> {
  const named = new Set<string>();
  for (const project of await tx.getAll(S.projects, projectMetadata)) await projectReferences(tx, project.id, withLogs, named);
  return named;
}
