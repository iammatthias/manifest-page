/**
 * Version 2 local state (factory/protocol-v2/DESIGN.md sections 14, 18, 19): reading records that
 * may be version 2, the store's log port, the tree's right edge, and the subtrees this browser
 * holds. Nothing here reads a previous edition record: sequence and `previous` come from the
 * Continuation, so an adopted or pointer-only publication needs nothing older than its head.
 */
import {
  canonicalize,
  decodeBase64Url,
  encodeBase64Url,
  parseContentRecord,
  recordHash,
  type AssetRecord,
  type DocumentRecord,
  type PublicationRecord,
  type SourceRecord,
} from '@manifest/protocol';
import { emptyRoot, leafHash, nodeHash, parseEditionRecord2, parsePublicationRecord2, peaks, recordHash2, Subtrees, type EditionRecord2, type Head, type PublicationRecord2, type WebAuthnProof2 } from '@manifest/protocol/v2';
import type { LocalPublication, ProjectStorePort, StudioStorePort } from '../ports/store';
import type { Continuation, Held, LogRow, Piece, ProjectLogPort, PublicationLogState } from '../ports/log';
import { unwrap } from '../boundary';
import { fail } from '../envelope';
import { nextRevision } from './revision';

/** The store's version 2 half, or STORAGE_UNAVAILABLE. */
export function logOf(project: ProjectStorePort): ProjectLogPort {
  return project.log?.() ?? fail('STORAGE_UNAVAILABLE', 'this store does not hold publication logs', { diagnosticCode: 'log-unavailable' });
}

type Kinds = { edition: EditionRecord2; document: DocumentRecord; asset: AssetRecord; source: SourceRecord; publication: PublicationRecord | PublicationRecord2 };

/** A stored record of `kind`, parsed with the version 1 or 2 parser by its `v`. Null when absent. */
export async function loadRecord2<K extends keyof Kinds>(store: StudioStorePort, hash: string, kind: K): Promise<Kinds[K] | null> {
  const stored = unwrap(await store.getRecord(hash));
  if (!stored) return null;
  const raw = stored.record as { v?: unknown; kind?: unknown };
  const record = raw.kind === 'publication' && raw.v === 2 ? parsePublicationRecord2(raw) : raw.kind === 'edition' ? parseEditionRecord2(raw, '') : parseContentRecord(raw);
  if (record.kind !== kind) return fail('INTERNAL_ERROR', `stored record is not a ${kind}`, { diagnosticCode: 'record-kind' });
  return record as Kinds[K];
}

export async function requireRecord2<K extends keyof Kinds>(store: StudioStorePort, hash: string, kind: K): Promise<Kinds[K]> {
  return (await loadRecord2(store, hash, kind)) ?? fail('MISSING_CONTENT', `a ${kind} record is not stored locally`, { diagnosticCode: 'record-missing' });
}

export async function requirePublication2(store: StudioStorePort, hash: string): Promise<PublicationRecord2> {
  const record = await requireRecord2(store, hash, 'publication');
  return record.v === 2 ? record : fail('INTERNAL_ERROR', 'a head names an older publication record', { diagnosticCode: 'record-kind' });
}

/** Whether the local settings are exactly what `record` signs (title, description, branding, expiry). */
export const settingsMatch = (local: LocalPublication, record: PublicationRecord2) =>
  local.title === record.title &&
  local.description === record.description &&
  canonicalize(local.branding) === canonicalize(record.branding) &&
  local.expiry === record.expiry;

/**
 * `local` with the settings `record` signs: title, description, branding and expiry (absent
 * when the record names none, never null or undefined). The one place a record's settings become
 * local settings; the settings revision and the head fields stay as they are.
 */
export function followRecord(local: LocalPublication, record: PublicationRecord2): LocalPublication {
  const { expiry: _, ...rest } = local;
  return { ...rest, title: record.title, description: record.description, branding: { ...record.branding }, ...(record.expiry === undefined ? {} : { expiry: record.expiry }) };
}

/**
 * The PublicationRecord2 the next head names: `current` when the local settings match it, else the
 * next revision after `prior` (version 1 or 2; null for a publication's first record). Refused when
 * `prior` is at the largest revision (29.7): every caller builds the record before it prepares a ceremony.
 */
export async function nextPublicationRecord(local: LocalPublication, publisherId: string, prior: PublicationRecord | PublicationRecord2 | null): Promise<PublicationRecord2> {
  if (prior?.v === 2 && settingsMatch(local, prior)) return prior;
  return {
    v: 2,
    kind: 'publication',
    publisherId,
    publicationId: local.publicationId,
    seed: local.seed,
    revision: prior ? nextRevision(prior.revision, 'publication') : 1,
    // A version 1 prior (a project from before version 2) is named by hash only; no link carries it (DESIGN 29.10, L2).
    previous: prior ? await (prior.v === 2 ? recordHash2(prior) : recordHash(prior)) : null,
    title: local.title,
    description: local.description,
    branding: { ...local.branding },
    // Forever is the absence of the member (MP2-153): null is never written into a record.
    ...(local.expiry === undefined ? {} : { expiry: local.expiry }),
  };
}

type Bytes = Uint8Array<ArrayBuffer>;

/** MTH from the right edge: the right fold H(p1, H(p2, … pk)) of the peaks (MP2-018's fold). */
export async function rootOfEdge(edge: readonly Uint8Array[]): Promise<Bytes> {
  if (edge.length === 0) return emptyRoot();
  let root = new Uint8Array(edge.at(-1)!) as Bytes;
  for (let i = edge.length - 2; i >= 0; i--) root = await nodeHash(edge[i]!, root);
  return root;
}

/**
 * Appends one leaf (an edition's raw record hash) to a tree of `size` leaves known only by its
 * peaks. The new leaf's inclusion path is the old peaks reversed (smallest first), and the new
 * peaks are a binary increment: equal-sized trailing peaks merge.
 */
export async function appendLeaf(size: number, edge: readonly string[], edition: string) {
  const ranges = peaks(size);
  if (ranges.length !== edge.length) fail('INTERNAL_ERROR', 'the stored right edge does not match the head size', { diagnosticCode: 'edge-mismatch' });
  const stack = ranges.map((range, i) => ({ size: range.size, hash: decodeBase64Url(edge[i]!) as Uint8Array }));
  const path = stack.map((peak) => encodeBase64Url(peak.hash)).reverse();
  let carry = { size: 1, hash: (await leafHash(decodeBase64Url(edition))) as Uint8Array };
  while (stack.length > 0 && stack.at(-1)!.size === carry.size) {
    const left = stack.pop()!;
    carry = { size: carry.size * 2, hash: await nodeHash(left.hash, carry.hash) };
  }
  stack.push(carry);
  const next = stack.map((peak) => peak.hash);
  return { size: size + 1, root: encodeBase64Url(await rootOfEdge(next)), edge: next.map(encodeBase64Url), path };
}

/** Whether `edge` has popcount(size) peaks folding to `root`: a Continuation's edge is checkable. */
export async function edgeReachesRoot(size: number, edge: readonly string[], root: string) {
  if (peaks(size).length !== edge.length) return false;
  return encodeBase64Url(await rootOfEdge(edge.map(decodeBase64Url))) === root;
}

/**
 * Every subtree this browser holds for one log: the right edge, the pieces, and the leaves of the
 * held rows. Any range they determine is derivable, so an inclusion path for a held edition is too.
 */
export async function heldSubtrees(continuation: Continuation, pieces: readonly Piece[], rows: readonly LogRow[]): Promise<Subtrees> {
  const { head, edge } = continuation;
  const subtrees = new Subtrees(head.size, decodeBase64Url(head.root));
  peaks(head.size).forEach((range, i) => subtrees.learn(range, decodeBase64Url(edge[i]!)));
  for (const piece of pieces) subtrees.learn(piece, decodeBase64Url(piece.hash));
  for (const row of rows) subtrees.learn({ start: row.sequence - 1, size: 1 }, await leafHash(decodeBase64Url(row.editionHash)));
  return subtrees;
}

/**
 * The subtrees of `prefix`'s tree, the first `prefix.size` leaves of `continuation`'s (29.3 item 5):
 * the head's peaks, pieces and rows that lie inside it, under the prefix's own root, so a path built
 * from them verifies against the proven head or not at all.
 */
export async function prefixSubtrees(continuation: Continuation, pieces: readonly Piece[], rows: readonly LogRow[], prefix: Head): Promise<Subtrees> {
  const inside = (range: { start: number; size: number }) => range.start + range.size <= prefix.size;
  const subtrees = new Subtrees(prefix.size, decodeBase64Url(prefix.root));
  peaks(continuation.head.size).forEach((range, i) => inside(range) && subtrees.learn(range, decodeBase64Url(continuation.edge[i]!)));
  for (const piece of pieces) if (inside(piece)) subtrees.learn(piece, decodeBase64Url(piece.hash));
  for (const row of rows) if (row.sequence <= prefix.size) subtrees.learn({ start: row.sequence - 1, size: 1 }, await leafHash(decodeBase64Url(row.editionHash)));
  return subtrees;
}

/** The sequences whose rows a log holds: from + 1 .. size, less the leaves its pieces stand for. */
export function heldSequences(held: Held, size: number): number[] {
  const covered = new Uint8Array(size);
  for (const piece of held.pieces) covered.fill(1, piece.start, Math.min(size, piece.start + piece.size));
  const out: number[] = [];
  for (let i = held.from; i < size; i++) if (!covered[i]) out.push(i + 1);
  return out;
}

/** [start, end) as the fewest aligned complete subtrees, left to right. */
function alignedRanges(start: number, end: number): Array<{ start: number; size: number }> {
  const out: Array<{ start: number; size: number }> = [];
  while (start < end) {
    let size = 1;
    while (start % (size * 2) === 0 && start + size * 2 <= end) size *= 2;
    out.push({ start, size });
    start += size;
  }
  return out;
}

/**
 * One source of what a browser holds of a tree: a log's Held and rows, counted only for the first
 * `shared` leaves, which the caller has proven are the target tree's (a head it extends shares all
 * of its leaves; a fork shares those up to the fork point).
 */
export type HeldSource = { held: Held; rows: readonly LogRow[]; shared: number };

/**
 * What this browser holds of `target`'s tree, pooled from `sources`: the lowest `from` whose
 * pieces, rows and the target's own right edge and newest leaf determine every leaf before it and
 * every leaf after it that is not a held row. So taking another browser's newer head keeps the
 * rows of this browser's own editions, and their inclusion paths stay derivable. Throws when no
 * source determines the tree (a source with `shared` equal to the target size always does).
 */
export async function joinHeld(target: Continuation, sources: readonly HeldSource[]): Promise<{ held: Held; rows: LogRow[] }> {
  const { head, edge, newest } = target;
  const subtrees = new Subtrees(head.size, decodeBase64Url(head.root));
  peaks(head.size).forEach((range, i) => subtrees.learn(range, decodeBase64Url(edge[i]!)));
  if (newest !== null) subtrees.learn({ start: head.size - 1, size: 1 }, await leafHash(decodeBase64Url(newest)));
  // The first source to hold a row decides it, so a row this browser holds (live, or pruned after it expired) is never replaced by another browser's.
  const rows = new Map<number, LogRow>();
  for (const { held, rows: own, shared } of sources) {
    for (const piece of held.pieces) if (piece.start + piece.size <= shared) subtrees.learn(piece, decodeBase64Url(piece.hash));
    if (held.previous !== null && held.from <= shared) subtrees.learn({ start: held.from - 1, size: 1 }, await leafHash(decodeBase64Url(held.previous)));
    for (const row of own) {
      if (row.sequence > shared || row.sequence > head.size) continue;
      if (!rows.has(row.sequence)) rows.set(row.sequence, row);
      subtrees.learn({ start: row.sequence - 1, size: 1 }, await leafHash(decodeBase64Url(row.editionHash)));
    }
  }
  const candidates = sources.filter((s) => s.held.from <= s.shared && s.held.from <= head.size).sort((a, b) => a.held.from - b.held.from);
  for (const { held } of candidates) {
    const ranges = [...peaks(held.from)];
    let gap: number | null = null;
    for (let i = held.from; i <= head.size; i++) {
      if (i < head.size && !rows.has(i + 1)) {
        gap ??= i;
        continue;
      }
      if (gap !== null) ranges.push(...alignedRanges(gap, i));
      gap = null;
    }
    const hashes = await Promise.all(ranges.map((range) => subtrees.subtree(range)));
    if (hashes.some((hash) => hash === null)) continue;
    return {
      held: { from: held.from, previous: held.previous, pieces: ranges.map((range, i) => ({ ...range, hash: encodeBase64Url(hashes[i]!) })) },
      rows: [...rows].filter(([sequence]) => sequence > held.from).sort(([a], [b]) => a - b).map(([, row]) => row),
    };
  }
  return fail('INTERNAL_ERROR', 'what this browser holds does not determine the tree', { diagnosticCode: 'held-undetermined' });
}

/** The stored log of a publication, or null. */
/** `state` with its head signed by `proof`: the one place a head and its proven head become one (29.3). */
export const signedState = (state: PublicationLogState, proof: WebAuthnProof2): PublicationLogState => ({
  ...state,
  continuation: { ...state.continuation, authorization: proof },
  proven: { head: state.continuation.head, proof, publication: state.continuation.publication, ...listed(state.continuation.deleted) },
});

/** `{ deleted }` for a known, non-empty list of deleted entries, else nothing: the member is absent for none. */
export const listed = (deleted: readonly string[] | undefined): { deleted?: string[] } => (deleted && deleted.length > 0 ? { deleted: [...deleted] } : {});

/**
 * The deleted entries a head names (MP2-201): none when it has no `deleted` member, else the list
 * kept beside it. Null when the head names some and this browser does not know which.
 */
export const namedList = (head: Head, deleted: readonly string[] | undefined): string[] | null => (head.deleted === undefined ? [] : deleted ? [...deleted] : null);

export const loadLog = async (log: ProjectLogPort, publicationId: string): Promise<PublicationLogState | null> => unwrap(await log.loadLog(publicationId));
