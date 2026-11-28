// The wrong-key rule (DESIGN 32.20): what this browser may do after reading a passkey whose stored
// value is authenticated by a key derived from the passkey's PRF output. `judge` and `pinAfter` are
// pure; the pin's storage and the key's derivation sit below them. The model they are held to is
// packages/protocol/test/v2/value-key-model.ts, and tests/unit/pin.test.ts (T-K5) compares them on
// every input.
import { deriveValueKey, sameBytes, type ValueSealKey } from '@manifest/protocol/v2';
import { PIN_PREFIX, readKey, removeKey, studioStorage, writeKey } from './local-keys';

/**
 * The key check this browser keeps for one passkey. `provisional`: no read here has verified a value
 * under it, so it is evidence of one result only. A confirmed pin never moves.
 */
export type Pin = { readonly check: Uint8Array; readonly provisional: boolean };

/** How the passkey answered: its own authenticator (or a roaming key this browser made), or through another device (C11, `ownAuthenticatorAnswered`). */
export type Attachment = 'platform' | 'cross-platform';

/** What the envelope check said of the bytes under the derived key. `newer-format`: first byte 9 to 31. */
export type OpenedAs = 'empty' | 'ok' | 'value-format' | 'envelope-malformed' | 'value-key' | 'value-mac' | 'newer-format';

/**
 * What one read gives the rule. `mine`: the key check this read derived, null with no PRF result or
 * no user verification (C7). `ownWrite`: the bytes carry the pinned key check and are this browser's
 * last write. `holds`: this browser holds a publication of this publisher (C2).
 */
export type ReadFacts = { mine: Uint8Array | null; pin: Pin | null; attachment: Attachment; opened: OpenedAs; ownWrite?: boolean; holds?: boolean };

export type Verdict = 'vouched' | 'empty' | 'no-key' | 'key-changed' | 'rekey' | 'other-key' | 'unvouched';
/** `offer`: as today, behind its confirmation. `warned`: behind one more step. `withheld`: not offered. */
export type Replace = 'offer' | 'warned' | 'withheld';
export type Judged = { verdict: Verdict; write: boolean; replace: Replace };

/** The table of 32.20, "The rule, as amended", as one function. */
export function judge({ mine, pin: held, attachment, opened, ownWrite = false, holds = true }: ReadFacts): Judged {
  if (mine === null) return { verdict: 'no-key', write: false, replace: 'withheld' };
  let pin = held;
  if (pin !== null && !sameBytes(pin.check, mine)) {
    // Only a confirmed pin, or one the passkey's own authenticator cannot be asked about, says the key changed.
    if (!(pin.provisional && attachment === 'platform')) return { verdict: 'key-changed', write: false, replace: 'withheld' };
    // A key no read confirmed, over a passkey that holds nothing this browser does not hold: writing again loses nothing.
    if (opened === 'empty' || (opened === 'value-key' && ownWrite)) return { verdict: 'rekey', write: true, replace: 'offer' };
    // C1: a provisional pin yields to the passkey's own answer, and the read is judged under the read key.
    pin = { check: mine, provisional: true };
  }
  const established = pin !== null;
  if (opened === 'ok') return { verdict: 'vouched', write: true, replace: 'offer' };
  if (opened === 'empty') return { verdict: 'empty', write: established || attachment === 'platform', replace: 'withheld' };
  // C3: only a confirmed pin is offered "Replace anyway" over another key's check.
  if (opened === 'value-key') return pin !== null && !pin.provisional ? { verdict: 'unvouched', write: false, replace: 'warned' } : { verdict: 'other-key', write: false, replace: 'withheld' };
  // A newer Studio wrote it: this build never replaces it.
  if (opened === 'newer-format') return { verdict: 'unvouched', write: false, replace: 'withheld' };
  const offered = holds ? 'offer' : 'withheld';
  if (established || opened === 'value-mac') return { verdict: 'unvouched', write: false, replace: offered };
  // C2: with no pin, such bytes are treated as an empty passkey: replaceable from the passkey's own authenticator.
  return { verdict: 'unvouched', write: false, replace: attachment === 'platform' ? offered : 'withheld' };
}

/** What can move a pin. `wrote`: this browser's write to the passkey was committed. */
export type PinEvent =
  | { kind: 'created'; mine: Uint8Array | null; attachment: Attachment }
  | { kind: 'read'; mine: Uint8Array | null; attachment: Attachment; verdict: Verdict }
  | { kind: 'wrote'; mine: Uint8Array };

/**
 * The pin after an event (32.20, "The pin has a lifecycle"). It is only ever set to a key this browser
 * derived; bytes never choose it. A confirmed pin never moves. Removing the publisher removes it.
 */
export function pinAfter(pin: Pin | null, event: PinEvent): Pin | null {
  const { mine } = event;
  if (mine === null) return pin;
  if (pin !== null && !pin.provisional) return pin;
  const differs = pin !== null && !sameBytes(pin.check, mine);
  if (event.kind === 'created') return pin === null && event.attachment === 'platform' ? { check: mine, provisional: true } : pin;
  if (event.kind === 'wrote') return pin === null ? { check: mine, provisional: true } : pin;
  // A verified value confirms the read key, unless a provisional pin differs and the answer came through another device.
  if (event.verdict === 'vouched') return differs && event.attachment !== 'platform' ? pin : { check: mine, provisional: false };
  if (event.verdict === 'key-changed' || event.verdict === 'no-key') return pin;
  // A provisional pin the passkey's own authenticator contradicts moves to the read key and stays provisional.
  return differs && event.attachment === 'platform' ? { check: mine, provisional: true } : pin;
}

/**
 * From a read's first stored byte and the envelope's refusal (null: none) to what `judge` takes.
 * `value-format` with a first byte 9 to 31 is a newer Studio's value; any other byte is an older or foreign one.
 */
export function openedAs(firstByte: number | null, refusal: 'value-format' | 'envelope-malformed' | 'value-key' | 'value-mac' | null): OpenedAs {
  if (firstByte === null) return 'empty';
  if (refusal === null) return 'ok';
  return refusal === 'value-format' && firstByte >= 9 && firstByte <= 31 ? 'newer-format' : refusal;
}

// ---- Storage: one pin per passkey, beside the other local keys. No blob writer can reach it. ----

const BASE64URL_16 = /^[A-Za-z0-9_-]{22}$/;
const fromBase64Url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const toBase64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The pin kept for a passkey, or null when there is none or what is stored is not exactly a pin. */
export function pinOf(credentialId: string): Pin | null {
  const text = readKey(`${PIN_PREFIX}${credentialId}`);
  if (text === null) return null;
  try {
    const found = JSON.parse(text) as { check?: unknown; provisional?: unknown } | null;
    if (found === null || typeof found !== 'object' || typeof found.check !== 'string' || typeof found.provisional !== 'boolean' || !BASE64URL_16.test(found.check)) return null;
    const check = fromBase64Url(found.check);
    return check.length === 16 && toBase64Url(check) === found.check ? { check, provisional: found.provisional } : null;
  } catch {
    return null;
  }
}

export const savePin = (credentialId: string, pin: Pin): void => writeKey(`${PIN_PREFIX}${credentialId}`, JSON.stringify({ check: toBase64Url(pin.check), provisional: pin.provisional }));
export const removePin = (credentialId: string): void => removeKey(`${PIN_PREFIX}${credentialId}`);

/** "Remove from this browser" and Delete account (32.20): every pin goes, found by listing as forget.ts finds the other prefixed keys. */
export function removeAllPins(): void {
  const storage = studioStorage();
  if (!storage) return;
  try {
    const found: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(PIN_PREFIX)) found.push(key);
    }
    for (const key of found) removeKey(key);
  } catch {}
}

// ---- The key from a read (C7) ----

const USER_VERIFIED = 0x04;

/**
 * The key a read's PRF result gives, or null when there is no result or the assertion lacks user
 * verification (32.20 C7: such a result is dropped, and the read is `no-key`). The 32 bytes are
 * handed to `deriveValueKey` and not kept or logged here; the caller drops them.
 */
export async function keyFromRead(read: { prf: Uint8Array | null; authenticatorData: Uint8Array }): Promise<ValueSealKey | null> {
  if (read.prf === null || read.authenticatorData.length < 33 || (read.authenticatorData[32]! & USER_VERIFIED) === 0) return null;
  return deriveValueKey(read.prf);
}
