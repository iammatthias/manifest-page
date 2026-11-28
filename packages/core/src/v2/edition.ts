/**
 * edition.prepare, preparation.read, edition.discardPreparation and edition.publish on version 2
 * (DESIGN.md sections 3, 4, 6, 14, 27). Prepare freezes the draft's edition as leaf size + 1 of its
 * publication's log, builds the next head from the right edge alone, and the ceremony: the head's
 * challenge for the identity key this browser signs with, and the whole value to write in the same
 * get(). Publish takes the proof, checks that it answers that ceremony and that nothing it was built
 * on moved, verifies it under the last epoch of the key history and commits.
 * Every version 1 rule stays: receipt replay by requestId and by preparation, REQUEST_CONFLICT,
 * staleness rechecked, a signed-uncommitted retry without a second prompt, discard, and one
 * ceremony at a time.
 */
import {
  canonicalize,
  compareDigests,
  decodeBase64Url,
  encodeBase64Url,
  sha256,
  type AssetRecord,
  type DocumentRecord,
  type EditionRecord,
  type PublicationRecord,
  type PublisherRecord,
  type SourceRecord,
} from '@manifest/protocol';
import {
  decodeLinkTransport,
  encodeLinkUrl,
  headHash,
  leafHash,
  peaks,
  recordHash2,
  Subtrees,
  type EditionRecord2,
  type Head,
  type PublicationRecord2,
  type WebAuthnProof2,
} from '@manifest/protocol/v2';
import { loadProject, projectOf, readAuthorState, requireRecord } from '../author-state';
import { fromStorage, toApiError, unwrap } from '../boundary';
import { compileDraft } from '../compile';
import type { Host } from '../deps';
import { ApiFailure, fail, type ApiError } from '../envelope';
import { blockersOf, POLICY_VERSION } from '../freeze';
import { sizeDiagnostics } from '../measure';
import type { HeadBinding, HeadPreparation, HeadReceipt, IdentityRow, LogRow, ProjectLogPort, PublicationLogState } from '../ports/log';
import type { HashedRecord, ProjectStorePort, ProtocolRecord } from '../ports/store';
import { sizeFailure, type Publisher } from '../publish';
import { isTerminal, PublishTransaction } from '../publish-state';
import type { BlockedPreparation, Diagnostic, OutputFormat } from '../wire';
import type { CommitParams, HeadCeremony } from './ceremony';
import { expiresAtOf, pruneExpired, type Expires } from './expiry';
import { advance, lastAuthority, publisherOf, readIdentity, wroteUncommitted, type PublisherContext } from './identity';
import { editionLink, fileBytes, measureLink, reservedHeadProof, selfInspect, type Measured, type Signed } from './link';
import { committedWrite, digestOf, namedRows, nextDeleted, sessionFor, writeFor } from './value';
import { nextRevision } from './revision';
import { answering, copyOf, headCeremony, heldCeremony, hold, release, stale, verifyHead } from './sign';
import { appendLeaf, heldSubtrees, listed, loadLog, loadRecord2, logOf, nextPublicationRecord, requirePublication2, requireRecord2, signedState } from './state';
import { coversOf } from './covers';
import { deletedTitles, gateUnsigned, type UnsignedInput } from './unsigned';
import { imageDiagnostics } from '../assets';
import { validateInertHtml } from '@manifest/content';

export type HeadPreview = { verification: 'unsigned-preparation'; head: Head; records: HashedRecord[]; selectedEditionId: string };

export type HeadPreparationResult = {
  preparationId: string;
  headHash: string;
  publicationId: string;
  editionId: string;
  /** The new edition's number, which is also the new head's size. */
  sequence: number;
  revision: number;
  outputFormat: OutputFormat;
  /** Null when the link would exceed the URL bounds. */
  estimatedUrlCharacters: number | null;
  estimatedCompressedBytes: number;
  canonicalLinkBytes: number;
  requiresInteraction: true;
  state: 'ready' | 'stale';
  preview: HeadPreview;
  diagnostics: Diagnostic[];
};

/**
 * The draft's next head would also sign what no proven head here covers (DESIGN 29.3 item 4): nothing
 * is frozen and no ceremony is held. Prepared again with `acceptUnsigned` equal to `accept`, it is.
 */
export type UnsignedPreparation = { state: 'unsigned'; preparationId: null; diagnostics: Diagnostic[] } & UnsignedInput;

/** A publishable draft has its ceremony (one get() on the identity key signs the head and writes the value), unless the head would sign unsigned input. */
export type HeadPrepareData = (HeadPreparationResult & { ceremony: HeadCeremony }) | BlockedPreparation | UnsignedPreparation;

export type HeadPublishResult = {
  preparationId: string;
  headHash: string;
  publicationId: string;
  editionId: string;
  sequence: number;
  outputFormat: OutputFormat;
  url: string | null;
  /** Base64url of the `.manifest` file bytes, which are also the URL payload. */
  linkBytes: string;
  compressedByteLength: number;
  urlCharacters: number | null;
  projectRevision: number;
  receiptId: string;
};

export type HeadPrepareParams = {
  projectId: string;
  draftId: string;
  expectedRevision: number;
  includeSource: boolean;
  outputFormat: OutputFormat;
  expires?: Expires | undefined;
  /** The `accept` an earlier prepare returned: the caller showed that unsigned input and the person accepted it. */
  acceptUnsigned?: string | undefined;
};
export type HeadPreparationParams = { projectId: string; preparationId: string };
export type HeadPublishParams = HeadPreparationParams & CommitParams;

/** MP-LOC-003 for heads: Base64url SHA-256 of `manifest:preparation:2`, NUL, and the JCS binding. */
const preparationIdOf = async (binding: HeadBinding) =>
  encodeBase64Url(await sha256(new TextEncoder().encode(`manifest:preparation:2\u0000${canonicalize(binding)}`)));

const hashed = async (record: unknown): Promise<HashedRecord> => ({ hash: await recordHash2(record as never), record: record as ProtocolRecord });

/** The subtrees of the appended tree that a link to its newest edition needs: the old peaks and the new leaf. */
async function appendedSubtrees(previous: PublicationLogState | null, head: Head, editionHash: string): Promise<Subtrees> {
  const subtrees = new Subtrees(head.size, decodeBase64Url(head.root));
  if (previous) peaks(previous.continuation.head.size).forEach((range, i) => subtrees.learn(range, decodeBase64Url(previous.continuation.edge[i]!)));
  subtrees.learn({ start: head.size - 1, size: 1 }, await leafHash(decodeBase64Url(editionHash)));
  return subtrees;
}

export async function prepareHead(deps: Pick<Host, 'store' | 'compile' | 'now' | 'readerOrigin' | 'random' | 'pointerBudget' | 'session'>, transactions: Publisher, params: HeadPrepareParams): Promise<HeadPrepareData> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  // Before every write the device drops what its own clock says is due, so the value never carries it (MP2-156).
  await pruneExpired(log, deps.now);
  const state = await readAuthorState(deps.store, project, params.draftId);
  const { draft, publisher } = state;
  if (draft.revision !== params.expectedRevision) {
    fail('STALE_REVISION', `the draft is at revision ${draft.revision}`, { fieldPath: '/params/expectedRevision', diagnosticCode: 'stale-revision' });
  }
  const compiled = await compileDraft(deps.compile, draft.markdown, draft.assetHashes);
  const blockers = blockersOf(draft, compiled);
  // Version 2 has no manifest to resolve a link to another edition against (link.ts inertLinkPolicy), so refuse it here, before any prompt.
  const validated = compiled.ok ? validateInertHtml(compiled.html) : null;
  if (validated?.ok && validated.editionHashes.length > 0) {
    blockers.push({ code: 'edition-link-unsupported', message: 'Links to other issues cannot be published in the new format yet. Remove them to publish.', fieldPath: '/markdown', severity: 'error' });
  }
  if (!compiled.ok || blockers.length > 0) return { state: 'blocked', preparationId: null, diagnostics: blockers };

  const local = state.publications.get(draft.publicationId) ?? fail('STALE_REVISION', "the draft's publication no longer exists", { diagnosticCode: 'publication-missing' });
  const identity = await readIdentity(log);
  const previous = identity.logs.get(local.publicationId) ?? null;
  const context = await publisherOf(deps, project);
  // No write to a passkey without a read of that passkey that still counts (MP2-227): refused before anything is prepared.
  sessionFor(deps, context, identity, context.key.credentialId);
  // V4: the next entry names the newest as `previous`, so it must be the tree's own last leaf, not a value's bare word for it.
  if (previous && !(await newestBound(log, previous))) {
    fail('INVALID_ARGUMENT', "this browser cannot tell this publication's newest issue from what it holds: open its newest link first", { fieldPath: '/params/draftId', diagnosticCode: 'newest-unverified', resolution: 'adopt-newest-link' });
  }
  const gate = previous ? await gateUnsigned(deps.store, log, previous, context.chain, local, params.acceptUnsigned) : null;
  if (gate?.waiting) return { state: 'unsigned', preparationId: null, diagnostics: [], ...gate.waiting };
  const accepted = gate?.accepted ?? null;
  const prior: PublicationRecord | PublicationRecord2 | null =
    previous?.continuation.publication ?? (local.frozenPublicationHash ? await requireRecord2(deps.store, local.frozenPublicationHash, 'publication') : null);
  const publication = await nextPublicationRecord(local, publisher.publisherId, prior);
  const publicationHash = await recordHash2(publication);

  const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: compiled.html };
  const source: SourceRecord | null = params.includeSource ? { v: 1, kind: 'source', mediaType: 'text/markdown', dialect: 'manifest-markdown/1', text: draft.markdown } : null;
  const assetHashes = [...compiled.assetHashes].sort(compareDigests);
  const assets: AssetRecord[] = [];
  for (const hash of assetHashes) assets.push(await requireRecord(deps.store, hash, 'asset'));
  const size = previous?.continuation.head.size ?? 0;
  const createdAt = deps.now();
  // Absent means forever: the member is not written at all, never null (MP2-153).
  const expiresAt = expiresAtOf(params.expires, local.expiry, createdAt);
  const edition: EditionRecord2 = {
    v: 1,
    kind: 'edition',
    publisherId: publisher.publisherId,
    publicationId: local.publicationId,
    sequence: size + 1,
    previous: previous?.continuation.newest ?? null,
    title: draft.title,
    createdAt,
    publicationHash,
    documentHash: await recordHash2(document),
    assetHashes,
    sourceHash: source ? await recordHash2(source) : null,
    ...(expiresAt === null ? {} : { expiresAt }),
  };
  const editionHash = await recordHash2(edition);
  const appended = await appendLeaf(size, previous?.continuation.edge ?? [], editionHash);
  const deletions = previous ? await nextDeleted(log, previous, context.chain) : [];
  const head: Head = {
    v: 2,
    kind: 'head',
    publisherId: publisher.publisherId,
    publicationId: local.publicationId,
    publicationHash,
    revision: nextRevision(previous?.continuation.head.revision ?? 0, 'head'),
    size: appended.size,
    root: appended.root,
    createdAt: edition.createdAt,
    // MP2-201: the head names every entry deleted here, so this signature signs the deletions.
    ...(await digestOf(deletions)),
  };
  const next: PublicationLogState = {
    continuation: { v: 3, head, authorization: null, publication, edge: appended.edge, newest: editionHash, ...listed(deletions) },
    held: previous?.held ?? { from: 0, previous: null, pieces: [] },
    origin: previous?.origin ?? { kind: 'published' },
    proven: previous?.proven ?? null,
    // A head made here is no head a value vouched for.
    vouched: null,
  };
  const binding: HeadBinding = {
    headHash: await headHash(head),
    publicationId: local.publicationId,
    draftId: draft.id,
    draftRevision: draft.revision,
    projectRevision: state.metadata.revision,
    settingsRevision: local.settingsRevision,
    authorityHash: publisher.selectedAuthorityHash,
    expectedHead: previous ? await headHash(previous.continuation.head) : null,
    policyVersion: POLICY_VERSION,
    outputFormat: params.outputFormat,
  };
  const newRecords = [...(prior?.v === 2 && (await recordHash2(prior)) === publicationHash ? [] : [publication]), document, edition, ...assets, ...(source ? [source] : [])];
  const preparation: HeadPreparation = {
    preparationId: await preparationIdOf(binding),
    binding,
    records: await Promise.all(newRecords.map(hashed)),
    next,
    rows: [{ sequence: edition.sequence, editionHash, ...(expiresAt === null ? {} : { expiresAt }) }],
    createdAt: edition.createdAt,
  };
  unwrap(await log.saveHeadPreparation(preparation));
  const thawed = await thawHead(deps, project, log, preparation);
  const result = preparationResult(thawed, await estimate(thawed, deps), 'ready');
  const value = await writeFor(deps, log, context, identity, context.key.credentialId, { state: next, rows: preparation.rows, records: preparation.records });
  const ceremony = hold(transactions, {
    kind: 'publish',
    // What this signature covers besides the new entry, from the records the head was built on (29.3 item 9).
    ceremony: await headCeremony(deps, 'publish', context.key, context.chain, head, value.write, coversOf(publication, previous?.continuation.publication ?? null, head.size, accepted, await deletedTitles(deps.store, accepted))),
    projectId: params.projectId,
    serial: identity.row.serial,
    authorityHash: context.publisher.selectedAuthorityHash,
    copy: value.copy,
    own: value.own,
    head,
    expectedHead: binding.expectedHead,
    preparationId: preparation.preparationId,
  });
  // An attached image the text no longer shows is left out of the edition, and said so.
  const unused = draft.assetHashes.some((hash) => !assetHashes.includes(hash));
  const warnings = unused ? imageDiagnostics(draft).filter((d) => d.code === 'image-unused') : [];
  return { ...result, ceremony, diagnostics: [...(await repeatDiagnostics(deps, edition)), ...warnings, ...result.diagnostics] };
}

/**
 * Whether the log's newest leaf is bound to its tree (V4): a held row at the head's size, or the leaf
 * derived from the right edge and pieces alone. A value's `last` with no run over an even size is
 * bound to nothing, so publishing on it would name a forged `previous`.
 */
async function newestBound(log: ProjectLogPort, state: PublicationLogState): Promise<boolean> {
  const { head, newest, edge } = state.continuation;
  if (head.size === 0 || newest === null) return head.size === 0;
  const [row] = unwrap(await log.readRows(head.publicationId, head.size, head.size));
  if (row?.editionHash === newest) return true;
  const subtrees = await heldSubtrees({ ...state.continuation, edge }, state.held.pieces, []);
  const leaf = await subtrees.subtree({ start: head.size - 1, size: 1 });
  return leaf !== null && encodeBase64Url(leaf) === encodeBase64Url(await leafHash(decodeBase64Url(newest)));
}

/**
 * The version 1 warning when the new edition repeats the one it follows. The previous edition is
 * read only when it is held: a publication taken from a passkey value may have no earlier records.
 */
async function repeatDiagnostics(deps: Pick<Host, 'store'>, edition: EditionRecord): Promise<Diagnostic[]> {
  if (edition.previous === null) return [];
  const head = await loadRecord2(deps.store, edition.previous, 'edition');
  if (!head) return [];
  const same =
    head.title === edition.title &&
    head.publicationHash === edition.publicationHash &&
    head.documentHash === edition.documentHash &&
    head.sourceHash === edition.sourceHash &&
    canonicalize(head.assetHashes) === canonicalize(edition.assetHashes);
  if (!same) return [];
  return [{ code: 'repeats-latest-edition', message: `This is the same as No. ${head.sequence}. Publishing it adds an identical issue.`, fieldPath: null, severity: 'warning' }];
}

/** A stored preparation with everything publish needs, read back from the store. */
type Thawed = {
  preparation: HeadPreparation;
  previous: PublicationLogState | null;
  context: PublisherContext;
  signed: { head: Head; publisher: PublisherRecord; publication: PublicationRecord2 };
  entry: { edition: EditionRecord; document: DocumentRecord; assets: AssetRecord[]; publication: PublicationRecord2; source: SourceRecord | null };
  editionHash: string;
};

async function thawHead(deps: Pick<Host, 'store'>, project: ProjectStorePort, log: ProjectLogPort, preparation: HeadPreparation): Promise<Thawed> {
  const context = await publisherOf(deps, project);
  const byHash = new Map(preparation.records.map(({ hash, record }) => [hash, record as unknown]));
  const row = preparation.rows[0] ?? fail('INTERNAL_ERROR', 'a head preparation names no edition', { diagnosticCode: 'preparation-malformed' });
  const edition = byHash.get(row.editionHash) as EditionRecord;
  const fromRecords = <T>(hash: string, load: () => Promise<T>) => (byHash.has(hash) ? Promise.resolve(byHash.get(hash) as T) : load());
  const { continuation } = preparation.next;
  return {
    preparation,
    previous: await loadLog(log, preparation.binding.publicationId),
    context,
    signed: { head: continuation.head, publisher: context.record, publication: continuation.publication },
    entry: {
      edition,
      document: await fromRecords(edition.documentHash, () => requireRecord(deps.store, edition.documentHash, 'document')),
      assets: await Promise.all(edition.assetHashes.map((h) => fromRecords(h, () => requireRecord(deps.store, h, 'asset')))),
      publication: await fromRecords(edition.publicationHash, () => requirePublication2(deps.store, edition.publicationHash)),
      source: edition.sourceHash === null ? null : await fromRecords(edition.sourceHash, () => requireRecord(deps.store, edition.sourceHash!, 'source')),
    },
    editionHash: row.editionHash,
  };
}

/** The link to the new edition under `authorization`, with the whole key history this browser holds (27.11). */
async function linkFor(thawed: Thawed, authorization: WebAuthnProof2) {
  const subtrees = await appendedSubtrees(thawed.previous, thawed.signed.head, thawed.editionHash);
  const material: Signed = { ...thawed.signed, authorityChain: thawed.context.chain, authorization };
  return editionLink(material, subtrees, thawed.entry);
}

/** Sizes measured before the passkey is asked: the link with a reserved head proof of the real maximum size (MP-API-012) by the key this browser signs with. */
async function estimate(thawed: Thawed, deps: Pick<Host, 'readerOrigin'>): Promise<Measured> {
  return measureLink(await linkFor(thawed, await reservedHeadProof(thawed.preparation.binding.headHash, thawed.context.key)), deps.readerOrigin);
}

function preparationResult(thawed: Thawed, measured: Measured, state: HeadPreparationResult['state']): HeadPreparationResult {
  const { preparation } = thawed;
  const { binding } = preparation;
  return {
    preparationId: preparation.preparationId,
    headHash: binding.headHash,
    publicationId: binding.publicationId,
    editionId: thawed.editionHash,
    sequence: thawed.entry.edition.sequence,
    revision: thawed.signed.head.revision,
    outputFormat: binding.outputFormat,
    estimatedUrlCharacters: measured.urlFits ? measured.url.length : null,
    estimatedCompressedBytes: measured.compressed.length,
    canonicalLinkBytes: measured.canonicalBytes,
    requiresInteraction: true,
    state,
    preview: { verification: 'unsigned-preparation', head: thawed.signed.head, records: preparation.records, selectedEditionId: thawed.editionHash },
    diagnostics: sizeDiagnostics(measured, binding.outputFormat, thawed.entry.assets.length > 0),
  };
}

/** Why a head preparation's bindings no longer hold, or null while it is current. */
async function staleness(project: ProjectStorePort, previous: PublicationLogState | null, binding: HeadBinding): Promise<string | null> {
  const { metadata, publisher } = await loadProject(project);
  if (binding.policyVersion !== POLICY_VERSION) return 'policy-changed';
  if (publisher?.selectedAuthorityHash !== binding.authorityHash) return 'authority-changed';
  if ((previous ? await headHash(previous.continuation.head) : null) !== binding.expectedHead) return 'head-changed';
  if (binding.draftId !== null) {
    const draft = unwrap(await project.loadDraft(binding.draftId));
    if (draft?.revision !== binding.draftRevision) return 'draft-changed';
  }
  const publication = unwrap(await project.loadPublication(binding.publicationId));
  if (publication?.settingsRevision !== binding.settingsRevision) return 'settings-changed';
  if (metadata.revision !== binding.projectRevision) return 'project-changed';
  return null;
}

export async function readHeadPreparation(deps: Pick<Host, 'store' | 'readerOrigin'>, publisher: Publisher, params: HeadPreparationParams): Promise<HeadPreparationResult> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  const stored = publisher.isDiscarded(params.projectId, params.preparationId) ? null : unwrap(await log.loadHeadPreparation(params.preparationId));
  if (!stored) return fail('STALE_PREPARATION', 'no such preparation', { fieldPath: '/params/preparationId', diagnosticCode: 'preparation-not-found' });
  const thawed = await thawHead(deps, project, log, stored);
  const reason = await staleness(project, thawed.previous, stored.binding);
  return preparationResult(thawed, await estimate(thawed, deps), reason ? 'stale' : 'ready');
}

export async function discardHeadPreparation(deps: Pick<Host, 'store'>, publisher: Publisher, params: HeadPreparationParams): Promise<{ discarded: boolean }> {
  if (publisher.isDiscarded(params.projectId, params.preparationId)) return { discarded: false };
  const stored = unwrap(await logOf(projectOf(deps.store, params.projectId)).loadHeadPreparation(params.preparationId));
  if (!stored) return { discarded: false };
  publisher.discard(params.projectId, params.preparationId);
  return { discarded: true };
}

/**
 * Whether a ceremony handed out is still one a commit would take (MP-ACT-004, MP-API-009): held here,
 * for this preparation, and built on what the project holds now. A signer asks after the approval and
 * before the assertion, so a preparation that changed or was replaced while the review was shown is
 * never signed. It reads only, and checks what publishHead and commitCeremony refuse first; they
 * check again at the commit. Null when current, else the STALE_PREPARATION error a commit would return.
 */
export async function ceremonyCurrent(deps: Pick<Host, 'store'>, transactions: Publisher, projectId: string, ceremonyId: string, preparationId: string | null): Promise<ApiError | null> {
  try {
    const held = heldCeremony(transactions, projectId, ceremonyId, ['publish', 'sign', 'close']);
    const project = projectOf(deps.store, projectId);
    const log = logOf(project);
    const identity = await readIdentity(log);
    if (identity.row.serial !== held.serial) stale('identity-moved');
    if (held.kind === 'publish') {
      if (held.preparationId !== preparationId) stale('ceremony-of-another-preparation');
      if (transactions.isDiscarded(projectId, held.preparationId)) stale('preparation-discarded');
      const stored = unwrap(await log.loadHeadPreparation(held.preparationId)) ?? stale('preparation-not-found');
      const reason = await staleness(project, await loadLog(log, stored.binding.publicationId), stored.binding);
      if (reason) stale(reason);
    } else {
      if ((await publisherOf(deps, project)).publisher.selectedAuthorityHash !== held.authorityHash) stale('authority-changed');
      if (held.kind === 'sign') {
        const state = identity.logs.get(held.ceremony.publicationId!);
        if (!state || (await headHash(state.continuation.head)) !== held.expectedHead) stale('head-changed');
        if ((unwrap(await project.loadPublication(held.ceremony.publicationId!))?.settingsRevision ?? null) !== held.settingsRevision) stale('settings-changed');
      }
    }
    return null;
  } catch (error) {
    if (error instanceof ApiFailure) return error.error;
    throw error;
  }
}

/** A verified proof whose commit failed recoverably: retried without a second prompt while the identity row has not moved. */
type SignedOutput = { proof: WebAuthnProof2; bytes: Uint8Array; serial: number; state: PublicationLogState; passkey: IdentityRow['passkey']; values: IdentityRow['values'] };

/** Verified proofs whose commit failed recoverably, per service, by ceremony. */
const UNCOMMITTED = new WeakMap<Publisher, Map<string, SignedOutput>>();

export function publishHead(deps: Host, transactions: Publisher, params: HeadPublishParams, requestId: string): Promise<HeadPublishResult> {
  const { projectId, preparationId } = params;
  return transactions.exclusive(projectId, async () => {
    const project = projectOf(deps.store, projectId);
    const log = logOf(project);
    // A receipt answers first, so a reload that retries a publish already committed costs nothing.
    const receipt = unwrap(await log.loadHeadReceipt(requestId));
    if (receipt) {
      if (receipt.preparationId !== preparationId) fail('REQUEST_CONFLICT', 'this requestId already published another preparation', { diagnosticCode: 'request-reused' });
      return headResultOf(deps, receipt);
    }
    const committed = unwrap(await log.loadHeadReceiptOfPreparation(preparationId));
    if (committed) return headResultOf(deps, committed);
    // S3: every refusal after a get() that wrote leaves the passkey holding a value this browser did not commit, so the copy
    // is stale. A ceremony this browser no longer holds is taken as one to its own passkey. A signed edition whose commit
    // hit a storage error is kept for retry-commit, so nothing moves the identity serial under it.
    let own = true;
    let retryable = false;
    try {
      if (transactions.isDiscarded(projectId, preparationId)) stale('preparation-discarded');
      const stored = unwrap(await log.loadHeadPreparation(preparationId)) ?? stale('preparation-not-found');
      const held = heldCeremony(transactions, projectId, params.ceremonyId, ['publish']);
      own = held.own;
      if (held.kind !== 'publish' || held.preparationId !== preparationId) return stale('ceremony-of-another-preparation');
      const uncommitted = UNCOMMITTED.get(transactions) ?? new Map<string, SignedOutput>();
      UNCOMMITTED.set(transactions, uncommitted);

      const tx = new PublishTransaction(preparationId, deps.onPublishState);
      try {
        tx.to({ phase: 'verifying' });
        const identity = await readIdentity(log);
        // A ceremony built on an identity row that has since moved is stale: prepare again.
        const thawed = await thawHead(deps, project, log, stored);
        const reason = identity.row.serial !== held.serial ? 'identity-moved' : await staleness(project, thawed.previous, stored.binding);
        if (reason) {
          uncommitted.delete(held.ceremony.ceremonyId);
          release(transactions, held.ceremony.ceremonyId);
          stale(reason);
        }
        let output = uncommitted.get(held.ceremony.ceremonyId);
        if (!output) {
          const proof = answering(held.ceremony as HeadCeremony, params.proof);
          await verifyHead(held.head, proof, thawed.context.chain, await lastAuthority(thawed.context.record, thawed.context.chain, deps.profile), deps.profile);
          const link = await linkFor(thawed, proof);
          const tooLarge = sizeFailure(await measureLink(link, deps.readerOrigin), stored.binding.outputFormat, 'final');
          if (tooLarge) throw new ApiFailure(tooLarge);
          const bytes = await fileBytes(link);
          await selfInspect(deps, bytes, Date.parse(thawed.signed.head.createdAt));
          const { next } = stored;
          const state = signedState(next, proof);
          output = { proof, bytes, serial: identity.row.serial, state, passkey: copyOf(held, params.written, identity.row.passkey), values: committedWrite(deps, params.projectId, held.ceremony, params.written, identity.row) };
        }
        tx.to({ phase: 'committing' });
        // The deletions accepted from another device that this head names go in the transaction that stores it (29.6).
        const accepted = await namedRows(log, identity.logs.get(stored.binding.publicationId) ?? null, thawed.context.chain);
        const commit = await commitOf(stored, output, requestId, identity);
        const outcome = await log.commitLog(accepted.length === 0 ? commit : { ...commit, publications: commit.publications.map((p) => (p.publicationId === stored.binding.publicationId ? { ...p, deletesSigned: accepted } : p)) });
        if (outcome.kind === 'storage-error') {
          uncommitted.set(held.ceremony.ceremonyId, output);
          retryable = true;
          const error = { ...fromStorage(outcome), resolution: 'retry-commit' };
          tx.to({ phase: 'signed-uncommitted', error });
          throw new ApiFailure(error);
        }
        uncommitted.delete(held.ceremony.ceremonyId);
        release(transactions, held.ceremony.ceremonyId);
        const result = await headResultOf(deps, unwrap(outcome).receipt!);
        tx.to({ phase: 'published', result });
        return result;
      } catch (error) {
        if (!isTerminal(tx.state.phase)) tx.to({ phase: 'failed', error: toApiError(error) });
        throw error;
      }
    } catch (error) {
      if (!retryable) await wroteUncommitted(log, params.written, own);
      throw error;
    }
  });
}

async function commitOf(preparation: HeadPreparation, { bytes, state, passkey, values }: SignedOutput, requestId: string, identity: Awaited<ReturnType<typeof readIdentity>>) {
  const { binding } = preparation;
  const editionId = preparation.rows[0]!.editionHash;
  return {
    publications: [{ publicationId: binding.publicationId, expectedHead: binding.expectedHead, state, rows: preparation.rows satisfies LogRow[], records: preparation.records }],
    identity: advance(identity, { ...identity.row, passkey, values }),
    publish: {
      publicationId: binding.publicationId,
      requestId,
      preparationId: preparation.preparationId,
      projectRevision: binding.projectRevision,
      draft: binding.draftId === null ? null : { id: binding.draftId, revision: binding.draftRevision! },
      settingsRevision: binding.settingsRevision,
      output: {
        editionId,
        outputFormat: binding.outputFormat,
        outputBytes: encodeBase64Url(bytes),
        outputDigest: encodeBase64Url(await sha256(bytes)),
        selectedEditionId: editionId,
      },
    },
  };
}

/** The published result from a receipt; the URL is re-encoded from the stored link bytes by the protocol's encoder. */
export async function headResultOf(deps: Pick<Host, 'store' | 'readerOrigin'>, receipt: HeadReceipt): Promise<HeadPublishResult> {
  const bytes = decodeBase64Url(receipt.outputBytes);
  const editionId = receipt.editionId ?? fail('INTERNAL_ERROR', 'a head receipt names no edition', { diagnosticCode: 'receipt-malformed' });
  const edition = await requireRecord(deps.store, editionId, 'edition');
  const url = receipt.outputFormat === 'url' ? await encodeLinkUrl(JSON.parse(new TextDecoder().decode(await decodeLinkTransport({ form: 'file', bytes }))), deps.readerOrigin) : null;
  return {
    preparationId: receipt.preparationId,
    headHash: receipt.headHash,
    publicationId: receipt.publicationId,
    editionId,
    sequence: edition.sequence,
    outputFormat: receipt.outputFormat,
    url,
    linkBytes: receipt.outputBytes,
    compressedByteLength: bytes.length,
    urlCharacters: url?.length ?? null,
    projectRevision: receipt.committedRevision,
    receiptId: receipt.requestId,
  };
}
