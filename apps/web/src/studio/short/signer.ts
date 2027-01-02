// The passkey sheet for one short-link op (DESIGN 34.4, 34.6): a get() over the op's challenge by the
// one credential of the key the challenge names. It attaches no extension, so it neither derives the
// value key nor writes the passkey, and the credential ID stays here: only the authenticator data,
// client data and signature leave. Used by Studio's short-link controls and by /admin.
import type { LocalId, StudioStore } from '@manifest/adapters-browser';
import { decodeBase64Url, encodeBase64Url } from '@manifest/protocol';
import type { ShortDeps } from '@manifest/short/client';
import type { Environment } from '@manifest/short/shape';
import { PasskeyError, holdCeremony, refusedPrompt } from '../passkey';
import { sessions } from '../session';
import { holdUpdates } from '../update';

/** What the page was served with (StudioPage.astro, admin.astro). */
export interface ShortPage {
  origin: string;
  rpId: string;
  readerOrigin: string;
  environment: Environment;
}

export const shortPage = (): ShortPage => {
  const { origin, rpId, readerOrigin, environment } = document.querySelector<HTMLElement>('[data-rp-id]')!.dataset;
  return { origin: origin!, rpId: rpId!, readerOrigin: readerOrigin!, environment: environment as Environment };
};

/** The client's needs for one account: the keys its authority chain holds now, the session's passkey first. */
export async function shortDeps(store: StudioStore, projectId: string, page: ShortPage = shortPage()): Promise<ShortDeps> {
  const project = await store.project(projectId as LocalId).load();
  const selected = project.kind === 'ok' ? project.value?.publisher?.selectedAuthorityHash : undefined;
  const authority = selected ? await store.getAuthority(selected) : null;
  if (!authority || authority.kind !== 'ok' || !authority.value) throw new Error('This account could not be read. Reload Studio.');
  const session = sessions().snapshot(projectId)?.credentialId;
  const keys = [...authority.value.certificate.body.activeKeys].sort((a, b) => Number(b.credentialId === session) - Number(a.credentialId === session));
  return {
    fetch: (input, init) => fetch(input, init),
    environment: page.environment,
    readerOrigin: page.readerOrigin,
    keys: keys.map((key) => key.keyId),
    sign: async (challenge, keyId) => {
      const { credentialId } = keys.find((key) => key.keyId === keyId)!;
      const refused = refusedPrompt();
      if (refused) throw refused;
      const credential = (await holdUpdates(
        holdCeremony(navigator.credentials.get({ publicKey: { challenge, rpId: page.rpId, allowCredentials: [{ type: 'public-key', id: decodeBase64Url(credentialId) }], userVerification: 'required' } })),
      )) as PublicKeyCredential | null;
      if (!credential) throw new PasskeyError('cancelled', 'no credential returned');
      const response = credential.response as AuthenticatorAssertionResponse;
      return {
        authenticatorData: encodeBase64Url(new Uint8Array(response.authenticatorData)),
        clientDataJSON: encodeBase64Url(new Uint8Array(response.clientDataJSON)),
        signature: encodeBase64Url(new Uint8Array(response.signature)),
      };
    },
  };
}
