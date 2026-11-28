/**
 * The publication page's bridge on manifest.page. In this build it answers system.describe only:
 * the page has no credential and no Studio storage, so it offers no signing and no project
 * operation, and the page shows its own check of the open link in its DOM.
 */
import type { OperationMeta } from '@manifest/core';
import { NO_SIGNER } from '@manifest/core/signer';
import { describeSystem } from '@manifest/core/system';
import catalog from '../../../../spec/operations.json';
import { failure, installBridge, type Envelope } from './bridge';

const DESCRIBE = catalog.operations.find((o) => o.name === 'system.describe')! as OperationMeta & { name: string };
const meta: OperationMeta = {
  surfaces: DESCRIBE.surfaces,
  persistentMutation: DESCRIBE.persistentMutation,
  requiresUserGesture: DESCRIBE.requiresUserGesture,
  requiresPasskey: DESCRIBE.requiresPasskey,
  interactionRequirement: DESCRIBE.interactionRequirement,
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function installReaderBridge(): void {
  const describe = async (request: unknown): Promise<Envelope> => {
    const { requestId, params, apiVersion } = request as { requestId: unknown; params: unknown; apiVersion: unknown };
    if (apiVersion !== 1) return failure(request, 'UNSUPPORTED_VERSION', 'apiVersion must be 1.', { fieldPath: '/apiVersion' });
    if (typeof requestId !== 'string' || !UUID.test(requestId)) return failure(request, 'INVALID_ARGUMENT', 'requestId must be a lowercase UUIDv4.', { fieldPath: '/requestId' });
    if (typeof params !== 'object' || params === null || Array.isArray(params) || Object.keys(params).length > 0) {
      return failure(request, 'INVALID_ARGUMENT', 'system.describe takes no params.', { fieldPath: '/params' });
    }
    const data = describeSystem(
      { surface: 'reader', persistentStorage: false, webAuthn: false, userVerification: 'unavailable', offlineAssetsReady: navigator.serviceWorker?.controller != null, signer: NO_SIGNER },
      [{ name: 'system.describe', ...meta, available: true }],
    );
    return { apiVersion: 1, operation: 'system.describe', requestId, ok: true, data };
  };
  installBridge({ surface: 'reader', operations: [{ name: 'system.describe', meta }], dispatch: describe });
}
