/**
 * The value a ceremony writes to an identity passkey (DESIGN.md 27.3, format 8 of 32.19): every open
 * publication this browser holds (its head as its own fields, the head proof this browser holds for
 * it, its right edge, the hashes of every entry deleted here and the newest run of entries with
 * their documents, sources and images), the signed closes of the publications the author deleted, and the
 * publisher record and key history once. The protocol packs it under the passkey's capacity, newest
 * entries first across every publication. Core packs the stream and names the value; the host adds
 * the key check and the tag at the tap (32.18 N1, 32.19), so core never holds a key.
 */
import type { AssetRecord, AuthorityCertificate, DocumentRecord, PublicationRecord, PublisherRecord, SourceRecord } from '@manifest/protocol';
import { compareDigests, encodeBase64Url } from '@manifest/protocol';
import { deletedDigest, ENVELOPE_BYTES, isExpiredStub, NO_VALUE, packValue, peaks, recordHash2, valueNameOf, VALUE_BYTES_MAX, type CarriedPublication, type EditionRecord2, type Head, type PointerContent, type PointerEditions, type PublicationRecord2, type ValuePublication } from '@manifest/protocol/v2';
import { unwrap } from '../boundary';
import { fail } from '../envelope';
import type { Host, SessionSnapshot } from '../deps';
import type { Close, IdentityRow, LogRow, ProjectLogPort, PublicationLogState } from '../ports/log';
import { remember } from './lineage';
import type { HashedRecord, StudioStorePort } from '../ports/store';
import { isPruned } from './expiry';
import { activeProof, provenHead, signedHead, standingOfState, type Identity, type PublisherContext } from './identity';
import { stale } from './sign';
import { vouchersFor } from './standing';
import { appendLeaf, heldSequences, heldSubtrees, loadRecord2, namedList } from './state';

/**
 * The capacity used when the host gives none: under the CTAP security-key floor of about 960 usable
 * bytes, less the platform's own DEFLATE pass (DESIGN 21.8). A host that learns each passkey's
 * capacity passes `pointerBudget` (section 23.4).
 */
export const POINTER_BUDGET = 900;

/** The fewest bytes one carried edition record takes: its document hash, which does not compress. */
const RECORD_FLOOR = 32;

/** Where the entries a value carries are read from: this browser's log and records, and what the signature is about to commit. */
export type CarrySource = {
  store: StudioStorePort;
  /** The bytes the value may take: no more editions are read than that many bytes could hold. */
  budget?: number;
  log: ProjectLogPort;
  /** Rows and records committed with this signature (a publish's preparation): not stored yet. */
  pending?: ReadonlyArray<{ publicationId: string; rows: readonly LogRow[]; records: readonly HashedRecord[] }>;
};

/** The record of `hash` from what is about to be committed, else from the store. */
type Kinds = { edition: EditionRecord2; document: DocumentRecord; source: SourceRecord; asset: AssetRecord; publication: PublicationRecord | PublicationRecord2 };

async function recordOf<K extends keyof Kinds>(carry: CarrySource, pending: ReadonlyMap<string, HashedRecord['record']>, hash: string, kind: K): Promise<Kinds[K] | null> {
  const fresh = pending.get(hash) as { kind?: string } | undefined;
  if (fresh) return fresh.kind === kind ? (fresh as Kinds[K]) : null;
  return loadRecord2(carry.store, hash, kind).catch(() => null);
}

/**
 * The newest run of editions this browser holds the records of, ending at the head: its held rows,
 * and below them the rows a passkey value listed by title and date (stored below `held.from`), as
 * long as each names the one before it; then cut from the front until the peaks before the run are
 * known and the run rebuilds the head's right edge. Null when it holds none.
 *
 * A row this browser pruned after the entry expired (MP2-156) stays in the run as an expired stub, and
 * a row its author deleted as a deleted stub (an expired one while the head does not name the deletion): its hash is all the run needs, so the entries before it stay in the value. It has no record to read
 * `previous` from; the row of the sequence before it names that edition instead.
 */
async function heldEditions(carry: CarrySource, pending: ReadonlyMap<string, HashedRecord['record']>, state: PublicationLogState, extra: readonly LogRow[], named: ReadonlySet<string>): Promise<PointerEditions | null> {
  const { head, edge, newest } = state.continuation;
  const held = new Set(heldSequences(state.held, head.size));
  // Every carried edition costs at least its 32-byte document hash, so a budget bounds how many rows are worth reading.
  const most = carry.budget === undefined ? head.size : Math.ceil(carry.budget / RECORD_FLOOR);
  const stored = unwrap(await carry.log.readRows(head.publicationId, Math.max(1, head.size - most + 1), head.size));
  // A held row stands; a row below held.from is one a value listed.
  const rows = new Map([...stored, ...extra].filter((r) => held.has(r.sequence) || r.sequence <= state.held.from).map((r) => [r.sequence, r] as const));
  /** An entry of the run: its record, or null for one this browser pruned. */
  const entries: Array<{ sequence: number; hash: string; record: EditionRecord2 | null; deleted?: boolean }> = [];
  let after: string | null = newest;
  for (let sequence = head.size; sequence >= 1; sequence--) {
    const row = rows.get(sequence);
    if (!row || row.editionHash !== after) break;
    if (isPruned(row) || named.has(row.editionHash)) {
      // A deletion the head does not name yet travels as a stub with no body, the expired kind; one it names, as a deleted
      // stub, held here or not (DESIGN 29.6).
      entries.unshift({ sequence, hash: row.editionHash, record: null, deleted: named.has(row.editionHash) });
      after = rows.get(sequence - 1)?.editionHash ?? null;
      continue;
    }
    const record: EditionRecord2 | null = await recordOf(carry, pending, row.editionHash, 'edition');
    if (!record || record.sequence !== sequence) break;
    entries.unshift({ sequence, hash: row.editionHash, record });
    after = record.previous;
  }
  if (entries.length === 0) return null;
  const subtrees = await heldSubtrees(state.continuation, state.held.pieces, [...rows.values()].map(({ sequence, editionHash }) => ({ sequence, editionHash })));
  for (let cut = 0; cut < entries.length; cut++) {
    const first = entries[cut]!;
    const from = first.sequence - 1;
    const previous = first.record ? first.record.previous : from === 0 ? null : (rows.get(from)?.editionHash ?? undefined);
    if (previous === undefined) continue;
    const known = await Promise.all(peaks(from).map((range) => subtrees.subtree(range)));
    if (known.some((h) => h === null)) continue;
    const run: PointerEditions = {
      from,
      previous,
      peaks: known.map((h) => encodeBase64Url(h!)),
      records: entries.slice(cut).map((e) => e.record ?? { kind: e.deleted ? ('deleted' as const) : ('expired' as const), hash: e.hash }),
    };
    // The run must rebuild the head's own right edge, or a second browser would refuse the value.
    let rebuilt = run.peaks;
    for (let i = cut; i < entries.length; i++) rebuilt = (await appendLeaf(entries[i]!.sequence - 1, rebuilt, entries[i]!.hash)).edge;
    if (rebuilt.length === edge.length && rebuilt.every((h, i) => h === edge[i])) return run;
  }
  return null;
}

/** What each carried edition names besides itself, as far as this browser holds it. */
async function contentOf(carry: CarrySource, pending: ReadonlyMap<string, HashedRecord['record']>, p: CarriedPublication): Promise<Map<string, PointerContent>> {
  const content = new Map<string, PointerContent>();
  const current = await recordHash2(p.publication);
  for (const r of p.editions?.records ?? []) {
    // A stub has no content (MP2-156, deleted entries).
    if (isExpiredStub(r)) continue;
    const wanted: Array<[string, 'document' | 'source' | 'asset' | 'publication']> = [[r.documentHash, 'document'], ...r.assetHashes.map((h) => [h, 'asset'] as [string, 'asset'])];
    if (r.sourceHash) wanted.push([r.sourceHash, 'source']);
    if (r.publicationHash !== current) wanted.push([r.publicationHash, 'publication']);
    for (const [hash, kind] of wanted) {
      if (content.has(hash)) continue;
      const record = await recordOf(carry, pending, hash, kind);
      // A version 1 publication record is not one a version 2 head names; it is never carried.
      if (record && !(record.kind === 'publication' && record.v !== 2)) content.set(hash, record as PointerContent);
    }
  }
  return content;
}

/** A head's `deleted` member for `deleted`, or none for an empty list. */
export const digestOf = async (deleted: readonly string[]): Promise<{ deleted?: string }> => (deleted.length === 0 ? {} : { deleted: await deletedDigest(deleted) });

/**
 * The entries whose deletion this browser signed, in sequence order (MP2-213, MP2-216): the store's
 * own record, written only when a delete ceremony commits. Never a row's mark, which a value or a
 * backup can carry.
 */
export const deletionsMade = async (log: Pick<ProjectLogPort, 'deletionsMade'>, publicationId: string): Promise<string[]> => unwrap(await log.deletionsMade(publicationId));

/**
 * Where a deletion the next head names comes from (MP2-213). `proven`: the proven head held here
 * names it, under a proof that counts. `made`: a delete ceremony signed here named it (MP2-216).
 * `unsigned`: only the held head names it, and no counting proof covers that head; it is unsigned
 * input, listed by `unsignedOf` as `unsigned.deleted` (or under `whole`), so `gateUnsigned` hands it
 * to the caller before any ceremony exists. There is no fourth source.
 */
export type Deletions = { proven: string[]; made: string[]; unsigned: string[] };

/** The deletions the next head over `state` names, by source. A head or proven head whose list this browser does not know names none it can repeat. */
export async function deletionsOf(log: Pick<ProjectLogPort, 'deletionsMade'>, state: PublicationLogState, chain: readonly AuthorityCertificate[]): Promise<Deletions> {
  const { head } = state.continuation;
  // A deletion a signed head names, proven or vouched, is signed state (32.4).
  const held = signedHead(state, chain);
  const proven = held ? (namedList(held.head, held.deleted) ?? []) : [];
  const made = await deletionsMade(log, head.publicationId);
  const covered = new Set([...proven, ...made]);
  return { proven, made, unsigned: (namedList(head, state.continuation.deleted) ?? []).filter((h) => !covered.has(h)) };
}

/**
 * What the next head signed here over `state` names as deleted (MP2-201): the three sources of
 * `deletionsOf`, so signed deletions never shrink (29.6). Those the held head alone names are dropped
 * here when that signature commits (`namedRows`); the caller accepted them first. `deleting` is the
 * entry a delete ceremony deletes with this head (MP2-216). Entries this browser holds rows of are in
 * sequence order, after those it does not.
 */
export async function nextDeleted(log: Pick<ProjectLogPort, 'deletionsMade' | 'readRows'>, state: PublicationLogState, chain: readonly AuthorityCertificate[], deleting: readonly string[] = []): Promise<string[]> {
  const { head } = state.continuation;
  const { proven, made, unsigned } = await deletionsOf(log, state, chain);
  const all = [...new Set([...made, ...deleting, ...proven, ...unsigned])];
  if (all.length === made.length) return made;
  const sequence = new Map(unwrap(await log.readRows(head.publicationId, 1, head.size)).map((r) => [r.editionHash, r.sequence] as const));
  return [...all.filter((h) => !sequence.has(h)), ...all.filter((h) => sequence.has(h)).sort((a, b) => sequence.get(a)! - sequence.get(b)!)];
}

/**
 * Whether a deletion signed here waits to be signed again: the held head does not name it (29.6).
 * Every deletion in the list was signed when it was made (MP2-216), so this is true only after a
 * head was taken from a browser that signed without having read that deletion.
 */
export async function deletionWaits(log: Pick<ProjectLogPort, 'deletionsMade'>, state: PublicationLogState): Promise<boolean> {
  const { head } = state.continuation;
  const made = await deletionsMade(log, head.publicationId);
  const named = namedList(head, state.continuation.deleted);
  // A head whose list is not known here (taken from a link): the deletions made here wait unless they are exactly what it names.
  if (named === null) return (await digestOf(made)).deleted !== head.deleted;
  return made.some((h) => !named.includes(h));
}

/**
 * The rows a signature over `before` drops here when it commits: the deletions only its held head
 * named, which the caller accepted and the new head now names under this browser's signature. The
 * commit carries them as `deletesSigned`, so they go in the transaction that stores that head. A
 * deletion signed here or named by the proven head was dropped when it was signed or taken.
 */
export async function namedRows(log: ProjectLogPort, before: PublicationLogState | null, chain: readonly AuthorityCertificate[]): Promise<Array<Pick<LogRow, 'sequence' | 'editionHash'>>> {
  if (before === null) return [];
  const { head } = before.continuation;
  const named = new Set((await deletionsOf(log, before, chain)).unsigned);
  if (named.size === 0) return [];
  return unwrap(await log.readRows(head.publicationId, 1, head.size))
    .filter((r) => named.has(r.editionHash) && r.content !== 'deleted')
    .map(({ sequence, editionHash }) => ({ sequence, editionHash }));
}

/** What every value of this publisher holds once: its record and the key history this browser holds. */
export type ValueFrame = { publisher: PublisherRecord; authorityChain: readonly AuthorityCertificate[] };

/**
 * A write as a ceremony carries it (32.18 N1, 32.20): prepared, not sealed. `session` is the id of the
 * host session it was packed under; `previous` the name of the value it is built on; `stream` the
 * packed body; `name` the name the sealed value will have, which leaves the tag out and so is known
 * before the tap. All Base64url. The host adds the key check and the tag at the tap.
 */
export type PreparedWrite = { session: string; previous: string; stream: string; name: string };

/** The stream to write, or why none: `offered` false with `unfit` when the host offered nothing or not even the fixed part fits. */
type PackedStream = { stream: Uint8Array | null; copy: { offered: boolean; unfit: boolean } };
/** The prepared write, or why none. */
export type ValueWrite = { write: PreparedWrite | null; copy: { offered: boolean; unfit: boolean } };

export const NO_WRITE: ValueWrite = { write: null, copy: { offered: false, unfit: false } };
const UNFIT: PackedStream = { stream: null, copy: { offered: false, unfit: true } };

/** One publication's part of the value: its log as it will be once the ceremony commits. */
async function publicationOf(carry: CarrySource, pending: ReadonlyMap<string, HashedRecord['record']>, state: PublicationLogState, chain: readonly AuthorityCertificate[], signer: string | null, budget: number) {
  const signing = signer !== null;
  const { head, publication, edge, newest } = state.continuation;
  const p: CarriedPublication = { publication, size: head.size, last: newest, peaks: [...edge] };
  const extra = carry.pending?.find((x) => x.publicationId === head.publicationId)?.rows ?? [];
  // The value carries the list its head names (MP2-201), as the head was made or taken. A deletion signed here that a head
  // taken since does not name waits to be signed again and travels as an expired stub. An entry the head names that this browser still holds (named only by a
  // head with no proof, 29.6) travels as a deleted stub with no body. When the head's list is not known here, the deletions
  // made here are listed and the head goes without its proof.
  const known = namedList(head, state.continuation.deleted);
  const deleted = known ?? (await deletionsMade(carry.log, head.publicationId));
  const editions = await heldEditions({ ...carry, budget }, pending, state, extra, new Set(deleted));
  if (editions) p.editions = editions;
  // The head this ceremony signs has no proof yet: it travels in this browser's next write (27.4).
  const proof = signing || known === null ? null : activeProof(state, chain);
  // Without it, the proven head goes as the base (29.3 item 3), so a reader learns which entries a signature covers.
  const proven = proof === null ? provenHead(state, chain) : null;
  const history = { active: (chain.at(-1)?.body.activeKeys ?? []).map((k) => k.keyId) };
  const entry: ValuePublication = {
    revision: head.revision,
    createdAt: head.createdAt,
    publication: p,
    proof,
    base: proven !== null && proven.head.revision < head.revision && proven.head.size <= head.size ? { head: proven.head, proof: proven.proof } : null,
    // Every deletion the head names travels in the fixed part, whether or not the run reaches it.
    deleted,
    // 32.4, "What a writer writes": a list for the head this ceremony signs, and for a head held vouched whose word still
    // counts. Everything else is null, so no write raises a head's standing.
    vouchers:
      proof !== null
        ? null
        : signing
          ? vouchersFor({ kind: 'signing', signer }, history)
          : known !== null && standingOfState(state, chain) === 'vouched'
            ? vouchersFor({ kind: 'held', log: { proof: null, vouched: { keys: state.vouched!.keys } } }, history)
            : null,
  };
  return { entry, content: await contentOf(carry, pending, p) };
}

/**
 * The packed stream for `logs` (each log as it is once the ceremony commits; `signing` names the
 * publication whose head the ceremony signs and the key that signs it) and `closed`. `budget` is what
 * the passkey takes; the envelope's bytes come off it, and the whole is never above VALUE_BYTES_MAX.
 * A budget of 0 or less offers no write; a fixed part that does not fit is `unfit`.
 * Anything else packValue refuses is a defect in this browser's state, never a capacity.
 */
export async function valueOf(frame: ValueFrame, logs: readonly PublicationLogState[], closed: readonly Close[], budget: number, carry: CarrySource, signing: { publicationId: string; keyId: string } | null = null): Promise<PackedStream> {
  const limit = Math.min(budget, VALUE_BYTES_MAX) - ENVELOPE_BYTES;
  if (!(limit > 0)) return UNFIT;
  const pending = new Map((carry.pending ?? []).flatMap((p) => p.records.map((r) => [r.hash, r.record] as const)));
  // Every close is carried (29.8): a log for a closed id is a defect, and is not written.
  const closedIds = new Set(closed.map((c) => c.publicationId));
  const open = logs.filter((s) => !closedIds.has(s.continuation.head.publicationId)).sort((a, b) => compareDigests(a.continuation.head.publicationId, b.continuation.head.publicationId));
  const publications: ValuePublication[] = [];
  const content = new Map<string, PointerContent>();
  for (const state of open) {
    const part = await publicationOf(carry, pending, state, frame.authorityChain, state.continuation.head.publicationId === signing?.publicationId ? signing.keyId : null, limit);
    publications.push(part.entry);
    for (const [hash, record] of part.content) content.set(hash, record);
  }
  try {
    const packed = await packValue({ publisher: frame.publisher, authorityChain: [...frame.authorityChain], publications, closed: closed.map(({ publicationId, proof }) => ({ publicationId, proof })), content }, limit);
    return { stream: packed.bytes, copy: { offered: true, unfit: false } };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    if (/fixed part fits/.test(error.message)) return UNFIT;
    return fail('INTERNAL_ERROR', `this browser's state does not pack as a value: ${error.message}`, { diagnosticCode: 'value-unpackable' });
  }
}

/** The host's capacity for the passkey `credentialId`, else POINTER_BUDGET. */
export const budgetFor = (budget: number | ((credentialId: string) => number) | undefined, credentialId: string) =>
  typeof budget === 'function' ? budget(credentialId) : (budget ?? POINTER_BUDGET);

/** What the ceremony changes: the log of the publication whose head it signs, and what that adds. */
export type Signing = { state: PublicationLogState; rows?: readonly LogRow[]; records?: readonly HashedRecord[] };

/**
 * The session a write to the passkey `credentialId` is prepared under (MP2-227, 32.18 N4): the host's
 * one snapshot, for exactly that passkey and its active key. Null when no write is offered at all: a
 * host with no session port (the command line), the copy of this browser's own passkey `ahead` (27.7),
 * another passkey whose own read left the copy `ahead` (`untaken`), or a budget of 0 or less.
 * Otherwise a missing, lapsed or other passkey's session is STALE_PREPARATION `read-needed`: no
 * ceremony exists, so no prompt can be made before the host reads.
 */
export function sessionFor(deps: Pick<Host, 'pointerBudget' | 'session'>, context: PublisherContext, identity: Identity, credentialId: string): SessionSnapshot | null {
  if (!deps.session) return null;
  if (credentialId === context.key.credentialId && identity.row.passkey === 'ahead') return null;
  if (!(budgetFor(deps.pointerBudget, credentialId) > 0)) return null;
  const snapshot = deps.session.session(context.metadata.id);
  const key = context.chain.at(-1)?.body.activeKeys.find((k) => k.credentialId === credentialId);
  if (!snapshot || !key || snapshot.credentialId !== credentialId || snapshot.keyId !== key.keyId) return stale('read-needed');
  if (credentialId !== context.key.credentialId && identity.row.passkey === 'ahead' && untaken(identity, snapshot)) return null;
  return snapshot;
}

/**
 * Whether the session's basis is a value this browser neither took whole nor wrote (DESIGN 32.21, build
 * review 32 M1). The copy state is one value for every passkey, so `ahead` alone does not say which
 * passkey's read left it. A session's basis is what the read of its own passkey found, and the merge of
 * that read sets the copy state; a passkey that held nothing (NO_VALUE) cannot be written over.
 */
function untaken(identity: Identity, snapshot: SessionSnapshot): boolean {
  if (snapshot.digest.every((byte, i) => byte === NO_VALUE[i])) return false;
  const memory = identity.row.values?.[snapshot.credentialId];
  return !(memory?.taken && memory.last === encodeBase64Url(snapshot.digest));
}

/**
 * The write a ceremony carries to the identity passkey `credentialId`: this browser's whole state, with
 * `signing`'s log in place of the stored one, packed under the host's session for that passkey and
 * named. None where `sessionFor` offers none. Nothing is sealed here.
 */
export async function writeFor(
  deps: Pick<Host, 'store' | 'pointerBudget' | 'session'>,
  log: ProjectLogPort,
  context: PublisherContext,
  identity: Identity,
  credentialId: string,
  signing?: Signing,
): Promise<ValueWrite & { own: boolean }> {
  const own = credentialId === context.key.credentialId;
  const snapshot = sessionFor(deps, context, identity, credentialId);
  // No write is offered: the copy stays as it is while it is `ahead`, and is `unsupported` where the host offers no bytes.
  if (snapshot === null) return { write: null, copy: { offered: false, unfit: !(own && identity.row.passkey === 'ahead') && !(budgetFor(deps.pointerBudget, credentialId) > 0) }, own };
  const logs = new Map(identity.logs);
  const id = signing?.state.continuation.head.publicationId ?? null;
  if (signing) logs.set(id!, signing.state);
  const pending = signing ? [{ publicationId: id!, rows: signing.rows ?? [], records: signing.records ?? [] }] : [];
  const packed = await valueOf({ publisher: context.record, authorityChain: context.chain }, [...logs.values()], identity.row.closed, budgetFor(deps.pointerBudget, credentialId), { store: deps.store, log, pending }, id === null ? null : { publicationId: id, keyId: snapshot.keyId });
  if (packed.stream === null) return { write: null, copy: packed.copy, own };
  const name = await valueNameOf(snapshot.keyCheck, snapshot.digest, packed.stream);
  return { write: { session: snapshot.id, previous: encodeBase64Url(snapshot.digest), stream: encodeBase64Url(packed.stream), name: encodeBase64Url(name) }, copy: packed.copy, own };
}

/**
 * What a commit checks and records for the write its ceremony carried (32.18 N1, MP2-228). The host's
 * session must still be the one the write was prepared under, else STALE_PREPARATION `session-changed`.
 * A write the passkey took moves this browser's memory of that passkey's value to the name written.
 */
export function committedWrite(deps: Pick<Host, 'session'>, projectId: string, ceremony: { write: PreparedWrite | null; credentialId: string }, written: boolean | null, row: IdentityRow): IdentityRow['values'] {
  const { write } = ceremony;
  if (write === null) return row.values;
  if (deps.session?.session(projectId)?.id !== write.session) return stale('session-changed');
  if (written !== true) return row.values;
  return { ...row.values, [ceremony.credentialId]: remember(row.values?.[ceremony.credentialId] ?? null, write.name, true) };
}
