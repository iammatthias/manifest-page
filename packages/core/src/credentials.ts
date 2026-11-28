/**
 * publisher.addCredential and publisher.retireCredential (PROTOCOL.md section 4, MP-PUB-005,
 * MP-PRO-030, MP-PRO-031, MP-LOC-007).
 *
 * Adding a passkey:
 *
 *   checks ─▶ create (or reuse the pending one) ─▶ the new key accepts ─▶ an active key authorizes
 *          ─▶ verify the extended chain ─▶ commit
 *
 * Everything that can be refused is refused before the first prompt. A created credential is
 * saved as pending on this device before any further prompt, so a cancel after creation leaves
 * a passkey that the next attempt finishes with, instead of a second unused passkey. If the
 * pending passkey itself is cancelled or unavailable on that next attempt, it is dropped and the
 * attempt after makes a new one. The authority pointer moves only in the final commit.
 *
 * Retiring a passkey needs one authorization from another active key, so a writer can retire a
 * passkey they lost, and can never retire the key that is signing the retirement. Retirement
 * applies to what follows; editions signed before it keep their history and stay valid.
 *
 * The publisher's credential labels are kept most recently used first; signingKey (freeze.ts)
 * signs with the first active one.
 */
import type { CustodyStorePort, PendingCredential, Transport } from './ports/custody';
import type { CredentialLabel, LocalPublisher, StudioStorePort } from './ports/store';
import {
  beginKeyAddition,
  beginKeyRetirement,
  completeAuthorityTransition,
  decodeBase64Url,
  keyIdOf,
  LIMITS,
  ProtocolError,
  recordHash,
  verifyRegistration,
  type AuthorityCertificate,
  type ChallengeInput,
  type KeyDescriptor,
  type PendingTransition,
  type ProofRequest,
  type WebAuthnProof,
} from '@manifest/protocol';
import { authorityChain, projectOf, requirePublisher, requireRecord } from './author-state';
import { fromProtocol, unwrap } from './boundary';
import { randomBase64Url, SignerError, type Host } from './deps';
import { ApiFailure, fail } from './envelope';
import { advance, countingCloses, readIdentity, staler } from './v2/identity';

/** What a registration ceremony returns, Base64url throughout. */
export type Registration = { credentialId: string; clientDataJSON: string; authenticatorData: string; transports: Transport[] };

/**
 * The credential provider's two ceremonies. Studio implements it with WebAuthn
 * (apps/web/src/studio/credentials.ts). Throw SignerError for a cancelled or unavailable prompt.
 */
export interface CredentialPort {
  /** Creates a discoverable ES256 credential with user verification for this RP. */
  create(request: { challenge: string; userHandle: string; userName: string; excludeCredentialIds: string[] }): Promise<Registration>;
  /** An assertion over challengeFor(input) from exactly this credential. */
  prove(input: ChallengeInput, credentialId: string): Promise<WebAuthnProof>;
}

export type AuthorityResult = {
  publisherId: string;
  authorityHash: string;
  epoch: number;
  projectRevision: number;
  authorityChain: AuthorityCertificate[];
};

export type CredentialContext = Pick<Host, 'profile' | 'now' | 'random' | 'format'> & { store: StudioStorePort & CustodyStorePort; credentials?: CredentialPort };

/** Version 2 founds with an epoch 0 that carries no approval (DESIGN 24.12); version 1 requires one. Epoch 1 always needs the founding key's. */
const historyOptions = (ctx: CredentialContext) => ({ epochZeroApproval: ctx.format === 1 ? ('required' as const) : ('optional' as const) });

type Expected = { projectId: string; publisherId: string; expectedRevision: number; expectedAuthorityHash: string };

/** The stored state a transition starts from, after the revision guards and the limits. */
async function current(ctx: CredentialContext, params: Expected) {
  const project = projectOf(ctx.store, params.projectId);
  const { metadata, publisher } = await requirePublisher(project);
  if (publisher.publisherId !== params.publisherId) fail('INVALID_ARGUMENT', 'not the publisher of this project', { fieldPath: '/params/publisherId' });
  if (metadata.revision !== params.expectedRevision) {
    fail('STALE_REVISION', `the project is at revision ${metadata.revision}`, { fieldPath: '/params/expectedRevision', diagnosticCode: 'stale-revision' });
  }
  if (publisher.selectedAuthorityHash !== params.expectedAuthorityHash) {
    fail('STALE_REVISION', 'the passkeys changed since this was read', { fieldPath: '/params/expectedAuthorityHash', diagnosticCode: 'authority-changed' });
  }
  const chain = await authorityChain(ctx.store, publisher.selectedAuthorityHash);
  const body = chain.at(-1)!.body;
  if (body.epoch >= LIMITS.authorityTransitions) {
    fail('SIZE_LIMIT', 'this publisher has made 32 passkey changes, the most one history can hold', {
      diagnosticCode: 'authority-transition-limit',
      resolution: 'new-publisher',
      limitDetails: { resource: 'authority-transitions', measured: body.epoch, allowed: LIMITS.authorityTransitions, unit: 'items' },
    });
  }
  const history = { publisher: await requireRecord(ctx.store, publisher.publisherHash, 'publisher'), chain };
  return { metadata, publisher, chain, active: body.activeKeys, history };
}

const port = (ctx: CredentialContext) =>
  ctx.credentials ?? fail('PASSKEY_UNAVAILABLE', 'this host cannot run passkey ceremonies', { diagnosticCode: 'CREDENTIAL_UNAVAILABLE' });

/** The first labelled active key, optionally skipping one: the key this browser signs with. */
function authorizerOf(publisher: LocalPublisher, active: readonly KeyDescriptor[], skip: string | null): KeyDescriptor {
  const candidates = active.filter((k) => k.keyId !== skip);
  const byId = new Map(candidates.map((k) => [k.keyId, k]));
  return publisher.credentials.map((c) => byId.get(c.keyId)).find((k) => k !== undefined) ?? candidates[0]!;
}

/** Labels with `first` moved to the front, then `added` if it is new. */
function labelsAfter(publisher: LocalPublisher, first: string, added: CredentialLabel | null): CredentialLabel[] {
  const rest = publisher.credentials.filter((c) => c.keyId !== first && c.keyId !== added?.keyId);
  const front = publisher.credentials.find((c) => c.keyId === first) ?? { keyId: first, label: '', transports: [] };
  return [front, ...rest, ...(added ? [added] : [])];
}

/** A cancelled or unavailable prompt as the API failure, with the sentence of what stayed unchanged. */
function promptFailed(error: unknown, message: string, diagnosticCode: string): never {
  if (!(error instanceof SignerError)) throw error;
  if (error.reason === 'unavailable') return fail('PASSKEY_UNAVAILABLE', message, { diagnosticCode, resolution: 'use-another-credential' });
  return fail('PASSKEY_CANCELLED', message, { diagnosticCode, resolution: 'retry' });
}

const protocolFailure = <T>(run: () => Promise<T>) =>
  run().catch((error: unknown) => {
    if (error instanceof ProtocolError) throw new ApiFailure(fromProtocol(error));
    throw error;
  });

/** Runs the registration ceremony and verifies it here, trusting nothing the provider returned. */
async function createCredential(ctx: CredentialContext, publisher: LocalPublisher, active: readonly KeyDescriptor[], label: string): Promise<PendingCredential> {
  const challenge = randomBase64Url(ctx, 32);
  let registration: Registration;
  try {
    registration = await port(ctx).create({
      challenge,
      // Not the founding handle: an authenticator replaces a credential with the same user handle,
      // and a 16-byte handle is refused by "Use a passkey you already have", which can only rebuild
      // a publisher from its founding key.
      userHandle: randomBase64Url(ctx, 16),
      // The host names the passkey for the device's list (its label); without one, by the publisher.
      userName: label || `Publisher ${publisher.publisherId.slice(0, 8)}`,
      excludeCredentialIds: active.map((k) => k.credentialId),
    });
  } catch (error) {
    return promptFailed(error, 'The passkey was not created, so nothing was added.', 'creation-cancelled');
  }
  let verified: Awaited<ReturnType<typeof verifyRegistration>>;
  try {
    verified = await verifyRegistration(
      {
        credentialId: decodeBase64Url(registration.credentialId),
        clientDataJSON: decodeBase64Url(registration.clientDataJSON),
        authenticatorData: decodeBase64Url(registration.authenticatorData),
        challenge: decodeBase64Url(challenge),
      },
      ctx.profile,
    );
  } catch {
    return fail('INVALID_PROOF', 'the new passkey returned malformed data', { diagnosticCode: 'registration-malformed' });
  }
  if (!verified.ok) return fail('INVALID_PROOF', `the new passkey failed the ${verified.failure} check`, { diagnosticCode: `registration-${verified.failure}` });
  const key: KeyDescriptor = { keyId: await keyIdOf(verified.publicKey), credentialId: registration.credentialId, publicKey: verified.publicKey };
  if (active.some((k) => k.keyId === key.keyId || k.credentialId === key.credentialId)) {
    fail('INVALID_ARGUMENT', 'this passkey is already one of the publisher\'s', { diagnosticCode: 'credential-already-active' });
  }
  return { publisherId: publisher.publisherId, key, label, transports: registration.transports, createdAt: ctx.now() };
}

/** Asks for each proof the transition needs, the new key's acceptance first. */
async function prove(ctx: CredentialContext, pending: PendingTransition, onFailure: (request: ProofRequest, error: unknown) => Promise<never>) {
  const proofs: WebAuthnProof[] = [];
  const ordered = [...pending.requests].sort((a, b) => (a.purpose === b.purpose ? 0 : a.purpose === 'key-accept' ? -1 : 1));
  for (const request of ordered) {
    const { credentialId, ...input } = request;
    try {
      proofs.push(await port(ctx).prove({ purpose: input.purpose, commitmentHash: input.commitmentHash, keyId: input.keyId, nonce: input.nonce }, credentialId));
    } catch (error) {
      await onFailure(request, error);
    }
  }
  return proofs;
}

/** Commits the verified certificate and returns the operation's result. */
async function commit(ctx: CredentialContext, params: Expected, chain: AuthorityCertificate[], credentials: CredentialLabel[], clearPending: boolean): Promise<AuthorityResult> {
  const certificate = chain.at(-1)!;
  const authority = { hash: await recordHash(certificate.body), certificate };
  let { projectRevision } = unwrap(
    await ctx.store.commitAuthority(params.projectId, {
      expectedRevision: params.expectedRevision,
      expectedAuthorityHash: params.expectedAuthorityHash,
      authority,
      credentials,
      clearPending,
    }),
  );
  // Version 2: the identity passkey's value lacks the new epoch until the next write (DESIGN 27.11), so its copy is stale.
  const log = ctx.format === 1 ? undefined : ctx.store.project(params.projectId).log?.();
  // A close taken from a value or a file whose key this history retires is dropped (29.4, MP2-200).
  if (log) {
    const identity = await readIdentity(log);
    const closed = countingCloses(identity.row.closed, chain);
    if (identity.row.passkey === 'current' || closed.length !== identity.row.closed.length) {
      projectRevision = unwrap(await log.commitLog({ publications: [], identity: advance(identity, { ...identity.row, closed, passkey: staler(identity.row.passkey) }) })).projectRevision;
    }
  }
  return { publisherId: params.publisherId, authorityHash: authority.hash, epoch: certificate.body.epoch, projectRevision, authorityChain: chain };
}

export async function addCredential(ctx: CredentialContext, params: Expected & { label: string }): Promise<AuthorityResult> {
  port(ctx);
  const { publisher, active, history } = await current(ctx, params);
  if (active.length >= LIMITS.activeCredentials) {
    fail('SIZE_LIMIT', 'a publisher can have at most 8 passkeys at once; remove one first', {
      diagnosticCode: 'active-key-limit',
      resolution: 'retire-credential',
      limitDetails: { resource: 'active-credentials', measured: active.length, allowed: LIMITS.activeCredentials, unit: 'items' },
    });
  }
  const authorizer = authorizerOf(publisher, active, null);

  const stored = unwrap(await ctx.store.loadPendingCredential(params.projectId));
  const resumed = stored !== null && stored.publisherId === publisher.publisherId && !active.some((k) => k.keyId === stored.key.keyId) ? stored : null;
  const created = resumed ?? (await createCredential(ctx, publisher, active, params.label));
  if (!resumed) unwrap(await ctx.store.savePendingCredential(params.projectId, created));
  const key = created.key;

  const pending = await protocolFailure(() =>
    beginKeyAddition(history, { key, authorizer: authorizer.keyId, createdAt: ctx.now(), profile: ctx.profile, nonce: () => randomBase64Url(ctx, 32), ...historyOptions(ctx) }),
  );
  const proofs = await prove(ctx, pending, async (request, error) => {
    if (request.purpose === 'key-accept' && resumed) {
      unwrap(await ctx.store.savePendingCredential(params.projectId, null));
      return promptFailed(error, 'The passkey from the earlier attempt did not confirm, so it was set aside. Try again to make a new passkey.', 'pending-credential-dropped');
    }
    const which = request.purpose === 'key-accept' ? 'new-passkey-cancelled' : 'approval-cancelled';
    return promptFailed(error, 'The new passkey was created but not added yet. Try again to finish with the same passkey.', which);
  });
  const completed = await protocolFailure(() => completeAuthorityTransition(history, pending, proofs, ctx.profile, historyOptions(ctx)));
  // A resumed addition keeps the name the passkey was made with.
  const label: CredentialLabel = { keyId: key.keyId, label: created.label, transports: created.transports };
  return commit(ctx, params, completed.chain, labelsAfter(publisher, authorizer.keyId, label), true);
}

export async function retireCredential(ctx: CredentialContext, params: Expected & { keyId: string }): Promise<AuthorityResult> {
  port(ctx);
  const { publisher, active, history } = await current(ctx, params);
  if (!active.some((k) => k.keyId === params.keyId)) fail('INVALID_ARGUMENT', 'this passkey is not active', { fieldPath: '/params/keyId', diagnosticCode: 'key-not-active' });
  if (active.length === 1) {
    fail('INVALID_ARGUMENT', "this is the publisher's only passkey; add another before removing it", { fieldPath: '/params/keyId', diagnosticCode: 'last-active-key', resolution: 'add-credential' });
  }
  const authorizer = authorizerOf(publisher, active, params.keyId);
  const pending = await protocolFailure(() =>
    beginKeyRetirement(history, { retire: params.keyId, authorizer: authorizer.keyId, createdAt: ctx.now(), profile: ctx.profile, nonce: () => randomBase64Url(ctx, 32), ...historyOptions(ctx) }),
  );
  const proofs = await prove(ctx, pending, (_, error) => promptFailed(error, 'The passkey did not confirm, so nothing was removed.', 'authorization-cancelled'));
  const completed = await protocolFailure(() => completeAuthorityTransition(history, pending, proofs, ctx.profile, historyOptions(ctx)));
  return commit(ctx, params, completed.chain, labelsAfter(publisher, authorizer.keyId, null), false);
}
