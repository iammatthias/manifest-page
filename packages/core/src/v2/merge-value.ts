/**
 * value.merge: taking in the value an identity passkey held (DESIGN.md 27.7, MP2-194, 32.19). The one
 * reader is the protocol's `openValue`, under the key the host's read derived and never without it:
 * a value whose tag does not verify is refused whole, and nothing of it is stored, listed or signable.
 */
import { decodeBase64Url, encodeBase64Url, ProtocolError, recordHash, type AuthorityCertificate } from '@manifest/protocol';
import { closeCommitment, envelopeNames, epochZeroHash, headHash, openValue, recordHash2, valueDigest, valueHead, verifyCloseProof, type Value, type ValueRefusal } from '@manifest/protocol/v2';
import { loadProject, projectOf } from '../author-state';
import { unwrap } from '../boundary';
import type { Host } from '../deps';
import { fail } from '../envelope';
import type { CustodyStorePort } from '../ports/custody';
import type { Close, CopyState, IdentityRow, ProjectLogPort, Unread } from '../ports/log';
import { pruneExpired } from './expiry';
import { advance, closedIds, countingCloses, isActive, lastAuthority, publisherOf, readIdentity, withClosed, type Identity, type PublisherContext } from './identity';
import { lineageOf, remember, type Lineage } from './lineage';
import { mergeInto, remoteOfValue, type Ground, type MergedFork } from './merge';
import { logOf } from './state';

/** Why nothing was read. Each but `no-key` leaves the copy `ahead`. */
export type ValueRefusalReason = 'another-publisher' | 'unreadable' | 'newer-format' | 'older-format' | 'unvouched' | 'passkey-retired' | 'diverged' | 'shared-key' | 'no-key';

export type ValueMergeResult = {
  /** `nothing-new`: this browser already held everything the value holds. `merged`: something was taken. `refused`: nothing was read. */
  outcome: 'nothing-new' | 'merged' | 'refused';
  /**
   * Why nothing was read (29.9, 32.19): `newer-format` (a first byte of 9 to 31), `older-format` (6
   * or 7), `unreadable` (any other first byte, bytes too short, a body that does not parse under a
   * tag that verified, no bytes from a passkey that held a value, or `bytes: null`), `unvouched` (the
   * tag does not verify under the key of the passkey that was read, or the value carries another
   * key's check), `passkey-retired` (the passkey that was read is not active in the key history),
   * `another-publisher`, `diverged` (two key histories, both in `histories`), `shared-key` (a longer key
   * history names a key another account here holds, which the store refuses: DESIGN 33.9, S1), and
   * `no-key` (the host holds no key: nothing can be judged, and the copy state is left as it was).
   */
  reason: ValueRefusalReason | null;
  /** Publications this browser did not hold before. */
  added: number;
  /** Publications whose log here changed (added ones included). */
  changed: number;
  /** Publications the value closes with a proof that verifies, removed here. */
  closed: number;
  /** Entries dropped here because the value lists them as deleted. */
  deleted: number;
  forks: MergedFork[];
  /** Publications whose head here could not be related to the value's: "Needs its newest link". */
  needs: string[];
  /** Publications whose settings signed here are not in the head taken: kept here, and signed again by publication.prepareSign. */
  resign: string[];
  /**
   * How the value's key history stands to this browser's (29.5): `same`; `older` (this browser's is
   * longer); `taken` (a longer one that keeps the key this browser signs with active, now this
   * browser's); `retires-this-key` (a longer one whose last epoch does not name that key: not taken,
   * the copy is ahead); `diverged` (nothing of the value is read, the copy is ahead, both lists in `histories`).
   */
  keyHistory: KeyHistory;
  /** Both histories' last active keys when `keyHistory` is `diverged`, else null. */
  histories: { here: HistoryKey[]; passkey: HistoryKey[] } | null;
  /** What the chain of names says of this value against what this browser remembers of that passkey (MP2-228). */
  lineage: Lineage;
  /** The key id of the passkey the value was read from, when its tag verified. */
  vouchedBy: string | null;
  /** The copy state after this read. */
  passkey: CopyState;
  projectRevision: number;
};

export type KeyHistory = 'same' | 'older' | 'taken' | 'retires-this-key' | 'diverged';
/** A key active in a history's last epoch, with the first epoch that names it. */
export type HistoryKey = { keyId: string; credentialId: string; epoch: number };

/** The keys active in `chain`'s last epoch, each with the first epoch naming it. */
function lastKeys(chain: readonly AuthorityCertificate[]): HistoryKey[] {
  return (chain.at(-1)?.body.activeKeys ?? []).map((key) => ({
    keyId: key.keyId,
    credentialId: key.credentialId,
    epoch: chain.findIndex((c) => c.body.activeKeys.some((k) => k.keyId === key.keyId)),
  }));
}

/** The store's authority commit, when it has one (Studio's and the CLI's do; a store without custody cannot take a newer key history). */
type AuthorityStore = Pick<CustodyStorePort, 'commitAuthority'>;
const authorityStore = (store: unknown): AuthorityStore | null => (typeof (store as Partial<AuthorityStore>).commitAuthority === 'function' ? (store as AuthorityStore) : null);

/**
 * Takes the value's later epochs as this browser's key history, in one commit that extends the selected one, so a
 * refusal takes none of them. False when the store cannot; `shared-key` when it refuses a history that names a key
 * another account here holds, in any of its new epochs (DESIGN 33.9, S1).
 */
async function adoptHistory(deps: Pick<Host, 'store'>, projectId: string, context: PublisherContext, theirs: readonly AuthorityCertificate[]): Promise<boolean | 'shared-key'> {
  const store = authorityStore(deps.store);
  if (!store) return false;
  const { metadata, publisher } = await loadProject(projectOf(deps.store, projectId));
  const added = await Promise.all(theirs.slice(context.chain.length).map(async (certificate) => ({ hash: await recordHash(certificate.body), certificate })));
  const committed = await store.commitAuthority(projectId, {
    expectedRevision: metadata.revision,
    expectedAuthorityHash: publisher!.selectedAuthorityHash,
    authority: added.pop()!,
    between: added,
    credentials: publisher!.credentials,
    clearPending: false,
  });
  if (committed.kind === 'conflict' && committed.conflict.reason === 'shared-key') return 'shared-key';
  unwrap(committed);
  return true;
}

/**
 * Whether a value's close is signed by a key active in the last epoch of the key history this
 * browser holds (29.4, MP2-200): a close by a retired key is unsigned input and removes nothing. The
 * value is unsigned, so a close that fails says nothing about the rest of it.
 */
async function closeVerifies(close: Pick<Close, 'publicationId' | 'proof'>, chain: readonly AuthorityCertificate[], keys: Parameters<typeof verifyCloseProof>[2], profile: Host['profile']): Promise<boolean> {
  try {
    await verifyCloseProof(await closeCommitment(chain, close.publicationId), close.proof, keys, profile);
    return true;
  } catch (error) {
    if (error instanceof ProtocolError) return false;
    throw error;
  }
}

/**
 * Whether this browser holds something the value lacks (MP2-194): a publication, a newer or other
 * head, a deleted entry or a close, or a newer key history. Entries the newest-first fit left
 * out, expired entries and head proofs are not counted.
 */
async function holdsMore(log: ProjectLogPort, identity: Identity, value: Value, history: 'same' | 'older' | 'longer'): Promise<boolean> {
  const theirs = new Map(value.publications.map((p) => [p.publication.publication.publicationId, p] as const));
  for (const [id, state] of identity.logs) {
    const p = theirs.get(id);
    if (!p) return true;
    if ((await headHash(state.continuation.head)) !== (await headHash(await valueHead(p)))) return true;
    const listed = new Set(p.deleted);
    if (unwrap(await log.deletionsMade(id)).some((h) => !listed.has(h))) return true;
  }
  const closed = new Set(value.closed.map((c) => c.publicationId));
  if (identity.row.closed.some((c) => !closed.has(c.publicationId))) return true;
  return history === 'older';
}

/** How a refusal of the one reader is named to a caller (32.19 part 1). `first`: the value's first byte. */
function reasonOf(refusal: Exclude<ValueRefusal, 'key-history'>, first: number): Exclude<ValueRefusalReason, 'diverged' | 'no-key'> {
  switch (refusal) {
    case 'value-format':
      return first >= 9 && first <= 31 ? 'newer-format' : first === 6 || first === 7 ? 'older-format' : 'unreadable';
    case 'envelope-malformed':
    case 'body-malformed':
      return 'unreadable';
    case 'value-key':
    case 'value-mac':
      return 'unvouched';
    case 'passkey-retired':
    case 'another-publisher':
      return refusal;
  }
}

/**
 * value.merge with what the identity passkey held: a union by publicationId (MP2-194). The value is
 * opened by `openValue` under the key of the host's session and the key history this browser holds
 * (32.19): the tag, the publisher, the key history and the passkey that was read are judged before
 * anything is taken. A host with no session holds no key, and the answer is `no-key` for any bytes.
 *
 * A close in the value whose proof verifies removes that publication here and stays closed for ever;
 * one whose proof fails is dropped (MP2-196). Each publication merges by `mergeInto`: a head with a
 * proof that verifies is proven, one the value lists `vouchers` for is vouched (32.4), any other is
 * unsigned input. A longer key history is taken only now that the tag verified under it. Then the
 * copy state: `ahead` when anything could not be taken, else `stale` exactly when this browser holds
 * more (holdsMore), else `current`. A copy that was `unsupported` stays so until a write succeeds.
 *
 * Bytes this build cannot take are never written over unless the person chooses (MP2-202): every
 * refusal but `no-key` ends `refused` with the copy `ahead`. So does `bytes: null`, and no bytes from
 * a passkey the host says held a value before (`heldValue`). No bytes from any other passkey is an
 * empty one. Only a string that is not Base64url bytes at all is INVALID_ARGUMENT.
 *
 * It sets no basis: only the host's own passkey read does (MP2-227). It moves the memory of names for
 * the passkey of the host's session, which is advisory (MP2-228).
 */
export async function mergeValue(deps: Pick<Host, 'store' | 'profile' | 'now' | 'session'>, params: { projectId: string; bytes: string | null; heldValue?: boolean | undefined }): Promise<ValueMergeResult> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  // At every read of the value this device first drops what its own clock says is due (MP2-156).
  await pruneExpired(log, deps.now);
  const before = await readIdentity(log);
  const settle = async (identity: Identity, row: Pick<IdentityRow, 'closed' | 'passkey' | 'unread' | 'values'>) => {
    const same =
      row.passkey === identity.row.passkey &&
      row.unread === identity.row.unread &&
      row.values === identity.row.values &&
      row.closed.length === identity.row.closed.length &&
      row.closed.every((c, i) => c.publicationId === identity.row.closed[i]!.publicationId);
    // A read that changes nothing leaves the serial alone, so the ceremonies prepared before it stay good.
    if (!same) unwrap(await log.commitLog({ publications: [], identity: advance(identity, row) }));
  };
  const revision = async () => (await loadProject(project)).metadata.revision;
  const empty = { added: 0, changed: 0, closed: 0, deleted: 0, forks: [], needs: [], resign: [], keyHistory: 'same' as KeyHistory, histories: null, vouchedBy: null };
  // The copy state is about a passkey this browser may sign and save with (MP2-194): an active one, and the host makes the
  // one that answered the one it signs with. Bytes read from a passkey the key history does not name active (a retired
  // one, another publisher's) and refused say nothing about that copy, so they leave it as it was. Nothing of them is taken.
  let own = true;
  const refused = async (reason: Exclude<ValueRefusalReason, 'no-key'>, more: Partial<ValueMergeResult> = {}): Promise<ValueMergeResult> => {
    if (!own) return { outcome: 'refused', reason, ...empty, lineage: 'unknown', ...more, passkey: before.row.passkey, projectRevision: await revision() };
    await settle(before, { ...before.row, passkey: 'ahead', unread: reason });
    return { outcome: 'refused', reason, ...empty, lineage: 'unknown', ...more, passkey: 'ahead', projectRevision: await revision() };
  };
  if (params.bytes === null) return refused('unreadable');
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64Url(params.bytes);
  } catch {
    return fail('INVALID_ARGUMENT', 'the bytes are not Base64url', { fieldPath: '/params/bytes', diagnosticCode: 'not-base64url' });
  }
  const snapshot = deps.session?.session(params.projectId) ?? null;
  const memory = (snapshot && before.row.values?.[snapshot.credentialId]) || null;
  if (bytes.length === 0) {
    if (params.heldValue === true) return refused('unreadable');
    // An empty passkey holds nothing this browser could lose: the next write fills it.
    await settle(before, { ...before.row, passkey: before.row.passkey === 'unsupported' || before.row.passkey === 'ahead' ? before.row.passkey : before.logs.size === 0 && before.row.closed.length === 0 ? 'current' : 'stale' });
    return { outcome: 'nothing-new', reason: null, ...empty, lineage: memory === null ? 'first' : 'unknown', passkey: (await readIdentity(log)).row.passkey, projectRevision: await revision() };
  }
  // No key, no reader: nothing is judged, and nothing this browser knows of the copy changes.
  if (!deps.session || !snapshot) return { outcome: 'refused', reason: 'no-key', ...empty, lineage: 'unknown', passkey: before.row.passkey, projectRevision: await revision() };

  let context = await publisherOf(deps, project);
  own = (context.chain.at(-1)?.body.activeKeys ?? []).some((k) => k.credentialId === snapshot.credentialId);
  const opened = await openValue(bytes, {
    profile: deps.profile,
    held: { publisher: context.record, authorityChain: [...context.chain] },
    key: { keyCheck: snapshot.keyCheck, verify: (input, tag) => deps.session!.verify(params.projectId, input, tag) },
    readBy: (active) => (active.some((k) => k.keyId === snapshot.keyId) ? snapshot.keyId : null),
  });
  if (!opened.ok) {
    // Two key histories (29.5): both lists go to the person's choice, and nothing else of the value is read.
    if (opened.refusal === 'key-history') return refused('diverged', { keyHistory: 'diverged', histories: { here: lastKeys(context.chain), passkey: lastKeys(opened.histories!.theirs) } });
    return refused(reasonOf(opened.refusal, bytes[0]!));
  }
  const value: Value = opened.value;
  const name = encodeBase64Url(await valueDigest(bytes));
  const lineage = lineageOf({ name, previous: encodeBase64Url(opened.previous) }, memory);
  /** The memory of names after this read. A value is remembered as taken only when the read took it whole, so a value that left the copy `ahead` is judged again whenever it comes back. */
  const valuesAfter = (taken: boolean) => (memory?.last === name && (memory.taken || !taken) ? before.row.values : { ...before.row.values, [snapshot.credentialId]: remember(memory, name, taken) });
  // A value this browser took before and saw replaced was put back (MP2-228): nothing in it is newer than what is held, so
  // nothing is taken from it again. Its heads would otherwise be ordered against heads this browser made since, and a head
  // rebuilt after a lost fork could lose to the very value it was rebuilt over. The copy is stale: Save puts the newest back.
  if (lineage === 'rolled-back') {
    const passkey: CopyState = !own || before.row.passkey === 'unsupported' ? before.row.passkey : 'stale';
    await settle(before, { ...before.row, passkey, unread: passkey === 'ahead' ? before.row.unread : null, values: valuesAfter(true) });
    return { outcome: 'nothing-new', reason: null, ...empty, lineage, vouchedBy: opened.authorizedBy, passkey, projectRevision: await revision() };
  }

  // The key history first (29.5): a longer one that keeps this browser's signing key active is taken, now that the tag
  // verified under it. One that retires that key is never taken: the copy is ahead until the person chooses.
  let keyHistory: KeyHistory = opened.history === 'longer' ? 'diverged' : opened.history;
  if (opened.history === 'longer') {
    if (!isActive(context.key, value.authorityChain)) keyHistory = 'retires-this-key';
    else {
      const adopted = await adoptHistory(deps, params.projectId, context, value.authorityChain);
      // S1: nothing of the value is taken, and the copy is ahead until the other account is removed.
      if (adopted === 'shared-key') return refused('shared-key');
      if (adopted) {
        keyHistory = 'taken';
        context = await publisherOf(deps, project);
      }
    }
  }
  const blocked = keyHistory === 'diverged' || keyHistory === 'retires-this-key' ? keyHistory : null;
  const authority = await lastAuthority(context.record, context.chain, deps.profile);

  // Closes (29.4): a taken close whose key the history held now retires is dropped, and its publication can return from
  // this value. Each close in the value by a key active in the last epoch removes its publication here. `lastAuthority`
  // verified the history these keys come from.
  let identity = await readIdentity(log);
  const counting = countingCloses(identity.row.closed, context.chain);
  const closedHere = closedIds({ closed: counting });
  const keys = context.chain.at(-1)!.body.activeKeys;
  const newlyClosed: Close[] = [];
  for (const close of value.closed) if (!closedHere.has(close.publicationId) && (await closeVerifies(close, context.chain, keys, deps.profile))) newlyClosed.push({ ...close, origin: 'taken' });
  const locals = new Set(unwrap(await project.listPublications()).map((p) => p.publicationId));
  const remove = newlyClosed.map((c) => c.publicationId).filter((id) => identity.logs.has(id) || locals.has(id));
  if (newlyClosed.length > 0 || counting.length !== identity.row.closed.length) {
    const closed = newlyClosed.reduce(withClosed, counting);
    unwrap(await log.commitLog({ publications: [], identity: advance(identity, { ...identity.row, closed }), remove: remove.length > 0 ? remove : undefined }));
    identity = await readIdentity(log);
  }

  // This device's clock, read once and only when an entry has an expiresAt (MP2-156).
  let nowMs: number | null = null;
  const clock = () => (nowMs ??= Date.parse(deps.now()));
  const content = new Map(await Promise.all(value.content.map(async (record) => [await recordHash2(record), record] as const)));
  const result = { ...empty, forks: [] as MergedFork[], needs: [] as string[], resign: [] as string[], keyHistory, histories: null, closed: remove.length, lineage, vouchedBy: opened.authorizedBy };
  const ground: Ground = { context, identity };
  const epochZero = await epochZeroHash(context.chain);
  // `vouchers` index the value's own last epoch; the passkey it was read from is added by the reader (32.4).
  const vouch = { keys: (value.authorityChain.at(-1)?.body.activeKeys ?? []).map((k) => k.keyId), readFrom: opened.authorizedBy };
  for (const p of value.publications) {
    const id = p.publication.publication.publicationId;
    if (closedIds(ground.identity.row).has(id)) continue;
    const held = ground.identity.logs.has(id);
    try {
      const merged = await mergeInto(deps, project, log, ground, await remoteOfValue(p, content, epochZero, authority, deps, clock, vouch));
      if (merged.changed) result.changed++;
      if (merged.changed && !held) result.added++;
      result.deleted += merged.deleted;
      result.forks.push(...merged.forks);
      if (merged.needs) result.needs.push(id);
      if (merged.resign) result.resign.push(id);
    } catch {
      // One publication that fails to merge is one this browser could not take (29.7): the others still merge, and the copy is
      // `ahead`, so nothing writes over it. Its log and the row are read again, since the failure may have come after a commit.
      result.needs.push(id);
      const row = unwrap(await log.loadIdentity());
      const state = unwrap(await log.loadLog(id));
      if (state) ground.identity.logs.set(id, state);
      else ground.identity.logs.delete(id);
      ground.identity = { row: row ?? ground.identity.row, expected: row?.serial ?? ground.identity.expected, logs: ground.identity.logs };
    }
  }

  identity = ground.identity;
  const unread: Unread | null = blocked ?? (result.needs.length > 0 ? 'unrelated' : null);
  const passkey: CopyState = unread !== null ? 'ahead' : identity.row.passkey === 'unsupported' ? 'unsupported' : (await holdsMore(log, identity, value, opened.history)) ? 'stale' : 'current';
  const values = valuesAfter(unread === null);
  await settle(identity, { ...identity.row, passkey, unread, values: values === before.row.values ? identity.row.values : values });
  const moved = result.changed + result.closed + result.deleted > 0 || keyHistory === 'taken';
  return { outcome: moved ? 'merged' : 'nothing-new', reason: null, ...result, passkey, projectRevision: await revision() };
}
