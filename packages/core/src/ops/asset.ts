/** The asset domain: asset.optimize, asset.attach, asset.detach and asset.read. The work lives in assets.ts. */
import { parseContentRecord, ProtocolError, type AssetRecord } from '@manifest/protocol';
import { attachAsset, detachAsset, optimizeAsset, readAsset, type AssetContext } from '../assets';
import { fail } from '../envelope';
import { base64url, hash, integer, localId, object, oneOf, revision, text, type Parsed, type Parser } from '../params';
import { defineOperation } from '../registry';

const op = defineOperation<AssetContext>();

const MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/**
 * An AssetRecord of either version, held to the protocol's own parser (DESIGN.md MP2-170), so
 * Studio, the CLI and the reader cannot disagree about a treatment or an external image.
 */
const asset: Parser<AssetRecord> = (value, path) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('INVALID_ARGUMENT', 'expected an object', { fieldPath: path });
  let record;
  try {
    record = parseContentRecord(value, path);
  } catch (error) {
    if (!(error instanceof ProtocolError)) throw error;
    return fail('INVALID_ARGUMENT', error.message, { fieldPath: error.fieldPath ?? path });
  }
  return record.kind === 'asset' ? record : fail('INVALID_ARGUMENT', 'expected an asset record', { fieldPath: `${path}/kind` });
};

const optimizeParams = object({
  bytes: base64url(27962027),
  declaredMediaType: oneOf(MEDIA_TYPES),
  targetBytes: integer(256, 16384),
  preferredMediaType: oneOf(MEDIA_TYPES),
});
const attachParams = object({ projectId: localId, draftId: localId, expectedRevision: revision, asset, alt: text(0, 2048), markdown: text(0, 1048576) });
const detachParams = object({ projectId: localId, draftId: localId, expectedRevision: revision, assetHash: hash, markdown: text(0, 1048576) });
const readParams = object({ projectId: localId, assetHash: hash });

export type AssetOptimizeParams = Parsed<typeof optimizeParams>;
export type AssetAttachParams = Parsed<typeof attachParams>;
export type AssetDetachParams = Parsed<typeof detachParams>;
export type AssetReadParams = Parsed<typeof readParams>;

const read = { surfaces: ['studio'], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' } as const;
const mutation = { ...read, persistentMutation: true } as const;

export const assetOperations = [
  op({ name: 'asset.optimize', meta: read, params: optimizeParams, run: (ctx, params) => optimizeAsset(ctx, params), available: (ctx) => ctx.media !== undefined }),
  op({ name: 'asset.attach', meta: mutation, params: attachParams, run: (ctx, params) => attachAsset(ctx, params) }),
  op({ name: 'asset.detach', meta: mutation, params: detachParams, run: (ctx, params) => detachAsset(ctx, params) }),
  op({ name: 'asset.read', meta: read, params: readParams, run: (ctx, params) => readAsset(ctx, params) }),
] as const;
