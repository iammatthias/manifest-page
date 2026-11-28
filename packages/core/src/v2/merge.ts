/**
 * Taking in what another device holds (DESIGN.md 27.7, MP2-126 per publication): the identity value
 * (value.merge: a union of the publications by publicationId, with the signed closes) or one of the
 * publisher's own links (publication.adopt). A publication's remote state is related to the log this
 * browser holds by its head, so a stale remote never rolls a publication back; a fork between two proven heads keeps the higher
 * revision, then the lower raw head hash, and the losing side republishes its editions on top. A proven head is ordered
 * against the proven head held here, never against an unproven head held over it (29.3 item 8). A head proof in a value is a
 * real signature: it is verified before it is taken, and one by a key not active in the key history
 * this browser holds is dropped (27.11). Nothing from a value is taken before its key history verifies.
 */
import { canonicalize, compareDigests, decodeBase64Url, encodeBase64Url, ProtocolError, recordHash, type AuthorityCertificate, type EditionRecord, type JsonValue } from '@manifest/protocol';
import {
  headHash,
  isExpiredStub,
  leafHash,
  peaks,
  recordHash2,
  rootFrom,
  Subtrees,
  valueHead,
  verifyCloseProof,
  closeCommitment,
  epochZeroHash,
  verifyHeadProof,
  type CarriedPublication,
  type EditionRecord2,
  type Head,
  type PointerContent,
  type PublicationRecord2,
  type Value,
  type ValuePublication,
  type VerifiedLink,
  type WebAuthnProof2,
} from '@manifest/protocol/v2';
import type { VerifiedAuthority } from '@manifest/protocol';
import { loadProject, loadRecord, projectOf } from '../author-state';
import { fromProtocol, unwrap } from '../boundary';
import type { Host } from '../deps';
import { fail } from '../envelope';
import type { CustodyStorePort } from '../ports/custody';
import type { Held, IdentityRow, LogPublicationCommit, LogRow, Origin, ProjectLogPort, Proven, PublicationLogState, Vouched } from '../ports/log';
import type { HashedRecord, LocalPublication, ProjectStorePort, ProtocolRecord } from '../ports/store';
import { isPruned, pruneExpired, standing, withoutPruned } from './expiry';
import { republishFork } from './fork';
import { advance, closedIds, isActive, publisherOf, readIdentity, signedHead, signedHere, staler, type Identity, type PublisherContext, type SignedHead } from './identity';
import { vouchCounts, vouchedFrom } from './standing';
import { digestOf } from './value';
import { inertLinkPolicy } from './link';
import { takeable } from './revision';
import { appendLeaf, followRecord, heldSequences, heldSubtrees, joinHeld, listed as namedMember, logOf, namedList, prefixSubtrees, settingsMatch } from './state';

/** One publication as a remote side holds it: enough to publish its next edition. */
export type RemotePublication = {
  head: Head;
  publication: PublicationRecord2;
  edge: string[];
  newest: string | null;
  /** The head's proof, verified: a link's own, or one a value carried. Null when the value held none for it. */
  authorization: WebAuthnProof2 | null;
  /**
   * For a head without its proof: the earlier head of it a value carried as its base (29.3 item 3),
   * with that head's proof verified and its publication record. The proven part of the remote tree.
   */
  base?: Proven | null;
  /**
   * For a head without its proof, from a vouched value that lists `vouchers` for it (32.4): the keys
   * behind it, the passkey the value was read from included, bound to this head. Null from a link, a
   * file, or a value that lists none. Whether it counts is judged under the key history held.
   */
  vouched: Vouched | null;
  held: Held;
  rows: LogRow[];
  /**
   * Editions known by their records only (a passkey value that carried their title and date but not
   * their text): stored as rows below `held.from`, so the shelf lists them, and never as held rows,
   * so nothing makes a link of them.
   */
  listed?: LogRow[];
  records: HashedRecord[];
  /** The hashes of editions the value listed as expired (MP2-156), which a device whose clock has reached their expiresAt drops. */
  stubs: string[];
  /** The hashes of editions the value lists as deleted (its whole list, not only the run's): dropped here whatever the clock says. */
  deleted: string[];
  origin: Origin;
};

/** A remote publication and where it came from. */
export type RemoteSource = { source: 'value' | 'link'; publication: RemotePublication };

/** What became of one publication both sides hold under different heads. */
export type MergedFork = {
  publicationId: string;
  title: string;
  /** `this-browser`: this browser's head was kept, and the other browser republishes there. `other-browser`: this browser republished its editions on top. */
  kept: 'this-browser' | 'other-browser';
  /**
   * The last edition both sides are proven to share. When the other browser added one edition past
   * it this is exact; otherwise it may be lower than the true one, and editions the other side
   * already has are republished as well (never lost).
   */
  forkPoint: number;
  /** This browser's editions after the fork point, by old and new sequence (empty when kept). */
  republished: Array<{ from: number; to: number; editionId: string }>;
};

/** Why nothing was stored for one publication: the author deleted it here. */
export type MergeRefusal = 'closed';

export type PublicationMergeResult = {
  /** `nothing-new`: the remote holds nothing this browser lacks. `merged`: stored. `refused`: nothing stored. */
  outcome: 'nothing-new' | 'merged' | 'refused';
  reason: MergeRefusal | null;
  /** Whether this browser's log of the publication changed. */
  changed: boolean;
  forks: MergedFork[];
  /** True when the remote head could not be related to the one held: open the publication's newest link. */
  needs: boolean;
  /** How many entries this browser dropped because the remote lists them as deleted. */
  deleted: number;
  /**
   * True when the head taken does not carry the settings this browser's head had signed (another
   * browser signed without reading them). This browser keeps its settings, now unsigned again:
   * publication.prepareSign signs them at the next revision.
   */
  resign: boolean;
  projectRevision: number;
};

/**
 * Whether the record `theirs` was made by a browser that held `mine`: the same record, the one right
 * after it (it names `mine` as `previous`), or one two or more revisions on. The last case cannot be
 * checked from what a value carries and is taken as true; a browser that renamed twice without
 * reading is the one case where another browser's rename is replaced without a word.
 */
async function carries(theirs: PublicationRecord2, mine: PublicationRecord2): Promise<boolean> {
  if (theirs.revision > mine.revision + 1) return true;
  const hash = await recordHash2(mine);
  return theirs.revision === mine.revision + 1 ? theirs.previous === hash : theirs.revision === mine.revision && (await recordHash2(theirs)) === hash;
}

const hashed = async (record: unknown): Promise<HashedRecord> => ({ hash: await recordHash2(record as never), record: record as ProtocolRecord });

const localSettings = (publication: PublicationRecord2, current: LocalPublication | null): LocalPublication =>
  followRecord(
    {
      publicationId: publication.publicationId,
      seed: publication.seed,
      settingsRevision: current?.settingsRevision ?? 0,
      title: publication.title,
      description: publication.description,
      branding: publication.branding,
      frozenPublicationHash: current?.frozenPublicationHash ?? null,
      head: current?.head ?? null,
      rssEnabled: current?.rssEnabled ?? false,
    },
    publication,
  );

// ---- From a value or a link to a RemoteSource ----

/**
 * The proof a value carries for `p`, when it verifies under `authority` (the last epoch of the key
 * history this browser makes links under) against the head the value rebuilds. Any other proof is
 * dropped: one by a key not active there (retired, 27.11), and one that fails verification. The head
 * is then one without its proof (MP2-192), signed here at its first share. The value is unsigned, so
 * a bad proof says nothing about the rest of it, and refusing the publication would leave every
 * browser `ahead` with no write that could ever replace it.
 */
async function valueProof(p: ValuePublication, head: Head, epochZero: string, authority: VerifiedAuthority, profile: Host['profile']): Promise<WebAuthnProof2 | null> {
  if (p.proof === null || !authority.keys.has(p.proof.keyId)) return null;
  try {
    await verifyHeadProof(head, p.proof, epochZero, authority, profile);
    return p.proof;
  } catch (error) {
    if (error instanceof ProtocolError) return null;
    throw error;
  }
}

/**
 * The base a value carries for `p` (29.3 item 3) as a proven head, when its proof verifies under
 * `authority` and its publication record is the carried one or among the carried content: else null,
 * and nothing of the value is proven. The protocol rebuilt the base's root from the carried run, so
 * it is a prefix of the value's tree.
 */
async function valueBase(p: ValuePublication, content: ReadonlyMap<string, PointerContent>, epochZero: string, authority: VerifiedAuthority, profile: Host['profile']): Promise<Proven | null> {
  if (p.base === null) return null;
  const { head, proof } = p.base;
  const record = head.publicationHash === (await recordHash2(p.publication.publication)) ? p.publication.publication : content.get(head.publicationHash);
  if (record?.kind !== 'publication' || record.v !== 2) return null;
  if ((await valueProof({ ...p, proof }, head, epochZero, authority, profile)) === null) return null;
  // The base names the carried deleted list, none, or another list this browser cannot tell (then it is not kept).
  const names = head.deleted === undefined ? [] : head.deleted === (await digestOf(p.deleted)).deleted ? p.deleted : null;
  return { head, proof, publication: record, ...(names ? namedMember(names) : {}) };
}

/** The later of two proven heads of one tree: the larger, then the higher revision. */
const laterProven = (a: Proven | null | undefined, b: Proven | null): Proven | null =>
  !a ? b : !b ? a : a.head.size !== b.head.size ? (a.head.size > b.head.size ? a : b) : a.head.revision > b.head.revision ? a : b;

/** One publication of a value as a RemoteSource, with its proof when that verifies. */
/** What a value's key history and the passkey it was read from say of its heads: the keys `vouchers` index (the value's own last epoch), and that passkey's key id. */
export type ValueVouch = { keys: readonly string[]; readFrom: string };

export async function remoteOfValue(p: ValuePublication, content: ReadonlyMap<string, PointerContent>, epochZero: string, authority: VerifiedAuthority, deps: Pick<Host, 'profile'>, clock: () => number, vouch: ValueVouch): Promise<RemoteSource> {
  const head = await valueHead(p);
  const authorization = await valueProof(p, head, epochZero, authority, deps.profile);
  const base = authorization === null ? await valueBase(p, content, epochZero, authority, deps.profile) : null;
  const carried = await carriedOf(p.publication, content, clock);
  // The protocol holds `vouchers` to indices of the value's own active keys, and to no list beside a head proof.
  const vouched = authorization === null && p.vouchers ? { head, ...vouchedFrom(p.vouchers.map((i) => vouch.keys[i]!), vouch.readFrom) } : null;
  return {
    source: 'value',
    publication: {
      head,
      publication: p.publication.publication,
      edge: [...p.publication.peaks],
      newest: p.publication.last,
      authorization,
      base,
      vouched: vouched && { head: vouched.head, keys: [...vouched.keys] },
      ...carried,
      records: [await hashed(p.publication.publication), ...carried.records],
      deleted: p.deleted,
      origin: { kind: 'value' },
    },
  };
}

/**
 * Whether a carried edition is whole: its document passes the same content policy a link's does
 * (inert HTML, and exactly the images the edition names), and every record a link of it needs was
 * carried. The protocol already checked each record against the hash an edition names.
 */
async function wholeEdition(edition: EditionRecord2, current: string, content: ReadonlyMap<string, PointerContent>): Promise<boolean> {
  const document = content.get(edition.documentHash);
  if (document?.kind !== 'document') return false;
  if (edition.publicationHash !== current && content.get(edition.publicationHash)?.kind !== 'publication') return false;
  if (!edition.assetHashes.every((h) => content.get(h)?.kind === 'asset')) return false;
  const verdict = await inertLinkPolicy({ hash: edition.documentHash, document, editions: [edition] });
  return verdict.ok && [...verdict.assetHashes].sort().join() === [...edition.assetHashes].sort().join();
}

/** Pieces without repeats, by range. */
const piecesOf = (pieces: Array<{ start: number; size: number; hash: string }>) => [...new Map(pieces.map((p) => [`${p.start}:${p.size}`, p] as const)).values()];

/**
 * What a passkey value carries of one publication, as this browser stores it: the newest run of
 * whole editions as held rows (`held` starts before it, with the peaks there), and the carried
 * editions before that run as listed rows (title and date only). Records: every carried edition
 * record, and the documents, sources, images and older publication records of the whole ones.
 *
 * An entry the writer listed as expired is a stub (MP2-156), and so is a live one this device's own
 * clock reads at least 24 hours past its expiresAt: each device decides by its own clock alone. A
 * stub, expired or deleted, is a `pruned` row with no record, so the entries on both sides of it are
 * taken as they are, and a run of whole editions is not cut at it. No row leaves here marked
 * `deleted` (MP2-213): a value is unsigned, so its deleted stub only says this browser is not given
 * the entry. mergeInto marks a row deleted afterwards, and only when a proven head names it.
 * `stubs` are the hashes the writer listed as expired; the value's own deleted list, not the run,
 * names every entry it deleted.
 */
async function carriedOf(p: CarriedPublication, content: ReadonlyMap<string, PointerContent>, clock: () => number): Promise<Pick<RemotePublication, 'held' | 'rows' | 'listed' | 'records' | 'stubs'>> {
  const pointerOnly = { held: { from: p.size, previous: p.last, pieces: peaks(p.size).map((range, i) => ({ ...range, hash: p.peaks[i]! })) }, rows: [], listed: [], records: [], stubs: [] };
  const e = p.editions;
  if (!e) return pointerOnly;
  const current = await recordHash2(p.publication);
  /** One carried entry: its record, or null for a stub. */
  const entries = await Promise.all(
    e.records.map(async (r, i) => {
      const hash = isExpiredStub(r) ? r.hash : await recordHash2(r);
      const record = isExpiredStub(r) || standing(r.expiresAt, r.expiresAt === undefined ? 0 : clock()) === 'prunable' ? null : r;
      const expiresAt = isExpiredStub(r) ? undefined : r.expiresAt;
      return { sequence: e.from + i + 1, hash, record, expiresAt };
    }),
  );
  let first = entries.length;
  while (first > 0 && (entries[first - 1]!.record === null || (await wholeEdition(entries[first - 1]!.record!, current, content)))) first--;
  // The peaks before the whole run: the carried peaks with the listed editions appended.
  let edge = [...e.peaks];
  for (let i = 0; i < first; i++) edge = (await appendLeaf(e.from + i, edge, entries[i]!.hash)).edge;
  const from = e.from + first;
  const rowOf = ({ sequence, hash, record, expiresAt }: (typeof entries)[number]): LogRow => ({
    sequence,
    editionHash: hash,
    ...(expiresAt === undefined ? {} : { expiresAt }),
    ...(record === null ? { content: 'pruned' as const } : {}),
  });
  const records: HashedRecord[] = entries.flatMap((x) => (x.record ? [{ hash: x.hash, record: x.record as unknown as ProtocolRecord }] : []));
  for (const { record } of entries.slice(first)) {
    if (!record) continue;
    for (const h of [record.documentHash, record.publicationHash, ...record.assetHashes, ...(record.sourceHash ? [record.sourceHash] : [])]) {
      const found = content.get(h);
      if (found && !records.some((x) => x.hash === h)) records.push({ hash: h, record: found });
    }
  }
  return {
    // The peaks before the listed editions are kept too, so this browser's own next value can carry them again.
    held: { from, previous: from === 0 ? null : from === e.from ? e.previous : entries[first - 1]!.hash, pieces: piecesOf([...peaks(e.from).map((range, i) => ({ ...range, hash: e.peaks[i]! })), ...peaks(from).map((range, i) => ({ ...range, hash: edge[i]! }))]) },
    rows: entries.slice(first).map(rowOf),
    listed: entries.slice(0, first).map(rowOf),
    records,
    stubs: e.records.flatMap((r) => (r.kind === 'expired' ? [r.hash] : [])),
  };
}


/** A verified link of the publisher's own as a RemoteSource: its one edition and its head proof. */
export async function remoteOfLink(context: PublisherContext, verified: VerifiedLink, fromLink: 'edition' | 'publication' | 'file'): Promise<RemoteSource | { refused: 'another-publisher' }> {
  const { head, entry } = verified;
  if (head.publisherId !== context.publisher.publisherId || (await recordHash2(verified.publisher)) !== context.publisher.publisherHash) return { refused: 'another-publisher' };
  const edge = await Promise.all(peaks(head.size).map((range) => verified.subtrees.subtree(range)));
  const pieces = await Promise.all(peaks(entry.index).map(async (range) => ({ ...range, hash: encodeBase64Url((await verified.subtrees.subtree(range))!) })));
  const records = [verified.publication, entry.publication, entry.edition, entry.document, ...entry.assets, ...(entry.source ? [entry.source] : [])];
  return {
    source: 'link',
    publication: {
      head,
      publication: verified.publication,
      edge: edge.map((h) => encodeBase64Url(h!)),
      newest: entry.hash,
      authorization: verified.link.authorization,
      vouched: null,
      held: { from: entry.index, previous: entry.edition.previous, pieces },
      rows: [{ sequence: entry.sequence, editionHash: entry.hash, ...(entry.edition.expiresAt === undefined ? {} : { expiresAt: entry.edition.expiresAt }) }],
      records: await Promise.all(records.map(hashed)),
      stubs: [],
      deleted: [],
      origin: { kind: 'adopted', fromLink },
    },
  };
}

// ---- Relating two heads of one publication ----

type Relation = { relation: 'same' | 'extends' | 'older' | 'unverified' } | { relation: 'conflict'; forkPoint: number };

/** The longest run of `peaksOf`'s leading ranges whose hashes this browser derives equal: where the two trees are proven to agree. */
async function agreed(local: Awaited<ReturnType<typeof heldSubtrees>>, size: number, edge: readonly string[]): Promise<{ end: number; mismatch: boolean; unknown: boolean }> {
  let end = 0;
  for (const [i, range] of peaks(size).entries()) {
    if (range.start + range.size > local.size) return { end, mismatch: false, unknown: true };
    const mine = await local.subtree(range);
    if (!mine) return { end, mismatch: false, unknown: true };
    if (encodeBase64Url(mine) !== edge[i]) return { end, mismatch: true, unknown: false };
    end = range.start + range.size;
  }
  return { end, mismatch: false, unknown: false };
}

/**
 * MP2-060 as far as this browser can prove it from its own records and the remote right edge:
 * `same`; `extends` or `older` when proven (the remote one edition ahead is checked by appending
 * its newest edition; one behind, or any size behind, by this browser's own subtrees); `conflict`
 * when the trees are proven to differ, with the last edition both are known to share; otherwise
 * `unverified`, which the merge treats as a leaf alone (it never invents a fork).
 */
export async function relateHeld(log: ProjectLogPort, local: PublicationLogState, remote: RemoteSide): Promise<Relation> {
  const { head } = local.continuation;
  return relateStates(local, unwrap(await log.readRows(head.publicationId, local.held.from + 1, head.size)), remote);
}

/**
 * The last edition both trees are proven to share: `remote.size - 1` when the remote tree is this
 * browser's first `remote.size - 1` editions plus the remote's own newest one (rebuilt from this
 * browser's subtrees and checked against the remote root); else the end of the longest prefix whose
 * aligned subtrees, rebuilt from what the remote side carries, equal this browser's own (29.7). The
 * same edition at one sequence proves nothing before it: a run that starts at an even `from` binds
 * its `previous` to nothing. Never a guess: when it cannot prove more it says less, so the losing
 * browser republishes an edition the other side may already have rather than lose one.
 */
async function sharedPrefix(subtrees: Awaited<ReturnType<typeof heldSubtrees>>, local: Head, remote: RemoteSide): Promise<number> {
  const m = remote.head.size - 1;
  if (remote.newest !== null && m >= 0 && m <= local.size) {
    const edge = await Promise.all(peaks(m).map((range) => subtrees.subtree(range)));
    if (edge.every((hash) => hash !== null)) {
      const rebuilt = await appendLeaf(m, edge.map((hash) => encodeBase64Url(hash!)), remote.newest);
      if (rebuilt.root === remote.head.root) return m;
    }
  }
  const theirs = new Subtrees(remote.head.size, decodeBase64Url(remote.head.root));
  peaks(remote.head.size).forEach((range, i) => theirs.learn(range, decodeBase64Url(remote.edge[i]!)));
  for (const [range, hash] of await tailOf(remote, 0)) theirs.learn(range, hash);
  // Left to right, the largest aligned subtree at `end` that both sides know and agree on; a smaller one when they differ or one side cannot tell.
  const limit = Math.min(local.size, remote.head.size);
  let end = 0;
  let size = 1;
  while (end + size * 2 <= limit) size *= 2;
  while (end < limit && size >= 1) {
    while (end % size !== 0 || end + size > limit) size /= 2;
    const [mine, other] = await Promise.all([subtrees.subtree({ start: end, size }), theirs.subtree({ start: end, size })]);
    if (mine && other && encodeBase64Url(mine) === encodeBase64Url(other)) {
      end += size;
      size = 1;
      while (end % (size * 2) === 0 && end + size * 2 <= limit) size *= 2;
    } else if (size === 1) break;
    else size /= 2;
  }
  return end;
}

/**
 * The remote's own leaves and subtrees after the first `from` leaves of its tree: its newest
 * edition, the one a link's edition names as `previous`, its rows, and pieces that start there.
 */
async function tailOf(remote: RemoteSide, from: number): Promise<Array<readonly [{ start: number; size: number }, Uint8Array]>> {
  const out: Array<readonly [{ start: number; size: number }, Uint8Array]> = [];
  const leaf = async (index: number, hash: string | null) => {
    if (hash !== null && index >= from && index < remote.head.size) out.push([{ start: index, size: 1 }, await leafHash(decodeBase64Url(hash))]);
  };
  await leaf(remote.head.size - 1, remote.newest);
  if (remote.held) await leaf(remote.held.from - 1, remote.held.previous);
  for (const row of remote.rows ?? []) await leaf(row.sequence - 1, row.editionHash);
  for (const piece of remote.held?.pieces ?? []) if (piece.start >= from) out.push([{ start: piece.start, size: piece.size }, decodeBase64Url(piece.hash)]);
  return out;
}

/** What relating needs of the remote side: its head, right edge and newest edition, and what it holds when it says. */
type RemoteSide = Pick<RemotePublication, 'head' | 'edge' | 'newest' | 'publication'> & Partial<Pick<RemotePublication, 'held' | 'rows'>>;

/** relateHeld over rows already read: the local log's held rows `from + 1 .. size`. */
export async function relateStates(local: PublicationLogState, rows: readonly LogRow[], remote: RemoteSide): Promise<Relation> {
  return relateTree(local.continuation.head, local.continuation.publication, await heldSubtrees(local.continuation, local.held.pieces, rows), remote);
}

/**
 * How an arriving head with a counting proof stands to the proven head held here (29.3 item 8,
 * MP2-215). `later`: none is held, or the arriving head extends it (a longer tree whose first leaves
 * are its tree, or the same tree and later by MP2-197's order). `forks`: the two trees are proven to
 * differ. `not-later`: the same head, an older one, or one that cannot be related; it brings nothing
 * signed that this browser lacks. An unproven head held over the proven one has no part in this:
 * its revisions are unsigned input and decide nothing against a signature.
 */
export type ProvenStanding = 'later' | 'not-later' | 'forks';

export async function standingToProven(local: PublicationLogState, proven: SignedHead | null, rows: readonly LogRow[], remote: RemoteSide): Promise<ProvenStanding> {
  if (proven === null) return 'later';
  // The proven head's tree is the first leaves of the held head's (29.3 item 1), so the held subtrees inside it are its own.
  const relation = await relateTree(proven.head, proven.publication, await prefixSubtrees(local.continuation, local.held.pieces, rows, proven.head), remote);
  return relation.relation === 'extends' ? 'later' : relation.relation === 'conflict' ? 'forks' : 'not-later';
}

/** MP2-060 for a tree known by its head, the publication record it names and the subtrees held of it. */
async function relateTree(x: Head, publication: PublicationRecord2, subtrees: Subtrees, remote: RemoteSide): Promise<Relation> {
  const y = remote.head;
  const [mine, theirs] = await Promise.all([headHash(x), headHash(y)]);
  if (mine === theirs) return { relation: 'same' };
  const conflict = async (): Promise<Relation> => ({ relation: 'conflict', forkPoint: Math.min(await sharedPrefix(subtrees, x, remote), x.size) });
  if (x.size === y.size) {
    // Two heads over one tree (two browsers signed it, or renamed it, unseen). Settings first: the head naming the later
    // publication record wins, so a rename never loses to a signature that changed nothing. Then the higher head revision,
    // then the lower head hash, as in a fork. Every browser orders the same two heads the same way.
    if (x.root === y.root) {
      const [rx, ry] = [publication.revision, remote.publication.revision];
      const wins = ry !== rx ? ry > rx : y.revision !== x.revision ? y.revision > x.revision : compareDigests(theirs, mine) < 0;
      return { relation: wins ? 'extends' : 'older' };
    }
    return conflict();
  }
  if (y.size > x.size) {
    // This browser's tree followed by the remote's own leaves after it gives the remote root exactly when the remote extends it.
    const root = await rootFrom(y.size, [...subtrees.entries(), ...(await tailOf(remote, x.size))]);
    if (root) return encodeBase64Url(root) === y.root ? { relation: 'extends' } : conflict();
    return (await agreed(subtrees, y.size, remote.edge)).mismatch ? conflict() : { relation: 'unverified' };
  }
  const checked = await agreed(subtrees, y.size, remote.edge);
  if (checked.mismatch) return conflict();
  return { relation: checked.unknown ? 'unverified' : 'older' };
}

/** The rows a log holds (heldSequences): from + 1 .. size, less the leaves its pieces stand for. */
async function heldRows(log: ProjectLogPort, state: PublicationLogState): Promise<LogRow[]> {
  const { size } = state.continuation.head;
  const sequences = new Set(heldSequences(state.held, size));
  return unwrap(await log.readRows(state.continuation.head.publicationId, state.held.from + 1, size)).filter((row) => sequences.has(row.sequence));
}

/**
 * The remote's listed rows (title and date only) that this browser does not store yet and that no
 * held row stands for: never one over a stored row of another edition, and none past `dropAfter`'s
 * survivors unless the remote names it.
 */
async function listedRows(log: ProjectLogPort, publicationId: string, p: RemotePublication, held: readonly LogRow[], dropAfter?: number): Promise<LogRow[]> {
  if (!p.listed?.length) return [];
  const stored = new Map(unwrap(await log.readRows(publicationId, 1, p.head.size)).filter((r) => dropAfter === undefined || r.sequence <= dropAfter).map((r) => [r.sequence, r.editionHash] as const));
  const taken = new Set(held.map((r) => r.sequence));
  return p.listed.filter((r) => !taken.has(r.sequence) && !stored.has(r.sequence));
}

/** The editions of `state`'s log this browser dropped after they expired (MP2-156), by record hash. */
async function prunedHashes(log: ProjectLogPort, state: PublicationLogState | null): Promise<Set<string>> {
  if (!state) return new Set();
  const { publicationId, size } = state.continuation.head;
  return new Set(unwrap(await log.readRows(publicationId, 1, size)).filter(isPruned).map((row) => row.editionHash));
}

/**
 * The rows this browser holds as `pruned`, never `deleted`, that `q` carries live with their record
 * while this device's clock reads them live (M7). A stub taken from a value is not final, but an
 * entry this device pruned by its own clock stays pruned: its clock no longer reads it live.
 */
async function revivable(log: ProjectLogPort, state: PublicationLogState, q: RemotePublication, nowMs: () => number): Promise<LogRow[]> {
  const live = new Map(q.rows.filter((r) => !isPruned(r) && q.records.some((x) => x.hash === r.editionHash)).map((r) => [r.sequence, r] as const));
  if (live.size === 0) return [];
  const { publicationId, size } = state.continuation.head;
  return unwrap(await log.readRows(publicationId, 1, size)).flatMap((row) => {
    const theirs = live.get(row.sequence);
    return row.content === 'pruned' && theirs?.editionHash === row.editionHash && standing(theirs.expiresAt, theirs.expiresAt === undefined ? 0 : nowMs()) === 'live' ? [theirs] : [];
  });
}

/** `pruned` without the edition hashes of `revived`. */
const unpruned = (pruned: Set<string>, revived: readonly LogRow[]) => new Set([...pruned].filter((h) => !revived.some((r) => r.editionHash === h)));

/** How many leading leaves of `prior` the remote head is proven to hold as well. */
const sharedLeaves = (prior: PublicationLogState, relation: Relation) =>
  relation.relation === 'extends' || relation.relation === 'same' ? prior.continuation.head.size : relation.relation === 'conflict' ? relation.forkPoint : 0;

/** The edition records this browser holds of a publication's log after `forkPoint`, ascending. */
async function editionsAfter(deps: Pick<Host, 'store'>, log: ProjectLogPort, state: PublicationLogState, forkPoint: number): Promise<EditionRecord[]> {
  const from = Math.max(forkPoint, state.held.from) + 1;
  const rows = unwrap(await log.readRows(state.continuation.head.publicationId, from, state.continuation.head.size));
  const out: EditionRecord[] = [];
  for (const row of rows) {
    const edition = await loadRecord(deps.store, row.editionHash, 'edition');
    if (edition) out.push(edition);
  }
  return out;
}

// ---- One publication (MP2-126 restricted to it) ----

/**
 * Takes `remote` into this browser's log of its publication. Idempotent: the same remote twice is
 * `nothing-new`. A publication this browser holds nothing of is taken whole; a fork keeps the higher
 * revision, then the lower raw head hash, and when that is the other side's this browser republishes its own editions after
 * the fork point on top. A publication whose id is closed here is refused. A link that changes the
 * log makes the copy stale, since the value may lack what it brought; value.merge settles the copy
 * after a value.
 */
export async function mergePublication(deps: Pick<Host, 'store' | 'now' | 'profile'>, project: ProjectStorePort, remote: RemoteSource): Promise<PublicationMergeResult & { relation: Relation['relation'] | null }> {
  const log = logOf(project);
  return mergeInto(deps, project, log, { context: await publisherOf(deps, project), identity: await readIdentity(log) }, remote);
}

/**
 * What one merge reads once (V6): the publisher with its key history, and the identity row with every
 * log. mergeInto moves `identity` past each commit it makes, so the next publication's commit is
 * compared with the serial this merge itself wrote.
 */
export type Ground = { context: PublisherContext; identity: Identity };

export async function mergeInto(deps: Pick<Host, 'store' | 'now' | 'profile'>, project: ProjectStorePort, log: ProjectLogPort, ground: Ground, remote: RemoteSource): Promise<PublicationMergeResult & { relation: Relation['relation'] | null }> {
  const { context, identity } = ground;
  const p = remote.publication;
  const id = p.head.publicationId;
  const prior = identity.logs.get(id) ?? null;
  const { metadata } = await loadProject(project);
  type Merged = PublicationMergeResult & { relation: Relation['relation'] | null };
  const result = (outcome: PublicationMergeResult['outcome'], fields: Partial<Merged> = {}, projectRevision = metadata.revision): Merged => ({
    outcome,
    reason: null,
    changed: false,
    forks: [],
    needs: false,
    deleted: 0,
    resign: false,
    projectRevision,
    relation: null,
    ...fields,
  });
  if (closedIds(identity.row).has(id)) return result('refused', { reason: 'closed' });

  const publications: LogPublicationCommit[] = [];
  let nowMs: number | null = null;
  const clock = () => (nowMs ??= Date.parse(deps.now()));
  let resign = false;
  const relation = prior ? await relateHeld(log, prior, p) : null;
  /**
   * Stores `q` in place of `prior`. What this browser held of `prior` is kept for the leaves the two
   * share (all of them when `q` extends it, those up to the fork point after a fork), so its own
   * editions' links can still be made under the new head; any later rows of `prior` are dropped.
   */
  const take = async (q: RemotePublication, shared?: number, proven: Proven | null = q.authorization ? { head: q.head, proof: q.authorization, publication: q.publication, ...namedMember(q.deleted) } : laterProven(q.base, prior?.proven ?? null)) => {
    const current = unwrap(await project.loadPublication(id));
    // Settings with no log yet follow the first head taken, like none at all. Settings a head here had signed follow a head
    // that carries them; when the head taken does not, they stay as they are and wait for a signature again.
    // Only settings a proven head here signed are kept against a head that does not carry them: settings followed from a head
    // with no proof are unsigned input, and follow the next head taken (29.3 item 7).
    const priorProven = prior === null ? null : signedHead(prior, context.chain);
    const priorSigned = priorProven !== null && (await recordHash2(priorProven.publication)) === (await recordHash2(prior!.continuation.publication));
    const matchesPrior = current !== null && prior !== null && settingsMatch(current, prior.continuation.publication);
    const signedHere = matchesPrior && priorSigned && !settingsMatch(current!, q.publication);
    const kept = signedHere && !(await carries(q.publication, prior.continuation.publication));
    if (kept) resign = true;
    const follow = !current || prior === null || (matchesPrior && !kept);
    const continuation: PublicationLogState['continuation'] = { v: 3, head: q.head, authorization: q.authorization, publication: q.publication, edge: q.edge, newest: q.newest, ...namedMember(q.deleted) };
    let held = q.held;
    let rows = q.rows;
    let dropRowsAfter: number | undefined;
    if (prior) {
      const priorRows = await heldRows(log, prior);
      const known = shared ?? sharedLeaves(prior, relation ?? (await relateStates(prior, priorRows, q)));
      ({ held, rows } = await joinHeld(continuation, [
        { held: prior.held, rows: priorRows, shared: known },
        { held: q.held, rows: q.rows, shared: q.head.size },
      ]));
      if (prior.continuation.head.size > known) dropRowsAfter = known;
    }
    rows = [...rows, ...(await listedRows(log, id, q, rows, dropRowsAfter))];
    const revive = prior ? (await revivable(log, prior, q, clock)).filter((r) => dropRowsAfter === undefined || r.sequence <= dropRowsAfter) : [];
    const dropped = unpruned(new Set([...(await prunedHashes(log, prior)), ...rows.filter(isPruned).map((r) => r.editionHash)]), revive);
    publications.push({
      publicationId: id,
      expectedHead: prior ? await headHash(prior.continuation.head) : null,
      state: { continuation, held, origin: prior?.origin.kind === 'published' ? prior.origin : q.origin, proven, vouched: q.vouched },
      rows,
      records: withoutPruned(q.records, dropped),
      dropRowsAfter,
      revive,
      publication: follow ? { settings: localSettings(q.publication, current), expectedSettingsRevision: current?.settingsRevision ?? null } : undefined,
    });
  };

  const forks: MergedFork[] = [];
  // Whether a proof that counts here covers the arriving head: a value's proof was checked against this key history, a link's is its own.
  const arrivesProven = isActive(p.authorization, context.chain);
  // Or the word of a vouched value, while every key behind it is active here (32.4): signed state, and no head proof.
  const arrivesVouched = !arrivesProven && vouchCounts(p.vouched, { active: context.chain.at(-1)!.body.activeKeys.map((k) => k.keyId) });
  const arrivesSigned = arrivesProven || arrivesVouched;
  // An unproven head or record above the unproven bound is taken only within a step of a signed head: the proven head held
  // here or the value's verified base (29.7, MP2-214). A publication not held here and refused is one
  // this browser could not take, so the copy is `ahead` and nothing writes over the value that lists it.
  if (!takeable(p.head, p.publication, arrivesSigned, [prior && signedHead(prior, context.chain), p.base])) return result('nothing-new', { relation: relation?.relation ?? null, needs: prior === null });
  // 29.3 item 8: a proven head that the unproven head held here outranks (the same tree, older by its revisions) or forks
  // from is ordered against the proven head held instead. Unsigned revisions decide nothing against a signature.
  const standing = prior && arrivesSigned && !signedHere(prior, context.chain) && (relation?.relation === 'older' || relation?.relation === 'conflict')
    ? await standingToProven(prior, signedHead(prior, context.chain), unwrap(await log.readRows(id, 1, prior.continuation.head.size)), p)
    : null;
  if (!prior || relation?.relation === 'extends') await take(p);
  else if (relation?.relation === 'older' && standing === 'later') {
    const held = prior.continuation.head;
    if (p.head.size === held.size) {
      // The same tree: the proven head becomes the head and the proven head, and the unproven one is dropped.
      await take(p, held.size);
    } else if (arrivesProven) {
      // A shorter tree the held head extends: the head stays, and more of it is proven. A vouched head of a shorter tree
      // leaves nothing to keep: the log holds one proven head and the standing of its current head (32.4, "One cost").
      publications.push({
        publicationId: id,
        expectedHead: await headHash(held),
        state: { ...prior, proven: { head: p.head, proof: p.authorization!, publication: p.publication, ...namedMember(p.deleted) } },
        rows: [],
        records: [await hashed(p.publication)],
      });
    }
  }
  else if (relation?.relation === 'same') {
    // The same head can still bring what this browser lacks: its proof, or its newest editions' records.
    const size = prior.continuation.head.size;
    const signs = !isActive(prior.continuation.authorization, context.chain) && isActive(p.authorization, context.chain);
    // The same head arriving vouched raises a head held unsigned: each standing comes from its own evidence (32.4).
    const vouches = !signs && arrivesVouched && !signedHere(prior, context.chain);
    const mineRows = await heldRows(log, prior);
    const joined = await joinHeld(prior.continuation, [
      { held: prior.held, rows: mineRows, shared: size },
      { held: p.held, rows: p.rows, shared: size },
    ]);
    const brings = joined.rows.length > mineRows.length;
    const listed = await listedRows(log, id, p, joined.rows);
    const revive = await revivable(log, prior, p, clock);
    // A base later than the proven head held here covers more of the same tree (29.3 item 3).
    const based = signs ? null : laterProven(p.base, prior.proven) !== prior.proven ? p.base! : null;
    if (signs || vouches || based || brings || listed.length > 0 || revive.length > 0) {
      publications.push({
        publicationId: id,
        expectedHead: await headHash(prior.continuation.head),
        state: {
          ...prior,
          continuation: { ...prior.continuation, authorization: signs ? p.authorization : prior.continuation.authorization },
          proven: signs ? { head: prior.continuation.head, proof: p.authorization!, publication: prior.continuation.publication, ...namedMember(prior.continuation.deleted ?? p.deleted) } : (based ?? prior.proven),
          held: brings ? joined.held : prior.held,
          origin: brings && prior.origin.kind === 'value' ? p.origin : prior.origin,
          vouched: vouches ? p.vouched : prior.vouched,
        },
        rows: [...(brings ? joined.rows : []), ...listed],
        records: withoutPruned(p.records, unpruned(new Set([...(await prunedHashes(log, prior)), ...joined.rows.filter(isPruned).map((r) => r.editionHash)]), revive)),
        revive,
      });
    }
  } else if (relation?.relation === 'conflict') {
    const mine = await headHash(prior.continuation.head);
    const theirs = await headHash(p.head);
    // The higher revision is kept, then the lower head hash. A head that settled a fork has a revision above both sides of it,
    // so a stale value from before the fork always loses to it and never starts a second republish.
    // A head that is neither proven nor vouched never wins a fork, whatever its revision (29.3 item 2, 32.4): this browser
    // keeps its own, its copy is stale, and the other browser merges when it reads this browser's head.
    // Against a proven head, an unproven head held here has no say (29.3 item 8): the proven head held decides. A proven head
    // that extends it wins; one that forks from it is ordered with it; one that is not later than it changes nothing.
    const judged = standing === null ? prior.continuation.head : (signedHead(prior, context.chain)?.head ?? null);
    const ordered = async (local: Head) => (local.revision !== p.head.revision ? local.revision > p.head.revision : compareDigests(local === prior.continuation.head ? mine : await headHash(local), theirs) <= 0);
    const keptLocal = !arrivesSigned || (standing === null || standing === 'forks' ? await ordered(judged!) : standing === 'not-later');
    // A proven head that extends the proven head held shares every leaf of it, whatever less the fork point alone could show.
    const forkPoint = standing === 'later' ? Math.max(relation.forkPoint, signedHead(prior, context.chain)?.head.size ?? 0) : relation.forkPoint;
    const fork: MergedFork = { publicationId: id, title: prior.continuation.publication.title, kept: keptLocal ? 'this-browser' : 'other-browser', forkPoint, republished: [] };
    if (!keptLocal) {
      // This browser's head lost: its editions after the fork point go on top of the kept one.
      const editions = await editionsAfter(deps, log, prior, forkPoint);
      const republished = await republishFork({ now: deps.now }, { head: p.head, publication: p.publication, edge: p.edge, newest: p.newest }, editions);
      // The kept head is the proven head when it came with its proof; a vouched winner brings its verified base instead (32.4,
      // "One cost": coverage falls back to the proven part). This browser's own proven head was on the losing side.
      const kept: Proven | null = p.authorization ? { head: p.head, proof: p.authorization, publication: p.publication, ...namedMember(p.deleted) } : (p.base ?? null);
      // The head this browser rebuilt is no head a passkey signed or a value vouched for (32.4 item 5): the winner's proof and
      // vouch stay behind with the winner's own head. A vouch is bound to its head, so one carried here would not count either.
      const rebuilt = republished.editions.length > 0;
      await take({ ...p, head: republished.head, edge: republished.edge, newest: republished.newest, authorization: rebuilt ? null : p.authorization, vouched: rebuilt ? null : p.vouched, rows: [...p.rows, ...republished.rows], records: [...p.records, ...republished.records] }, forkPoint, kept);
      fork.republished = republished.rows.map((r, i) => ({ from: republished.from[i]!, to: r.sequence, editionId: r.editionHash }));
    }
    forks.push(fork);
  }
  const changed = publications.length > 0;
  let projectRevision = metadata.revision;
  if (changed) {
    const row: IdentityRow = remote.source === 'link' ? { ...identity.row, passkey: staler(identity.row.passkey) } : identity.row;
    const next = advance(identity, row);
    projectRevision = unwrap(await log.commitLog({ publications, identity: next })).projectRevision;
    identity.logs.set(id, publications.at(-1)!.state);
    ground.identity = { row: next.row, expected: next.row.serial, logs: identity.logs };
  }

  // An entry a proven head names as deleted is dropped here whatever the clock says (29.6); one only a head with no proof names
  // stays. An expired stub drops its entry by the 24.8 clock rule.
  let deleted = 0;
  const after = unwrap(await log.loadLog(id));
  // An entry a signed head names as deleted, proven or vouched, is dropped here when the value arrives (32.4).
  const signedAfter = after ? signedHead(after, context.chain) : null;
  const signedDeleted = after ? (namedList(signedAfter?.head ?? after.continuation.head, signedAfter?.deleted) ?? []) : [];
  if (after && signedAfter !== null && signedDeleted.length > 0) {
    const gone = new Set(signedDeleted);
    const rows = unwrap(await log.readRows(id, 1, after.continuation.head.size)).filter((r) => gone.has(r.editionHash) && r.content !== 'deleted');
    if (rows.length > 0) deleted = unwrap(await log.pruneEditions({ publicationId: id, editions: rows.map(({ sequence, editionHash }) => ({ sequence, editionHash })), cause: 'signed-deletion' })).rows;
  }
  if (after && p.stubs.length > 0) await pruneExpired(log, deps.now, { kind: 'stubs', hashes: new Set(p.stubs) });
  const relationName = relation?.relation ?? null;
  return result(changed || deleted > 0 ? 'merged' : 'nothing-new', { changed, forks, needs: relationName === 'unverified', deleted, resign, relation: relationName }, projectRevision);
}

export { mergeValue, type HistoryKey, type KeyHistory, type ValueMergeResult } from './merge-value';
export type { Identity };
