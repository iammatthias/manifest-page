/**
 * Ceremony preparation and commit (DESIGN.md 24.12, 27). A signature in version 2 is never asked of
 * `Host.signer`: `prepare` fixes the challenge (a nonce from `Host.random`) and packs the value to
 * write in the same `get()`, and holds both in the service's memory; the caller performs the
 * assertion; `commit` finds the ceremony again, checks that the proof answers exactly it, and
 * verifies it with the protocol under the last epoch of the key history this browser holds.
 *
 *   prepare ─▶ Held { ceremony, serial, authority, what it signs } ─(caller's get())─▶ commit(proof, written)
 */
import { encodeBase64Url, ProtocolError, type AuthorityCertificate, type KeyDescriptor, type VerifiedAuthority } from '@manifest/protocol';
import { closeCommitment, closeSigningRequest, epochZeroHash, headSigningRequest, parseWebAuthnProof2, verifyCloseProof, verifyHeadProof, type Head, type WebAuthnProof2 } from '@manifest/protocol/v2';
import { randomBase64Url, type Host } from '../deps';
import { fail } from '../envelope';
import type { Publisher } from '../publish';
import type { CopyState, PublicationLogState } from '../ports/log';
import type { HashedRecord } from '../ports/store';
import type { Ceremony, CeremonyKind, CloseCeremony, HeadCeremony, SaveCeremony, SignedCeremony } from './ceremony';
import type { Covers } from './covers';
import type { PreparedWrite, ValueWrite } from './value';

/** What a commit needs besides the proof: the ceremony as handed out, and what it was built on. */
export type Held = {
  ceremony: Ceremony;
  projectId: string;
  /** The identity serial the ceremony was built on: committing on another is STALE_PREPARATION identity-moved. */
  serial: number;
  /** The selected authority the ceremony was built on: committing under another is STALE_PREPARATION authority-changed. */
  authorityHash: string;
  /** The copy the ceremony writes: whether a write was offered, and whether the host offered nothing or not even the fixed part fit. */
  copy: ValueWrite['copy'];
  /** Whether the passkey written is the one this browser signs with, whose copy state the row keeps. */
  own: boolean;
} & (
  | {
      kind: 'publish';
      head: Head;
      /** The head this one replaces, or null for a publication's first. */
      expectedHead: string | null;
      preparationId: string;
    }
  | {
      kind: 'sign';
      head: Head;
      expectedHead: string;
      /** The local settings revision the head was built from (null: none stored): committing after another is STALE_PREPARATION settings-changed (MP-ACT-004). */
      settingsRevision: number | null;
      /** The log state (unsigned) and the records it adds. */
      next: { state: PublicationLogState; records: HashedRecord[] };
      /** A delete ceremony (MP2-216): the row of the entry the head newly names as deleted, dropped here once the signed head is stored. */
      deletes?: { sequence: number; editionHash: string };
    }
  | { kind: 'close' }
  | { kind: 'save' }
);

/** Ceremonies per service, by ceremonyId. A new one of the same kind for the same publication (or the same passkey, for a save) replaces the older. */
const CEREMONIES = new WeakMap<Publisher, Map<string, Held>>();

const heldBy = (transactions: Publisher) => {
  let map = CEREMONIES.get(transactions);
  if (!map) CEREMONIES.set(transactions, (map = new Map()));
  return map;
};

/** A delete ceremony has its own slot, so preparing one does not take the place of the publication's waiting "Sign". */
const slotOf = (held: Held) => `${held.kind === 'sign' && held.deletes ? 'delete' : held.kind}:${held.ceremony.publicationId ?? held.ceremony.credentialId}`;

export function hold<C extends Ceremony>(transactions: Publisher, held: Held & { ceremony: C }): C {
  const map = heldBy(transactions);
  for (const [id, other] of map) if (other.projectId === held.projectId && slotOf(other) === slotOf(held)) map.delete(id);
  map.set(held.ceremony.ceremonyId, held);
  // A copy: what the caller does to the object it is handed never reaches the ceremony a commit checks against.
  return structuredClone(held.ceremony);
}

/** The held ceremony of `ceremonyId` in this project, or STALE_PREPARATION ceremony-not-found (a reload, or one replaced since). */
export function heldCeremony(transactions: Publisher, projectId: string, ceremonyId: string, kinds: readonly CeremonyKind[]): Held {
  const held = heldBy(transactions).get(ceremonyId);
  if (!held || held.projectId !== projectId || !kinds.includes(held.kind)) {
    return fail('STALE_PREPARATION', 'no such ceremony: prepare it again', { fieldPath: '/params/ceremonyId', diagnosticCode: 'ceremony-not-found' });
  }
  // A head ceremony names what its signature newly covers, for the caller to show (DESIGN 29.3 item 9): one without is never signed.
  if ((held.kind === 'publish' || held.kind === 'sign') && !(held.ceremony as HeadCeremony).covers) {
    return fail('STALE_PREPARATION', 'the ceremony does not say what it covers: prepare it again', { fieldPath: '/params/ceremonyId', diagnosticCode: 'ceremony-without-covers' });
  }
  return held;
}

export const release = (transactions: Publisher, ceremonyId: string) => heldBy(transactions).delete(ceremonyId);

/** A head ceremony: the identity key `key` signs `head` with epoch 0 of `chain` (DESIGN 29.10) and writes `value`. */
export async function headCeremony(deps: Pick<Host, 'random'>, kind: 'publish' | 'sign', key: KeyDescriptor, chain: readonly AuthorityCertificate[], head: Head, write: PreparedWrite | null, covers: Covers): Promise<HeadCeremony> {
  const { challenge, ...input } = await headSigningRequest(head, await epochZeroHash(chain), key.keyId, randomBase64Url(deps, 32));
  return { ceremonyId: randomBase64Url(deps, 16), kind, publicationId: head.publicationId, credentialId: key.credentialId, challenge: encodeBase64Url(challenge), input, write, covers };
}

/** A close ceremony: the identity key `key` signs the closing of `publicationId`, as its identity under `chain` (MP2-212), and writes `value`. */
export async function closeCeremony(deps: Pick<Host, 'random'>, key: KeyDescriptor, chain: readonly AuthorityCertificate[], publicationId: string, write: PreparedWrite | null): Promise<CloseCeremony> {
  const { challenge, ...input } = await closeSigningRequest(await closeCommitment(chain, publicationId), key.keyId, randomBase64Url(deps, 32));
  return { ceremonyId: randomBase64Url(deps, 16), kind: 'close', publicationId, credentialId: key.credentialId, challenge: encodeBase64Url(challenge), input, write };
}

/** A save: the passkey `credentialId` is asked to write `value`, and nothing is signed. */
export const saveCeremony = (deps: Pick<Host, 'random'>, credentialId: string, write: PreparedWrite): SaveCeremony => ({
  ceremonyId: randomBase64Url(deps, 16),
  kind: 'save',
  publicationId: null,
  credentialId,
  challenge: randomBase64Url(deps, 32),
  input: null,
  write,
});

/** STALE_PREPARATION `reason`. */
export const stale = (reason: string): never => fail('STALE_PREPARATION', `the ceremony is out of date (${reason}); prepare it again`, { diagnosticCode: reason });

/**
 * The proof, parsed, when it answers exactly this head or close ceremony: its purpose, commitment, key,
 * credential and nonce. The protocol's verifiers do not know the nonce that was handed out, so it is
 * compared here; anything else is INVALID_PROOF proof-mismatch.
 */
export function answering(ceremony: SignedCeremony, proof: unknown): WebAuthnProof2 {
  if (proof === null || proof === undefined) return fail('INVALID_PROOF', 'a ceremony that signs is committed with its proof', { fieldPath: '/params/proof', diagnosticCode: 'proof-missing' });
  let parsed: WebAuthnProof2;
  try {
    parsed = parseWebAuthnProof2(proof);
  } catch {
    return fail('INVALID_PROOF', 'the proof is malformed', { fieldPath: '/params/proof', diagnosticCode: 'proof-malformed' });
  }
  const { input, credentialId } = ceremony;
  if (parsed.purpose !== input.purpose || parsed.commitmentHash !== input.commitmentHash || parsed.keyId !== input.keyId || parsed.nonce !== input.nonce || parsed.credentialId !== credentialId) {
    fail('INVALID_PROOF', 'the proof answers another challenge', { fieldPath: '/params/proof', diagnosticCode: 'proof-mismatch' });
  }
  return parsed;
}

/** A head proof, verified under `authority`, the last epoch of `chain`, the key history this browser holds (MP2-190, DESIGN 29.10). Any refusal is INVALID_PROOF with the protocol's code. */
export async function verifyHead(head: Head, proof: WebAuthnProof2, chain: readonly AuthorityCertificate[], authority: VerifiedAuthority, profile: Host['profile']): Promise<void> {
  try {
    await verifyHeadProof(head, proof, await epochZeroHash(chain), authority, profile);
  } catch (error) {
    if (!(error instanceof ProtocolError)) throw error;
    fail('INVALID_PROOF', `the proof failed verification (${error.message})`, { fieldPath: '/params/proof', diagnosticCode: error.code });
  }
}

/** A close proof of `publicationId`, verified under `chain`, the verified key history this browser holds, and `keys` of it (MP2-196, MP2-212). Any refusal is INVALID_PROOF with the protocol's code. */
export async function verifyClose(publicationId: string, proof: WebAuthnProof2, chain: readonly AuthorityCertificate[], keys: readonly KeyDescriptor[], profile: Host['profile']): Promise<void> {
  try {
    await verifyCloseProof(await closeCommitment(chain, publicationId), proof, keys, profile);
  } catch (error) {
    if (!(error instanceof ProtocolError)) throw error;
    fail('INVALID_PROOF', `the proof failed verification (${error.message})`, { fieldPath: '/params/proof', diagnosticCode: error.code });
  }
}

/**
 * The copy state a committed ceremony leaves for the passkey this browser signs with. A write to
 * another passkey leaves it as it was. Offered: `written` true is current, false is stale (the next
 * write tries again), null (the host cannot tell) is unsupported. Not offered: unsupported when the
 * host offered nothing or the fixed part did not fit, else unchanged (`ahead` blocks the write).
 */
export function copyOf(held: Held, written: boolean | null, before: CopyState): CopyState {
  if (!held.own) return before;
  if (!held.copy.offered) return held.copy.unfit ? 'unsupported' : before;
  return written === true ? 'current' : written === false ? 'stale' : 'unsupported';
}
