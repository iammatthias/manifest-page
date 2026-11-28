/**
 * The Studio store's custody writes: reading a whole project for a backup, committing a restore,
 * deleting a project with its unreferenced records (DATA.md MP-LOC-004 to MP-LOC-008), and
 * committing an authority transition with its pending credential (PROTOCOL.md section 4.2).
 * Each runs in one IndexedDB transaction. Hashes are recomputed before a transaction opens,
 * because a transaction body may await only IndexedDB requests.
 */
import { headHash } from '@manifest/protocol/v2';
import type { Change } from './announce';
import { under, type Tx } from './database';
import { putImmutable, verifyHashes } from './immutable';
import { dropLogs, LOG_STORES, logReferences, removePublications } from './logs';
import {
  draft as draftShape,
  hashedRecord,
  hashedSnapshot,
  importReceipt as importReceiptShape,
  localPublication,
  localPublisher,
  logRow as logRowShape,
  storedLog as storedLogShape,
  pendingCredential as pendingShape,
  publicationLogState as logStateShape,
  identityRow as identityRowShape,
  storedIdentityRow,
  type IdentityRow,
  preparation as preparationShape,
  projectMetadata,
  receipt as receiptShape,
  storedAuthority,
  type CredentialLabel,
  type Draft,
  type HashedRecord,
  type HashedSnapshot,
  type ImportReceipt,
  type LocalPublication,
  type LocalPublisher,
  type LogRow,
  type PendingCredential,
  type ProjectMetadata,
  type PublicationLogState,
  type Receipt,
  type StoredAuthority,
} from './local-data';
import { sharedKey } from './one-key';
import { checkInput, conflict, invalid, ok, stale, storageError, type Outcome } from './outcome';

/** Object store names this file adds in version 3, beside studio.ts's. */
export const CUSTODY_STORES = { pending: 'pendingCredentials', imports: 'imports' } as const;

/** Version 3: a device-local pending credential per project, and import receipts by [projectId, id]. */
export const addCustodyStores = (db: IDBDatabase) => {
  db.createObjectStore(CUSTODY_STORES.pending);
  db.createObjectStore(CUSTODY_STORES.imports);
};

export type ProjectArchive = {
  metadata: ProjectMetadata;
  publisher: LocalPublisher | null;
  publications: LocalPublication[];
  drafts: Draft[];
  snapshots: HashedSnapshot[];
  receipts: Receipt[];
  archivedReceipts: Receipt[];
  authorities: StoredAuthority[];
  /**
   * Version 2 (a database with log stores): every publication log and its rows, so a backup
   * carries them. Absent when the database has no log stores.
   */
  logs?: PublicationLogState[];
  logRows?: { publicationId: string; rows: LogRow[] }[];
  /** Version 2: the identity row, or null before the project's first version 2 write. */
  identity?: IdentityRow | null;
};

export type AuthorityCommit = {
  expectedRevision: number;
  expectedAuthorityHash: string;
  authority: StoredAuthority;
  /** The certificates between the expected one and `authority`, oldest first, put in the same transaction (DESIGN 33.9). */
  between?: StoredAuthority[];
  credentials: CredentialLabel[];
  clearPending: boolean;
};

export type ImportCommit = {
  target: { kind: 'new'; metadata: ProjectMetadata } | { kind: 'merge'; projectId: string; expectedRevision: number; selectedSnapshotHash: string | null };
  publisher: LocalPublisher | null;
  publications: LocalPublication[];
  drafts: Draft[];
  records: HashedRecord[];
  authorities: StoredAuthority[];
  snapshots: HashedSnapshot[];
  receipt: ImportReceipt;
  /**
   * Logs to write whole, with the rows each adds (a row already stored must be equal). Core
   * decided what replaces a held log from the archive at `expectedRevision`, which every log
   * commit advances, so nothing is compared again here.
   */
  logs?: PublicationLogState[];
  logRows?: { publicationId: string; rows: LogRow[] }[];
  /** The identity row core built for the result (its serial past the held one); written whole. */
  identity?: IdentityRow | undefined;
  /** Publications a counting close in the file removes here, with their data, in the same transaction (DESIGN 29.8). */
  remove?: string[] | undefined;
};

export type Body<T> = (tx: Tx) => Promise<Outcome<{ value: T; project: ProjectMetadata; changes: Change[] | null }>>;
export type Commit = <T>(stores: readonly string[], body: Body<T>) => Promise<Outcome<T>>;
export type Read = <T>(stores: readonly string[], body: (tx: Tx) => Promise<T>) => Promise<Outcome<T>>;

/** The object store names custody touches; studio.ts passes its own S. */
export type Stores = {
  projects: string;
  publishers: string;
  publications: string;
  drafts: string;
  records: string;
  authorities: string;
  snapshots: string;
  preparations: string;
  receipts: string;
};

const missing = (projectId: string) => conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'project', projectId } });
const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

export class Custody {
  constructor(
    private readonly S: Stores,
    private readonly read: Read,
    private readonly commit: Commit,
    private readonly now: () => string,
    /** The log stores of a version 4 database, or none. */
    private readonly logStores: readonly string[] = [],
    /** Every record hash some project still needs, for the records a removal releases. */
    private readonly referenced: (tx: Tx) => Promise<Set<string>> = async () => new Set(),
  ) {}

  private get all() {
    const { S } = this;
    return [S.projects, S.publishers, S.publications, S.drafts, S.records, S.authorities, S.snapshots, S.preparations, S.receipts, CUSTODY_STORES.pending, CUSTODY_STORES.imports];
  }

  readArchive(projectId: string): Promise<Outcome<ProjectArchive | null>> {
    const { S } = this;
    const withLogs = this.logStores.length > 0;
    return this.read([S.projects, S.publishers, S.publications, S.drafts, S.snapshots, S.receipts, S.authorities, CUSTODY_STORES.imports, ...this.logStores], async (tx) => {
      const metadata = await tx.get(S.projects, projectId, projectMetadata);
      if (!metadata) return null;
      const publisher = (await tx.get(S.publishers, projectId, localPublisher)) ?? null;
      const imports = await tx.getAll(CUSTODY_STORES.imports, importReceiptShape, under(projectId));
      return {
        metadata,
        publisher,
        publications: await tx.getAll(S.publications, localPublication, under(projectId)),
        drafts: await tx.getAll(S.drafts, draftShape, under(projectId)),
        snapshots: await tx.getAll(S.snapshots, hashedSnapshot, under(projectId)),
        receipts: await tx.getAll(S.receipts, receiptShape, under(projectId)),
        archivedReceipts: imports.flatMap((i) => i.receipts),
        authorities: publisher ? await this.authoritiesOf(tx, publisher.publisherId) : [],
        ...(withLogs ? await this.logsOf(tx, projectId) : {}),
      };
    });
  }

  private async logsOf(tx: Tx, projectId: string) {
    const stored = await tx.getAll(LOG_STORES.logs, storedLogShape, under(projectId));
    const logs = stored.map((s) => s.state);
    const identity = (await tx.get(LOG_STORES.identities, projectId, storedIdentityRow)) ?? null;
    const logRows = [];
    for (const { head } of logs.map((s) => s.continuation)) {
      const prefix = [projectId, head.publicationId];
      logRows.push({ publicationId: head.publicationId, rows: await tx.getAll(LOG_STORES.logRows, logRowShape, IDBKeyRange.bound(prefix, [...prefix, []])) });
    }
    return { logs, logRows, identity };
  }

  private authoritiesOf(tx: Tx, publisherId: string): Promise<StoredAuthority[]> {
    return tx.getAllByIndex(this.S.authorities, 'publisherId', publisherId, storedAuthority);
  }

  loadPendingCredential(projectId: string): Promise<Outcome<PendingCredential | null>> {
    return this.read([CUSTODY_STORES.pending], async (tx) => (await tx.get(CUSTODY_STORES.pending, projectId, pendingShape)) ?? null);
  }

  /** Device-local state outside the authoring revisions, like a preparation (MP-LOC-001). */
  async savePendingCredential(projectId: string, pending: PendingCredential | null): Promise<Outcome<null>> {
    if (pending) {
      const malformed = checkInput(pendingShape, pending);
      if (malformed) return malformed;
    }
    return this.commit([this.S.projects, CUSTODY_STORES.pending], async (tx) => {
      const project = await tx.get(this.S.projects, projectId, projectMetadata);
      if (!project) return missing(projectId);
      if (pending) await tx.put(CUSTODY_STORES.pending, pending, projectId);
      else await tx.delete(CUSTODY_STORES.pending, projectId);
      return ok({ value: null, project, changes: null });
    });
  }

  /**
   * Moves one credential label to the front, so Studio asks for that passkey first on this
   * device. Device-local like a preparation: it changes no authoring revision.
   */
  preferCredential(projectId: string, keyId: string): Promise<Outcome<null>> {
    const { S } = this;
    return this.commit([S.projects, S.publishers], async (tx) => {
      const project = await tx.get(S.projects, projectId, projectMetadata);
      if (!project) return missing(projectId);
      const publisher = await tx.get(S.publishers, projectId, localPublisher);
      if (!publisher) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'publisher', projectId } });
      const label = publisher.credentials.find((c) => c.keyId === keyId) ?? { keyId, label: '', transports: [] };
      await tx.put(S.publishers, { ...publisher, credentials: [label, ...publisher.credentials.filter((c) => c.keyId !== keyId)] }, projectId);
      return ok({ value: null, project, changes: [{ target: { object: 'publisher', projectId }, revision: null }] });
    });
  }

  /**
   * Advances the publisher's selected authority to a certificate that extends the expected one, through
   * the certificates `between`, under the project revision guard, with the credential labels after the change.
   */
  async commitAuthority(projectId: string, input: AuthorityCommit): Promise<Outcome<{ projectRevision: number }>> {
    const added = [...(input.between ?? []), input.authority];
    const malformed = added.map((a) => checkInput(storedAuthority, a)).find(Boolean);
    if (malformed) return malformed;
    const forged = await verifyHashes({ authorities: added });
    if (forged) return forged;
    if (added.some((a, i) => a.certificate.body.previous !== (added[i - 1]?.hash ?? input.expectedAuthorityHash))) return invalid('the certificate does not extend the expected authority');
    const { S } = this;
    return this.commit([S.projects, S.publishers, S.authorities, CUSTODY_STORES.pending], async (tx) => {
      const project = await tx.get(S.projects, projectId, projectMetadata);
      if (!project) return missing(projectId);
      const target = { object: 'project', projectId } as const;
      if (project.revision !== input.expectedRevision) return stale(target, input.expectedRevision, project.revision);
      const publisher = await tx.get(S.publishers, projectId, localPublisher);
      if (!publisher) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'publisher', projectId } });
      if (publisher.selectedAuthorityHash !== input.expectedAuthorityHash || added.some((a) => a.certificate.body.publisherId !== publisher.publisherId)) {
        return conflict({ code: 'STALE_REVISION', reason: 'stale-revision', target: { object: 'publisher', projectId }, expected: null, actual: null });
      }
      const next: LocalPublisher = { ...publisher, selectedAuthorityHash: input.authority.hash, credentials: input.credentials };
      const invalidPublisher = checkInput(localPublisher, next);
      if (invalidPublisher) return invalidPublisher;
      for (const authority of added) {
        const mismatch = await putImmutable(tx, S.authorities, authority.hash, storedAuthority, authority, (a) => a.certificate.body);
        if (mismatch) return mismatch;
      }
      const mismatch = await sharedKey(tx, S, publisher.publisherId, input.authority.hash, { object: 'publisher', projectId });
      if (mismatch) return mismatch;
      await tx.put(S.publishers, next, projectId);
      if (input.clearPending) await tx.delete(CUSTODY_STORES.pending, projectId);
      const advanced = { ...project, revision: project.revision + 1, updatedAt: this.now() };
      await tx.put(S.projects, advanced, projectId);
      return ok({
        value: { projectRevision: advanced.revision },
        project: advanced,
        changes: [
          { target: { object: 'publisher', projectId }, revision: null },
          { target, revision: advanced.revision },
        ],
      });
    });
  }

  async commitImport(input: ImportCommit): Promise<Outcome<{ projectId: string; revision: number }>> {
    const malformed =
      checkInput(importReceiptShape, input.receipt) ??
      (input.publisher ? checkInput(localPublisher, input.publisher) : null) ??
      (input.target.kind === 'new' ? checkInput(projectMetadata, input.target.metadata) : null) ??
      input.publications.map((p) => checkInput(localPublication, p)).find(Boolean) ??
      input.drafts.map((d) => checkInput(draftShape, d)).find(Boolean) ??
      input.records.map((r) => checkInput(hashedRecord, r)).find(Boolean) ??
      input.authorities.map((a) => checkInput(storedAuthority, a)).find(Boolean) ??
      input.snapshots.map((s) => checkInput(hashedSnapshot, s)).find(Boolean) ??
      (input.logs ?? []).map((l) => checkInput(logStateShape, l)).find(Boolean) ??
      (input.logRows ?? []).flatMap((entry) => entry.rows.map((r) => checkInput(logRowShape, r))).find(Boolean) ??
      (input.identity ? checkInput(identityRowShape, input.identity) : null) ??
      null;
    if (malformed) return malformed;
    const logs = input.logs ?? [];
    const logRows = input.logRows ?? [];
    const remove = input.remove ?? [];
    if (logs.length + logRows.length + remove.length > 0 && this.logStores.length === 0) {
      return storageError({ code: 'STORAGE_UNAVAILABLE', reason: 'unavailable', detail: 'this database has no log stores; open it with studioMigrationsV2' });
    }
    const heads = new Map(logs.map((l) => [l.continuation.head.publicationId, l] as const));
    if (heads.size !== logs.length || logRows.some((entry) => !heads.has(entry.publicationId))) return invalid('log rows must belong to one of the logs written with them');
    if (remove.some((id) => heads.has(id) || input.publications.some((p) => p.publicationId === id) || input.drafts.some((d) => d.publicationId === id))) {
      return invalid('a commit cannot both write and remove a publication');
    }
    const logHashes = new Map<string, string>();
    for (const [publicationId, log] of heads) logHashes.set(publicationId, await headHash(log.continuation.head));
    const forged = await verifyHashes({ records: input.records, authorities: input.authorities });
    if (forged) return forged;
    for (const snapshot of input.snapshots) {
      const bad = await verifyHashes({ snapshot });
      if (bad) return bad;
    }
    const { S } = this;
    const now = this.now();
    return this.commit([...this.all, ...this.logStores], async (tx) => {
      let project: ProjectMetadata;
      const { target } = input;
      if (target.kind === 'new') {
        if (await tx.get(S.projects, target.metadata.id, projectMetadata)) return conflict({ code: 'STALE_REVISION', reason: 'stale-revision', target: { object: 'project', projectId: target.metadata.id }, expected: null, actual: 0 });
        project = target.metadata;
      } else {
        const current = await tx.get(S.projects, target.projectId, projectMetadata);
        if (!current) return missing(target.projectId);
        if (current.revision !== target.expectedRevision) return stale({ object: 'project', projectId: current.id }, target.expectedRevision, current.revision);
        project = { ...current, revision: current.revision + 1, updatedAt: now, selectedSnapshotHash: target.selectedSnapshotHash };
      }
      const projectId = project.id;

      if (input.publisher) {
        const holder = await tx.getByIndex(S.publishers, 'publisherId', input.publisher.publisherId, localPublisher);
        if (holder && holder.primaryKey !== projectId) {
          return conflict({ code: 'STALE_REVISION', reason: 'occupied', target: { object: 'publisher', projectId: String(holder.primaryKey) }, publisherId: input.publisher.publisherId });
        }
        const occupant = await tx.get(S.publishers, projectId, localPublisher);
        if (occupant && occupant.publisherId !== input.publisher.publisherId) {
          return conflict({ code: 'STALE_REVISION', reason: 'occupied', target: { object: 'publisher', projectId }, publisherId: occupant.publisherId });
        }
      }
      for (const record of input.records) {
        const mismatch = await putImmutable(tx, S.records, record.hash, hashedRecord, record, (r) => r.record);
        if (mismatch) return mismatch;
      }
      for (const authority of input.authorities) {
        const mismatch = await putImmutable(tx, S.authorities, authority.hash, storedAuthority, authority, (a) => a.certificate.body);
        if (mismatch) return mismatch;
      }
      // S1 over the selected chain only: a side branch stored beside it counts once a commit selects it.
      const shared = input.publisher && (await sharedKey(tx, S, input.publisher.publisherId, input.publisher.selectedAuthorityHash, { object: 'publisher', projectId }));
      if (shared) return shared;
      for (const snapshot of input.snapshots) {
        const mismatch = await putImmutable(tx, S.snapshots, [projectId, snapshot.hash], hashedSnapshot, snapshot, (s) => s.stored.snapshot);
        if (mismatch) return mismatch;
      }
      for (const publication of input.publications) await tx.put(S.publications, publication, [projectId, publication.publicationId]);
      for (const draft of input.drafts) {
        if (await tx.get(S.drafts, [projectId, draft.id], draftShape)) {
          return conflict({ code: 'STALE_REVISION', reason: 'stale-revision', target: { object: 'draft', projectId, draftId: draft.id }, expected: null, actual: null });
        }
        await tx.put(S.drafts, draft, [projectId, draft.id]);
      }
      for (const [publicationId, state] of heads) {
        // The deletions made here are this browser's own record (MP2-213): a restore keeps them and takes none from the file.
        const made = (await tx.get(LOG_STORES.logs, [projectId, publicationId], storedLogShape))?.made;
        await tx.put(LOG_STORES.logs, { state, headHash: logHashes.get(publicationId)!, ...(made ? { made } : {}) }, [projectId, publicationId]);
      }
      for (const { publicationId, rows } of logRows) {
        for (const row of rows) {
          const key = [projectId, publicationId, row.sequence];
          const existing = await tx.get(LOG_STORES.logRows, key, logRowShape);
          if (existing && existing.editionHash !== row.editionHash) return conflict({ code: 'INVALID_PROOF', reason: 'record-mismatch', target: { object: 'record', hash: row.editionHash } });
          if (!existing) await tx.put(LOG_STORES.logRows, row, key);
        }
      }
      if (input.identity) await tx.put(LOG_STORES.identities, input.identity, projectId);
      if (input.publisher) await tx.put(S.publishers, input.publisher, projectId);
      await tx.put(CUSTODY_STORES.imports, input.receipt, [projectId, input.receipt.importReceiptId]);
      const removed = await removePublications(tx, S, projectId, remove, this.referenced);
      await tx.put(S.projects, project, projectId);
      return ok({ value: { projectId, revision: project.revision }, project, changes: [...removed, { target: { object: 'project', projectId }, revision: project.revision }] });
    });
  }

  /**
   * Deletes the project's own objects, then every record and authority that only it referenced
   * (MP-LOC-008). Reachability covers every other project's publisher, snapshots, drafts and
   * preparations.
   */
  deleteProject(projectId: string, expectedRevision: number): Promise<Outcome<{ reclaimedBytes: number }>> {
    const { S } = this;
    const withLogs = this.logStores.length > 0;
    return this.commit([...this.all, ...this.logStores], async (tx) => {
      const project = await tx.get(S.projects, projectId, projectMetadata);
      if (!project) return missing(projectId);
      if (project.revision !== expectedRevision) return stale({ object: 'project', projectId }, expectedRevision, project.revision);
      let reclaimed = 0;
      const drop = async (store: string, key: IDBValidKey, value: unknown) => {
        reclaimed += bytesOf(value);
        await tx.delete(store, key);
      };

      const publisher = await tx.get(S.publishers, projectId, localPublisher);
      const candidates = new Set<string>();
      const references = (snapshots: HashedSnapshot[], drafts: Draft[], preparations: { records: { hash: string }[] }[], owner: LocalPublisher | undefined) => {
        const hashes = snapshots.flatMap((s) => s.stored.recordProofs.map((p) => p.hash));
        hashes.push(...drafts.flatMap((d) => d.assetHashes), ...preparations.flatMap((p) => p.records.map((r) => r.hash)));
        if (owner) hashes.push(owner.publisherHash);
        return hashes;
      };

      const own = {
        publications: await tx.getAll(S.publications, localPublication, under(projectId)),
        drafts: await tx.getAll(S.drafts, draftShape, under(projectId)),
        snapshots: await tx.getAll(S.snapshots, hashedSnapshot, under(projectId)),
        preparations: await tx.getAll(S.preparations, preparationShape, under(projectId)),
        receipts: await tx.getAll(S.receipts, receiptShape, under(projectId)),
        imports: await tx.getAll(CUSTODY_STORES.imports, importReceiptShape, under(projectId)),
      };
      for (const hash of references(own.snapshots, own.drafts, own.preparations, publisher)) candidates.add(hash);
      if (withLogs) for (const hash of await logReferences(tx, S.records, projectId)) candidates.add(hash);
      for (const p of own.publications) await drop(S.publications, [projectId, p.publicationId], p);
      for (const d of own.drafts) await drop(S.drafts, [projectId, d.id], d);
      for (const s of own.snapshots) await drop(S.snapshots, [projectId, s.hash], s);
      for (const p of own.preparations) await drop(S.preparations, [projectId, p.preparationId], p);
      for (const r of own.receipts) await drop(S.receipts, [projectId, r.requestId], r);
      for (const i of own.imports) await drop(CUSTODY_STORES.imports, [projectId, i.importReceiptId], i);
      if (withLogs) await dropLogs(tx, projectId, drop);
      const pending = await tx.get(CUSTODY_STORES.pending, projectId, pendingShape);
      if (pending) await drop(CUSTODY_STORES.pending, projectId, pending);
      if (publisher) {
        await drop(S.publishers, projectId, publisher);
        // One publisher lives in one project (the publisherId index is unique), so its certificates go with it.
        for (const authority of await this.authoritiesOf(tx, publisher.publisherId)) await drop(S.authorities, authority.hash, authority);
      }
      await drop(S.projects, projectId, project);

      const retained = new Set<string>();
      for (const other of await tx.getAll(S.projects, projectMetadata)) {
        const hashes = references(
          await tx.getAll(S.snapshots, hashedSnapshot, under(other.id)),
          await tx.getAll(S.drafts, draftShape, under(other.id)),
          await tx.getAll(S.preparations, preparationShape, under(other.id)),
          await tx.get(S.publishers, other.id, localPublisher),
        );
        for (const hash of hashes) retained.add(hash);
        if (withLogs) for (const hash of await logReferences(tx, S.records, other.id)) retained.add(hash);
      }
      for (const hash of candidates) {
        if (retained.has(hash)) continue;
        const record = await tx.get(S.records, hash, hashedRecord);
        if (record) await drop(S.records, hash, record);
      }
      return ok({ value: { reclaimedBytes: reclaimed }, project, changes: [{ target: { object: 'project', projectId }, revision: null }] });
    });
  }
}
