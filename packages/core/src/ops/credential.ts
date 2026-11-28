/**
 * The credential domain: publisher.addCredential and publisher.retireCredential. They need a
 * host credential provider (`credentials`); without one they are unavailable. See credentials.ts.
 */
import { addCredential, retireCredential, type CredentialContext } from '../credentials';
import { hash, localId, object, revision, text, type Parsed } from '../params';
import { defineOperation } from '../registry';

const op = defineOperation<CredentialContext>();

const addParams = object({ projectId: localId, publisherId: hash, expectedRevision: revision, expectedAuthorityHash: hash, label: text(0, 160) });
const retireParams = object({ projectId: localId, publisherId: hash, keyId: hash, expectedRevision: revision, expectedAuthorityHash: hash });

export type AddCredentialParams = Parsed<typeof addParams>;
export type RetireCredentialParams = Parsed<typeof retireParams>;

const meta = { surfaces: ['studio'], persistentMutation: true, requiresUserGesture: false, requiresPasskey: true, interactionRequirement: 'signer-policy' } as const;

export const credentialOperations = [
  op({ name: 'publisher.addCredential', meta, params: addParams, run: (ctx, params) => addCredential(ctx, params), available: (ctx) => ctx.credentials !== undefined }),
  op({ name: 'publisher.retireCredential', meta, params: retireParams, run: (ctx, params) => retireCredential(ctx, params), available: (ctx) => ctx.credentials !== undefined }),
] as const;
