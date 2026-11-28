/**
 * edition.publish (MP-API-011, MP-API-013, MP-PRO-060). The bindings are rechecked before any
 * credential prompt; the returned proof is verified, the bundle assembled and self-inspected,
 * and only then committed through the store's compare-and-commit.
 */
import type { PreparationBinding, ProjectStorePort, PublicationCommit, Receipt } from './ports/store';
import {
  assembleBundle,
  decodeBase64Url,
  encodeBase64Url,
  inspectBundle,
  parseSnapshot,
  parseWebAuthnProof,
  PROTOCOL_ERROR_CODE,
  sha256,
  verifyProof,
  type Bundle,
  type ChallengeInput,
  type WebAuthnProof,
} from '@manifest/protocol';
import { loadProject, projectOf, requirePublisher } from './author-state';
import { fromProtocol, fromStorage, toApiError, unwrap } from './boundary';
import { inertContentPolicy } from './content-policy';
import { randomBase64Url, SignerError, type Host, type SigningRequest } from './deps';
import { ApiFailure, apiError, fail, type ApiError } from './envelope';
import { POLICY_VERSION, type Frozen } from './freeze';
import { encode, exceeded, fitsFile, reservedProof, shareUrl, type Encoded } from './measure';
import { isTerminal, PublishTransaction } from './publish-state';
import { thaw } from './thaw';
import type { PublishResult } from './wire';

/** Why a preparation's bindings no longer hold, or null while it is current. */
export async function staleness(project: ProjectStorePort, binding: PreparationBinding, previousHead: string | null): Promise<string | null> {
  const { metadata, publisher } = await loadProject(project);
  if (binding.policyVersion !== POLICY_VERSION) return 'policy-changed';
  if (publisher?.selectedAuthorityHash !== binding.authorityHash) return 'authority-changed';
  if (metadata.selectedSnapshotHash !== binding.expectedHead) return 'head-changed';
  if (binding.draftId !== null) {
    const draft = unwrap(await project.loadDraft(binding.draftId));
    if (draft?.revision !== binding.draftRevision) return 'draft-changed';
  }
  for (const { publicationId, revision } of binding.settingsRevisions) {
    const publication = unwrap(await project.loadPublication(publicationId));
    if (publication?.settingsRevision !== revision) return 'settings-changed';
    if (publication.head !== previousHead) return 'head-changed';
  }
  // The store compares the project revision at commit, so any other authoring write is stale too.
  if (metadata.revision !== binding.projectRevision) return 'project-changed';
  return null;
}

/** The API failure for what a Signer threw (deps.ts SignerError, or an ApiFailure as it is); anything else reads as a cancelled prompt. */
export function signerFailure(error: unknown): never {
  // A signer that found the preparation stale after its approval (CP-02-A) says so as STALE_PREPARATION.
  if (error instanceof ApiFailure) throw error;
  if (error instanceof SignerError && error.reason === 'unavailable') fail('PASSKEY_UNAVAILABLE', 'the credential is unavailable', { diagnosticCode: 'CREDENTIAL_UNAVAILABLE' });
  if (error instanceof SignerError && error.reason === 'interaction-required') {
    fail('INTERACTION_REQUIRED', 'this credential needs approval, and no approver could be asked; the draft and preparation are kept', { diagnosticCode: 'approval-unavailable', resolution: 'approve-at-terminal' });
  }
  return fail('PASSKEY_CANCELLED', 'the passkey prompt was cancelled or failed; the draft is unchanged', { diagnosticCode: 'PASSKEY_CANCELLED' });
}

export const stale = (reason: string): never => fail('STALE_PREPARATION', `the preparation is out of date (${reason})`, { diagnosticCode: reason });

/** Sizes measured with a reserved proof, for preparation estimates. */
export async function estimate(frozen: Frozen, readerOrigin: string): Promise<Encoded> {
  const placeholder = await reservedProof(frozen.prepared.snapshotHash, frozen.signingKey);
  return encode(assembleBundle(frozen.prepared, placeholder), readerOrigin, frozen.edition.hash);
}

/** SIZE_LIMIT for the first exceeded bound, pointing to file export when that would fit. */
export function sizeFailure(encoded: Encoded, format: 'url' | 'file', measured: 'estimated' | 'final'): ApiError | null {
  const [limit] = exceeded(encoded, format);
  if (!limit) return null;
  const toFile = format === 'url' && fitsFile(encoded);
  return apiError('SIZE_LIMIT', `${measured} ${limit.resource} is ${limit.measured} ${limit.unit}, above ${limit.allowed}`, {
    fieldPath: '/params/outputFormat',
    diagnosticCode: limit.resource,
    resolution: toFile ? 'export-as-file' : 'reduce-input',
    limitDetails: limit,
  });
}

type Signed = { bundle: Bundle; encoded: Encoded };

export class Publisher {
  /** Verified envelopes whose commit failed recoverably (MP-API-011), by project and preparation. */
  private readonly signed = new Map<string, Signed>();
  private readonly discarded = new Set<string>();
  private readonly lanes = new Map<string, Promise<unknown>>();

  constructor(private readonly deps: Host) {}

  isDiscarded = (projectId: string, preparationId: string) => this.discarded.has(`${projectId}/${preparationId}`);

  discard(projectId: string, preparationId: string) {
    this.discarded.add(`${projectId}/${preparationId}`);
    this.signed.delete(`${projectId}/${preparationId}`);
  }

  /**
   * One ceremony at a time per workspace; a second call waits and then sees the first's receipt.
   * The lanes order this service's calls, and the store's lease orders every process's.
   */
  exclusive<T>(projectId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.lanes.get(projectId) ?? Promise.resolve();
    const project = projectOf(this.deps.store, projectId);
    const leased = async () => (project.ceremony ? unwrap(await project.ceremony(run)) : run());
    const next = previous.then(leased, leased);
    this.lanes.set(projectId, next.catch(() => {}));
    return next;
  }

  publish(projectId: string, preparationId: string, requestId: string): Promise<PublishResult> {
    return this.exclusive(projectId, async () => {
      const project = projectOf(this.deps.store, projectId);
      const receipt = unwrap(await project.loadReceipt(requestId));
      if (receipt) {
        if (receipt.preparationId !== preparationId) {
          fail('REQUEST_CONFLICT', 'this requestId already published another preparation', { diagnosticCode: 'request-reused' });
        }
        return this.resultOf(project, receipt);
      }
      // MP-LOC-003: a committed preparation returns its receipt under a new requestId too, so a
      // retry after an unseen commit gets the published result instead of a second prompt.
      const committed = unwrap(await project.loadReceiptOfPreparation(preparationId));
      if (committed) return this.resultOf(project, committed);
      const key = `${projectId}/${preparationId}`;
      if (this.discarded.has(key)) stale('preparation-discarded');
      const stored = unwrap(await project.loadPreparation(preparationId)) ?? stale('preparation-not-found');
      const frozen = await thaw(this.deps.store, (await requirePublisher(project)).publisher, stored);
      return this.run(project, projectId, key, frozen, requestId);
    });
  }

  private async run(project: ProjectStorePort, projectId: string, key: string, frozen: Frozen, requestId: string): Promise<PublishResult> {
    const tx = new PublishTransaction(frozen.preparationId, this.deps.onPublishState);
    try {
      const reason = await staleness(project, frozen.binding, frozen.edition.record.previous);
      if (reason) stale(reason);
      let signed = this.signed.get(key);
      if (!signed) {
        const tooLarge = sizeFailure(await estimate(frozen, this.deps.readerOrigin), frozen.binding.outputFormat, 'estimated');
        if (tooLarge) throw new ApiFailure(tooLarge);
        signed = await this.sign(tx, projectId, frozen);
      }
      tx.to({ phase: 'committing' });
      const outcome = await project.commitPublication(await commitOf(frozen, signed, requestId));
      if (outcome.kind === 'storage-error') {
        this.signed.set(key, signed);
        const error = { ...fromStorage(outcome), resolution: 'retry-commit' };
        tx.to({ phase: 'signed-uncommitted', error });
        throw new ApiFailure(error);
      }
      this.signed.delete(key);
      const result = await this.resultOf(project, unwrap(outcome).receipt);
      tx.to({ phase: 'published', result });
      return result;
    } catch (error) {
      if (!isTerminal(tx.state.phase)) tx.to({ phase: 'failed', error: toApiError(error) });
      throw error;
    }
  }

  private async sign(tx: PublishTransaction, projectId: string, frozen: Frozen): Promise<Signed> {
    const { prepared, signingKey, binding, edition } = frozen;
    const challenge: ChallengeInput = Object.freeze({
      purpose: 'snapshot',
      commitmentHash: prepared.snapshotHash,
      keyId: signingKey.keyId,
      nonce: randomBase64Url(this.deps, 32),
    });
    const request: SigningRequest = Object.freeze({
      operation: 'edition.publish',
      projectId,
      preparationId: frozen.preparationId,
      publisherId: edition.record.publisherId,
      publicationId: edition.record.publicationId,
      editionId: edition.hash,
      snapshotHash: prepared.snapshotHash,
      authorityHash: binding.authorityHash,
      keyId: signingKey.keyId,
      outputFormat: binding.outputFormat,
    });
    tx.to({ phase: 'awaiting-proof', challenge });
    let returned: unknown;
    try {
      returned = await this.deps.signer(challenge, request);
    } catch (error) {
      signerFailure(error);
    }

    tx.to({ phase: 'verifying' });
    let proof: WebAuthnProof;
    try {
      proof = parseWebAuthnProof(returned);
    } catch {
      return fail('INVALID_PROOF', 'the signer returned a malformed proof', { diagnosticCode: 'proof-malformed' });
    }
    if (proof.nonce !== challenge.nonce) fail('INVALID_PROOF', 'the proof answers another challenge', { diagnosticCode: 'proof-mismatch' });
    const verified = await verifyProof(proof, { purpose: 'snapshot', commitmentHash: prepared.snapshotHash, key: signingKey }, this.deps.profile);
    if (!verified.ok) {
      fail('INVALID_PROOF', `the proof failed verification (${verified.failure})`, { diagnosticCode: PROTOCOL_ERROR_CODE[verified.failure] });
    }

    const bundle = assembleBundle(prepared, proof);
    const encoded = await encode(bundle, this.deps.readerOrigin, frozen.edition.hash);
    const tooLarge = sizeFailure(encoded, binding.outputFormat, 'final');
    if (tooLarge) throw new ApiFailure(tooLarge);
    const inspection = await inspectBundle({ form: 'file', bytes: encoded.compressed }, { profile: this.deps.profile, contentPolicy: inertContentPolicy });
    if (inspection.status !== 'verified') throw new ApiFailure(fromProtocol(inspection.error));
    return { bundle, encoded };
  }

  async resultOf(project: ProjectStorePort, receipt: Receipt): Promise<PublishResult> {
    const snapshot = unwrap(await project.loadSnapshot(receipt.snapshotHash));
    if (!snapshot) return fail('MISSING_CONTENT', 'the committed snapshot is not stored', { diagnosticCode: 'snapshot-missing' });
    const bytes = decodeBase64Url(receipt.outputBytes);
    const url = receipt.outputFormat === 'url' ? shareUrl(this.deps.readerOrigin, bytes, receipt.selectedEditionId) : null;
    return {
      preparationId: receipt.preparationId,
      snapshotHash: receipt.snapshotHash,
      editionId: receipt.editionId,
      manifestHash: parseSnapshot(snapshot.stored.snapshot).manifestHash,
      outputFormat: receipt.outputFormat,
      url,
      bundleBytes: receipt.outputBytes,
      compressedByteLength: bytes.length,
      urlCharacters: url?.length ?? null,
      projectRevision: receipt.committedRevision,
      receiptId: receipt.requestId,
    };
  }
}

/** The store commit, built only from the frozen preparation and its verified envelope. */
async function commitOf(frozen: Frozen, { bundle, encoded }: Signed, requestId: string): Promise<PublicationCommit> {
  const { binding, prepared, edition } = frozen;
  const publicationId = edition.record.publicationId;
  return {
    preparationId: frozen.preparationId,
    requestId,
    expected: {
      projectRevision: binding.projectRevision,
      draft: binding.draftId === null ? null : { id: binding.draftId, revision: binding.draftRevision! },
      publications: binding.settingsRevisions.map(({ publicationId: id, revision }) => ({
        publicationId: id,
        settingsRevision: revision,
        head: edition.record.previous,
      })),
    },
    records: prepared.records.map(({ hash, record }) => ({ hash, record })),
    snapshot: {
      hash: prepared.snapshotHash,
      stored: {
        snapshot: prepared.snapshot,
        authorization: bundle.authorization,
        authorityChain: prepared.authorityChain,
        recordProofs: prepared.records.map(({ hash, proof }) => ({ hash, proof })),
      },
    },
    heads: [{ publicationId, head: edition.hash, frozenPublicationHash: edition.record.publicationHash }],
    output: {
      editionId: edition.hash,
      outputFormat: binding.outputFormat,
      outputBytes: encodeBase64Url(encoded.compressed),
      outputDigest: encodeBase64Url(await sha256(encoded.compressed)),
      selectedEditionId: edition.hash,
    },
  };
}

