/** edition.prepare, preparation.read and edition.discardPreparation. */
import { loadProject, loadSnapshotHead, projectOf, readAuthorState, requirePublisher } from './author-state';
import { unwrap } from './boundary';
import { compileDraft } from './compile';
import type { Host } from './deps';
import { imageDiagnostics } from './assets';
import { fail } from './envelope';
import { freeze, repeatDiagnostics, type Frozen } from './freeze';
import { sizeDiagnostics, type Encoded } from './measure';
import type { DiscardPreparationParams, EditionPrepareParams, PreparationReadParams, ShareSelection } from './ops/edition';
import { estimate, staleness, type Publisher } from './publish';
import { thaw } from './thaw';
import type { Diagnostic, DiscardData, PrepareData, PreparationResult } from './wire';

function preparationResult(frozen: Frozen, encoded: Encoded, state: PreparationResult['state'], notes: Diagnostic[]): PreparationResult {
  const { prepared, binding, edition } = frozen;
  return {
    preparationId: frozen.preparationId,
    snapshotHash: prepared.snapshotHash,
    editionId: edition.hash,
    manifestHash: prepared.snapshot.manifestHash,
    outputFormat: binding.outputFormat,
    estimatedUrlCharacters: encoded.url.length,
    estimatedCompressedBytes: encoded.compressed.length,
    canonicalBundleBytes: encoded.canonicalBytes,
    requiresInteraction: true,
    state,
    preview: {
      verification: 'unsigned-preparation',
      snapshot: prepared.snapshot,
      records: prepared.records.map(({ hash, record }) => ({ hash, record })),
      selectedEditionId: edition.hash,
    },
    diagnostics: [...notes, ...sizeDiagnostics(encoded, binding.outputFormat, prepared.records.some(({ record }) => record.kind === 'asset'))],
  };
}

export async function prepareEdition(deps: Pick<Host, 'store' | 'compile' | 'now' | 'readerOrigin'>, params: EditionPrepareParams): Promise<PrepareData> {
  const project = projectOf(deps.store, params.projectId);
  const state = await readAuthorState(deps.store, project, params.draftId);
  if (state.draft.revision !== params.expectedRevision) {
    fail('STALE_REVISION', `the draft is at revision ${state.draft.revision}`, { fieldPath: '/params/expectedRevision', diagnosticCode: 'stale-revision' });
  }
  // The same assets Preview compiles with, so the two cannot disagree.
  const compiled = await compileDraft(deps.compile, state.draft.markdown, state.draft.assetHashes);
  const now = deps.now();
  const result = await freeze(deps.store, state, params, now, compiled);
  if (result.kind === 'blocked') return { state: 'blocked', preparationId: null, diagnostics: result.diagnostics };
  const { frozen } = result;
  const encoded = await estimate(frozen, deps.readerOrigin);
  unwrap(
    await project.savePreparation({
      preparationId: frozen.preparationId,
      binding: frozen.binding,
      records: frozen.prepared.records.map(({ hash, record }) => ({ hash, record })),
      snapshot: frozen.prepared.snapshot,
      createdAt: now,
    }),
  );
  // An attached image the text no longer shows is left out of the edition, and said so.
  const unused = state.draft.assetHashes.some((hash) => !frozen.edition.record.assetHashes.includes(hash));
  const warnings = unused ? imageDiagnostics(state.draft).filter((d) => d.code === 'image-unused') : [];
  return preparationResult(frozen, encoded, 'ready', [...(await repeatDiagnostics(deps.store, frozen.edition)), ...warnings]);
}

export async function readPreparation(deps: Pick<Host, 'store' | 'readerOrigin'>, publisher: Publisher, params: PreparationReadParams): Promise<PreparationResult> {
  const project = projectOf(deps.store, params.projectId);
  const stored = publisher.isDiscarded(params.projectId, params.preparationId) ? null : unwrap(await project.loadPreparation(params.preparationId));
  if (!stored) return fail('STALE_PREPARATION', 'no such preparation', { fieldPath: '/params/preparationId', diagnosticCode: 'preparation-not-found' });
  const frozen = await thaw(deps.store, (await requirePublisher(project)).publisher, stored);
  const reason = await staleness(project, frozen.binding, frozen.edition.record.previous);
  return preparationResult(frozen, await estimate(frozen, deps.readerOrigin), reason ? 'stale' : 'ready', await repeatDiagnostics(deps.store, frozen.edition));
}

/**
 * The store cannot delete a preparation, so discarding records a tombstone for this service
 * instance: publish and read refuse it until the app restarts.
 */
export async function discardPreparation(
  deps: Pick<Host, 'store'>,
  publisher: Publisher,
  params: DiscardPreparationParams,
): Promise<DiscardData> {
  if (publisher.isDiscarded(params.projectId, params.preparationId)) return { discarded: false };
  const stored = unwrap(await projectOf(deps.store, params.projectId).loadPreparation(params.preparationId));
  if (!stored) return { discarded: false };
  publisher.discard(params.projectId, params.preparationId);
  return { discarded: true };
}

/**
 * The selection that keeps the currently selected snapshot's catalog and adds a new edition
 * last. With includeContent, every existing edition's body travels in the new link; otherwise
 * older editions are listed with their content unavailable.
 */
export async function continuingSelection(deps: Pick<Host, 'store'>, projectId: string, options: { includeContent: boolean }): Promise<ShareSelection> {
  const project = projectOf(deps.store, projectId);
  const { metadata } = await loadProject(project);
  const head = await loadSnapshotHead(deps.store, project, metadata.selectedSnapshotHash);
  const publications = (head?.manifest.publications ?? []).map((listing) => {
    const editionIds = listing.editions.map((e) => e.editionHash);
    return { publicationId: listing.publicationId, editionIds, contentEditionIds: options.includeContent ? editionIds : [], head: listing.head };
  });
  return { publications, featuredEditionId: head?.manifest.featuredEdition ?? null, newEdition: { position: 'last', featured: false }, includeExistingSources: false };
}
