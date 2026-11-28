/**
 * Version 2 publication logs in the Studio database (factory/protocol-v2/DESIGN.md sections 14,
 * 19, 20), the implementation of core's ProjectLogPort. Per publication: one `logs` value (the
 * state: signed head, authority chain, right edge, held range) and one `logRows` value per
 * edition, so appending an edition writes one row and one state, never the whole log. Hashes are
 * computed before a transaction opens, because a body may await only IndexedDB requests.
 */
import { headHash } from '@manifest/protocol/v2';
import type { Change } from './announce';
import { under, type Migration, type Tx } from './database';
import type { Commit, Read } from './custody';
import { putImmutable, verifyHashes } from './immutable';
import {
  hashedRecord,
  headPreparation as headPreparationShape,
  headReceipt as headReceiptShape,
  localPublication,
  logRow as logRowShape,
  projectMetadata,
  publicationLogState as stateShape,
  storedLog as storedLogShape,
  identityRow as identityRowShape,
  storedIdentityRow,
  type IdentityRow,
  draft as draftShape,
  type Draft,
  type HashedRecord,
  type HeadPreparation,
  type HeadReceipt,
  type LocalPublication,
  type LocalId,
  type LogRow,
  type ProjectMetadata,
  type PublicationLogState,
} from './local-data';
import { checkInput, conflict, invalid, ok, stale, storageError, type Failure, type Outcome, type Target } from './outcome';

/** Object store names of the version 2 database (studio.ts STUDIO_DATABASE_2). */
export const LOG_STORES = { logs: 'logs', logRows: 'logRows', headPreparations: 'headPreparations', headReceipts: 'headReceipts', identities: 'identities' } as const;
export const LOG_STORE_LIST: readonly string[] = Object.values(LOG_STORES);

/**
 * Version 4 of the version 2 database: the log stores, keyed [projectId, publicationId] (logs),
 * [projectId, publicationId, sequence] (logRows), [projectId, id] (head preparations and receipts),
 * and the identity row per project (DESIGN section 24), keyed by projectId.
 */
export const addLogs: Migration = (db) => {
  for (const name of LOG_STORE_LIST) db.createObjectStore(name);
};

/** The record hash of the PublisherRecord a log's key history names (epoch 0's publisherHash). */
/** Names of the stores a ProjectLogs instance needs from the version 1 to 3 schema. */
export type BaseStores = { projects: string; publications: string; drafts: string; records: string };

/** The keys [prefix..., x] for every x, of a compound-keyed store. */
const prefixed = (...prefix: string[]) => IDBKeyRange.bound(prefix, [...prefix, []]);

const jsonString = (value: unknown, key: string): string | null => {
  const found = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  return typeof found === 'string' ? found : null;
};

/**
 * Every record hash the project's logs and head preparations name: each log's head publication
 * record (the publisher record is the project's own), each row's edition with that edition's document, assets, source and
 * publication record. Reads only; call inside a transaction that includes the log stores and records.
 */
export async function logReferences(tx: Tx, records: string, projectId: string): Promise<string[]> {
  const named: string[] = [];
  for (const { state } of await tx.getAll(LOG_STORES.logs, storedLogShape, under(projectId))) {
    const { head } = state.continuation;
    named.push(head.publicationHash);
    for (const row of await tx.getAll(LOG_STORES.logRows, logRowShape, prefixed(projectId, head.publicationId))) {
      // An edition this browser dropped (expired, MP2-156, or deleted) names nothing: its row stays, its content does not.
      if (row.content !== undefined) continue;
      named.push(row.editionHash);
      const edition = await tx.get(records, row.editionHash, hashedRecord);
      if (!edition) continue;
      const fields = edition.record as Record<string, unknown>;
      for (const key of ['documentHash', 'sourceHash', 'publicationHash']) {
        const hash = jsonString(fields, key);
        if (hash) named.push(hash);
      }
      if (Array.isArray(fields.assetHashes)) for (const h of fields.assetHashes) if (typeof h === 'string') named.push(h);
    }
  }
  for (const prep of await tx.getAll(LOG_STORES.headPreparations, headPreparationShape, under(projectId))) {
    for (const r of prep.records) named.push(r.hash);
    named.push(prep.next.continuation.head.publicationHash);
  }
  return named;
}

/** Deletes every log object of one project; returns what it removed for the byte count. */
export async function dropLogs(tx: Tx, projectId: string, drop: (store: string, key: IDBValidKey, value: unknown) => Promise<void>) {
  for (const s of await tx.getAll(LOG_STORES.logs, storedLogShape, under(projectId))) {
    const id = s.state.continuation.head.publicationId;
    await drop(LOG_STORES.logs, [projectId, id], s);
    for (const row of await tx.getAll(LOG_STORES.logRows, logRowShape, prefixed(projectId, id))) await drop(LOG_STORES.logRows, [projectId, id, row.sequence], row);
  }
  for (const p of await tx.getAll(LOG_STORES.headPreparations, headPreparationShape, under(projectId))) await drop(LOG_STORES.headPreparations, [projectId, p.preparationId], p);
  for (const r of await tx.getAll(LOG_STORES.headReceipts, headReceiptShape, under(projectId))) await drop(LOG_STORES.headReceipts, [projectId, r.requestId], r);
  const identity = await tx.get(LOG_STORES.identities, projectId, storedIdentityRow);
  if (identity) await drop(LOG_STORES.identities, projectId, identity);
}

export type PublicationCommitInput = {
  publicationId: string;
  expectedHead: string | null;
  state: PublicationLogState;
  rows: LogRow[];
  records: HashedRecord[];
  dropRowsAfter?: number | undefined;
  /** Rows stored `pruned` held live again (core's LogPublicationCommit `revive`). */
  revive?: LogRow[] | undefined;
  publication?: { settings: LocalPublication; expectedSettingsRevision: number | null } | undefined;
  /** Entries the stored head newly names as deleted, signed here: pruned in this transaction with the cause `deleted-here` (core's LogPublicationCommit `deletesHere`). */
  deletesHere?: ReadonlyArray<Pick<LogRow, 'sequence' | 'editionHash'>> | undefined;
  /** Entries the stored head names because an unsigned deletion was accepted: pruned in this transaction with the cause `signed-deletion` (core's `deletesSigned`). */
  deletesSigned?: ReadonlyArray<Pick<LogRow, 'sequence' | 'editionHash'>> | undefined;
};

export type LogCommitInput = {
  publications: PublicationCommitInput[];
  identity: { expected: number | null; row: IdentityRow };
  remove?: string[] | undefined;
  publish?:
    | {
        publicationId: string;
        requestId: LocalId;
        preparationId: string;
        projectRevision: number;
        draft: Pick<Draft, 'id' | 'revision'> | null;
        settingsRevision: number;
        output: Pick<HeadReceipt, 'editionId' | 'outputFormat' | 'outputBytes' | 'outputDigest' | 'selectedEditionId'>;
      }
    | undefined;
};

export type LogCommitted = { projectRevision: number; receipt: HeadReceipt | null; replayed: boolean };

/** The earlier of two expiry times, either of which may be absent (no expiry). */
const earlier = (a: string | null, b: string | null) => (a === null ? b : b === null ? a : a <= b ? a : b);

/** The earliest expiresAt among rows whose content is still held, or null. */
const earliestOf = (rows: readonly LogRow[]) => rows.reduce<string | null>((soonest, row) => (row.content !== undefined || row.expiresAt === undefined ? soonest : earlier(soonest, row.expiresAt)), null);

/** One deletion made here: the row's sequence and edition hash (StoredLog `made`). */
type Made = { sequence: number; editionHash: string };

/** `made` with `more`, one per sequence, by ascending sequence. */
const withMade = (made: readonly Made[], more: readonly Made[]): Made[] => [...new Map([...made, ...more].map((d) => [d.sequence, d] as const)).values()].sort((a, b) => a.sequence - b.sequence);

/** What a prune did: rows marked, and records deleted. */
export type Pruned = { rows: number; records: number };
/** Core's PruneInput (ports/log.ts): `cause` absent is `expired`. */
export type PruneInput = { publicationId: string; editions: ReadonlyArray<{ sequence: number; editionHash: string }>; cause?: 'expired' | 'signed-deletion' | 'deleted-here' | undefined };

/** Every record hash an edition names besides itself and its publication record. */
function contentHashes(edition: Record<string, unknown> | undefined): string[] {
  if (!edition) return [];
  const out: string[] = [];
  for (const field of ['documentHash', 'sourceHash']) if (typeof edition[field] === 'string') out.push(edition[field] as string);
  if (Array.isArray(edition.assetHashes)) for (const h of edition.assetHashes) if (typeof h === 'string') out.push(h);
  return out;
}

/** The record hashes a set of records names that something else may still need: the caller deletes those `referenced` no longer names. */
async function deleteUnreferenced(tx: Tx, records: string, candidates: Iterable<string>, referenced: (tx: Tx) => Promise<Set<string>>): Promise<number> {
  const named = await referenced(tx);
  let deleted = 0;
  for (const hash of candidates) {
    if (named.has(hash)) continue;
    if (await tx.get(records, hash, hashedRecord)) {
      await tx.delete(records, hash);
      deleted++;
    }
  }
  return deleted;
}

/**
 * A closed publication leaves this browser whole: its log, rows, receipts, preparations, settings and drafts, then the
 * records nothing else names. Runs inside a transaction over the project, publication, draft, record, reach and log
 * stores, after everything else the commit writes, so `referenced` sees the final state. Returns the changes to announce.
 */
export async function removePublications(tx: Tx, S: BaseStores, projectId: string, remove: readonly string[], referenced: (tx: Tx) => Promise<Set<string>>): Promise<Change[]> {
  const changes: Change[] = [];
  const released = new Set<string>();
  for (const publicationId of remove) {
    const target: Target = { object: 'publication', projectId, publicationId };
    if (await tx.get(LOG_STORES.logs, [projectId, publicationId], storedLogShape)) {
      await tx.delete(LOG_STORES.logs, [projectId, publicationId]);
      for (const row of await tx.getAll(LOG_STORES.logRows, logRowShape, prefixed(projectId, publicationId))) {
        released.add(row.editionHash);
        for (const h of contentHashes((await tx.get(S.records, row.editionHash, hashedRecord))?.record as Record<string, unknown> | undefined)) released.add(h);
        await tx.delete(LOG_STORES.logRows, [projectId, publicationId, row.sequence]);
      }
    }
    for (const r of await tx.getAll(LOG_STORES.headReceipts, headReceiptShape, under(projectId))) if (r.publicationId === publicationId) await tx.delete(LOG_STORES.headReceipts, [projectId, r.requestId]);
    for (const prep of await tx.getAll(LOG_STORES.headPreparations, headPreparationShape, under(projectId))) {
      if (prep.binding.publicationId !== publicationId) continue;
      for (const r of prep.records) released.add(r.hash);
      await tx.delete(LOG_STORES.headPreparations, [projectId, prep.preparationId]);
    }
    for (const draft of await tx.getAll(S.drafts, draftShape, under(projectId))) {
      if (draft.publicationId !== publicationId) continue;
      for (const h of draft.assetHashes) released.add(h);
      await tx.delete(S.drafts, [projectId, draft.id]);
      changes.push({ target: { object: 'draft', projectId, draftId: draft.id }, revision: null });
    }
    const settings = await tx.get(S.publications, [projectId, publicationId], localPublication);
    if (settings) {
      if (settings.frozenPublicationHash) released.add(settings.frozenPublicationHash);
      await tx.delete(S.publications, [projectId, publicationId]);
    }
    changes.push({ target, revision: null });
  }
  if (released.size > 0) await deleteUnreferenced(tx, S.records, released, referenced);
  return changes;
}

export class ProjectLogs {
  constructor(
    private readonly projectId: string,
    private readonly S: BaseStores,
    private readonly read: Read,
    private readonly commit: Commit,
    private readonly available: boolean,
    private readonly now: () => string,
    /** Stores `referenced` reads besides the log stores, and the reachability of every record across projects. */
    private readonly reach: { stores: readonly string[]; referenced: (tx: Tx) => Promise<Set<string>> } = { stores: [], referenced: async () => new Set() },
  ) {}

  private readonly unavailable = (): Failure =>
    storageError({ code: 'STORAGE_UNAVAILABLE', reason: 'unavailable', detail: 'this database has no log stores; open it with studioMigrationsV2' });

  private async guarded<T>(stores: readonly string[], body: (tx: Tx) => Promise<T>): Promise<Outcome<T>> {
    return this.available ? this.read(stores, body) : this.unavailable();
  }

  loadLog(publicationId: string): Promise<Outcome<PublicationLogState | null>> {
    return this.guarded([LOG_STORES.logs], async (tx) => (await tx.get(LOG_STORES.logs, [this.projectId, publicationId], storedLogShape))?.state ?? null);
  }

  listLogs(): Promise<Outcome<PublicationLogState[]>> {
    return this.guarded([LOG_STORES.logs], async (tx) => (await tx.getAll(LOG_STORES.logs, storedLogShape, under(this.projectId))).map((s) => s.state));
  }

  loadIdentity(): Promise<Outcome<IdentityRow | null>> {
    return this.guarded([LOG_STORES.identities], async (tx) => (await tx.get(LOG_STORES.identities, this.projectId, storedIdentityRow)) ?? null);
  }

  async readRows(publicationId: string, from: number, to: number): Promise<Outcome<LogRow[]>> {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0) return invalid('rows are read by sequence range');
    if (to < from) return ok([]);
    return this.guarded([LOG_STORES.logRows], (tx) =>
      tx.getAll(LOG_STORES.logRows, logRowShape, IDBKeyRange.bound([this.projectId, publicationId, from], [this.projectId, publicationId, to])),
    );
  }

  /**
   * Drops the content of editions in one transaction: each named row whose hash matches is marked
   * `content: 'pruned'` (cause `expired`, MP2-156) or `'deleted'` (the other causes, which also win
   * over an earlier 'pruned'), each such edition's head receipt (which holds its whole link) is
   * deleted, and the edition's record, document, source and images are deleted unless something
   * still names them (computed after the rows are marked, over every project). Only the cause
   * `deleted-here` adds the rows to the log's `made` list (MP2-213); no other cause, and no row's
   * mark, ever does. It does not touch the identity row or the project revision, so no preparation
   * or signature goes stale.
   */
  async pruneEditions(input: PruneInput): Promise<Outcome<Pruned>> {
    if (!this.available) return this.unavailable();
    for (const e of input.editions) if (!Number.isSafeInteger(e.sequence) || e.sequence < 1) return invalid('an edition is pruned by its sequence');
    const { S, projectId } = this;
    return this.commit<Pruned>([S.projects, S.records, ...this.reach.stores, ...LOG_STORE_LIST], async (tx) => {
      const project = await tx.get(S.projects, projectId, projectMetadata);
      if (!project) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'project', projectId } });
      return ok({ value: await this.pruneIn(tx, input), project, changes: null });
    });
  }

  /** The prune itself, inside a transaction over the project, record, reach and log stores: `pruneEditions`, and a commit's `deletesHere`. */
  private async pruneIn(tx: Tx, input: PruneInput): Promise<Pruned> {
    const cause = input.cause ?? 'expired';
    const content = cause === 'expired' ? 'pruned' : 'deleted';
    const { S, projectId } = this;
    {
      const candidates = new Set<string>();
      const pruned = new Set<string>();
      const made: Made[] = [];
      let rows = 0;
      for (const { sequence, editionHash } of input.editions) {
        const key = [projectId, input.publicationId, sequence];
        const row = await tx.get(LOG_STORES.logRows, key, logRowShape);
        if (!row || row.editionHash !== editionHash) continue;
        if (row.content !== content && row.content !== 'deleted') {
          await tx.put(LOG_STORES.logRows, { ...row, content }, key);
          rows++;
        }
        if (cause === 'deleted-here') made.push({ sequence, editionHash });
        pruned.add(editionHash);
        candidates.add(editionHash);
        for (const h of contentHashes((await tx.get(S.records, editionHash, hashedRecord))?.record as Record<string, unknown> | undefined)) candidates.add(h);
      }
      for (const receipt of await tx.getAll(LOG_STORES.headReceipts, headReceiptShape, under(projectId))) {
        if (receipt.editionId !== null && pruned.has(receipt.editionId)) await tx.delete(LOG_STORES.headReceipts, [projectId, receipt.requestId]);
      }
      const stored = await tx.get(LOG_STORES.logs, [projectId, input.publicationId], storedLogShape);
      // A preparation of this publication that extends a head it no longer has can never publish, and it still holds the entry's text inline (a second `edition.prepare` leaves the first behind).
      for (const prep of await tx.getAll(LOG_STORES.headPreparations, headPreparationShape, under(projectId))) {
        if (prep.binding.publicationId !== input.publicationId || prep.binding.expectedHead === (stored?.headHash ?? null)) continue;
        if (prep.records.some((r) => candidates.has(r.hash))) await tx.delete(LOG_STORES.headPreparations, [projectId, prep.preparationId]);
      }
      if (stored) {
        const left = await tx.getAll(LOG_STORES.logRows, logRowShape, prefixed(projectId, input.publicationId));
        await tx.put(LOG_STORES.logs, { state: stored.state, headHash: stored.headHash, earliest: earliestOf(left), made: withMade(stored.made ?? [], made) }, [projectId, input.publicationId]);
      }
      const records = await deleteUnreferenced(tx, S.records, candidates, this.reach.referenced);
      return { rows, records };
    }
  }

  /**
   * The earliest expiresAt among a log's unpruned rows, or null (MP2-156): a lower bound the commits
   * and prunes keep, so a sweep that finds it far off reads no row. A log that does not know it yet
   * reads its rows once and keeps what it finds.
   */
  async earliestExpiry(publicationId: string): Promise<Outcome<string | null>> {
    if (!this.available) return this.unavailable();
    const known = await this.guarded([LOG_STORES.logs], async (tx) => {
      const stored = await tx.get(LOG_STORES.logs, [this.projectId, publicationId], storedLogShape);
      return stored ? (stored.earliest !== undefined ? { known: stored.earliest } : { known: undefined }) : { known: null };
    });
    if (known.kind !== 'ok' || known.value.known !== undefined) return known.kind === 'ok' ? ok(known.value.known!) : known;
    const { S, projectId } = this;
    return this.commit<string | null>([S.projects, ...LOG_STORE_LIST], async (tx) => {
      const project = await tx.get(S.projects, projectId, projectMetadata);
      if (!project) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'project', projectId } });
      const stored = await tx.get(LOG_STORES.logs, [projectId, publicationId], storedLogShape);
      if (!stored) return ok({ value: null, project, changes: null });
      const earliest = earliestOf(await tx.getAll(LOG_STORES.logRows, logRowShape, prefixed(projectId, publicationId)));
      await tx.put(LOG_STORES.logs, { ...stored, earliest }, [projectId, publicationId]);
      return ok({ value: earliest, project, changes: null });
    });
  }

  /**
   * The hashes of the entries the person deleted in this browser, in sequence order (MP2-213): the
   * log's own `made` list, which only a prune with the cause `deleted-here` adds to. Never read from
   * a row's mark, so nothing a value, a link, a backup or a merge writes reaches it.
   */
  async deletionsMade(publicationId: string): Promise<Outcome<string[]>> {
    return this.guarded([LOG_STORES.logs], async (tx) => ((await tx.get(LOG_STORES.logs, [this.projectId, publicationId], storedLogShape))?.made ?? []).map((d) => d.editionHash));
  }

  async saveHeadPreparation(preparation: HeadPreparation): Promise<Outcome<{ preparationId: string }>> {
    if (!this.available) return this.unavailable();
    const malformed = checkInput(headPreparationShape, preparation);
    if (malformed) return malformed;
    const key = [this.projectId, preparation.preparationId];
    return this.commit([this.S.projects, LOG_STORES.headPreparations], async (tx) => {
      const project = await tx.get(this.S.projects, this.projectId, projectMetadata);
      if (!project) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'project', projectId: this.projectId } });
      const existing = await tx.get(LOG_STORES.headPreparations, key, headPreparationShape);
      if (!existing) await tx.put(LOG_STORES.headPreparations, preparation, key);
      const target = { object: 'preparation', projectId: this.projectId, preparationId: preparation.preparationId } as const;
      return ok({ value: { preparationId: preparation.preparationId }, project, changes: existing ? null : [{ target, revision: null }] });
    });
  }

  loadHeadPreparation(preparationId: string): Promise<Outcome<HeadPreparation | null>> {
    return this.guarded([LOG_STORES.headPreparations], async (tx) => (await tx.get(LOG_STORES.headPreparations, [this.projectId, preparationId], headPreparationShape)) ?? null);
  }

  loadHeadReceipt(requestId: string): Promise<Outcome<HeadReceipt | null>> {
    return this.guarded([LOG_STORES.headReceipts], async (tx) => (await tx.get(LOG_STORES.headReceipts, [this.projectId, requestId], headReceiptShape)) ?? null);
  }

  loadHeadReceiptOfPreparation(preparationId: string): Promise<Outcome<HeadReceipt | null>> {
    return this.guarded([LOG_STORES.headReceipts], async (tx) => (await tx.getAll(LOG_STORES.headReceipts, headReceiptShape, under(this.projectId))).find((r) => r.preparationId === preparationId) ?? null);
  }

  /**
   * One compare-and-commit of every publication log a commit names and the identity row. Writes, in
   * one transaction: the new records (only those not stored yet), the rows not stored yet (after
   * removing rows past `dropRowsAfter`), each log state, each publication's local settings when
   * they changed, the identity row, for a publish the receipt and the preparation's deletion, the
   * removal of each publication `remove` names, and the project revision. Nothing is written when
   * any comparison fails: a stored head that is not the expected one (stale-preparation) or an
   * identity serial that moved (identity-moved).
   */
  async commitLog(input: LogCommitInput): Promise<Outcome<LogCommitted>> {
    if (!this.available) return this.unavailable();
    const ids = new Set<string>();
    for (const p of input.publications) {
      if (p.state.continuation.head.publicationId !== p.publicationId) return invalid('the state belongs to another publication');
      if (ids.has(p.publicationId)) return invalid('a commit names each publication once');
      ids.add(p.publicationId);
      const malformed =
        checkInput(stateShape, p.state) ??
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
    const deleting = input.publications.some((p) => (p.deletesHere ?? []).length + (p.deletesSigned ?? []).length > 0);
    const remove = input.remove ?? [];
    if (remove.some((id) => ids.has(id))) return invalid('a commit cannot both write and remove a publication');
    const malformedIdentity = checkInput(identityRowShape, input.identity.row);
    if (malformedIdentity) return malformedIdentity;
    if (input.identity.row.serial <= (input.identity.expected ?? 0)) return invalid('the identity serial only moves forward');
    if (input.publish && !ids.has(input.publish.publicationId)) return invalid('a publish commits its own publication');
    const forged = await verifyHashes({ records: input.publications.flatMap((p) => p.records) });
    if (forged) return forged;
    const nextHashes = new Map(await Promise.all(input.publications.map(async (p) => [p.publicationId, await headHash(p.state.continuation.head)] as const)));
    const { S, projectId } = this;
    const stores = [...new Set([S.projects, S.publications, S.drafts, S.records, ...(remove.length > 0 || deleting ? this.reach.stores : []), ...LOG_STORE_LIST])];

    return this.commit<LogCommitted>(stores, async (tx) => {
      const project = await tx.get(S.projects, projectId, projectMetadata);
      if (!project) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'project', projectId } });
      const stalePreparation = (target: Target) => conflict({ code: 'STALE_PREPARATION', reason: 'stale-preparation', target });
      const identityMoved = async () => ((await tx.get(LOG_STORES.identities, projectId, storedIdentityRow))?.serial ?? null) !== input.identity.expected;
      const movedConflict = () => conflict({ code: 'STALE_PREPARATION', reason: 'identity-moved', target: { object: 'identity', projectId } });
      const { publish } = input;

      if (publish) {
        const byRequest = await tx.get(LOG_STORES.headReceipts, [projectId, publish.requestId], headReceiptShape);
        const replay =
          byRequest ?? (await tx.getAll(LOG_STORES.headReceipts, headReceiptShape, under(projectId))).find((r) => r.preparationId === publish.preparationId);
        if (replay) {
          if (replay.preparationId === publish.preparationId) {
            return ok({ value: { projectRevision: project.revision, receipt: replay, replayed: true }, project, changes: null });
          }
          const target = { object: 'receipt', projectId, requestId: publish.requestId } as const;
          return conflict({ code: 'REQUEST_CONFLICT', reason: 'request-reused', target, preparationId: replay.preparationId });
        }
        const publicationTarget: Target = { object: 'publication', projectId, publicationId: publish.publicationId };
        if (await identityMoved()) return movedConflict();
        if (project.revision !== publish.projectRevision) return stalePreparation({ object: 'project', projectId });
        if (publish.draft) {
          const current = await tx.get(S.drafts, [projectId, publish.draft.id], draftShape);
          if (current?.revision !== publish.draft.revision) return stalePreparation({ object: 'draft', projectId, draftId: publish.draft.id });
        }
        const settings = await tx.get(S.publications, [projectId, publish.publicationId], localPublication);
        if (!settings || settings.settingsRevision !== publish.settingsRevision) return stalePreparation(publicationTarget);
      }

      if (await identityMoved()) return movedConflict();
      const changes: Change[] = [];
      for (const p of input.publications) {
        const { publicationId, state } = p;
        const publicationTarget: Target = { object: 'publication', projectId, publicationId };
        const stored = await tx.get(LOG_STORES.logs, [projectId, publicationId], storedLogShape);
        if ((stored?.headHash ?? null) !== p.expectedHead) return stalePreparation(publicationTarget);
        if (p.dropRowsAfter !== undefined) {
          for (const row of await tx.getAll(LOG_STORES.logRows, logRowShape, IDBKeyRange.bound([projectId, publicationId, p.dropRowsAfter + 1], [projectId, publicationId, 65536]))) {
            await tx.delete(LOG_STORES.logRows, [projectId, publicationId, row.sequence]);
          }
        }
        const put: LogRow[] = [];
        for (const row of p.rows) {
          const key = [projectId, publicationId, row.sequence];
          const existing = await tx.get(LOG_STORES.logRows, key, logRowShape);
          if (existing) {
            if (existing.editionHash !== row.editionHash) {
              return conflict({ code: 'INVALID_PROOF', reason: 'record-mismatch', target: { object: 'record', hash: row.editionHash } });
            }
            continue;
          }
          await tx.put(LOG_STORES.logRows, row, key);
          put.push(row);
        }
        // A pruned row held live again (M7): only one stored `pruned` under the same edition hash.
        for (const row of p.revive ?? []) {
          const key = [projectId, publicationId, row.sequence];
          const existing = await tx.get(LOG_STORES.logRows, key, logRowShape);
          if (existing?.content !== 'pruned') continue;
          if (existing.editionHash !== row.editionHash) return conflict({ code: 'INVALID_PROOF', reason: 'record-mismatch', target: { object: 'record', hash: row.editionHash } });
          await tx.put(LOG_STORES.logRows, row, key);
          put.push(row);
        }
        for (const record of p.records) {
          const mismatch = await putImmutable(tx, S.records, record.hash, hashedRecord, record, (r) => r.record);
          if (mismatch) return mismatch;
        }
        // The lower bound on the soonest expiry stays one: a stored log with none known stays unknown, a new log has no rows yet.
        const known = stored === undefined ? null : stored.earliest !== undefined ? stored.earliest : undefined;
        const earliest = known === undefined ? undefined : earlier(known, earliestOf([...p.rows, ...(p.revive ?? [])]));
        // The deletions made here stay as they are, less the rows past dropRowsAfter. A commit never adds one, whatever its rows are marked (MP2-213).
        const made = (stored?.made ?? []).filter((d) => p.dropRowsAfter === undefined || d.sequence <= p.dropRowsAfter);
        await tx.put(LOG_STORES.logs, { state, headHash: nextHashes.get(publicationId)!, ...(earliest === undefined ? {} : { earliest }), made }, [projectId, publicationId]);

        let change: Change = { target: publicationTarget, revision: null };
        const current = await tx.get(S.publications, [projectId, publicationId], localPublication);
        let settings: LocalPublication | null = null;
        if (p.publication) {
          const actual = current?.settingsRevision ?? null;
          if (actual !== p.publication.expectedSettingsRevision) return stale(publicationTarget, p.publication.expectedSettingsRevision, actual);
          settings = { ...p.publication.settings, settingsRevision: current ? current.settingsRevision + 1 : 0 };
        } else if (current) settings = current;
        else return conflict({ code: 'STALE_REVISION', reason: 'missing', target: publicationTarget });
        const synced: LocalPublication = { ...settings, head: state.continuation.newest, frozenPublicationHash: state.continuation.head.publicationHash };
        if (p.publication || JSON.stringify(synced) !== JSON.stringify(current)) {
          await tx.put(S.publications, synced, [projectId, publicationId]);
          change = { target: publicationTarget, revision: synced.settingsRevision };
        }
        changes.push(change);
      }
      // A signed delete (MP2-216): the head just stored names these entries, so their rows, content and place in `made` change with it.
      for (const p of input.publications) {
        if ((p.deletesHere ?? []).length > 0) await this.pruneIn(tx, { publicationId: p.publicationId, editions: p.deletesHere!, cause: 'deleted-here' });
        if ((p.deletesSigned ?? []).length > 0) await this.pruneIn(tx, { publicationId: p.publicationId, editions: p.deletesSigned!, cause: 'signed-deletion' });
      }

      changes.push(...(await removePublications(tx, S, projectId, remove, this.reach.referenced)));
      await tx.put(LOG_STORES.identities, input.identity.row, projectId);

      const next: ProjectMetadata = { ...project, revision: project.revision + 1, updatedAt: this.now() };
      let receipt: HeadReceipt | null = null;
      if (publish) {
        const publicationId = publish.publicationId;
        receipt = { ...publish.output, requestId: publish.requestId, preparationId: publish.preparationId, committedRevision: next.revision, headHash: nextHashes.get(publicationId)!, publicationId };
        const invalidReceipt = checkInput(headReceiptShape, receipt);
        if (invalidReceipt) return invalidReceipt;
        await tx.put(LOG_STORES.headReceipts, receipt, [projectId, publish.requestId]);
        await tx.delete(LOG_STORES.headPreparations, [projectId, publish.preparationId]);
        changes.push({ target: { object: 'receipt', projectId, requestId: publish.requestId }, revision: next.revision });
      }
      await tx.put(S.projects, next, projectId);
      return ok({ value: { projectRevision: next.revision, receipt, replayed: false }, project: next, changes: changes.length > 0 ? changes : [{ target: { object: 'project', projectId }, revision: next.revision }] });
    });
  }
}
