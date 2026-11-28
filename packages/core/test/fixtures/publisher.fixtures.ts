// SYNTHETIC signer: see ../deterministic.ts.
import type { Recorder } from './recorder';

export async function record(r: Recorder) {
  const { w } = r;
  await r.call('reads the founded publisher', 'publisher.read', { projectId: w.projectId });
  await r.call('an unknown project fails', 'publisher.read', { projectId: '00000000-0000-4000-8000-000000000000' });
  const params = { projectId: w.projectId };
  await r.invalid('an unknown params member is rejected with its path', 'publisher.read', {
    apiVersion: 1,
    operation: 'publisher.read',
    requestId: r.newRequestId(),
    params: { ...params, extra: true },
  });
  await r.invalid('an unsupported API version is rejected', 'publisher.read', { apiVersion: 2, operation: 'publisher.read', requestId: r.newRequestId(), params });
  await r.invalid('a malformed requestId is rejected', 'publisher.read', { apiVersion: 1, operation: 'publisher.read', requestId: 'one', params });
}
