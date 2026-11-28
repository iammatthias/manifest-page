// SYNTHETIC passkeys: the seeded keys of ../deterministic.ts on simulated devices (../software-credentials.ts).
import type { CredentialPort } from '../../src/credentials';
import { deterministicAuthenticator } from '../deterministic';
import { softwareCredentials } from '../software-credentials';
import type { Recorder } from './recorder';

const SEED = 'api-fixtures/credential.fixtures.ts';
let devices = softwareCredentials((n) => deterministicAuthenticator(`${SEED}/credential-${n}`));
const port: CredentialPort = { create: (request) => devices.port.create(request), prove: (input, id) => devices.port.prove(input, id) };

export const options = { host: { credentials: port } };

export async function record(r: Recorder) {
  const { w } = r;
  devices = softwareCredentials((n) => deterministicAuthenticator(`${SEED}/credential-${n}`));
  await devices.adopt(w.authenticator);
  w.signer.respond = devices.signer;
  const projectId = w.projectId;
  const guard = async () => {
    const { publisher, projectRevision } = await w.data('publisher.read', { projectId });
    return { projectId, publisherId: w.publisherId, expectedRevision: projectRevision, expectedAuthorityHash: publisher!.selectedAuthorityHash };
  };
  const founding = (await w.data('publisher.read', { projectId })).selectedAuthorityChain[0]!.body.activeKeys[0]!.keyId;

  await r.call('the only passkey cannot be retired', 'publisher.retireCredential', { ...(await guard()), keyId: founding });
  devices.queue('cancel');
  await r.call('a cancelled creation adds nothing', 'publisher.addCredential', { ...(await guard()), label: 'Security key' });
  const stale = await guard();
  await r.call('a stale revision fails before any prompt', 'publisher.addCredential', { ...stale, expectedRevision: stale.expectedRevision + 1, label: 'Security key' });
  const added = await r.call('adds a second passkey', 'publisher.addCredential', { ...(await guard()), label: 'Security key' });
  if (!added.ok) throw new Error('publisher.addCredential failed');
  await r.call('an inactive key cannot be retired', 'publisher.retireCredential', { ...(await guard()), keyId: 'A'.repeat(43) });
  await r.call('retires the founding passkey, authorized by the other', 'publisher.retireCredential', { ...(await guard()), keyId: founding });
}
