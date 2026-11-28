// The passkey provider as an adversary (DESIGN 29.1, 32, 32.19): it holds the stored bytes and no key.
// It can keep, drop or replace them. It cannot make a passkey prompt, and it cannot evaluate the PRF.
// The most it can make of an honest value without the key: its body changed behind the envelope it
// kept, so the value fails the tag (`value-mac`).
//
// To look inside an honest value the TEST (not the provider) gets the key as Studio does: one get()
// with PRF in the page, on the virtual authenticator (with the synthetic PRF of synthetic-prf.ts where
// the journey copies credentials), then `deriveValueKey` and `openValue`. Virtual-authenticator evidence.
import { ENVELOPE_BYTES, deriveValueKey, encodeValueBody, openValue, sealValue, valueDigest, valueKeyPrfInput, valueMacInput, type Value, type ValueSealKey } from '../../packages/protocol/src/v2/index';
import type { Tab } from './cdp';

// The local relying party id is the Studio hostname (`rpIdFor`, apps/web/src/surfaces.ts).
const PROFILE = { origin: process.env['STUDIO_URL'] ?? `http://studio.manifest.localhost:${process.env['BASE_PORT'] ?? '8787'}`, rpId: process.env['RP_ID'] ?? 'studio.manifest.localhost' };

/**
 * The key the passkey `credentialId` gives, read the way Studio reads it: one get() in `tab`'s Studio
 * page that allows only that passkey and evaluates the PRF, then HKDF. The page's prompt counter sees it.
 */
export async function valueKeyOf(tab: Tab, credentialId: string): Promise<ValueSealKey> {
  const input = [...(await valueKeyPrfInput())];
  const first = await tab.evaluate<string | null>(`(async () => {
    const id = Uint8Array.from(atob(${JSON.stringify(credentialId)}.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const got = await navigator.credentials.get({ publicKey: { rpId: ${JSON.stringify(PROFILE.rpId)}, challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: 'public-key', id }], userVerification: 'required', extensions: { prf: { eval: { first: new Uint8Array(${JSON.stringify(input)}) } } } } });
    const first = got.getClientExtensionResults().prf?.results?.first;
    if (!first) return null;
    let text = '';
    for (const b of new Uint8Array(first)) text += String.fromCharCode(b);
    return btoa(text);
  })()`);
  if (first === null) throw new Error('the passkey gave no PRF result in the page');
  return deriveValueKey(Uint8Array.from(Buffer.from(first, 'base64')));
}

/** The value `bytes` opened under `key`, as the passkey `credentialId` was read. Throws with the refusal. */
export async function openedValue(bytes: Uint8Array, key: ValueSealKey, credentialId: string): Promise<Value> {
  const opened = await openValue(bytes, { profile: PROFILE, held: null, key, readBy: (active) => active.find((k) => k.credentialId === credentialId)?.keyId ?? null });
  if (!opened.ok) throw new Error(`the honest value does not open: ${opened.refusal}`);
  return opened.value;
}

/**
 * The honest value `bytes` on the passkey `credentialId` with its body changed by `edit` and its
 * envelope (format byte, key check, `previous`, tag) KEPT: the most a provider can make of a value it
 * did not write. Its tag no longer verifies, so every reader refuses it whole (`value-mac`).
 */
export async function rewrite(tab: Tab, credentialId: string, bytes: Uint8Array, edit: (value: Value) => Value | Promise<Value>): Promise<Uint8Array> {
  const value = await openedValue(bytes, await valueKeyOf(tab, credentialId), credentialId);
  const stream = await encodeValueBody(await edit(value));
  const out = new Uint8Array(ENVELOPE_BYTES + stream.length);
  out.set(bytes.subarray(0, ENVELOPE_BYTES));
  out.set(stream, ENVELOPE_BYTES);
  return out;
}

/**
 * The value `base64` (as a synthetic large blob holds it, standard base64) on the passkey `credentialId`,
 * opened the way Studio opens it: the test gets the key with one get() in `tab`'s page (`valueKeyOf`), then `openValue`.
 * No decoder here skips the tag (DESIGN 32.19 part 4). Throws with the refusal when the value does not open.
 */
export async function readValue(tab: Tab, credentialId: string, base64: string): Promise<Value> {
  return openedValue(Uint8Array.from(Buffer.from(base64, 'base64')), await valueKeyOf(tab, credentialId), credentialId);
}

/**
 * The value `bytes` on the passkey `credentialId` as ANOTHER HONEST DEVICE of the same person would write it: opened with the passkey's
 * key (one get() with PRF in `tab`'s page, as Studio does), `edit`ed, and sealed again under that same key, naming `bytes` as its
 * predecessor. It is what a second browser that holds the passkey writes, not what the provider can make: the provider holds no key
 * and cannot produce this (`rewrite` is its most). Virtual-authenticator evidence with the synthetic PRF where credentials are copied.
 */
export async function sealedByAnotherDevice(tab: Tab, credentialId: string, bytes: Uint8Array, edit: (value: Value) => Value | Promise<Value>): Promise<Uint8Array> {
  const key = await valueKeyOf(tab, credentialId);
  const value = await openedValue(bytes, key, credentialId);
  const stream = await encodeValueBody(await edit(value));
  const previous = await valueDigest(bytes);
  return sealValue(key.keyCheck, previous, await key.tag(valueMacInput(key.keyCheck, previous, stream)), stream);
}
