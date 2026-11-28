// SYNTHETIC signer in the seeded world: see ../deterministic.ts. The host description below is
// Studio's browser passkey adapter as a record; no passkey runs for system.describe.
import { browserPasskey } from '../../src/signer';
import type { Recorder } from './recorder';

export const options = {
  host: {
    describeHost: () => ({
      surface: 'studio' as const,
      persistentStorage: true,
      webAuthn: true,
      userVerification: 'unknown' as const,
      offlineAssetsReady: false,
      signer: browserPasskey('1', true),
    }),
  },
};

export async function record(r: Recorder) {
  await r.call('Studio describes its operations and its passkey adapter', 'system.describe', {});
  await r.invalid('params take no members', 'system.describe', { apiVersion: 1, operation: 'system.describe', requestId: '7f3c1e2a-4b5d-4e6f-8a9b-0c1d2e3f4a5b', params: { verbose: true } });
}
