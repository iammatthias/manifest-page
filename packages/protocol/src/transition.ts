/**
 * Authority transitions (PROTOCOL.md sections 4.1 and 4.2, MP-T010): adding and retiring keys.
 *
 *   begin*  ──▶ PendingTransition { body, authorityHash, requests }
 *                 │  the caller obtains one WebAuthn proof per request
 *                 ▼
 *   completeAuthorityTransition ──▶ the certificate and the extended, verified chain
 *
 * begin* verifies the received history (schema, contiguous epochs and every certificate's proofs)
 * and every rule the request decides before any proof is requested. complete* trusts nothing in
 * the pending transition or the proofs: it reverifies the history, reparses the body and proofs,
 * recomputes the commitment, and verifies the whole extended chain before anything returns.
 */
import { compareApprovals, nextAuthority, verifyAuthorityChain, type AuthorityChainOptions, type VerifiedAuthority } from './authority';
import { encodeBase64Url } from './base64url';
import { fail, ProtocolError } from './errors';
import { LIMITS, ORIGINS } from './limits';
import {
  isValidKeyDescriptor,
  recordHash,
  type AuthorityCertificate,
  type AuthorityRecord,
  type ChallengeInput,
  type Digest,
  type KeyDescriptor,
  type PublisherRecord,
  type Timestamp,
  type WebAuthnProof,
} from './records';
import { array, members, parseAuthorityCertificate, parseAuthorityRecord, parseContentRecord, parseWebAuthnProof } from './schema';
import { PROTOCOL_ERROR_CODE, verifyProof, type VerifierProfile } from './webauthn';

/** A publisher's received authority history: the contiguous chain from epoch zero. */
export type AuthorityHistory = { publisher: PublisherRecord; chain: readonly AuthorityCertificate[] };

/** One proof the caller must obtain: a WebAuthn assertion over `challengeFor(request)` from `credentialId`. */
export type ProofRequest = ChallengeInput & { purpose: 'authority' | 'key-accept'; credentialId: string };

export type PendingTransition = {
  /** The next AuthorityRecord; its hash is every request's commitmentHash. */
  body: AuthorityRecord;
  authorityHash: Digest;
  /** One authority request from a currently active key, then one key-accept request per new key, in approval order. */
  requests: ProofRequest[];
};

/** Supplies each request's nonce. The default is 32 random bytes; tests may pass fixed nonces. */
export type NonceSource = (request: Omit<ProofRequest, 'nonce'>) => string;

export type TransitionChange = {
  add?: readonly KeyDescriptor[];
  retire?: readonly Digest[];
  /** The keyId of the currently active key that authorizes the transition. */
  authorizer: Digest;
  createdAt: Timestamp;
  nonce?: NonceSource;
  /** The verifier profile the history's proofs were made under. Defaults to production Studio. */
  profile?: VerifierProfile;
} & HistoryOptions;

/**
 * 'optional': the history's epoch 0 may carry no approval (a version 2 publisher, DESIGN 24.12). The
 * epoch-1 transition still needs the founding key's authority approval, which proves that key.
 */
export type HistoryOptions = Pick<AuthorityChainOptions, 'epochZeroApproval'>;

const PRODUCTION_PROFILE: VerifierProfile = { origin: ORIGINS.studio, rpId: ORIGINS.rpId };

const randomNonce: NonceSource = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));

const refuse = (message: string): never => fail('INVALID_AUTHORITY', message);

/**
 * The received history as an inspector would check it: the publisher and every certificate
 * against the schema, at most 33 certificates, then the chain from epoch zero with every proof.
 */
async function verifyHistory(history: AuthorityHistory, profile: VerifierProfile, options: HistoryOptions): Promise<VerifiedAuthority> {
  if (parseContentRecord(history.publisher, '/publisher').kind !== 'publisher') fail('SCHEMA_INVALID', 'expected a publisher record', '/publisher/kind');
  if (history.chain.length === 0) return refuse('the authority history is empty');
  if (history.chain.length > LIMITS.authorityCertificates) refuse('an authority history holds at most 32 transitions');
  history.chain.forEach((certificate, epoch) => parseCertificate(certificate, `/authorityChain/${epoch}`, options));
  return verifyAuthorityChain(history.publisher, history.chain, profile, '/authorityChain', '/publisher', { epochZeroApproval: options.epochZeroApproval ?? 'required' });
}

/** The schema's certificate, except that epoch 0 may hold no approval when the options allow it. */
function parseCertificate(certificate: AuthorityCertificate, path: string, options: HistoryOptions): void {
  if (options.epochZeroApproval !== 'optional') {
    parseAuthorityCertificate(certificate, path);
    return;
  }
  const object = members(certificate, path, ['body', 'approvals']);
  const body = parseAuthorityRecord(object['body'], `${path}/body`);
  array(object['approvals'], `${path}/approvals`, body.epoch === 0 ? 0 : 1, LIMITS.authorityApprovals, parseWebAuthnProof);
}

/** Starts a transition that adds and retires keys. Throws INVALID_AUTHORITY before any proof is requested. */
export async function beginAuthorityTransition(history: AuthorityHistory, change: TransitionChange): Promise<PendingTransition> {
  const current = (await verifyHistory(history, change.profile ?? PRODUCTION_PROFILE, change)).body;
  if (current.epoch >= LIMITS.authorityTransitions) refuse('an authority history holds at most 32 transitions');

  const active = new Map(current.activeKeys.map((key) => [key.keyId, key]));
  const add = change.add ?? [];
  const retire = change.retire ?? [];
  if (add.length === 0 && retire.length === 0) refuse('a transition must add or retire a key');
  if (!active.has(change.authorizer)) refuse('the authorizing key is not active in the current authority');
  if (new Set(retire).size !== retire.length) refuse('a key is retired twice');
  for (const keyId of retire) if (!active.has(keyId)) refuse('a retired key is not active');

  const kept = current.activeKeys.filter((key) => !retire.includes(key.keyId));
  for (const key of add) {
    if (!(await isValidKeyDescriptor(key))) refuse('a new key descriptor is invalid');
    if (active.has(key.keyId)) refuse('a new key is already active');
  }
  const next = [...kept, ...add];
  if (new Set(next.map((key) => key.keyId)).size !== next.length) refuse('a new key is added twice');
  if (new Set(next.map((key) => key.credentialId)).size !== next.length) refuse('two active keys share a credential');
  if (next.length === 0) refuse('the last active key cannot be retired without adding another');
  if (next.length > LIMITS.activeCredentials) refuse('an authority holds at most 8 active keys');

  const { body, authorityHash } = await nextAuthority(current, next, change.createdAt);
  parseAuthorityRecord(body, '/body');
  const nonce = change.nonce ?? randomNonce;
  const request = (purpose: ProofRequest['purpose'], key: KeyDescriptor): ProofRequest => {
    const unsigned = { purpose, commitmentHash: authorityHash, keyId: key.keyId, credentialId: key.credentialId };
    return { ...unsigned, nonce: nonce(unsigned) };
  };
  const requests = [request('authority', active.get(change.authorizer)!), ...add.map((key) => request('key-accept', key))];
  return { body, authorityHash, requests: requests.sort(compareApprovals) };
}

/** Starts a transition that adds `key`, authorized by the active key `authorizer`. */
export const beginKeyAddition = (
  history: AuthorityHistory,
  { key, ...change }: { key: KeyDescriptor; authorizer: Digest; createdAt: Timestamp; nonce?: NonceSource; profile?: VerifierProfile } & HistoryOptions,
) => beginAuthorityTransition(history, { ...change, add: [key] });

/** Starts a transition that retires the active key `retire`, authorized by the active key `authorizer`. */
export const beginKeyRetirement = (
  history: AuthorityHistory,
  { retire, ...change }: { retire: Digest; authorizer: Digest; createdAt: Timestamp; nonce?: NonceSource; profile?: VerifierProfile } & HistoryOptions,
) => beginAuthorityTransition(history, { ...change, retire: [retire] });

export type CompletedTransition = { certificate: AuthorityCertificate; chain: AuthorityCertificate[]; authority: VerifiedAuthority };

/**
 * Assembles the certificate from one proof per request, in any order. The pending transition and
 * the proofs are treated as received from outside: the body and every proof pass the schema, the
 * commitment is recomputed from the body, the requests must be exactly one authority request from
 * a key active in the history and one key-accept request per new key, and each proof must answer
 * its request and verify under its key. The extended chain is then checked like a received one.
 */
export async function completeAuthorityTransition(
  history: AuthorityHistory,
  pending: PendingTransition,
  proofs: readonly WebAuthnProof[],
  profile: VerifierProfile,
  options: HistoryOptions = {},
): Promise<CompletedTransition> {
  const current = await verifyHistory(history, profile, options);
  const body = parseAuthorityRecord(pending.body, '/body');
  const authorityHash = await recordHash(body);
  if (pending.authorityHash !== authorityHash) refuse('the pending transition commits to another body');
  proofs.forEach((proof, index) => parseWebAuthnProof(proof, `/proofs/${index}`));

  const added = new Map(body.activeKeys.filter((key) => !current.keys.has(key.keyId)).map((key) => [key.keyId, key]));
  const signers = (request: ProofRequest) => (request.purpose === 'authority' ? current.keys : added).get(request.keyId);
  const requests = pending.requests;
  const authorizations = requests.filter((request) => request.purpose === 'authority');
  const acceptances = requests.filter((request) => request.purpose === 'key-accept');
  if (
    authorizations.length !== 1 ||
    acceptances.length !== added.size ||
    requests.length !== authorizations.length + acceptances.length ||
    new Set(acceptances.map((request) => request.keyId)).size !== acceptances.length ||
    requests.some((request) => request.commitmentHash !== authorityHash || signers(request)?.credentialId !== request.credentialId)
  ) {
    refuse('the requests must be one authority request from an active key and one key-accept request per new key');
  }
  if (proofs.length !== requests.length) refuse('every proof request needs exactly one proof');

  const approvals: WebAuthnProof[] = [];
  for (const request of requests) {
    const proof = proofs.find((candidate) => candidate.purpose === request.purpose && candidate.keyId === request.keyId);
    if (proof === undefined) return refuse(`no ${request.purpose} proof from the requested key`);
    if (proof.nonce !== request.nonce || proof.credentialId !== request.credentialId) refuse(`the ${request.purpose} proof answers another request`);
    const result = await verifyProof(proof, { purpose: request.purpose, commitmentHash: authorityHash, key: signers(request)! }, profile);
    if (!result.ok) throw new ProtocolError(PROTOCOL_ERROR_CODE[result.failure], `${request.purpose} proof failed: ${result.failure}`);
    approvals.push(proof);
  }
  const certificate: AuthorityCertificate = { body, approvals: approvals.sort(compareApprovals) };
  const chain = [...history.chain, certificate];
  if (chain.length > LIMITS.authorityCertificates) refuse('an authority history holds at most 32 transitions');
  parseAuthorityCertificate(certificate, `/authorityChain/${history.chain.length}`);
  const authority = await verifyAuthorityChain(history.publisher, chain, profile, '/authorityChain', '/publisher', { epochZeroApproval: options.epochZeroApproval ?? 'required' });
  return { certificate, chain, authority };
}
