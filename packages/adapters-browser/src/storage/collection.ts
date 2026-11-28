import { channelFor, COLLECTION_CHANNEL, type Change } from './announce';
import { openDatabase, transact, type DatabaseSchema, type Migration, type Tx } from './database';
import { putImmutable, verifyHashes } from './immutable';
import { array, integer, object } from './shape';
import {
  collectionItem,
  collectionMetadata,
  hash,
  hashedRecord,
  hashedSnapshot,
  preferences as preferencesShape,
  timestamp,
  type CollectionItem,
  type CollectionMetadata,
  type HashedRecord,
  type HashedSnapshot,
  type LocalId,
  type Preferences,
} from './local-data';
import { isoNow, newLocalId, type StoreOptions } from './options';
import { checkInput, conflict, ok, stale, storageError, type Outcome } from './outcome';

/** A separate database from the Studio's (MP-ARC-007); in production it lives on another origin. */
export const COLLECTION_DATABASE = 'manifest-reader-collection';

export const C = {
  metadata: 'metadata',
  items: 'items',
  records: 'records',
  snapshots: 'snapshots',
} as const;

const COLLECTION_KEY = 'collection';
const PREFERENCES_KEY = 'preferences';

const arrayOfRecords = array(hashedRecord, 0, 65536);

export const DEFAULT_PREFERENCES: Preferences = { textScale: 100, colorMode: 'publication', contrast: 'normal' };

/** Version 1: metadata holds the collection metadata and preferences; the rest key by id or full hash. */
const createV1: Migration = async (db, tx) => {
  db.createObjectStore(C.metadata);
  db.createObjectStore(C.items).createIndex('snapshotHash', 'snapshotHash');
  db.createObjectStore(C.records);
  db.createObjectStore(C.snapshots);
  const metadata: CollectionMetadata = { label: '', revision: 0, preferencesRevision: 0 };
  await tx.put(C.metadata, metadata, COLLECTION_KEY);
  await tx.put(C.metadata, DEFAULT_PREFERENCES, PREFERENCES_KEY);
};

export const collectionMigrations: readonly Migration[] = [createV1];

/** A bundle the reader has verified, ready to save as one collection item. */
export interface VerifiedBundleToSave {
  snapshot: HashedSnapshot;
  records: HashedRecord[];
  selectedEditionId: string | null;
  label: string;
}

export async function openCollection(options: StoreOptions = {}): Promise<Outcome<CollectionStore>> {
  const schema: DatabaseSchema = { name: COLLECTION_DATABASE, migrations: options.migrations ?? collectionMigrations };
  const opened = await openDatabase(options.factory ?? globalThis.indexedDB, schema, options.onClose);
  if (opened.kind !== 'ok') return opened;
  return ok(new CollectionStore(opened.value, options));
}

type State = { metadata: CollectionMetadata; preferences: Preferences };

export class CollectionStore {
  private readonly announcer;
  private readonly now: () => string;
  private readonly newId: () => LocalId;

  constructor(
    private readonly db: IDBDatabase,
    options: StoreOptions,
  ) {
    this.announcer = channelFor(COLLECTION_CHANNEL, options.channel);
    this.now = options.now ?? isoNow;
    this.newId = options.newId ?? newLocalId;
  }

  close() {
    this.db.close();
    this.announcer.close();
  }

  private async state(tx: Tx): Promise<State | null> {
    const metadata = await tx.get(C.metadata, COLLECTION_KEY, collectionMetadata);
    const preferences = await tx.get(C.metadata, PREFERENCES_KEY, preferencesShape);
    return metadata && preferences ? { metadata, preferences } : null;
  }

  private async commit<T>(stores: readonly string[], body: (tx: Tx, state: State) => Promise<Outcome<{ value: T; metadata: CollectionMetadata; changes: Change[] }>>) {
    const result = await transact(this.db, [C.metadata, ...stores], 'readwrite', async (tx) => {
      const state = await this.state(tx);
      if (!state) return storageError({ code: 'STORAGE_UNAVAILABLE', reason: 'damaged', store: C.metadata, path: '', expected: 'collection metadata' });
      const outcome = await body(tx, state);
      if (outcome.kind === 'ok') await tx.put(C.metadata, outcome.value.metadata, COLLECTION_KEY);
      return outcome;
    });
    if (result.kind !== 'ok') return result;
    const { value, metadata, changes } = result.value;
    this.announcer.channel?.postMessage({ database: 'collection', revision: metadata.revision, preferencesRevision: metadata.preferencesRevision, changes });
    return ok(value);
  }

  read(): Promise<Outcome<State & { items: CollectionItem[] }>> {
    return transact(this.db, [C.metadata, C.items], 'readonly', async (tx) => {
      const state = await this.state(tx);
      if (!state) return storageError({ code: 'STORAGE_UNAVAILABLE', reason: 'damaged', store: C.metadata, path: '', expected: 'collection metadata' });
      return ok({ ...state, items: await tx.getAll(C.items, collectionItem) });
    });
  }

  getSnapshot(snapshotHash: string): Promise<Outcome<HashedSnapshot | null>> {
    return transact(this.db, [C.snapshots], 'readonly', async (tx) => ok((await tx.get(C.snapshots, snapshotHash, hashedSnapshot)) ?? null));
  }

  getRecord(recordHash: string): Promise<Outcome<HashedRecord | null>> {
    return transact(this.db, [C.records], 'readonly', async (tx) => ok((await tx.get(C.records, recordHash, hashedRecord)) ?? null));
  }

  /**
   * Saves a verified bundle as a new item: its snapshot joins the catalog and its records
   * deduplicate by full hash, all in one transaction guarded by the collection revision.
   */
  async saveBundle(bundle: VerifiedBundleToSave, expectedRevision: number): Promise<Outcome<{ item: CollectionItem; revision: number }>> {
    const item: CollectionItem = {
      id: this.newId(),
      snapshotHash: bundle.snapshot.hash,
      selectedEditionId: bundle.selectedEditionId,
      savedAt: this.now(),
      label: bundle.label,
    };
    const malformed =
      checkInput(collectionItem, item) ?? checkInput(hashedSnapshot, bundle.snapshot) ?? checkInput(arrayOfRecords, bundle.records);
    if (malformed) return malformed;
    const forged = await verifyHashes({ records: bundle.records, snapshot: bundle.snapshot });
    if (forged) return forged;
    return this.commit([C.items, C.records, C.snapshots], async (tx, { metadata }) => {
      if (metadata.revision !== expectedRevision) return stale({ object: 'collection' }, expectedRevision, metadata.revision);
      const snapshotConflict = await putImmutable(tx, C.snapshots, bundle.snapshot.hash, hashedSnapshot, bundle.snapshot, (s) => s.stored.snapshot);
      if (snapshotConflict) return snapshotConflict;
      for (const record of bundle.records) {
        const recordConflict = await putImmutable(tx, C.records, record.hash, hashedRecord, record, (r) => r.record);
        if (recordConflict) return recordConflict;
      }
      await tx.put(C.items, item, item.id);
      const next = { ...metadata, revision: metadata.revision + 1 };
      return ok({ value: { item, revision: next.revision }, metadata: next, changes: [{ target: { object: 'item', itemId: item.id }, revision: next.revision }] });
    });
  }

  /**
   * Removes one item and, in the same transaction, the snapshot and records that no remaining item
   * can reach (MP-LOC-008). Reachability follows each retained snapshot's proofs and the records
   * its manifest lists, so a sparse item that reads another item's editions keeps them.
   */
  removeItem(itemId: string, expectedRevision: number): Promise<Outcome<{ revision: number; reclaimedBytes: number }>> {
    return this.commit([C.items, C.records, C.snapshots], async (tx, { metadata }) => {
      if (metadata.revision !== expectedRevision) return stale({ object: 'collection' }, expectedRevision, metadata.revision);
      if (!(await tx.get(C.items, itemId, collectionItem))) {
        return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'item', itemId } });
      }
      await tx.delete(C.items, itemId);
      const items = await tx.getAll(C.items, collectionItem);
      const kept = new Set(items.map((item) => item.snapshotHash));
      let reclaimedBytes = 0;
      const snapshots: HashedSnapshot[] = [];
      for (const snapshot of await tx.getAll(C.snapshots, hashedSnapshot)) {
        if (kept.has(snapshot.hash)) {
          snapshots.push(snapshot);
          continue;
        }
        reclaimedBytes += byteSize(snapshot);
        await tx.delete(C.snapshots, snapshot.hash);
      }
      const records = new Map((await tx.getAll(C.records, hashedRecord)).map((record) => [record.hash, record]));
      const reachable = reachableRecords(snapshots, records);
      for (const [hash, record] of records) {
        if (reachable.has(hash)) continue;
        reclaimedBytes += byteSize(record);
        await tx.delete(C.records, hash);
        if (record.record.kind === 'edition') await tx.delete(C.metadata, positionKey(hash));
      }
      const next = { ...metadata, revision: metadata.revision + 1 };
      return ok({ value: { revision: next.revision, reclaimedBytes }, metadata: next, changes: [{ target: { object: 'item', itemId }, revision: null }] });
    });
  }

  /** Replaces reader preferences; guarded by and advancing only preferencesRevision. */
  async setPreferences(preferences: Preferences, expectedPreferencesRevision: number): Promise<Outcome<{ preferencesRevision: number }>> {
    const malformed = checkInput(preferencesShape, preferences);
    if (malformed) return malformed;
    return this.commit([], async (tx, { metadata }) => {
      if (metadata.preferencesRevision !== expectedPreferencesRevision) {
        return stale({ object: 'preferences' }, expectedPreferencesRevision, metadata.preferencesRevision);
      }
      await tx.put(C.metadata, preferences, PREFERENCES_KEY);
      const next = { ...metadata, preferencesRevision: metadata.preferencesRevision + 1 };
      return ok({
        value: { preferencesRevision: next.preferencesRevision },
        metadata: next,
        changes: [{ target: { object: 'preferences' }, revision: next.preferencesRevision }],
      });
    });
  }

  /** The saved reading position of an edition, or null. Positions are local indexes outside the revision. */
  getPosition(editionHash: string): Promise<Outcome<ReadingPosition | null>> {
    return transact(this.db, [C.metadata], 'readonly', async (tx) => ok((await tx.get(C.metadata, positionKey(editionHash), readingPosition)) ?? null));
  }

  /** Records how far into an edition the reader is. It changes no revision and announces nothing. */
  async setPosition(editionHash: string, permille: number): Promise<Outcome<ReadingPosition>> {
    const position: ReadingPosition = { permille, savedAt: this.now() };
    const malformed = checkInput(hash, editionHash) ?? checkInput(readingPosition, position);
    if (malformed) return malformed;
    return transact(this.db, [C.metadata], 'readwrite', async (tx) => {
      await tx.put(C.metadata, position, positionKey(editionHash));
      return ok(position);
    });
  }

  /**
   * Everything a collection backup of `itemIds` needs, read in one transaction: the items, their
   * snapshots, and every stored record those snapshots reach (DATA.md, MP-DAT-005).
   */
  exportContents(itemIds: readonly string[]): Promise<Outcome<CollectionContents>> {
    return transact(this.db, [C.metadata, C.items, C.records, C.snapshots], 'readonly', async (tx) => {
      const state = await this.state(tx);
      if (!state) return storageError({ code: 'STORAGE_UNAVAILABLE', reason: 'damaged', store: C.metadata, path: '', expected: 'collection metadata' });
      const items: CollectionItem[] = [];
      for (const itemId of new Set(itemIds)) {
        const item = await tx.get(C.items, itemId, collectionItem);
        if (!item) return conflict({ code: 'STALE_REVISION', reason: 'missing', target: { object: 'item', itemId } });
        items.push(item);
      }
      const snapshots: HashedSnapshot[] = [];
      for (const hash of new Set(items.map((item) => item.snapshotHash))) {
        const snapshot = await tx.get(C.snapshots, hash, hashedSnapshot);
        if (!snapshot) return storageError({ code: 'STORAGE_UNAVAILABLE', reason: 'damaged', store: C.snapshots, path: hash, expected: 'the snapshot of a saved item' });
        snapshots.push(snapshot);
      }
      const all = new Map((await tx.getAll(C.records, hashedRecord)).map((record) => [record.hash, record]));
      const records = [...reachableRecords(snapshots, all)].flatMap((hash) => all.get(hash) ?? []);
      return ok({ metadata: state.metadata, preferences: state.preferences, items, snapshots, records });
    });
  }

  /**
   * Adds already validated backup contents in one transaction guarded by the collection revision.
   * Records and snapshots merge by full hash; an item whose snapshot is already saved is skipped;
   * an item ID already in use gets a fresh one. Preferences replace the local ones only when given.
   */
  async importContents(contents: ImportContents, expectedRevision: number): Promise<Outcome<ImportedContents>> {
    const malformed =
      checkInput(array(collectionItem, 0, 4096), contents.items) ??
      checkInput(array(hashedSnapshot, 0, 4096), contents.snapshots) ??
      checkInput(arrayOfRecords, contents.records) ??
      (contents.preferences === null ? null : checkInput(preferencesShape, contents.preferences));
    if (malformed) return malformed;
    const forged = await verifyHashes({ records: contents.records });
    if (forged) return forged;
    for (const snapshot of contents.snapshots) {
      const forgedSnapshot = await verifyHashes({ snapshot });
      if (forgedSnapshot) return forgedSnapshot;
    }
    return this.commit([C.items, C.records, C.snapshots], async (tx, { metadata }) => {
      if (metadata.revision !== expectedRevision) return stale({ object: 'collection' }, expectedRevision, metadata.revision);
      let addedRecords = 0;
      let addedSnapshots = 0;
      for (const record of contents.records) {
        const existed = (await tx.get(C.records, record.hash, hashedRecord)) !== undefined;
        const recordConflict = await putImmutable(tx, C.records, record.hash, hashedRecord, record, (r) => r.record);
        if (recordConflict) return recordConflict;
        if (!existed) addedRecords++;
      }
      for (const snapshot of contents.snapshots) {
        const existed = (await tx.get(C.snapshots, snapshot.hash, hashedSnapshot)) !== undefined;
        const snapshotConflict = await putImmutable(tx, C.snapshots, snapshot.hash, hashedSnapshot, snapshot, (s) => s.stored.snapshot);
        if (snapshotConflict) return snapshotConflict;
        if (!existed) addedSnapshots++;
      }
      const saved = new Set((await tx.getAll(C.items, collectionItem)).map((item) => item.snapshotHash));
      const addedItems: CollectionItem[] = [];
      for (const incoming of contents.items) {
        if (saved.has(incoming.snapshotHash)) continue;
        const taken = (await tx.get(C.items, incoming.id, collectionItem)) !== undefined;
        const item = taken ? { ...incoming, id: this.newId() } : incoming;
        await tx.put(C.items, item, item.id);
        saved.add(item.snapshotHash);
        addedItems.push(item);
      }
      if (contents.preferences !== null) await tx.put(C.metadata, contents.preferences, PREFERENCES_KEY);
      const next = {
        ...metadata,
        revision: metadata.revision + 1,
        preferencesRevision: contents.preferences === null ? metadata.preferencesRevision : metadata.preferencesRevision + 1,
      };
      const changes: Change[] = addedItems.map((item) => ({ target: { object: 'item', itemId: item.id }, revision: next.revision }));
      if (contents.preferences !== null) changes.push({ target: { object: 'preferences' }, revision: next.preferencesRevision });
      return ok({ value: { revision: next.revision, addedItems, addedRecords, addedSnapshots }, metadata: next, changes });
    });
  }
}

/** How far into an edition the reader had scrolled, in thousandths, and when. */
export type ReadingPosition = { permille: number; savedAt: string };
const readingPosition = object({ permille: integer(0, 1000), savedAt: timestamp });
const positionKey = (editionHash: string) => `position:${editionHash}`;

/** A selection of the collection, as a backup carries it. */
export type CollectionContents = {
  metadata: CollectionMetadata;
  preferences: Preferences;
  items: CollectionItem[];
  snapshots: HashedSnapshot[];
  records: HashedRecord[];
};

export type ImportContents = { items: CollectionItem[]; snapshots: HashedSnapshot[]; records: HashedRecord[]; preferences: Preferences | null };
export type ImportedContents = { revision: number; addedItems: CollectionItem[]; addedRecords: number; addedSnapshots: number };

const byteSize = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/** The hashes a stored record names as rendering dependencies. Storage keeps records as loose protocol objects. */
function references(record: HashedRecord['record']): string[] {
  const strings = (value: unknown) => (typeof value === 'string' ? [value] : []);
  if (record.kind === 'edition') {
    const assets = Array.isArray(record['assetHashes']) ? record['assetHashes'].flatMap(strings) : [];
    return [...strings(record['publicationHash']), ...strings(record['documentHash']), ...strings(record['sourceHash']), ...assets];
  }
  if (record.kind === 'manifest' && Array.isArray(record['publications'])) {
    return record['publications'].flatMap((listing) => {
      if (typeof listing !== 'object' || listing === null || Array.isArray(listing)) return [];
      const editions = Array.isArray(listing['editions']) ? listing['editions'] : [];
      return [
        ...strings(listing['publicationHash']),
        ...editions.flatMap((item) => (typeof item === 'object' && item !== null && !Array.isArray(item) ? strings(item['editionHash']) : [])),
      ];
    });
  }
  return [];
}

/** Every stored record reachable from the snapshots' proofs and, transitively, the records they list. */
function reachableRecords(snapshots: readonly HashedSnapshot[], records: ReadonlyMap<string, HashedRecord>): Set<string> {
  const reached = new Set<string>();
  const pending = snapshots.flatMap((snapshot) => snapshot.stored.recordProofs.map((proof) => proof.hash));
  while (pending.length > 0) {
    const hash = pending.pop()!;
    if (reached.has(hash) || !records.has(hash)) continue;
    reached.add(hash);
    pending.push(...references(records.get(hash)!.record));
  }
  return reached;
}
