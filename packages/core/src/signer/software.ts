/**
 * A signing key held by this machine: a P-256 key the command line uses as both the WebAuthn
 * client and its authenticator. It writes the registration and assertion bytes a browser and a
 * platform authenticator write, so the unchanged v1 verifier accepts them. It sets the
 * user-present and user-verified flags itself: they record that this program ran, not that a
 * person was checked (HUMAN-AGENTS.md MP-ACT-010).
 *
 * Custody: the private key leaves this module only into a KeyVault, which the host backs with an
 * operating-system key store. The vault is the only place the key is read from, so moving the key
 * into hardware later changes the vault, not this contract.
 *
 * Signing: nothing here signs a caller's message. A snapshot or head signature needs a
 * SigningApproval, which only `SoftwareCredential.approve` (version 1 snapshots) or
 * `approveHead` (version 2 heads) makes. It binds one exact preparation (project,
 * preparation, publisher, publication, edition, commitment, authority, key and output format),
 * applies the policy stored with the key, works once, and cannot be built or copied by a caller.
 * The commitment and key the signature covers are taken from the approval, never from a later
 * argument. Founding asks the approver before any key exists. A short-link op (`signShortWrite`) is the
 * one other thing this key signs: its text must parse as such an op, whose purpose no head can have.
 */
import {
  challengeFor,
  encodeBase64Url,
  encodeUserHandle,
  foundPublisher,
  keyIdOf,
  sha256,
  verifyProof,
  verifyRegistration,
  type AuthorityCertificate,
  type ChallengeInput,
  type PublicKey,
  type PublisherRecord,
  type VerifierProfile,
  type WebAuthnProof,
} from '@manifest/protocol';
import { environmentOf, parseChallenge, type Assertion, type Challenge, type OpKind } from '@manifest/short/shape';
import { SignerError, type SnapshotSigningRequest as SigningRequest } from '../deps';
import { ApiFailure, type ApiError } from '../envelope';
import { stale, staleness } from '../publish';
import type { SignedCeremony } from '../v2/ceremony';
import { closeCommitment, epochZeroHash, headCommitment, headHash, type WebAuthnProof2 } from '@manifest/protocol/v2';
import { publisherOf } from '../v2/identity';
import type { StudioStorePort } from '../ports/store';
import type { CredentialOwner } from './capabilities';

/**
 * Where private keys live. `get` returns null when the entry is absent. Each method rejects when
 * the store refused; `remove` resolves only when the entry is gone (or was never there).
 */
export interface KeyVault {
  /** A short description for capability output, such as `macos-keychain`. */
  readonly kind: string;
  put(reference: string, secret: string): Promise<void>;
  get(reference: string): Promise<string | null>;
  remove(reference: string): Promise<void>;
}

export type SoftwarePolicy = 'unattended' | 'approval-required';

/** What a vault entry holds. The policy sits with the key, outside any project file. */
type VaultEntry = { v: 1; d: string; x: string; y: string; rpId: string; policy: SoftwarePolicy; owner: CredentialOwner };

export type FoundedSoftwarePublisher = {
  publisher: PublisherRecord;
  certificate: AuthorityCertificate;
  userHandle: string;
  credentialId: string;
  vaultReference: string;
};

/** The one action an approver is asked about. Every value is the full value. */
export type ApprovalSubject =
  | { operation: 'publisher.create'; origin: string; policy: SoftwarePolicy; owner: CredentialOwner }
  | { operation: 'edition.publish'; origin: string; request: SigningRequest }
  /** A version 2 head ceremony the service prepared (DESIGN 24.12, 27): a head of one publication, signed by this identity key. */
  | { operation: 'ceremony.sign'; origin: string; request: CeremonyRequest }
  /** One short-link op (DESIGN 34.4, 34.21). */
  | { operation: 'short.write'; origin: string; challenge: Challenge; about: ShortWriteAbout };

/** What a short-link op is about, in the project's words: an op itself names only hashes and the words of a link. */
export type ShortWriteAbout = { publicationId: string; title: string | null; editionId: string | null };

/** The ops a software key signs. Who may make short links is changed only with a passkey, in Studio. */
const signsShort = (kind: OpKind) => kind === 'put-issue' || kind === 'list-on' || kind === 'list-off' || kind === 'delete';
/** `no-terminal`: nobody could be asked, so the action waits. */
export type ApprovalAnswer = 'approved' | 'denied' | 'no-terminal';
export type Approver = (subject: ApprovalSubject) => Promise<ApprovalAnswer>;

declare const approvalBrand: unique symbol;
/** Permission for one signature over one exact preparation or ceremony. Only `SoftwareCredential.approve` and `approveCeremony` make one. */
export type SigningApproval<Kind extends 'snapshot' | 'ceremony' = 'snapshot'> = { readonly [approvalBrand]: Kind };
/**
 * A head or close ceremony to sign, as the service prepared it: the project it belongs to and, for a publish,
 * the stored head preparation it publishes. Copied and frozen before anything else happens. A save
 * signs nothing and needs a large blob, so this credential never takes one.
 */
export type CeremonyRequest = { projectId: string; ceremony: SignedCeremony; preparationId: string | null };
type Issued = { credentialId: string; spent: boolean } & ({ kind: 'snapshot'; request: SigningRequest } | { kind: 'ceremony'; request: CeremonyRequest });
const issued = new WeakMap<object, Issued>();

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_AT = 0x40;
const COSE_PREFIX = [0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];
const COSE_Y = [0x22, 0x58, 0x20];
const DIGEST = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

const utf8 = (text: string) => new TextEncoder().encode(text);
const fromBase64Url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** The vault reference of a credential: one entry per credential id. */
export const vaultReference = (credentialId: string) => `credential:${credentialId}`;

function rawSignatureToDer(raw: Uint8Array): Uint8Array {
  const integer = (bytes: Uint8Array) => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    const magnitude = bytes.subarray(start);
    const padded = magnitude[0]! >= 0x80 ? [0, ...magnitude] : [...magnitude];
    return [0x02, padded.length, ...padded];
  };
  const body = [...integer(raw.subarray(0, 32)), ...integer(raw.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

async function authenticatorData(rpId: string, flags: number, attested?: Uint8Array): Promise<Uint8Array> {
  const counter = [0, 0, 0, 0];
  return new Uint8Array([...(await sha256(utf8(rpId))), flags, ...counter, ...(attested ?? [])]);
}

async function signWith(entry: VaultEntry, message: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: entry.d, x: entry.x, y: entry.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return rawSignatureToDer(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, message as Uint8Array<ArrayBuffer>)));
}

/** The bytes a get() over `challenge` returns. */
async function getAssertion(entry: VaultEntry, challenge: Uint8Array, profile: VerifierProfile): Promise<Assertion> {
  const clientDataJSON = utf8(JSON.stringify({ type: 'webauthn.get', challenge: encodeBase64Url(challenge), origin: profile.origin, crossOrigin: false }));
  const data = await authenticatorData(profile.rpId, FLAG_UP | FLAG_UV);
  const signature = await signWith(entry, new Uint8Array([...data, ...(await sha256(clientDataJSON))]));
  return { clientDataJSON: encodeBase64Url(clientDataJSON), authenticatorData: encodeBase64Url(data), signature: encodeBase64Url(signature) };
}

/** An assertion over `input`, which the caller has already copied and frozen. */
async function assertion(entry: VaultEntry, credentialId: string, input: Readonly<ChallengeInput>, profile: VerifierProfile): Promise<WebAuthnProof> {
  return {
    profile: 'webauthn-es256-v1',
    purpose: input.purpose,
    commitmentHash: input.commitmentHash,
    keyId: input.keyId,
    nonce: input.nonce,
    credentialId,
    ...(await getAssertion(entry, await challengeFor(input), profile)),
  };
}

const DAMAGED = 'the stored credential is damaged';

/**
 * The vault entry, checked. Any failure is a SignerError with a fixed message: neither the
 * entry's text nor a parser's message, which can quote it, leaves this function.
 */
async function readEntry(vault: KeyVault, credentialId: string): Promise<VaultEntry> {
  let secret: string | null;
  try {
    secret = await vault.get(vaultReference(credentialId));
  } catch {
    throw new SignerError('unavailable', 'the key store is unavailable');
  }
  if (secret === null) throw new SignerError('unavailable', 'the key store has no entry for this credential');
  let entry: unknown;
  try {
    entry = JSON.parse(secret);
  } catch {
    entry = null;
  }
  const e = entry as Partial<Record<keyof VaultEntry, unknown>> | null;
  const valid =
    typeof e === 'object' &&
    e !== null &&
    e.v === 1 &&
    [e.d, e.x, e.y].every((part) => typeof part === 'string' && DIGEST.test(part)) &&
    typeof e.rpId === 'string' &&
    (e.policy === 'unattended' || e.policy === 'approval-required') &&
    (e.owner === 'human' || e.owner === 'agent' || e.owner === 'unspecified');
  if (!valid) throw new SignerError('unavailable', DAMAGED);
  return entry as VaultEntry;
}

const STRING_FIELDS = ['projectId', 'preparationId', 'publisherId', 'publicationId', 'editionId', 'snapshotHash', 'authorityHash', 'keyId'] as const;

/** A frozen copy of a request, taken before any await, or a refusal. */
function copyRequest(request: SigningRequest): SigningRequest {
  if (typeof request !== 'object' || request === null) throw new SignerError('cancelled', 'no preparation was named');
  const copy = {
    operation: request.operation,
    outputFormat: request.outputFormat,
    ...Object.fromEntries(STRING_FIELDS.map((field) => [field, request[field]])),
  } as SigningRequest;
  if (copy.operation !== 'edition.publish' || (copy.outputFormat !== 'url' && copy.outputFormat !== 'file') || !STRING_FIELDS.every((f) => typeof copy[f] === 'string')) {
    throw new SignerError('cancelled', 'the preparation is not named completely');
  }
  if (!DIGEST.test(copy.snapshotHash) || !DIGEST.test(copy.keyId)) throw new SignerError('cancelled', 'the preparation is not named completely');
  return Object.freeze(copy);
}

/** A frozen copy of a ceremony request, taken before any await, or a refusal. The value to write is left out: this credential has no large blob. */
function copyCeremonyRequest(request: CeremonyRequest): CeremonyRequest {
  const incomplete = () => new SignerError('cancelled', 'the ceremony is not named completely');
  if (typeof request !== 'object' || request === null || typeof request.ceremony !== 'object' || request.ceremony === null) throw incomplete();
  const { ceremony } = request;
  const input = typeof ceremony.input === 'object' && ceremony.input !== null ? ceremony.input : null;
  if (typeof request.projectId !== 'string' || (request.preparationId !== null && typeof request.preparationId !== 'string') || !input) throw incomplete();
  const purpose = ceremony.kind === 'close' ? 'publication-close' : 'publication-head';
  const kinds = ['publish', 'sign', 'close'];
  if (!kinds.includes(ceremony.kind) || input.purpose !== purpose || !DIGEST.test(input.commitmentHash) || !DIGEST.test(input.keyId) || !DIGEST.test(input.nonce)) throw incomplete();
  if (typeof ceremony.ceremonyId !== 'string' || typeof ceremony.publicationId !== 'string' || typeof ceremony.credentialId !== 'string' || typeof ceremony.challenge !== 'string') throw incomplete();
  if ((ceremony.kind === 'publish') !== (request.preparationId !== null)) throw incomplete();
  return Object.freeze({
    projectId: request.projectId,
    preparationId: request.preparationId,
    ceremony: Object.freeze({ ...ceremony, input: Object.freeze({ purpose: input.purpose, commitmentHash: input.commitmentHash, keyId: input.keyId, nonce: input.nonce }), write: null }) as SignedCeremony,
  });
}

/** Asks the approver when the policy needs it. Resolves only on approval. */
async function ask(policy: SoftwarePolicy, approver: Approver, subject: ApprovalSubject): Promise<void> {
  if (policy === 'unattended') return;
  let answer: ApprovalAnswer;
  try {
    answer = await approver(subject);
  } catch {
    answer = 'no-terminal';
  }
  if (answer === 'approved') return;
  if (answer === 'no-terminal') throw new SignerError('interaction-required', 'nobody could be asked to approve');
  throw new SignerError('cancelled', 'the approval was declined');
}

export type CredentialOptions = {
  vault: KeyVault;
  credentialId: string;
  profile: VerifierProfile;
  /** The author's store. An approval is only for a preparation stored there with the same binding. */
  store: StudioStorePort;
  /**
   * Whether a ceremony is still one its commit would take (AuthorService.ceremonyCurrent): null, or the
   * STALE_PREPARATION error. Asked after the approval and before the assertion (MP-ACT-004), so what
   * changed while the review was shown is never signed. Without it this credential signs no ceremony.
   */
  current?: (request: CeremonyRequest) => Promise<ApiError | null>;
};

/** One credential in one vault, for one verifier profile. It holds no key material itself. */
export class SoftwareCredential {
  readonly credentialId: string;
  readonly #vault: KeyVault;
  readonly #profile: VerifierProfile;
  readonly #store: StudioStorePort;
  readonly #current: CredentialOptions['current'];

  constructor(options: CredentialOptions) {
    this.credentialId = options.credentialId;
    this.#vault = options.vault;
    this.#profile = options.profile;
    this.#store = options.store;
    this.#current = options.current;
  }

  /**
   * Applies the stored policy to one preparation and returns the approval for it. The request is
   * copied before anything else happens, so a later change to the caller's object changes
   * nothing. Throws SignerError when the approver declines or cannot be asked.
   */
  async approve(request: SigningRequest, approver: Approver): Promise<SigningApproval<'snapshot'>> {
    const bound = copyRequest(request);
    const stored = await this.#store.project(bound.projectId).loadPreparation(bound.preparationId);
    const binding = stored.kind === 'ok' ? stored.value?.binding : undefined;
    if (!binding || binding.snapshotHash !== bound.snapshotHash || binding.outputFormat !== bound.outputFormat || binding.authorityHash !== bound.authorityHash) {
      throw new SignerError('cancelled', 'no stored preparation has this binding');
    }
    const entry = await this.#entry();
    await ask(entry.policy, approver, Object.freeze({ operation: 'edition.publish', origin: this.#profile.origin, request: bound }));
    const approval = Object.freeze(Object.create(null)) as SigningApproval<'snapshot'>;
    issued.set(approval, { kind: 'snapshot', credentialId: this.credentialId, request: bound, spent: false });
    return approval;
  }

  /**
   * The version 2 counterpart of `approve`: applies the stored policy to one ceremony the service
   * prepared and returns the approval for it. The ceremony must name this credential, and what it
   * signs must be one this project's store holds: for a publish, the stored head preparation whose
   * head, with epoch 0 of the project's key history, gives the commitment (DESIGN 31); otherwise the publication, by its settings or its log. The
   * ceremony itself lives in the service's memory, so no store can vouch for its nonce: the approval
   * binds the challenge the service handed out, and the review shows what it is for.
   */
  async approveCeremony(request: CeremonyRequest, approver: Approver): Promise<SigningApproval<'ceremony'>> {
    const bound = copyCeremonyRequest(request);
    const { ceremony } = bound;
    const unbound = () => new SignerError('cancelled', 'no stored preparation or publication has this binding');
    if (ceremony.credentialId !== this.credentialId) throw new SignerError('cancelled', 'the ceremony names another credential');
    const project = this.#store.project(bound.projectId);
    const log = project.log?.();
    if (!log) throw unbound();
    const { chain } = await publisherOf({ store: this.#store }, project);
    if (ceremony.kind === 'publish') {
      const stored = await log.loadHeadPreparation(bound.preparationId!);
      const prep = stored.kind === 'ok' ? stored.value : null;
      if (!prep || prep.binding.publicationId !== ceremony.publicationId) throw unbound();
      const { head } = prep.next.continuation;
      if ((await headHash(head)) !== prep.binding.headHash || (await headCommitment(await epochZeroHash(chain), head)) !== ceremony.input.commitmentHash) throw unbound();
    } else {
      // A close signs the closing of its own publication, as its identity under this project's key history (MP2-196, MP2-212).
      if (ceremony.kind === 'close' && (await closeCommitment(chain, ceremony.publicationId)) !== ceremony.input.commitmentHash) throw unbound();
      const [settings, state] = [await project.loadPublication(ceremony.publicationId), await log.loadLog(ceremony.publicationId)];
      if ((settings.kind !== 'ok' || !settings.value) && (state.kind !== 'ok' || !state.value)) throw unbound();
    }
    const entry = await this.#entry();
    await ask(entry.policy, approver, Object.freeze({ operation: 'ceremony.sign', origin: this.#profile.origin, request: bound }));
    const approval = Object.freeze(Object.create(null)) as SigningApproval<'ceremony'>;
    issued.set(approval, { kind: 'ceremony', credentialId: this.credentialId, request: bound, spent: false });
    return approval;
  }

  /**
   * One short-link op, under the stored policy. `text` is refused unless it is exactly the challenge of an op
   * this key signs, in the environment the key is for.
   */
  async signShortWrite(text: string, about: ShortWriteAbout, approver: Approver): Promise<Assertion> {
    const challenge = parseChallenge(text, environmentOf(this.#profile.origin));
    const entry = await this.#entry();
    const keyId = await keyIdOf({ alg: 'ES256', crv: 'P-256', x: entry.x, y: entry.y });
    if (!challenge || !signsShort(challenge.op.kind) || challenge.keyId !== keyId) throw new SignerError('cancelled', 'this is not a short-link op of this key');
    await ask(entry.policy, approver, Object.freeze({ operation: 'short.write', origin: this.#profile.origin, challenge, about }));
    return getAssertion(entry, await sha256(utf8(text)), this.#profile);
  }

  /**
   * One snapshot signature over the approved commitment, with the challenge nonce the service
   * chose, or one ceremony's, once `current` says it is still current. The approval is spent before
   * any await, whether or not signing then succeeds.
   */
  sign(approval: SigningApproval<'snapshot'>, nonce: string): Promise<WebAuthnProof>;
  sign(approval: SigningApproval<'ceremony'>): Promise<WebAuthnProof2>;
  async sign(approval: SigningApproval<'snapshot'> | SigningApproval<'ceremony'>, nonce?: string): Promise<WebAuthnProof | WebAuthnProof2> {
    const record = typeof approval === 'object' && approval !== null ? issued.get(approval) : undefined;
    if (!record || record.spent || record.credentialId !== this.credentialId) throw new SignerError('cancelled', 'no unused approval for this credential');
    record.spent = true;
    // A ceremony's purpose is version 2's (`publication-head` or `publication-close`); challengeFor hashes the purpose as a value, so the cast only widens the type.
    if (record.kind === 'ceremony') {
      if (!this.#current) throw new SignerError('cancelled', 'nothing can tell whether this ceremony is still current');
      const proof = (await assertion(await this.#entry(), this.credentialId, record.request.ceremony.input as unknown as Readonly<ChallengeInput>, this.#profile)) as unknown as WebAuthnProof2;
      // Asked after the last await before the proof leaves (CP-02-A): what changed during the approval or the assertion is never returned.
      const stale = await this.#current(record.request);
      if (stale) throw new ApiFailure(stale);
      return proof;
    }
    if (typeof nonce !== 'string' || !DIGEST.test(nonce)) throw new SignerError('cancelled', 'the challenge nonce is malformed');
    const input: Readonly<ChallengeInput> = { purpose: 'snapshot', commitmentHash: record.request.snapshotHash, keyId: record.request.keyId, nonce };
    const proof = await assertion(await this.#entry(), this.credentialId, Object.freeze(input), this.#profile);
    // Version 1's counterpart of `current` (CP-02-A): the stored preparation still holds after the approval and the assertion.
    const project = this.#store.project(record.request.projectId);
    const stored = await project.loadPreparation(record.request.preparationId);
    const prep = stored.kind === 'ok' ? stored.value : null;
    const edition = prep?.records.find((r) => r.hash === record.request.editionId)?.record as { previous: string | null } | undefined;
    const reason = prep && edition ? await staleness(project, prep.binding, edition.previous) : 'preparation-not-found';
    if (reason) stale(reason);
    return proof;
  }

  async #entry(): Promise<VaultEntry> {
    const entry = await readEntry(this.#vault, this.credentialId);
    if (entry.rpId !== this.#profile.rpId) throw new SignerError('unavailable', 'this key was made for another relying party');
    return entry;
  }
}

/** Version 1's signer: a snapshot request gets a version 1 proof. */
export type SoftwareSigner = (input: ChallengeInput, request: SigningRequest) => Promise<WebAuthnProof>;

/**
 * The author service's Signer for a software credential (version 1). Each call copies the challenge
 * and the request first, refuses a challenge that is not this request's snapshot commitment and
 * key, asks for an approval under the stored policy, and signs with it.
 */
export function softwareSigner(options: CredentialOptions & { approver: Approver }): SoftwareSigner {
  const credential = new SoftwareCredential(options);
  return async (input, request) => {
    const challenge = typeof input === 'object' && input !== null ? { purpose: input.purpose as string, commitmentHash: input.commitmentHash, keyId: input.keyId, nonce: input.nonce } : null;
    const bound = copyRequest(request);
    if (!challenge || challenge.purpose !== 'snapshot' || challenge.commitmentHash !== bound.snapshotHash || challenge.keyId !== bound.keyId) {
      throw new SignerError('cancelled', "the challenge is not this preparation's commitment");
    }
    const approval = await credential.approve(bound, options.approver);
    return credential.sign(approval, challenge.nonce);
  };
}

/**
 * The version 2 counterpart: performs one ceremony with a software credential, as Studio performs
 * it with a passkey (DESIGN 24.12). It approves under the stored policy and returns the proof, which
 * the caller hands to edition.publish or ceremony.commit with `written: null` (no large blob).
 */
export function ceremonySigner(options: CredentialOptions & Required<Pick<CredentialOptions, 'current'>> & { approver: Approver }): (request: CeremonyRequest) => Promise<WebAuthnProof2> {
  const credential = new SoftwareCredential(options);
  return async (request) => credential.sign(await credential.approveCeremony(request, options.approver));
}

/** The policy, owner and relying party stored with a credential, for describe output. Null when the vault has no usable entry. */
export async function credentialPolicy(vault: KeyVault, credentialId: string): Promise<{ policy: SoftwarePolicy; owner: CredentialOwner; rpId: string } | null> {
  try {
    const entry = await readEntry(vault, credentialId);
    return { policy: entry.policy, owner: entry.owner, rpId: entry.rpId };
  } catch {
    return null;
  }
}

/** How a founding ended. A failure says whether its key was removed or where it remains. */
export type FoundingOutcome<T> =
  | { kind: 'founded'; founded: FoundedSoftwarePublisher; committed: T }
  | { kind: 'refused'; reason: 'cancelled' | 'interaction-required' }
  | { kind: 'failed'; stage: 'vault' | 'credential' | 'commit'; detail: string; key: { kind: 'none' | 'removed' } | { kind: 'remains'; vaultReference: string } };

/** A failure inside the founding steps, with a message that never quotes key material. */
class FoundingStep extends Error {
  constructor(
    readonly stage: 'vault' | 'credential' | 'commit',
    detail: string,
  ) {
    super(detail);
  }
}

/**
 * Creates a key and founds a publisher on it, the same steps Studio takes with a passkey: the
 * approval the policy needs, registration, verifyRegistration, the epoch-zero authority, one
 * possession assertion, verifyProof, and the caller's commit of the publisher. The key is in the
 * vault before the publisher is committed. When any later step fails the key is removed; when
 * removal fails too, the outcome names the vault entry that remains, so it can be removed by hand.
 */
export async function foundSoftwarePublisher<T>(options: {
  vault: KeyVault;
  profile: VerifierProfile;
  policy: SoftwarePolicy;
  owner: CredentialOwner;
  now: () => Date;
  random: (length: number) => Uint8Array;
  approver: Approver;
  /** Saves the publisher. Resolves with its result, or `{ failed }` when nothing was saved. */
  commit: (founded: FoundedSoftwarePublisher) => Promise<{ ok: T } | { failed: string }>;
}): Promise<FoundingOutcome<T>> {
  const { vault, profile, random } = options;
  try {
    await ask(options.policy, options.approver, Object.freeze({ operation: 'publisher.create', origin: profile.origin, policy: options.policy, owner: options.owner }));
  } catch (error) {
    return { kind: 'refused', reason: error instanceof SignerError && error.reason === 'interaction-required' ? 'interaction-required' : 'cancelled' };
  }
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const entry: VaultEntry = { v: 1, d: jwk.d!, x: jwk.x!, y: jwk.y!, rpId: profile.rpId, policy: options.policy, owner: options.owner };
  const credentialIdBytes = random(32);
  const credentialId = encodeBase64Url(credentialIdBytes);
  const reference = vaultReference(credentialId);
  try {
    try {
      await vault.put(reference, JSON.stringify(entry));
    } catch {
      throw new FoundingStep('vault', 'the key store did not keep the new key');
    }
    const founded = await credentialFor(entry, credentialIdBytes, reference, profile, options.now, random);
    let saved: { ok: T } | { failed: string };
    try {
      saved = await options.commit(founded);
    } catch {
      saved = { failed: 'the publisher could not be saved' };
    }
    if ('failed' in saved) throw new FoundingStep('commit', saved.failed);
    return { kind: 'founded', founded, committed: saved.ok };
  } catch (error) {
    const stage = error instanceof FoundingStep ? error.stage : 'credential';
    const detail = error instanceof FoundingStep ? error.message : 'the new credential failed its checks';
    try {
      await vault.remove(reference);
      return { kind: 'failed', stage, detail, key: { kind: 'removed' } };
    } catch {
      return { kind: 'failed', stage, detail, key: { kind: 'remains', vaultReference: reference } };
    }
  }
}

/** Registration and the founding possession proof for a key already in the vault. */
async function credentialFor(entry: VaultEntry, credentialIdBytes: Uint8Array, reference: string, profile: VerifierProfile, now: () => Date, random: (length: number) => Uint8Array): Promise<FoundedSoftwarePublisher> {
  const credentialId = encodeBase64Url(credentialIdBytes);
  const created = now();
  if (Number.isNaN(created.getTime())) throw new FoundingStep('credential', 'the clock gave no valid time');
  const userHandle = encodeUserHandle(created.getTime(), random(24));
  const challenge = random(32);
  const clientDataJSON = utf8(JSON.stringify({ type: 'webauthn.create', challenge: encodeBase64Url(challenge), origin: profile.origin, crossOrigin: false }));
  const cose = [...COSE_PREFIX, ...fromBase64Url(entry.x), ...COSE_Y, ...fromBase64Url(entry.y)];
  const attested = new Uint8Array([...new Uint8Array(16), credentialIdBytes.length >> 8, credentialIdBytes.length & 0xff, ...credentialIdBytes, ...cose]);
  const registration = await verifyRegistration(
    { credentialId: credentialIdBytes, clientDataJSON, authenticatorData: await authenticatorData(profile.rpId, FLAG_UP | FLAG_UV | FLAG_AT, attested), challenge },
    profile,
  );
  if (!registration.ok) throw new FoundingStep('credential', `registration failed the verifier: ${registration.failure}`);
  const publicKey: PublicKey = registration.publicKey;
  const { publisher, authority, authorityHash } = await foundPublisher(publicKey, credentialIdBytes, created.toISOString());
  const key = publisher.foundingKey;
  const input: Readonly<ChallengeInput> = Object.freeze({ purpose: 'authority', commitmentHash: authorityHash, keyId: key.keyId, nonce: encodeBase64Url(random(32)) });
  const proof = await assertion(entry, credentialId, input, profile);
  const verified = await verifyProof(proof, { purpose: 'authority', commitmentHash: authorityHash, key }, profile);
  if (!verified.ok) throw new FoundingStep('credential', `possession proof failed the verifier: ${verified.failure}`);
  return { publisher, certificate: { body: authority, approvals: [proof] }, userHandle: encodeBase64Url(userHandle), credentialId, vaultReference: reference };
}
