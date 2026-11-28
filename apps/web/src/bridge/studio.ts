/**
 * Studio's bridge: the author service on studio.manifest.page, with the operations the spec
 * lists for Studio and this build registers. Studio passes the hooks for signer-policy
 * operations: the review it draws, whose button makes the passkey prompt (write.ts).
 */
import type { AuthorService } from '@manifest/core';
import { browserPasskey } from '@manifest/core/signer';
import type { HostDescription } from '@manifest/core/system';
import { accountName } from '../studio/accounts';
import { observe } from '../studio/held';
import { studioStorage } from '../studio/local-keys';
import { passkeyName } from '../studio/passkey-name';
import { freeName, notePasskey } from '../studio/passkey-note';
import { installBridge, type BridgeOptions, type Dispatch, type Envelope } from './bridge';
import { OFF_STUDIO_BRIDGE } from './studio-surface';

export const BRIDGE_VERSION = '1';

/** Studio's facts for system.describe. User verification is learned once, after the page loads. */
export function studioHostFacts(): { describe: () => HostDescription } {
  const webAuthn = typeof PublicKeyCredential !== 'undefined';
  let facts: HostDescription = {
    surface: 'studio',
    persistentStorage: false,
    webAuthn,
    userVerification: 'unknown',
    offlineAssetsReady: navigator.serviceWorker?.controller != null,
    signer: browserPasskey(BRIDGE_VERSION, webAuthn),
  };
  void navigator.storage?.persisted?.().then((persisted) => (facts = { ...facts, persistentStorage: persisted }));
  if (webAuthn) {
    void PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
      .then((available) => (facts = { ...facts, userVerification: available ? 'available' : 'unavailable' }))
      .catch(() => undefined);
  }
  return { describe: () => facts };
}

/** The operations Studio's bridge offers: the studio surface's, but those in OFF_STUDIO_BRIDGE. */
export const studioOperations = (service: AuthorService) =>
  service
    .describe()
    .filter((o) => o.available && o.surfaces.includes('studio') && !OFF_STUDIO_BRIDGE.has(o.name))
    .map(({ name, available: _, ...meta }) => ({ name, meta }));

/**
 * What a request runs on: every ceremony a script prepares is seen, so Studio knows which of its own it
 * replaced. A passkey the bridge adds takes the name Studio's own "Add a passkey" gives, its
 * publisher's name typed in this browser, never the script's label, so no script chooses what the
 * sheet says (33.5, N4). Where this browser knows no name for the publisher, Studio's minute name.
 */
export const studioDispatch =
  (service: AuthorService): Dispatch =>
  async (request) => {
    const { operation, params } = request as { operation?: unknown; params?: { projectId?: unknown } };
    const adds = operation === 'publisher.addCredential' && params && typeof params.projectId === 'string' ? params.projectId : null;
    if (adds !== null) {
      const read = (await service.call({ apiVersion: 1, operation: 'publisher.read', requestId: crypto.randomUUID(), params: { projectId: adds } })) as Envelope & { data?: { selectedAuthorityChain: { body: { activeKeys: { credentialId: string }[] } }[] } };
      const named = accountName(studioStorage(), adds);
      const own = new Set(read.data?.selectedAuthorityChain.flatMap((c) => c.body.activeKeys.map((k) => k.credentialId)) ?? []);
      request = { ...(request as object), params: { ...params, label: named ? freeName(named, adds, own) : passkeyName(new Date(), (read.data?.selectedAuthorityChain.at(-1)?.body.activeKeys.length ?? 0) + 1) } };
    }
    const response = (await service.call(request)) as Envelope & { data?: { authorityChain?: { body: { activeKeys: { keyId: string; credentialId: string }[] } }[] } };
    observe(response);
    // DESIGN 33.7, H1: a passkey the bridge's add made here is this account's, once the add committed.
    const chain = adds !== null && response.ok ? response.data?.authorityChain : undefined;
    if (chain) {
      const before = new Set(chain.at(-2)?.body.activeKeys.map((k) => k.keyId) ?? []);
      const fresh = chain.at(-1)?.body.activeKeys.find((k) => !before.has(k.keyId));
      if (fresh) notePasskey(fresh.credentialId, { made: adds! });
    }
    return response;
  };

export function installStudioBridge(service: AuthorService, options: Pick<BridgeOptions, 'approve' | 'perform' | 'readFirst' | 'onMutation' | 'scope' | 'login'> = {}): void {
  installBridge({ surface: 'studio', operations: studioOperations(service), dispatch: studioDispatch(service), ...options });
}
