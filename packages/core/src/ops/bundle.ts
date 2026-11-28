/** The bundle domain: bundle.export and bundle.inspect. */
import { exportBundle, inspectShare } from '../bundles';
import type { Host } from '../deps';
import { array, base64url, boolean, hash, localId, nullable, object, oneOf, outputFormat, text, type Parsed, type Parser } from '../params';
import { defineOperation } from '../registry';

export type BundleContext = Pick<Host, 'store' | 'profile' | 'readerOrigin'>;
const op = defineOperation<BundleContext>();

const urlInput = object({ kind: oneOf(['url'] as const), url: text(1, 32768) });
const fileInput = object({ kind: oneOf(['file'] as const), bytes: base64url(2796203) });
const inputKind = oneOf(['url', 'file'] as const);
/** A ShareInput: the kind member picks the branch, so a bad kind is reported at /kind. */
const shareInput: Parser<Parsed<typeof urlInput> | Parsed<typeof fileInput>> = (value, path) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fileInput(value, path);
  return inputKind((value as { kind?: unknown }).kind, `${path}/kind`) === 'url' ? urlInput(value, path) : fileInput(value, path);
};

const exportParams = object({ sessionId: nullable(localId), snapshotHash: hash, editionIds: array(hash, 2048), selectedEditionId: nullable(hash), outputFormat });
const inspectParams = object({ input: shareInput, useLocalLibrary: boolean });

export type BundleExportParams = Parsed<typeof exportParams>;
export type BundleInspectParams = Parsed<typeof inspectParams>;

const pure = { surfaces: ['studio', 'reader', 'cli'], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' } as const;

export const bundleOperations = [
  op({ name: 'bundle.export', meta: pure, params: exportParams, run: (ctx, params) => exportBundle(ctx, params) }),
  op({ name: 'bundle.inspect', meta: pure, params: inspectParams, run: (ctx, params) => inspectShare(ctx, params) }),
] as const;
