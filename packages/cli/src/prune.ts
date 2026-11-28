/**
 * Dropping the content of expired editions from a project file (DESIGN.md MP2-156), with the
 * browser adapter's behaviour (adapters-browser/src/storage/logs.ts pruneEditions): each named row
 * whose hash matches is marked `content: 'pruned'`, the head receipt of each such edition (which
 * holds its whole link) goes, and the edition's record, document, source and images go unless a
 * row of an unpruned edition, a draft, a preparation or a snapshot still names them. The project
 * revision and the author row do not move, so no preparation or signature goes stale.
 */
import type { LogRow, PruneInput, Pruned } from '@manifest/core';
import type { State, StoredLog } from './store';

/** Every record hash the logs, unpruned rows and head preparations of a state name, so a release or a prune cannot delete one. */
export function logReferences(state: State): Set<string> {
  const named = new Set<string>();
  for (const { state: log } of Object.values(state.logs ?? {})) named.add(log.continuation.head.publicationHash);
  for (const rows of Object.values(state.logRows ?? {})) {
    for (const row of rows) {
      // An edition dropped (expired or deleted) names nothing: its row stays, its content does not.
      if (row.content !== undefined) continue;
      named.add(row.editionHash);
      const edition = state.records[row.editionHash]?.record as Record<string, unknown> | undefined;
      if (!edition) continue;
      for (const key of ['documentHash', 'sourceHash', 'publicationHash']) if (typeof edition[key] === 'string') named.add(edition[key] as string);
      if (Array.isArray(edition.assetHashes)) for (const h of edition.assetHashes) if (typeof h === 'string') named.add(h);
    }
  }
  for (const prep of Object.values(state.headPreparations ?? {})) {
    for (const r of prep.records) named.add(r.hash);
    named.add(prep.next.continuation.head.publicationHash);
  }
  return named;
}

/** The earlier of two expiry times, either of which may be absent (no expiry). */
export const earlier = (a: string | null, b: string | null) => (a === null ? b : b === null ? a : a <= b ? a : b);

/** The earliest expiresAt among rows that are not pruned, or null. */
export const earliestOf = (rows: readonly LogRow[]) => rows.reduce<string | null>((soonest, row) => (row.content !== undefined || row.expiresAt === undefined ? soonest : earlier(soonest, row.expiresAt)), null);

/** A log's earliest expiry, read from the lower bound the store keeps, or found in its rows once and kept (ports/log.ts earliestExpiry). */
export function earliestExpiry(state: State, publicationId: string): { value: string | null; next: State | null } {
  const stored = state.logs?.[publicationId];
  if (!stored) return { value: null, next: null };
  const log: StoredLog = stored;
  if (log.earliest !== undefined) return { value: log.earliest, next: null };
  const earliest = earliestOf(state.logRows?.[publicationId] ?? []);
  return { value: earliest, next: { ...state, logs: { ...state.logs, [publicationId]: { ...log, earliest } } } };
}

type Made = NonNullable<StoredLog['made']>;

/** `made` with `more`, one per sequence, by ascending sequence (StoredLog `made`). */
export const withMade = (made: Made, more: Made): Made => [...new Map([...made, ...more].map((d) => [d.sequence, d] as const)).values()].sort((a, b) => a.sequence - b.sequence);

/** The entries deleted in this store, in sequence order: the log's own list, never its rows' marks (ports/log.ts deletionsMade). */
export function deletionsMade(state: State, publicationId: string): { value: string[]; next: null } {
  return { value: (state.logs?.[publicationId]?.made ?? []).map((d) => d.editionHash), next: null };
}

/** The state after the prune and what it did, or a null `next` when there was nothing to do. */
export function prune(state: State, input: PruneInput): { value: Pruned; next: State | null } {
  const rows = state.logRows?.[input.publicationId] ?? [];
  const bySequence = new Map(rows.map((row) => [row.sequence, row] as const));
  const candidates = new Set<string>();
  const pruned = new Set<string>();
  const marked = new Map<number, LogRow>();
  const cause = input.cause ?? 'expired';
  const content = cause === 'expired' ? 'pruned' : 'deleted';
  const here: Made = [];
  for (const { sequence, editionHash } of input.editions) {
    const row = bySequence.get(sequence);
    if (!row || row.editionHash !== editionHash) continue;
    // 'deleted' also wins over an earlier 'pruned'.
    if (row.content !== content && row.content !== 'deleted') marked.set(sequence, { ...row, content });
    // Only a deletion made here joins the list a signature names (MP2-213).
    if (cause === 'deleted-here') here.push({ sequence, editionHash });
    pruned.add(editionHash);
    candidates.add(editionHash);
    const edition = state.records[editionHash]?.record as Record<string, unknown> | undefined;
    if (!edition) continue;
    for (const key of ['documentHash', 'sourceHash']) if (typeof edition[key] === 'string') candidates.add(edition[key] as string);
    if (Array.isArray(edition.assetHashes)) for (const h of edition.assetHashes) if (typeof h === 'string') candidates.add(h);
  }
  const logRows = { ...state.logRows, [input.publicationId]: rows.map((row) => marked.get(row.sequence) ?? row) };
  // A preparation of this publication that extends a head it no longer has can never publish, and it still holds the entry's text inline (a second `edition.prepare` leaves the first behind).
  const head = state.logs?.[input.publicationId]?.headHash ?? null;
  const stale = Object.values(state.headPreparations ?? {}).filter((prep) => prep.binding.publicationId === input.publicationId && prep.binding.expectedHead !== head && prep.records.some((r) => candidates.has(r.hash)));
  const headPreparations = Object.fromEntries(Object.entries(state.headPreparations ?? {}).filter(([id]) => !stale.some((prep) => prep.preparationId === id)));
  const headReceipts = Object.fromEntries(Object.entries(state.headReceipts ?? {}).filter(([, receipt]) => receipt.editionId === null || !pruned.has(receipt.editionId)));
  const after: State = { ...state, logRows, ...(state.headReceipts ? { headReceipts } : {}), ...(state.headPreparations ? { headPreparations } : {}) };
  const named = new Set<string>([
    ...Object.values(state.drafts).flatMap((d) => d.assetHashes),
    ...Object.values(state.snapshots).flatMap((s) => s.stored.recordProofs.map((p) => p.hash)),
    ...Object.values(state.preparations).flatMap((p) => p.records.map((r) => r.hash)),
    ...(state.publisher ? [state.publisher.publisherHash] : []),
    ...logReferences(after),
  ]);
  const records = { ...state.records };
  let dropped = 0;
  for (const hash of candidates) {
    if (named.has(hash) || !records[hash]) continue;
    delete records[hash];
    dropped++;
  }
  const receiptsDropped = Object.keys(state.headReceipts ?? {}).length !== Object.keys(headReceipts).length;
  const stored = state.logs?.[input.publicationId];
  const earliest = earliestOf(logRows[input.publicationId]!);
  const made = withMade(stored?.made ?? [], here);
  const hintChanged = stored !== undefined && (stored.earliest !== earliest || JSON.stringify(stored.made ?? []) !== JSON.stringify(made));
  if (marked.size === 0 && dropped === 0 && !receiptsDropped && stale.length === 0 && !hintChanged) return { value: { rows: 0, records: 0 }, next: null };
  const logs = stored ? { ...state.logs, [input.publicationId]: { state: stored.state, headHash: stored.headHash, earliest, made } } : state.logs;
  return { value: { rows: marked.size, records: dropped }, next: { ...after, records, ...(logs ? { logs } : {}) } };
}

/**
 * A closed publication leaves this project whole: its log, rows, receipts, preparations, settings and drafts, then the
 * records nothing else names, as the browser adapter's removePublications does. Taken last in a commit, so the records
 * still named are those of the state it writes.
 */
export function withoutPublications(state: State, remove: readonly string[]): State {
  if (remove.length === 0) return state;
  const records = { ...state.records };
  const publications = { ...state.publications };
  const logs = { ...state.logs };
  const logRows = { ...state.logRows };
  const drafts = { ...state.drafts };
  let headReceipts = state.headReceipts;
  let headPreparations = state.headPreparations;
  const released = new Set<string>();
  for (const publicationId of remove) {
    for (const row of logRows[publicationId] ?? []) {
      released.add(row.editionHash);
      const edition = records[row.editionHash]?.record as Record<string, unknown> | undefined;
      for (const key of ['documentHash', 'sourceHash']) if (typeof edition?.[key] === 'string') released.add(edition[key] as string);
      if (Array.isArray(edition?.assetHashes)) for (const h of edition.assetHashes) if (typeof h === 'string') released.add(h);
    }
    delete logs[publicationId];
    delete logRows[publicationId];
    if (headReceipts) headReceipts = Object.fromEntries(Object.entries(headReceipts).filter(([, r]) => r.publicationId !== publicationId));
    if (headPreparations) {
      for (const prep of Object.values(headPreparations)) if (prep.binding.publicationId === publicationId) for (const r of prep.records) released.add(r.hash);
      headPreparations = Object.fromEntries(Object.entries(headPreparations).filter(([, prep]) => prep.binding.publicationId !== publicationId));
    }
    for (const draft of Object.values(drafts)) {
      if (draft.publicationId !== publicationId) continue;
      for (const h of draft.assetHashes) released.add(h);
      delete drafts[draft.id];
    }
    const frozen = publications[publicationId]?.frozenPublicationHash;
    if (frozen) released.add(frozen);
    delete publications[publicationId];
  }
  const next: State = { ...state, records, publications, logs, logRows, drafts, ...(headReceipts ? { headReceipts } : {}), ...(headPreparations ? { headPreparations } : {}) };
  const named = new Set<string>([
    ...Object.values(drafts).flatMap((d) => d.assetHashes),
    ...Object.values(state.snapshots).flatMap((s) => s.stored.recordProofs.map((p) => p.hash)),
    ...Object.values(state.preparations).flatMap((p) => p.records.map((r) => r.hash)),
    ...(state.publisher ? [state.publisher.publisherHash] : []),
    ...logReferences(next),
  ]);
  for (const hash of released) if (!named.has(hash)) delete records[hash];
  return next;
}
