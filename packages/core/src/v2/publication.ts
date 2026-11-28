/**
 * Publications on version 2 with one identity passkey (DESIGN.md section 27): publication.list,
 * create, update, delete, prepareClose, prepareSign, value.prepareSave, ceremony.commit,
 * edition.prepareDelete, edition.delete and identity.read. Settings are local and revision-guarded; they take effect only through a head an
 * identity key signs (MP2-081). Every ceremony writes the whole value to the passkey it asks.
 */
import { headHash, peaks, recordHash2, type ExpirySeconds, type Head } from '@manifest/protocol/v2';
import { compareDigests, encodeBase64Url, type Branding } from '@manifest/protocol';
import { loadProject, projectOf } from '../author-state';
import { unwrap } from '../boundary';
import type { Host } from '../deps';
import { ApiFailure, fail } from '../envelope';
import type { Continuation, CopyState, ProjectLogPort, Proven, PublicationLogState, Unread } from '../ports/log';
import type { HashedRecord, LocalPublication, ProjectStorePort, ProtocolRecord } from '../ports/store';
import type { Publisher } from '../publish';
import { createPublication, page } from '../workspace';
import type { PublicationCreateParams } from '../ops/publication';
import type { CloseCeremony, CommitParams, HeadCeremony, SaveCeremony, SignedCeremony } from './ceremony';
import { isDeleted, pruneExpired } from './expiry';
import { activeProof, advance, closedIds, lastAuthority, provenHead, publisherOf, readIdentity, replacingClose, signedHead, signedHere, standingOfState, staler, waitingClose, wroteUncommitted, type Identity, type PublisherContext } from './identity';
import { answering, closeCeremony, copyOf, headCeremony, heldCeremony, hold, release, saveCeremony, stale, verifyClose, verifyHead, type Held } from './sign';
import { followRecord, heldSubtrees, joinHeld, listed, logOf, nextPublicationRecord, rootOfEdge, settingsMatch, signedState } from './state';
import { committedWrite, deletionWaits, digestOf, namedRows, nextDeleted, sessionFor, writeFor } from './value';
import { coversOf } from './covers';
import { deletedTitles, gateUnsigned, unsignedOf, type Unsigned, type UnsignedInput } from './unsigned';
import { nextRevision } from './revision';

/** A prepare that signs a held head: its ceremony (null when nothing waits), or what it would sign unsigned (29.3 item 4). */
export type SignPrepared<C> = { ceremony: C | null } | ({ ceremony: null } & UnsignedInput);

/** What the screen shows of a publication. `publication` is null only for a log whose local settings are missing (a damaged restore). */
export type PublicationSummary2 = {
  publicationId: string;
  title: string;
  publication: LocalPublication | null;
  /** Null `log`: nothing published yet. */
  log: {
    headHash: string;
    revision: number;
    size: number;
    /**
     * Whether this browser holds the head's proof by a key active in the key history (27.4,
     * MP2-192). False: its entries are listed, link.export refuses `head-unsigned`, and
     * publication.prepareSign makes the one ceremony that signs it, prepared before a share button is
     * enabled. It is not a reason for "Save".
     */
    signed: boolean;
    /**
     * The size of the proven head (29.3): entries with a sequence up to it are covered by a counting
     * signature here, and later ones are not. Null when no proven head counts: nothing of the
     * publication is covered, and Studio marks it "Not signed".
     */
    provenSize: number | null;
    /** What the head is here (DESIGN 32.4): `proven` while its proof counts, `vouched` while a vouched value's word for it counts, else `unsigned`. */
    standing: 'proven' | 'vouched' | 'unsigned';
    /** How many entries signed state here covers: the head's size when it is proven or vouched, else the proven head's, else null. What a screen's marks read. */
    coveredSize: number | null;
    /** True when the head is not signed here or the local settings differ from what it names: publication.prepareSign has work to do. */
    needsSignature: boolean;
    /** True when the local settings differ from what the head names: a rename, or settings a merge kept here (27.16). Home's "Sign". */
    settingsWait: boolean;
    origin: PublicationLogState['origin']['kind'];
    /** Editions whose records this browser holds: sequences heldFrom + 1 .. size. */
    heldFrom: number;
    /** Edition `size`: what link.export takes for "copy link". Null at size 0. */
    newestEditionId: string | null;
    /** Sequences of entries this browser dropped after they expired (MP2-156), ascending. Never listed, counted or shared here. */
    expired: number[];
    /** Sequences of entries the author deleted (edition.delete), ascending. */
    deleted: number[];
    /**
     * What a signature made here now would cover that no proven head here covers (29.3 item 4), with
     * this browser's settings as they are: what a screen marks "Not signed here" before any prepare.
     * Null: nothing. Reading it prepares nothing and holds no ceremony.
     */
    unsigned: Unsigned | null;
  } | null;
};

/**
 * Whether the next head of `state` would sign something made here that its head does not name: local
 * settings that differ from its record (a rename), or a deletion signed here that a head taken since
 * does not name (29.6, MP2-216). Home's "Sign".
 */
async function settingsWait(log: ProjectLogPort, local: LocalPublication | null, state: PublicationLogState): Promise<boolean> {
  if (local !== null && !settingsMatch(local, state.continuation.publication)) return true;
  return deletionWaits(log, state);
}

async function summary(store: Host['store'], log: ProjectLogPort, local: LocalPublication | null, state: PublicationLogState | null, context: Pick<PublisherContext, 'chain'>): Promise<PublicationSummary2> {
  const publicationId = local?.publicationId ?? state!.continuation.head.publicationId;
  const base = { publicationId, title: local?.title ?? state!.continuation.publication.title, publication: local };
  if (!state) return { ...base, log: null };
  const { continuation, origin, held } = state;
  const signed = activeProof(state, context.chain) !== null;
  const proven = provenHead(state, context.chain);
  const standing = standingOfState(state, context.chain);
  const waiting = await settingsWait(log, local, state);
  const rows = unwrap(await log.readRows(publicationId, 1, continuation.head.size));
  return {
    ...base,
    log: {
      headHash: await headHash(continuation.head),
      revision: continuation.head.revision,
      size: continuation.head.size,
      signed,
      provenSize: proven?.head.size ?? null,
      standing,
      coveredSize: signedHead(state, context.chain)?.head.size ?? null,
      // A vouched head is signed state: nothing waits for a signature until a link is made of it (MP2-192).
      needsSignature: standing === 'unsigned' || waiting,
      settingsWait: waiting,
      origin: origin.kind,
      heldFrom: held.from,
      newestEditionId: continuation.newest,
      expired: rows.filter((row) => row.content === 'pruned').map((row) => row.sequence),
      deleted: rows.filter(isDeleted).map((row) => row.sequence),
      unsigned: (await unsignedOf(store, log, state, context.chain, local))?.unsigned ?? null,
    },
  };
}

async function reload(deps: Pick<Host, 'store'>, project: ProjectStorePort, publicationId: string): Promise<PublicationSummary2> {
  const log = logOf(project);
  const local = unwrap(await project.loadPublication(publicationId));
  const state = unwrap(await log.loadLog(publicationId));
  if (!local && !state) return fail('INTERNAL_ERROR', 'the publication is missing', { diagnosticCode: 'publication-missing' });
  return summary(deps.store, log, local, state, await publisherOf(deps, project));
}

const noPublication = () => fail('INVALID_ARGUMENT', 'no such publication', { fieldPath: '/params/publicationId', diagnosticCode: 'publication-not-found' });

export async function listPublications2(deps: Pick<Host, 'store' | 'now'>, params: { projectId: string; cursor: string | null; limit: number }) {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  // The device's own clock decides what has outlived its entry; listing never costs a signature (MP2-156).
  await pruneExpired(log, deps.now);
  const { metadata, publisher } = await loadProject(project);
  const identity = await readIdentity(log);
  const locals = new Map(unwrap(await project.listPublications()).map((p) => [p.publicationId, p] as const));
  const closed = closedIds(identity.row);
  const ids = [...new Set([...locals.keys(), ...identity.logs.keys()])].filter((id) => !closed.has(id));
  const scope = { list: 'publication', projectId: params.projectId, filter: null, revision: metadata.revision };
  const { items, nextCursor } = page(ids.map((id) => ({ id })), scope, params.cursor, params.limit);
  const context = publisher ? await publisherOf(deps, project) : { chain: [] };
  return {
    items: await Promise.all(items.map(({ id }) => summary(deps.store, log, locals.get(id) ?? null, identity.logs.get(id) ?? null, context))),
    projectRevision: metadata.revision,
    nextCursor,
  };
}

/** publication.create: local. Its first publish signs its first head and writes the value; nothing comes before it. */
export async function createPublication2(deps: Pick<Host, 'store' | 'random'>, params: PublicationCreateParams & { expiry?: ExpirySeconds | null }) {
  return createPublication(deps, params);
}

export type PublicationUpdate2Params = {
  projectId: string;
  publicationId: string;
  expectedRevision: number;
  title: string;
  description: string;
  branding: Branding;
  /** Absent keeps the stored default; null is forever; a length sets it. Sent whole, a settings screen never loses one it does not show. */
  expiry?: ExpirySeconds | null | undefined;
};

/** A revision-guarded local settings change; signed into the next head (publication.prepareSign, value.prepareSave or the next publish), never on its own. */
export async function updatePublication2(deps: Pick<Host, 'store'>, params: PublicationUpdate2Params): Promise<{ publication: PublicationSummary2; projectRevision: number }> {
  const project = projectOf(deps.store, params.projectId);
  const stored = unwrap(await project.loadPublication(params.publicationId)) ?? noPublication();
  const { title, description, branding } = params;
  const expiry = params.expiry === undefined ? stored.expiry : (params.expiry ?? undefined);
  const { projectRevision } = unwrap(
    await project.savePublication(
      { publicationId: stored.publicationId, seed: stored.seed, title, description, branding, rssEnabled: stored.rssEnabled ?? false, ...(expiry === undefined ? {} : { expiry }) },
      params.expectedRevision,
    ),
  );
  return { publication: await reload(deps, project, stored.publicationId), projectRevision };
}

/**
 * The next state of a held publication whose head waits for a signature: the same size and root at
 * revision + 1, naming the next record when the local settings differ from it (MP2-081), else the
 * current record. The revision always moves, so the head signed is one no other browser signed.
 */
async function nextSettingsState(deps: Pick<Host, 'now'>, log: ProjectLogPort, state: PublicationLogState, local: LocalPublication | null, publisherId: string, chain: PublisherContext['chain'], deleting: readonly string[] = []) {
  const { continuation } = state;
  const publication = local ? await nextPublicationRecord(local, publisherId, continuation.publication) : continuation.publication;
  const { deleted: _, ...rest } = continuation.head;
  // MP2-201: the head names every deletion signed before it, and `deleting`, the entry this signature deletes (MP2-216).
  const deletions = await nextDeleted(log, state, chain, deleting);
  const head: Head = { ...rest, publicationHash: await recordHash2(publication), revision: nextRevision(continuation.head.revision, 'head'), createdAt: deps.now(), ...(await digestOf(deletions)) };
  const { deleted: _named, ...kept } = continuation;
  const next: PublicationLogState = { ...state, continuation: { ...kept, head, authorization: null, publication, ...listed(deletions) } };
  const records: HashedRecord[] = publication === continuation.publication ? [] : [{ hash: await recordHash2(publication), record: publication as unknown as ProtocolRecord }];
  return { state: next, records };
}

/** The entry a delete ceremony deletes: its row. */
type Deletes = { sequence: number; editionHash: string };

/**
 * A sign ceremony for `state` when something waits (no active proof, or settings that differ), by
 * `credentialId`'s key, writing to that passkey. When the head it would sign covers unsigned input
 * that `acceptUnsigned` does not accept, what it covers instead, and nothing is held. With `deletes`
 * the head also names that entry as deleted, and there is always something to sign (MP2-216).
 */
async function signCeremony(deps: Pick<Host, 'store' | 'now' | 'random' | 'pointerBudget' | 'session'>, transactions: Publisher, projectId: string, log: ProjectLogPort, context: PublisherContext, identity: Identity, state: PublicationLogState, local: LocalPublication | null, credentialId: string, acceptUnsigned: string | undefined, deletes?: Deletes): Promise<HeadCeremony | UnsignedInput | null> {
  const matches = local === null || settingsMatch(local, state.continuation.publication);
  if (deletes === undefined && matches && !(await deletionWaits(log, state)) && activeProof(state, context.chain) !== null) return null;
  const gate = await gateUnsigned(deps.store, log, state, context.chain, local, acceptUnsigned);
  if (gate.waiting) return gate.waiting;
  const key = context.chain.at(-1)!.body.activeKeys.find((k) => k.credentialId === credentialId)!;
  const next = await nextSettingsState(deps, log, state, matches ? null : local, context.publisher.publisherId, context.chain, deletes ? [deletes.editionHash] : []);
  const value = await writeFor(deps, log, context, identity, credentialId, { state: next.state, records: next.records });
  const { head } = next.state.continuation;
  // What this signature covers, from the records the head was just built on (29.3 item 9).
  const covers = coversOf(next.state.continuation.publication, state.continuation.publication, head.size, gate.accepted, await deletedTitles(deps.store, gate.accepted));
  return hold(transactions, {
    kind: 'sign',
    ceremony: { ...(await headCeremony(deps, 'sign', key, context.chain, head, value.write, covers)), ...(deletes ? { deletes: deletes.editionHash } : {}) },
    projectId,
    serial: identity.row.serial,
    authorityHash: context.publisher.selectedAuthorityHash,
    copy: value.copy,
    own: value.own,
    head,
    expectedHead: await headHash(state.continuation.head),
    settingsRevision: local?.settingsRevision ?? null,
    next,
    ...(deletes ? { deletes } : {}),
  });
}

/**
 * publication.prepareSign: the identity key this browser signs with signs the same tree at
 * revision + 1 (MP2-192: a head without its proof here, signed on its first share) or a head over the
 * current local settings (a rename, an expiry default), and writes the value. `{ ceremony: null }`
 * when nothing waits.
 */
export async function prepareSign(deps: Pick<Host, 'store' | 'now' | 'random' | 'pointerBudget' | 'session'>, transactions: Publisher, params: { projectId: string; publicationId: string; acceptUnsigned?: string | undefined }): Promise<SignPrepared<HeadCeremony>> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  await pruneExpired(log, deps.now);
  const context = await publisherOf(deps, project);
  const identity = await readIdentity(log);
  sessionFor(deps, context, identity, context.key.credentialId);
  const state = identity.logs.get(params.publicationId);
  if (!state) return { ceremony: null };
  const local = unwrap(await project.loadPublication(params.publicationId));
  return prepared(await signCeremony(deps, transactions, params.projectId, log, context, identity, state, local, context.key.credentialId, params.acceptUnsigned));
}

const prepared = (signed: HeadCeremony | UnsignedInput | null): SignPrepared<HeadCeremony> => (signed !== null && 'accept' in signed ? { ceremony: null, ...signed } : { ceremony: signed });

const notActive = () => fail('INVALID_ARGUMENT', 'not one of the identity’s active passkeys', { fieldPath: '/params/credentialId', diagnosticCode: 'key-not-active' });

/**
 * value.prepareSave: one get() that writes the whole value to the identity passkey `credentialId`
 * (absent: the one this browser signs with). For that passkey, when a rename waits, the same prompt
 * signs that publication's head (a `sign` ceremony; the first by publicationId when several wait);
 * otherwise it is a `save`, which signs nothing. For another active passkey (one just added, 24.12
 * item 13) it is always a `save`, and the row's copy state is left as it is. `{ ceremony: null }`
 * when no write is offered: the host offered 0 (MP2-193 rule 6), not even the fixed part fits, the
 * copy of this browser's passkey is `ahead`, or the read of the other passkey left it `ahead`.
 */
export async function prepareSave(
  deps: Pick<Host, 'store' | 'now' | 'random' | 'pointerBudget' | 'session'>,
  transactions: Publisher,
  params: { projectId: string; credentialId?: string | undefined; acceptUnsigned?: string | undefined },
): Promise<SignPrepared<HeadCeremony | CloseCeremony | SaveCeremony>> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  await pruneExpired(log, deps.now);
  const context = await publisherOf(deps, project);
  const credentialId = params.credentialId ?? context.key.credentialId;
  if (!context.chain.at(-1)!.body.activeKeys.some((k) => k.credentialId === credentialId)) notActive();
  const identity = await readIdentity(log);
  sessionFor(deps, context, identity, credentialId);
  if (credentialId === context.key.credentialId) {
    // A close made here whose key is no longer active waits (29.4): this prompt signs it again, and its commit replaces the proof.
    const waiting = waitingClose(identity.row.closed, context.chain);
    if (waiting) {
      const value = await writeFor(deps, log, context, identity, credentialId);
      if (value.write === null) return { ceremony: null };
      const ceremony = await closeCeremony(deps, context.key, context.chain, waiting.publicationId, value.write);
      return { ceremony: hold(transactions, { kind: 'close', ceremony, projectId: params.projectId, serial: identity.row.serial, authorityHash: context.publisher.selectedAuthorityHash, copy: value.copy, own: value.own }) };
    }
    const locals = new Map(unwrap(await project.listPublications()).map((p) => [p.publicationId, p] as const));
    // A rename or a deletion made here waits for a signature (29.6): this prompt signs the first such publication.
    const waits: PublicationLogState[] = [];
    for (const s of identity.logs.values()) if (await settingsWait(log, locals.get(s.continuation.head.publicationId) ?? null, s)) waits.push(s);
    const renamed = waits.sort((a, b) => compareDigests(a.continuation.head.publicationId, b.continuation.head.publicationId))[0];
    if (renamed) {
      const signed = prepared(await signCeremony(deps, transactions, params.projectId, log, context, identity, renamed, locals.get(renamed.continuation.head.publicationId) ?? null, credentialId, params.acceptUnsigned));
      // The rename's head would also sign unsigned input: shown first, as for publication.prepareSign (29.3 item 4).
      if ('accept' in signed) return signed;
      const { ceremony } = signed;
      if (ceremony?.write !== null) return { ceremony };
      // No write: nothing to save either. The rename's "Sign" prepares its own ceremony again (this one took its slot).
      release(transactions, ceremony.ceremonyId);
    }
  }
  const value = await writeFor(deps, log, context, identity, credentialId);
  if (value.write === null) return { ceremony: null };
  const ceremony = saveCeremony(deps, credentialId, value.write);
  return { ceremony: hold(transactions, { kind: 'save', ceremony, projectId: params.projectId, serial: identity.row.serial, authorityHash: context.publisher.selectedAuthorityHash, copy: value.copy, own: value.own }) };
}

export type CeremonyCommitData = { kind: 'sign' | 'close' | 'save'; publicationId: string | null; projectRevision: number; passkey: CopyState; publication: PublicationSummary2 | null };

/**
 * ceremony.commit for a sign, close or save ceremony (a publish commits through edition.publish):
 * re-checks that nothing the ceremony was built on moved, checks that a sign's or close's proof
 * answers it, verifies it with the protocol, and commits the head or the close with the copy state
 * `written` leaves. A close deletes the publication here and always leaves the copy stale or worse:
 * the value its own get() wrote cannot hold its proof.
 */
export function commitCeremony(deps: Pick<Host, 'store' | 'profile' | 'session'>, transactions: Publisher, params: CommitParams): Promise<CeremonyCommitData> {
  return transactions.exclusive(params.projectId, async () => {
    const project = projectOf(deps.store, params.projectId);
    const log = logOf(project);
    // S3: every refusal after a get() that wrote marks the copy stale; a ceremony this browser no longer holds is taken as
    // one to its own passkey.
    let own = true;
    /** The ceremony this commit found: only that one is released when the commit fails. */
    let found: string | null = null;
    try {
      const held = heldCeremony(transactions, params.projectId, params.ceremonyId, ['sign', 'close', 'save']);
      own = held.own;
      found = held.ceremony.ceremonyId;
      const context = await publisherOf(deps, project);
      const identity = await readIdentity(log);
      const refuse = (reason: string) => {
        release(transactions, held.ceremony.ceremonyId);
        return stale(reason);
      };
      if (identity.row.serial !== held.serial) refuse('identity-moved');
      if (context.publisher.selectedAuthorityHash !== held.authorityHash) refuse('authority-changed');
      const passkey = copyOf(held, params.written, identity.row.passkey);
      const values = committedWrite(deps, params.projectId, held.ceremony, params.written, identity.row);
      const publicationId = held.ceremony.publicationId;
      let committed: number;
      if (held.kind === 'sign') {
        const state = identity.logs.get(held.ceremony.publicationId!);
        if (!state || (await headHash(state.continuation.head)) !== held.expectedHead) refuse('head-changed');
        if ((unwrap(await project.loadPublication(publicationId!))?.settingsRevision ?? null) !== held.settingsRevision) refuse('settings-changed');
        const proof = answering(held.ceremony as HeadCeremony, params.proof);
        await verifyHead(held.head, proof, context.chain, await lastAuthority(context.record, context.chain, deps.profile), deps.profile);
        const next = held.next.state;
        const signed = signedState(next, proof);
        // One transaction (fix review 3, R3-5): the signed head, and for a delete ceremony the entry it names: its row becomes
        // `deleted`, its content goes, and it joins the deletions signed here (MP2-216). `deletesHere` is passed nowhere else.
        // The deletions accepted from another device that this head names go in the same transaction (29.6).
        const accepted = await namedRows(log, state ?? null, context.chain);
        committed = unwrap(
          await log.commitLog({
            publications: [{ publicationId: publicationId!, expectedHead: held.expectedHead, state: signed, rows: [], records: held.next.records, ...(held.deletes ? { deletesHere: [held.deletes] } : {}), ...(accepted.length > 0 ? { deletesSigned: accepted } : {}) }],
            identity: advance(identity, { ...identity.row, passkey, values }),
          }),
        ).projectRevision;
      } else if (held.kind === 'close') {
        // A close of a publication held here, or a waiting close made here signed again (29.4).
        const resign = waitingClose(identity.row.closed, context.chain)?.publicationId === publicationId;
        if (!identity.logs.has(publicationId!) && !resign) refuse('head-changed');
        const proof = answering(held.ceremony as SignedCeremony, params.proof);
        // lastAuthority verifies the key history the keys are read from.
        await lastAuthority(context.record, context.chain, deps.profile);
        await verifyClose(publicationId!, proof, context.chain, context.chain.at(-1)!.body.activeKeys, deps.profile);
        const row = { closed: replacingClose(identity.row.closed, { publicationId: publicationId!, proof, origin: 'made' }), passkey: staler(passkey), unread: identity.row.unread, values };
        committed = unwrap(await log.commitLog({ publications: [], identity: advance(identity, row), remove: identity.logs.has(publicationId!) ? [publicationId!] : undefined })).projectRevision;
        release(transactions, held.ceremony.ceremonyId);
        return { kind: 'close', publicationId, projectRevision: committed, passkey: row.passkey, publication: null };
      } else if (held.kind === 'save') {
        committed = passkey === identity.row.passkey && values === identity.row.values ? (await loadProject(project)).metadata.revision : unwrap(await log.commitLog({ publications: [], identity: advance(identity, { ...identity.row, passkey, values }) })).projectRevision;
      } else return refuse('ceremony-not-found');
      release(transactions, held.ceremony.ceremonyId);
      return { kind: held.kind, publicationId, projectRevision: committed, passkey, publication: publicationId === null ? null : await reload(deps, project, publicationId) };
    } catch (error) {
      await wroteUncommitted(log, params.written, own);
      // A commit that failed for anything but its proof is over (fix review 3, R3-5): the copy state above moved the identity
      // on, so this ceremony could never commit, and it is not kept. A proof that does not answer leaves it for the one that does.
      if (found !== null && !(error instanceof ApiFailure && error.error.code === 'INVALID_PROOF')) release(transactions, found);
      throw error;
    }
  });
}

/**
 * `state` cut back to its first `size` leaves (29.3 item 6): the proven head when that is its size,
 * else a head over those leaves with no proof, built from this browser's own subtrees. What this
 * browser holds of the kept leaves stays. Null when its subtrees cannot give that tree.
 */
async function cutBack(log: ProjectLogPort, state: PublicationLogState, proven: Proven | null, size: number): Promise<PublicationLogState | null> {
  const { continuation, held } = state;
  const rows = unwrap(await log.readRows(continuation.head.publicationId, held.from + 1, continuation.head.size));
  const subtrees = await heldSubtrees(continuation, held.pieces, rows);
  const edge = await Promise.all(peaks(size).map((range) => subtrees.subtree(range)));
  const newest = rows.find((r) => r.sequence === size)?.editionHash ?? (held.from === size ? held.previous : null);
  if (edge.some((h) => h === null) || newest === null) return null;
  const root = encodeBase64Url(await rootOfEdge(edge as Uint8Array[]));
  const kept: Continuation =
    proven !== null && proven.head.size === size
      ? { v: 3, head: proven.head, authorization: proven.proof, publication: proven.publication, edge: edge.map((h) => encodeBase64Url(h!)), newest, ...listed(proven.deleted) }
      : { ...continuation, head: { ...continuation.head, size, root }, authorization: null, edge: edge.map((h) => encodeBase64Url(h!)), newest };
  const joined = await joinHeld(kept, [{ held, rows, shared: size }]);
  return { ...state, continuation: kept, held: joined.held };
}

/** The entry `editionId` of a publication with something published: its log, its row, and whether a signature here covers it. */
async function entryOf(deps: Pick<Host, 'store'>, project: ProjectStorePort, log: ProjectLogPort, identity: Identity, params: { publicationId: string; editionId: string }) {
  const state = identity.logs.get(params.publicationId) ?? fail('INVALID_ARGUMENT', 'this publication has nothing published', { fieldPath: '/params/publicationId', diagnosticCode: 'nothing-published' });
  const row = unwrap(await log.readRows(params.publicationId, 1, state.continuation.head.size)).find((r) => r.editionHash === params.editionId);
  if (!row) return fail('INVALID_ARGUMENT', 'this browser does not hold that edition of this publication', { fieldPath: '/params/editionId', diagnosticCode: 'edition-not-held' });
  const context = await publisherOf(deps, project);
  const proven = provenHead(state, context.chain);
  // Covered: the head is signed state here (proven or vouched, 32.4), or the entry is inside the proven head. Else it is unsigned input (29.3 item 6).
  const covered = signedHere(state, context.chain) || row.sequence <= (proven?.head.size ?? 0);
  return { state, row, context, proven, covered };
}

/**
 * edition.prepareDelete (MP2-216): the ceremony that deletes a published entry. The identity key
 * this browser signs with signs the publication's next head, which names the entry as deleted, and
 * the same get() writes the value with the entry as a stub that has no body. It passes the gates of
 * publication.prepareSign: unsigned input the head would also cover is answered in place of a
 * ceremony until `acceptUnsigned` accepts it, and a copy that is `ahead` or cannot hold the value
 * signs without a write. ceremony.commit stores the signed head and drops the entry here in one
 * transaction; until it does, nothing is deleted. `{ ceremony: null }` for an entry no signature here covers:
 * edition.delete drops it with no prompt (29.3 item 6). An entry already deleted is `edition-deleted`.
 */
export async function prepareDelete(deps: Pick<Host, 'store' | 'now' | 'random' | 'pointerBudget' | 'session'>, transactions: Publisher, params: { projectId: string; publicationId: string; editionId: string; acceptUnsigned?: string | undefined }): Promise<SignPrepared<HeadCeremony>> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  await pruneExpired(log, deps.now);
  const identity = await readIdentity(log);
  const { state, row, context, covered } = await entryOf(deps, project, log, identity, params);
  if (row.content === 'deleted') return fail('INVALID_ARGUMENT', 'This issue was deleted.', { fieldPath: '/params/editionId', diagnosticCode: 'edition-deleted' });
  if (!covered) return { ceremony: null };
  sessionFor(deps, context, identity, context.key.credentialId);
  const local = unwrap(await project.loadPublication(params.publicationId));
  return prepared(await signCeremony(deps, transactions, params.projectId, log, context, identity, state, local, context.key.credentialId, params.acceptUnsigned, { sequence: row.sequence, editionHash: row.editionHash }));
}

/**
 * edition.delete: no prompt, and only for an entry no signature here covers. That entry is unsigned
 * input (29.3 item 6): it is dropped with every entry after it, the head falls back toward the
 * proven one, the copy becomes stale and nothing is signed or written by the call. Dropping the first
 * entry of a publication with no proven head removes the publication, as publication.delete does. An
 * entry a signature here covers is refused with `delete-needs-signature`: edition.prepareDelete and
 * ceremony.commit delete it (MP2-216), so no deletion made here ever waits unsigned.
 */
export async function deleteEdition(deps: Pick<Host, 'store'>, params: { projectId: string; publicationId: string; editionId: string }): Promise<{ projectRevision: number }> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  const identity = await readIdentity(log);
  const { state, row, proven, covered } = await entryOf(deps, project, log, identity, params);
  if (covered) return fail('INVALID_ARGUMENT', 'a published issue is deleted with a signature: edition.prepareDelete', { fieldPath: '/params/editionId', diagnosticCode: 'delete-needs-signature' });
  const passkey = staler(identity.row.passkey);
  if (row.sequence === 1) return { projectRevision: unwrap(await log.commitLog({ publications: [], identity: advance(identity, { ...identity.row, passkey }), remove: [params.publicationId] })).projectRevision };
  const kept = (await cutBack(log, state, proven, row.sequence - 1)) ?? fail('INVALID_ARGUMENT', 'this browser does not hold enough of this publication to drop that issue', { fieldPath: '/params/editionId', diagnosticCode: 'edition-not-held' });
  // Settings followed from the dropped head go back to the proven record with it (29.3 item 7); a change made here stays.
  const local = unwrap(await project.loadPublication(params.publicationId));
  const restores = local !== null && kept.continuation.publication !== state.continuation.publication && settingsMatch(local, state.continuation.publication);
  const settings = restores ? { settings: followRecord(local, kept.continuation.publication), expectedSettingsRevision: local.settingsRevision } : undefined;
  const commit = { publicationId: params.publicationId, expectedHead: await headHash(state.continuation.head), state: kept, rows: [], records: [], dropRowsAfter: row.sequence - 1, publication: settings };
  return { projectRevision: unwrap(await log.commitLog({ publications: [commit], identity: advance(identity, { ...identity.row, passkey }) })).projectRevision };
}

/**
 * publication.prepareClose (MP2-196): the ceremony that deletes a published publication. The
 * identity key this browser signs with signs a `publication-close` proof over its identity (MP2-212), and the same
 * get() writes the value as it stands, the publication still in it: the proof cannot be in its own
 * ceremony's value, so the close travels in this browser's next write. ceremony.commit removes the
 * publication, its log, rows, drafts and settings here and keeps the close for ever. `{ ceremony:
 * null }` for a publication never published, or one with no proven head here: publication.delete
 * removes it with no prompt.
 */
export async function prepareClose(deps: Pick<Host, 'store' | 'now' | 'random' | 'pointerBudget' | 'session'>, transactions: Publisher, params: { projectId: string; publicationId: string }): Promise<{ ceremony: CloseCeremony | null }> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  await pruneExpired(log, deps.now);
  const context = await publisherOf(deps, project);
  const identity = await readIdentity(log);
  if (!identity.logs.has(params.publicationId)) {
    if (!unwrap(await project.loadPublication(params.publicationId))) noPublication();
    return { ceremony: null };
  }
  // No signed head here, proven or vouched: the publication is unsigned input, and publication.delete removes it with no prompt (29.3 item 6).
  if (signedHead(identity.logs.get(params.publicationId)!, context.chain) === null) return { ceremony: null };
  sessionFor(deps, context, identity, context.key.credentialId);
  const value = await writeFor(deps, log, context, identity, context.key.credentialId);
  const ceremony = await closeCeremony(deps, context.key, context.chain, params.publicationId, value.write);
  return { ceremony: hold(transactions, { kind: 'close', ceremony, projectId: params.projectId, serial: identity.row.serial, authorityHash: context.publisher.selectedAuthorityHash, copy: value.copy, own: value.own }) };
}

/**
 * publication.delete: a publication never published leaves this browser with no prompt. It was in
 * no value, so nothing is closed and the copy stays as it was. A published one is refused with
 * `close-needs-signature`: publication.prepareClose and ceremony.commit delete it (MP2-196).
 */
export async function deletePublication(deps: Pick<Host, 'store'>, params: { projectId: string; publicationId: string }): Promise<{ projectRevision: number }> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  const identity = await readIdentity(log);
  const local = unwrap(await project.loadPublication(params.publicationId));
  const state = identity.logs.get(params.publicationId);
  if (state) {
    // One no proven head covers is unsigned input (29.3 item 6): removed with no prompt, nothing closed, the copy stale.
    const { chain } = await publisherOf(deps, project);
    if (signedHead(state, chain) !== null) return fail('INVALID_ARGUMENT', 'a published publication is deleted with a signature: publication.prepareClose', { fieldPath: '/params/publicationId', diagnosticCode: 'close-needs-signature' });
    return { projectRevision: unwrap(await log.commitLog({ publications: [], identity: advance(identity, { ...identity.row, passkey: staler(identity.row.passkey) }), remove: [params.publicationId] })).projectRevision };
  }
  if (!local) noPublication();
  return { projectRevision: unwrap(await log.commitLog({ publications: [], identity: advance(identity), remove: [params.publicationId] })).projectRevision };
}

/**
 * value.overwrite (MP2-202): the person chose to replace what the passkey holds. The one way out of
 * `ahead` besides a read taken whole: the copy becomes `stale`, so the next write replaces the value.
 * In any other state nothing changes.
 */
export async function overwriteValue(deps: Pick<Host, 'store'>, params: { projectId: string }): Promise<{ passkey: CopyState; projectRevision: number }> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  const identity = await readIdentity(log);
  if (identity.row.passkey !== 'ahead') return { passkey: identity.row.passkey, projectRevision: (await loadProject(project)).metadata.revision };
  // A browser that holds no publication has nothing to put in the value's place (MP2-231, design review 32 F9).
  if (identity.logs.size === 0 && identity.row.closed.length === 0) return fail('INVALID_ARGUMENT', 'this browser holds no publication to replace the passkey’s copy with', { diagnosticCode: 'nothing-held' });
  const { projectRevision } = unwrap(await log.commitLog({ publications: [], identity: advance(identity, { ...identity.row, passkey: 'stale' }) }));
  return { passkey: 'stale', projectRevision };
}

/** identity.read: the value's copy state and why it is ahead, the open publications held, and those whose head lacks its proof here (MP2-192). */
export async function readIdentityState(deps: Pick<Host, 'store'>, params: { projectId: string }): Promise<{ passkey: CopyState; unread: Unread | null; publications: number; unsigned: string[] }> {
  const project = projectOf(deps.store, params.projectId);
  const identity = await readIdentity(logOf(project));
  const { publisher } = await loadProject(project);
  const chain = publisher ? (await publisherOf(deps, project)).chain : [];
  const unsigned = [...identity.logs.values()].filter((s) => activeProof(s, chain) === null).map((s) => s.continuation.head.publicationId).sort();
  return { passkey: identity.row.passkey, unread: identity.row.unread, publications: identity.logs.size, unsigned };
}

export type { Held };
