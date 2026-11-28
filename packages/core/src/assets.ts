/**
 * Draft images (API.md MP-API-032, PROTOCOL.md MP-PRO-081, CONTENT.md MP-CNT-005): optimizing a
 * chosen file, attaching and detaching asset records with the draft's Markdown, reading them
 * back, and the one raster check core applies everywhere it accepts an asset.
 */
import { checkSourceBudget } from '@manifest/content';
import { checkRaster, decodeBase64Url, encodeBase64Url, LIMITS, recordHash, sniffRaster, type AssetRecord, type RasterProblem } from '@manifest/protocol';
import type { Definition, Nodes } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { loadProject } from './author-state';
import { unwrap } from './boundary';
import { newLocalId, type Host } from './deps';
import { fail, type ApiErrorCode } from './envelope';
import type { DraftDeleteParams } from './ops/draft';
import type { AssetAttachParams, AssetDetachParams, AssetOptimizeParams, AssetReadParams } from './ops/asset';
import type { AssetStore, MediaPort } from './ports/asset';
export type { AssetChange, AssetStore, DraftAssetsPort, MediaOutcome, MediaPort, MediaRequest } from './ports/asset';
import type { Draft, ProjectStorePort } from './ports/store';
import type { Diagnostic, DraftResult } from './wire';
import { draftResult } from './workspace';

/** spec/policy.json timeouts.imageOptimizationAttempts. Studio's size search may run twice as many (media/search.ts MAX_ATTEMPTS). */
export const OPTIMIZATION_ATTEMPTS = 12;

export type AssetContext = { store: AssetStore; media?: MediaPort };

// ---- The raster check ----

export type AssetVerdict = { ok: true; bytes: Uint8Array } | { ok: false; problem: RasterProblem | 'encoding' };

/**
 * The check every asset passes before core stores, publishes or returns it: canonical Base64url
 * data, then protocol's `checkRaster` (signature, byte length, single still frame, no metadata,
 * declared dimensions). The reader runs the same `checkRaster` (packages/reader/src/policy.ts).
 */
export function checkAsset(record: Pick<AssetRecord, 'mediaType' | 'width' | 'height' | 'byteLength' | 'data'>): AssetVerdict {
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64Url(record.data);
  } catch {
    return { ok: false, problem: 'encoding' };
  }
  const result = checkRaster(record, bytes);
  return result.ok ? { ok: true, bytes } : { ok: false, problem: result.problem };
}

// ---- Images in Markdown ----

export type ShownImage = { hash: string; alt: string };

const HASH = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

/**
 * Every `asset:<hash>` image the Markdown shows, in document order, with its alt text as the
 * parser reads it; reference-style images resolve through their definitions as the compiler does.
 * Null when the source is over the compile budget.
 */
export function imagesIn(markdown: string): ShownImage[] | null {
  if (checkSourceBudget(markdown)) return null;
  const root = fromMarkdown(markdown);
  const definitions = new Map<string, Definition>();
  const found: { url: string | null; reference: string | null; alt: string }[] = [];
  const stack: Nodes[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
    if (node.type === 'image') found.push({ url: node.url, reference: null, alt: node.alt ?? '' });
    if (node.type === 'imageReference') found.push({ url: null, reference: node.identifier, alt: node.alt ?? '' });
    if ('children' in node) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  const images: ShownImage[] = [];
  for (const image of found) {
    const url = image.url ?? definitions.get(image.reference!)?.url ?? '';
    const hash = url.startsWith('asset:') ? url.slice('asset:'.length) : '';
    if (HASH.test(hash)) images.push({ hash, alt: image.alt });
  }
  return images;
}

/**
 * The findings a draft's images raise on every save (MP-API-032). They are reported, never
 * repaired: an image whose asset is not with the draft, an asset no image shows, and an image
 * without alt text. The compiler reports the first again at Preview and publishing.
 */
export function imageDiagnostics(draft: Pick<Draft, 'markdown' | 'assetHashes'>): Diagnostic[] {
  // Most drafts have no image; they skip the parse that every save would otherwise pay.
  if (draft.assetHashes.length === 0 && !draft.markdown.includes('asset:')) return [];
  const images = imagesIn(draft.markdown);
  if (images === null) return [];
  const shown = new Set(images.map((image) => image.hash));
  const held = new Set(draft.assetHashes);
  const out: Diagnostic[] = [];
  const add = (code: string, message: string, severity: Diagnostic['severity']) => out.push({ code, message, fieldPath: '/markdown', severity });
  if ([...shown].some((hash) => !held.has(hash))) add('image-not-attached', 'An image is not in the draft. Add it again.', 'error');
  if ([...held].some((hash) => !shown.has(hash))) add('image-unused', 'This draft keeps an image the text no longer shows.', 'warning');
  if (images.some((image) => image.alt.trim() === '')) add('image-missing-alt', MISSING_ALT, 'warning');
  return out;
}

export const MISSING_ALT = 'Describe each image before publishing.';

// ---- Operations ----

const PROBLEM_CODES: Readonly<Record<string, ApiErrorCode>> = {
  svg: 'UNSAFE_CONTENT',
  gif: 'UNSAFE_CONTENT',
  animated: 'UNSAFE_CONTENT',
  unsupported: 'UNSAFE_CONTENT',
  'over-budget': 'SIZE_LIMIT',
  malformed: 'INVALID_ENCODING',
  undecodable: 'INVALID_ENCODING',
};

export async function optimizeAsset(ctx: AssetContext, params: AssetOptimizeParams) {
  const media = ctx.media ?? fail('PROCESSING_LIMIT', 'this host cannot optimize images', { diagnosticCode: 'media-unavailable', retryable: false });
  // The params schema caps bytes at 27,962,027 characters, which is 20 MiB decoded.
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64Url(params.bytes);
  } catch {
    return fail('INVALID_ENCODING', 'bytes is not canonical Base64url', { fieldPath: '/params/bytes' });
  }
  const sniffed = sniffRaster(bytes);
  if (sniffed !== params.declaredMediaType) {
    fail('INVALID_ARGUMENT', sniffed ? `the bytes are ${sniffed}` : 'the bytes are not a PNG, JPEG or WebP image', {
      fieldPath: '/params/declaredMediaType',
      diagnosticCode: 'type-mismatch',
    });
  }
  const outcome = await media.optimize({ bytes, declaredMediaType: params.declaredMediaType, targetBytes: params.targetBytes, preferredMediaType: params.preferredMediaType });
  if (outcome.kind === 'refused') {
    return fail(PROBLEM_CODES[outcome.problem] ?? 'PROCESSING_LIMIT', outcome.message, {
      diagnosticCode: outcome.problem,
      fieldPath: '/params/bytes',
      ...(outcome.problem === 'over-budget' ? { resolution: 'reduce-input', limitDetails: { resource: 'asset', measured: smallest(outcome.attempts), allowed: params.targetBytes, unit: 'bytes' } } : {}),
    });
  }
  const asset: AssetRecord = {
    v: 1,
    kind: 'asset',
    mediaType: outcome.mediaType,
    width: outcome.width,
    height: outcome.height,
    byteLength: outcome.bytes.length,
    data: encodeBase64Url(outcome.bytes),
  };
  // MP-CNT-005: canvas re-encoding is followed by a format and container check.
  const verdict = checkAsset(asset);
  if (!verdict.ok || asset.byteLength > params.targetBytes) {
    fail('PROCESSING_LIMIT', `this browser wrote an image that fails the raster check (${asset.mediaType} ${asset.width} × ${asset.height}, ${asset.byteLength} B)`, { diagnosticCode: verdict.ok ? 'over-target' : `output-${verdict.problem}`, retryable: false });
  }
  return {
    asset,
    hash: await recordHash(asset),
    sourceByteLength: bytes.length,
    outputByteLength: asset.byteLength,
    qualityPercent: outcome.qualityPercent,
    attempts: Math.min(OPTIMIZATION_ATTEMPTS, Math.max(1, outcome.attempts.length)),
    metadataRemoved: true,
    diagnostics: [],
  };
}

const smallest = (attempts: readonly { bytes: number }[]) => (attempts.length === 0 ? 0 : Math.min(...attempts.map((a) => a.bytes)));

async function requireDraft(project: ProjectStorePort, draftId: string): Promise<Draft> {
  return unwrap(await project.loadDraft(draftId)) ?? fail('INVALID_ARGUMENT', 'no such draft', { fieldPath: '/params/draftId', diagnosticCode: 'draft-not-found' });
}

function shownIn(markdown: string): ShownImage[] {
  return imagesIn(markdown) ?? fail('SIZE_LIMIT', 'the Markdown is over the source budget', { fieldPath: '/params/markdown', resolution: 'reduce-input' });
}

/**
 * The draft's attached set after a change: the held hashes (plus `added`) that the new Markdown
 * shows, in the order it first shows them. Everything else held is released.
 */
function nextAssets(draft: Draft, images: ShownImage[], added: string | null) {
  const held = new Set([...draft.assetHashes, ...(added ? [added] : [])]);
  const assetHashes = [...new Set(images.map((image) => image.hash))].filter((hash) => held.has(hash));
  if (assetHashes.length > LIMITS.editionAssets) {
    fail('SIZE_LIMIT', 'an edition can show at most three images', {
      fieldPath: '/params/markdown',
      limitDetails: { resource: 'edition-assets', measured: assetHashes.length, allowed: LIMITS.editionAssets, unit: 'items' },
      resolution: 'reduce-input',
    });
  }
  return { assetHashes, release: draft.assetHashes.filter((hash) => !assetHashes.includes(hash)) };
}

export async function attachAsset(ctx: AssetContext, params: AssetAttachParams): Promise<DraftResult> {
  const project = ctx.store.project(params.projectId);
  const draft = await requireDraft(project, params.draftId);
  const verdict = checkAsset(params.asset);
  if (!verdict.ok) fail('UNSAFE_CONTENT', `the asset fails the raster check: ${verdict.problem}`, { fieldPath: '/params/asset', diagnosticCode: `asset-${verdict.problem}` });
  const hash = await recordHash(params.asset);
  const images = shownIn(params.markdown);
  const mine = images.filter((image) => image.hash === hash);
  if (mine.length === 0) fail('INVALID_ARGUMENT', 'the Markdown does not show this image', { fieldPath: '/params/markdown', diagnosticCode: 'asset-not-shown' });
  // The same picture may appear twice with different descriptions; one of them must be alt.
  if (!mine.some((image) => image.alt === params.alt)) fail('INVALID_ARGUMENT', 'the Markdown does not show this image with this alt text', { fieldPath: '/params/alt', diagnosticCode: 'alt-mismatch' });
  const { assetHashes, release } = nextAssets(draft, images, hash);
  const input = { id: draft.id, publicationId: draft.publicationId, title: draft.title, markdown: params.markdown, assetHashes };
  const saved = unwrap(await project.saveDraftAssets(input, params.expectedRevision, { add: [{ hash, record: params.asset }], release }));
  return draftResult(project, draft.id, saved.projectRevision);
}

export async function detachAsset(ctx: AssetContext, params: AssetDetachParams): Promise<DraftResult> {
  const project = ctx.store.project(params.projectId);
  const draft = await requireDraft(project, params.draftId);
  if (!draft.assetHashes.includes(params.assetHash)) fail('INVALID_ARGUMENT', 'the draft does not hold this image', { fieldPath: '/params/assetHash', diagnosticCode: 'asset-not-attached' });
  const images = shownIn(params.markdown);
  if (images.some((image) => image.hash === params.assetHash)) fail('INVALID_ARGUMENT', 'the Markdown still shows this image', { fieldPath: '/params/markdown', diagnosticCode: 'asset-still-shown' });
  const { assetHashes, release } = nextAssets(draft, images, null);
  const input = { id: draft.id, publicationId: draft.publicationId, title: draft.title, markdown: params.markdown, assetHashes };
  const saved = unwrap(await project.saveDraftAssets(input, params.expectedRevision, { add: [], release }));
  return draftResult(project, draft.id, saved.projectRevision);
}

/**
 * Removes a draft and each image only it names (draft.delete). The undo token is the spec's
 * response member; no tombstone is kept here, so draft.restore is not registered.
 */
export async function deleteDraft(ctx: Pick<AssetContext, 'store'> & Pick<Host, 'random'>, params: DraftDeleteParams) {
  const project = ctx.store.project(params.projectId);
  await requireDraft(project, params.draftId);
  const { projectRevision } = unwrap(await project.deleteDraft(params.draftId, params.expectedRevision));
  return { deletedDraftId: params.draftId, undoToken: newLocalId(ctx), projectRevision };
}

/** An asset one of the project's drafts holds or its selected snapshot carries, checked again before it is returned. */
export async function readAsset(ctx: AssetContext, params: AssetReadParams) {
  const project = ctx.store.project(params.projectId);
  const { metadata } = await loadProject(project);
  const missing = () => fail('MISSING_CONTENT', 'this project has no such image', { fieldPath: '/params/assetHash', diagnosticCode: 'asset-not-found' });
  const drafts = unwrap(await project.listDrafts());
  let named = drafts.some((draft) => draft.assetHashes.includes(params.assetHash));
  if (!named && metadata.selectedSnapshotHash) {
    const snapshot = unwrap(await project.loadSnapshot(metadata.selectedSnapshotHash));
    named = snapshot?.stored.recordProofs.some((proof) => proof.hash === params.assetHash) ?? false;
  }
  if (!named) return missing();
  const stored = unwrap(await ctx.store.getRecord(params.assetHash));
  if (stored?.record.kind !== 'asset') return missing();
  const asset = stored.record as unknown as AssetRecord;
  if (!checkAsset(asset).ok || (await recordHash(asset)) !== params.assetHash) {
    fail('UNSAFE_CONTENT', 'the stored image fails the raster check', { fieldPath: '/params/assetHash', diagnosticCode: 'asset-invalid' });
  }
  return { hash: params.assetHash, asset };
}
