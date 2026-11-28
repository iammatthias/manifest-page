/**
 * The identity row (DESIGN.md 27.5, 27.7, 27.16): the signed closes of the publications the author deleted and the
 * identity value's copy state, beside every publication log. Every write goes through `advance`,
 * which raises the serial a ceremony is built on. One identity passkey signs every head (MP2-190).
 */
import { canonicalize, compareDigests, verifyAuthorityChain, type AuthorityCertificate, type JsonValue, type PublisherRecord, type VerifiedAuthority } from '@manifest/protocol';
import { authorityChain, requirePublisher, requireRecord } from '../author-state';
import { unwrap } from '../boundary';
import { signingKey } from '../freeze';
import type { Host } from '../deps';
import type { Close, CopyState, IdentityRow, ProjectLogPort, Proven, PublicationLogState } from '../ports/log';
import { standingOf, type Standing } from './standing';
import type { ProjectStorePort } from '../ports/store';

/** One read of the identity state: the row (an empty one before the first write), its stored serial, and every log by publication. */
export type Identity = { row: IdentityRow; expected: number | null; logs: Map<string, PublicationLogState> };

export const EMPTY_IDENTITY: IdentityRow = { v: 3, serial: 0, closed: [], passkey: 'current', unread: null };

export async function readIdentity(log: ProjectLogPort): Promise<Identity> {
  const row = unwrap(await log.loadIdentity());
  const logs = new Map(unwrap(await log.listLogs()).map((state) => [state.continuation.head.publicationId, state] as const));
  return { row: row ?? EMPTY_IDENTITY, expected: row?.serial ?? null, logs };
}

/**
 * The commit part for the next row: compared with the serial read, written one past it. The one
 * place `unread` is kept to its rule: set exactly when the copy is `ahead` (a row made ahead without
 * a reason keeps the one it had).
 */
export const advance = (identity: Pick<Identity, 'row' | 'expected'>, row: Omit<IdentityRow, 'serial' | 'v'> = identity.row) => ({
  expected: identity.expected,
  row: { closed: row.closed, passkey: row.passkey, unread: row.passkey === 'ahead' ? (row.unread ?? identity.row.unread ?? 'unrelated') : null, ...(row.values === undefined ? {} : { values: row.values }), v: 3 as const, serial: identity.row.serial + 1 },
});

/** A copy that held what this browser held no longer does once this browser holds more. */
export const staler = (copy: CopyState): CopyState => (copy === 'current' ? 'stale' : copy);

/** `closed` with `close`, strictly ascending by publicationId. A publication already closed keeps the close it has. */
export const withClosed = (closed: readonly Close[], close: Close): Close[] =>
  closed.some((c) => c.publicationId === close.publicationId) ? [...closed] : [...closed, close].sort((a, b) => compareDigests(a.publicationId, b.publicationId));

/** `closed` with `close` in place of the close it holds for that publication: a waiting close made here, signed again (29.4). */
export const replacingClose = (closed: readonly Close[], close: Close): Close[] => withClosed(closed.filter((c) => c.publicationId !== close.publicationId), close);

/**
 * The closes that count under `chain` (29.4, MP2-200): every close made here, and each close taken
 * whose key is active in its last epoch. A taken close by a retired key is dropped, never signed again
 * here: this browser cannot know whether it was made before the retirement.
 */
export const countingCloses = (closed: readonly Close[], chain: readonly AuthorityCertificate[]): Close[] => closed.filter((c) => c.origin === 'made' || isActive(c.proof, chain));

/** The first close made here whose key is no longer active in `chain`: it waits for Save to sign it again (29.4). */
export const waitingClose = (closed: readonly Close[], chain: readonly AuthorityCertificate[]): Close | null => closed.find((c) => c.origin === 'made' && !isActive(c.proof, chain)) ?? null;

/** The ids of the publications closed here. */
export const closedIds = (row: Pick<IdentityRow, 'closed'>): Set<string> => new Set(row.closed.map((c) => c.publicationId));

/**
 * The head proof a log holds, while it counts: its key is active in the last epoch of `chain`, the
 * key history this browser makes links under (27.11). A proof by a key retired since counts as none,
 * so the head is signed again before a link of it is made. Every stored proof was verified when it
 * was taken; the key id is the hash of the key, so an active key id is the key that signed.
 */
export const activeProof = (state: PublicationLogState, chain: readonly AuthorityCertificate[]) => (isActive(state.continuation.authorization, chain) ? state.continuation.authorization : null);

/** The proven head of a log, while its proof counts under `chain` (29.3): else null. */
export const provenHead = (state: PublicationLogState, chain: readonly AuthorityCertificate[]) => (state.proven !== null && isActive(state.proven.proof, chain) ? state.proven : null);

const sameHead = (a: object, b: object) => canonicalize(a as JsonValue) === canonicalize(b as JsonValue);

/**
 * What the continuation's head is here, judged now (32.4): `proven` while its proof counts, `vouched`
 * while the word it was taken on is about exactly this head and every key behind it is active in the
 * last epoch of `chain`, else `unsigned`.
 */
export function standingOfState(state: PublicationLogState, chain: readonly AuthorityCertificate[]): Standing {
  const vouched = state.vouched !== null && sameHead(state.vouched.head, state.continuation.head) ? { keys: state.vouched.keys } : null;
  return standingOf({ proof: activeProof(state, chain), vouched }, { active: (chain.at(-1)?.body.activeKeys ?? []).map((k) => k.keyId) });
}

/** Whether the continuation's head is signed state here: proven or vouched (MP2-198 as 32.4 reads it). A vouched head is still no head proof: a link needs `activeProof`. */
export const signedHere = (state: PublicationLogState, chain: readonly AuthorityCertificate[]): boolean => standingOfState(state, chain) !== 'unsigned';

/** A head that is signed state, with its publication record and the deleted entries it names: no proof is needed to read these. */
export type SignedHead = Pick<Proven, 'head' | 'publication' | 'deleted'>;

/**
 * The latest head of a log that is signed state here: the continuation's when it is proven or
 * vouched, else the proven head while its proof counts, else null. What settings, deletions, the
 * revision bound and the fork order are read from. `provenHead` is for the proof itself.
 */
export function signedHead(state: PublicationLogState, chain: readonly AuthorityCertificate[]): SignedHead | null {
  if (!signedHere(state, chain)) return provenHead(state, chain);
  const { head, publication, deleted } = state.continuation;
  return { head, publication, ...(deleted === undefined ? {} : { deleted }) };
}

/** Whether `proof` is by a key active in the last epoch of `chain` (27.11). */
export const isActive = (proof: { keyId: string; credentialId: string } | null, chain: readonly AuthorityCertificate[]) =>
  proof !== null && (chain.at(-1)?.body.activeKeys ?? []).some((k) => k.keyId === proof.keyId && k.credentialId === proof.credentialId);

/** The last epoch of `chain`, verified from epoch 0 (which may carry no approval, DESIGN 24.12). */
export const lastAuthority = (publisher: PublisherRecord, chain: readonly AuthorityCertificate[], profile: Host['profile']): Promise<VerifiedAuthority> =>
  verifyAuthorityChain(publisher, chain, profile, '/authorityChain', '/publisher', { epochZeroApproval: 'optional' });

/** The publisher this project holds, its record, its selected key history and the identity key that signs. */
export async function publisherOf(deps: Pick<Host, 'store'>, project: ProjectStorePort) {
  const { publisher, metadata } = await requirePublisher(project);
  const chain = await authorityChain(deps.store, publisher.selectedAuthorityHash);
  return { metadata, publisher, record: await requireRecord(deps.store, publisher.publisherHash, 'publisher'), chain, key: signingKey(chain, publisher) };
}
export type PublisherContext = Awaited<ReturnType<typeof publisherOf>>;

/**
 * After a ceremony is refused, for any reason: its get() may still have written, so the passkey of
 * this browser then holds a value this browser did not commit, and its copy is stale (S3). The commit
 * moves the identity serial and the project revision, so ceremonies prepared before it are prepared again.
 */
export async function wroteUncommitted(log: ProjectLogPort, written: boolean | null, own: boolean): Promise<void> {
  if (written !== true || !own) return;
  const identity = await readIdentity(log);
  if (identity.row.passkey !== 'current') return;
  unwrap(await log.commitLog({ publications: [], identity: advance(identity, { ...identity.row, passkey: 'stale' }) }));
}
