// A SYNTHETIC PRF for Chromium's virtual authenticator: TEST-ONLY, never product code (DESIGN 32.19).
//
// Why it exists (measured for this change on Chromium headless shell 1243): a credential copied with
// WebAuthn.getCredentials and WebAuthn.addCredential carries no PRF secret, since CDP's Credential type
// has no field for one, so the copy returns no PRF result at all. A journey that moves a passkey to a
// second browser (the provider's sync), or puts a device's credentials back, would otherwise read
// `no-key` there. Installed before any page script, this replaces the PRF result of every create()
// and get() that asks for `prf.eval.first` with HMAC-SHA-256(SHA-256("synthetic-prf:" || credential
// id), input): the same for one credential in every browser of a journey, as a synced provider's is
// assumed to be (32.19 part 2; measured on the owner's devices for one passkey only). The signature,
// the authenticator data and its user verification flag stay the device's own.
//
// Install it in EVERY browser of a journey, before syntheticLargeBlob (which redefines the same
// method, so this one defines it configurable) and before countPrompts. Synthetic evidence only.
import type { Tab } from './cdp';

const shim = (secret: string, atCreation: boolean) => `(() => {
  if (!globalThis.navigator?.credentials) return;
  const enc = new TextEncoder();
  const bytesOf = (v) => v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  async function prfOf(id, input) {
    let flipped = '';
    try { flipped = localStorage.getItem('__prf_variant') || ''; } catch {}
    const secret = await crypto.subtle.digest('SHA-256', enc.encode(${JSON.stringify(secret)} + (flipped ? flipped + ':' : '') + id));
    const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return await crypto.subtle.sign('HMAC', key, bytesOf(input));
  }
  async function dress(credential, input, creating) {
    if (!credential || !input) return credential;
    const first = await prfOf(credential.id, input);
    const results = credential.getClientExtensionResults();
    const prf = creating ? (${atCreation} ? { enabled: true, results: { first } } : { enabled: true }) : { results: { first } };
    Object.defineProperty(credential, 'getClientExtensionResults', { value: () => ({ ...results, prf }), configurable: true, writable: true });
    return credential;
  }
  const create = navigator.credentials.create.bind(navigator.credentials);
  navigator.credentials.create = async (options) => dress(await create(options), options?.publicKey?.extensions?.prf?.eval?.first, true);
  const get = navigator.credentials.get.bind(navigator.credentials);
  navigator.credentials.get = async (options) => dress(await get(options), options?.publicKey?.extensions?.prf?.eval?.first, false);
})();`;

/**
 * Installs the synthetic PRF in every document `tab` opens from now on. Install it before syntheticLargeBlob and countPrompts.
 * `variant` makes another secret for the same credential id: a browser whose PRF for a passkey differs from the others' (T-K7).
 * `atCreation: false` makes create() answer `enabled: true` with no result, as a provider does that evaluates PRF only at a get().
 * `setPrfVariant` changes the secret mid-journey (the page reads `localStorage['__prf_variant']` at every call), for a device whose
 * key for a passkey changes after it has read it.
 */
export const syntheticPrf = (tab: Tab, { variant = '', atCreation = true }: { variant?: string; atCreation?: boolean } = {}) =>
  tab.send('Page.addScriptToEvaluateOnNewDocument', { source: shim(`synthetic-prf:${variant ? `${variant}:` : ''}`, atCreation) });

/** From now on this tab's Studio origin gets another PRF for every passkey (`''` puts it back). Needs a Studio page open in `tab`. */
export const setPrfVariant = (tab: Tab, variant: string) =>
  tab.evaluate(`localStorage.setItem('__prf_variant', ${JSON.stringify(variant)})`);
