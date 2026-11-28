// A MODEL of value format 8 (DESIGN 32.19): the passkey's stored value authenticated by a key derived
// from that passkey's PRF output, written before any product code so the delta can be attacked.
// SOFTWARE SECRETS: 32 random bytes stand in for a credential's PRF secret. Nothing here is a passkey
// ceremony, a provider, a sync or a device, and nothing here says two devices get one PRF output.
//
//   prf input      = SHA-256("manifest:prf:value-key:1"): the `first` input of every evaluation, one for every passkey
//   mac key        = HKDF-SHA-256(PRF output, salt 32 zero bytes, info "manifest:value-mac:1"), an HMAC-SHA-256 key, not extractable
//   key check      = HKDF-SHA-256(PRF output, salt 32 zero bytes, info "manifest:value-key-check:1"), 16 bytes
//   value          = 0x08 || key check (16) || previous (32) || tag (32) || stream
//   tag            = HMAC-SHA-256(mac key, "manifest:value:8" NUL key check || previous || stream)
//   a value's name = SHA-256(0x01 || the value without its 32 tag bytes)
import { sha256 } from '../../src';

export type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (text: string) => new TextEncoder().encode(text);
export const concat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
export const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

export const VALUE_FORMAT_8 = 8;
export const KEY_CHECK_BYTES = 16;
const NAME_BYTES = 32;
const TAG_BYTES = 32;
/** Everything in front of the stream: the format byte, the key check, the name of the value before, the tag. */
export const ENVELOPE_BYTES = 1 + KEY_CHECK_BYTES + NAME_BYTES + TAG_BYTES;
/** `previous` for a value written to a passkey that held none, and the name of no bytes. */
export const NO_VALUE: Bytes = new Uint8Array(NAME_BYTES);

/** The one PRF input Studio ever evaluates for this purpose. Another purpose takes another string. */
export const prfInput = async (): Promise<Bytes> => (await sha256(utf8('manifest:prf:value-key:1'))) as Bytes;

/** What a read or a creation leaves a browser holding: a key it can use and cannot export, and that key's check value. */
export type ValueKey = { readonly keyCheck: Bytes; readonly mac: CryptoKey };

/** From the 32 bytes the passkey returned to the two things Studio keeps. The caller drops the 32 bytes. */
export async function deriveValueKey(prfOutput: Uint8Array): Promise<ValueKey> {
  const ikm = await crypto.subtle.importKey('raw', prfOutput as Bytes, 'HKDF', false, ['deriveKey', 'deriveBits']);
  const hkdf = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(info) });
  const mac = await crypto.subtle.deriveKey(hkdf('manifest:value-mac:1'), ikm, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
  const keyCheck = new Uint8Array(await crypto.subtle.deriveBits(hkdf('manifest:value-key-check:1'), ikm, KEY_CHECK_BYTES * 8));
  return { keyCheck, mac };
}

/** What the tag covers. Every part but the stream has a fixed length, so it is one unambiguous string. */
export const macInput = (keyCheck: Uint8Array, previous: Uint8Array, stream: Uint8Array): Bytes => concat(utf8('manifest:value:8'), Uint8Array.of(0), keyCheck, previous, stream);

/** The layout with the parts as given: for the attacks. */
export const sealRaw = (keyCheck: Uint8Array, previous: Uint8Array, tag: Uint8Array, stream: Uint8Array): Bytes => concat(Uint8Array.of(VALUE_FORMAT_8), keyCheck, previous, tag, stream);

/** A value as its writer seals it at the tap. */
export async function seal(key: ValueKey, stream: Uint8Array, previous: Uint8Array = NO_VALUE): Promise<Bytes> {
  const tag = new Uint8Array(await crypto.subtle.sign('HMAC', key.mac, macInput(key.keyCheck, previous, stream)));
  return sealRaw(key.keyCheck, previous, tag, stream);
}

const hasLayout = (value: Uint8Array) => value.length > ENVELOPE_BYTES && value[0] === VALUE_FORMAT_8;

/** A value's name. It leaves the tag out, so core can name a write before the tap without holding a key. Total, as format 7's was. */
export async function valueDigest(value: Uint8Array | null): Promise<Bytes> {
  if (value === null || value.length === 0) return NO_VALUE;
  if (!hasLayout(value)) return (await sha256(concat(Uint8Array.of(0), value))) as Bytes;
  const at = 1 + KEY_CHECK_BYTES + NAME_BYTES;
  return (await sha256(concat(Uint8Array.of(1), value.subarray(0, at), value.subarray(at + TAG_BYTES)))) as Bytes;
}
/** The name a value sealed from these parts will have, known before its tag exists. */
export const valueNameOf = async (keyCheck: Uint8Array, previous: Uint8Array, stream: Uint8Array): Promise<Bytes> => (await sha256(concat(Uint8Array.of(1, VALUE_FORMAT_8), keyCheck, previous, stream))) as Bytes;

/**
 * Why the envelope is refused, in the order the checks run (DESIGN 32.19, part 1).
 *   value-format        not a format 8 value: empty of meaning here, a format 6 or 7 value included
 *   envelope-malformed  first byte 8 and too short to hold an envelope and a stream
 *   value-key           the key check in the value is not this reader's: no tag is computed
 *   value-mac           the key check is this reader's and the tag does not verify
 */
export type Refusal = 'value-format' | 'envelope-malformed' | 'value-key' | 'value-mac';
export type Opened = { ok: true; stream: Bytes; previous: Bytes } | { ok: false; refusal: Refusal };

/** The envelope check: everything a reader decides about who wrote the bytes. It says nothing of what the stream holds. */
export async function openEnvelope(value: Uint8Array, key: ValueKey): Promise<Opened> {
  if (value.length < 1 || value[0] !== VALUE_FORMAT_8) return { ok: false, refusal: 'value-format' };
  if (!hasLayout(value)) return { ok: false, refusal: 'envelope-malformed' };
  const keyCheck = value.subarray(1, 1 + KEY_CHECK_BYTES);
  const previous = value.slice(1 + KEY_CHECK_BYTES, 1 + KEY_CHECK_BYTES + NAME_BYTES) as Bytes;
  const tag = value.subarray(ENVELOPE_BYTES - TAG_BYTES, ENVELOPE_BYTES);
  const stream = value.slice(ENVELOPE_BYTES) as Bytes;
  if (!same(keyCheck, key.keyCheck)) return { ok: false, refusal: 'value-key' };
  if (!(await crypto.subtle.verify('HMAC', key.mac, tag as Bytes, macInput(keyCheck, previous, stream)))) return { ok: false, refusal: 'value-mac' };
  return { ok: true, stream, previous };
}

// ---- A wrong key fails safe (DESIGN 32.19 part 2, as 32.20 amends it) ----

/** How the passkey answered: from its own authenticator (this device's copy, or a roaming key this browser made), or through another device. */
export type Attachment = 'platform' | 'cross-platform';

/**
 * The key check this browser keeps for one passkey. `provisional`: no read here has verified a value
 * under it yet, so it is evidence of one result only. A confirmed pin never moves.
 */
export type Pin = { readonly check: Uint8Array; readonly provisional: boolean };

/** What `openEnvelope` said of the bytes under the derived key; 'empty' for no bytes. `newer-format`: first byte 9 to 31. `value-format`: any other byte that is not 8, formats 6 and 7 included. */
export type OpenedAs = 'empty' | 'ok' | Refusal | 'newer-format';

/**
 * What one read of one passkey gives the rule.
 *   mine       the key check this read derived; null when the passkey returned no PRF result, or the read lacked user verification
 *   pin        what this browser has kept for this passkey, or null (see `pinAfter`)
 *   ownWrite   the bytes carry the pinned key check and their name is the name this browser last wrote to this passkey
 *   holds      this browser holds a publication of this publisher
 */
export type ReadFacts = { mine: Uint8Array | null; pin: Pin | null; attachment: Attachment; opened: OpenedAs; ownWrite?: boolean; holds?: boolean };

/**
 *   vouched       written by a holder of this passkey. The only verdict under which anything is taken
 *   empty         the passkey returned no bytes
 *   no-key        the passkey returned no usable PRF result: nothing can be judged or written here
 *   key-changed   this browser once verified a value under another key for this passkey (or holds another key and cannot ask the passkey's own authenticator)
 *   rekey         the key a creation or a first write used is not the key reads return, and the passkey holds nothing but this browser's own write: it writes again under the read key
 *   other-key     the bytes carry another key's check and this browser has no confirmed memory to say whose fault that is
 *   unvouched     the bytes are not a value any holder of the key this browser trusts wrote
 */
export type Verdict = 'vouched' | 'empty' | 'no-key' | 'key-changed' | 'rekey' | 'other-key' | 'unvouched';
/** `offer`: as today, behind its confirmation. `warned`: behind one more step that names the other possibility. `withheld`: not offered. */
export type Replace = 'offer' | 'warned' | 'withheld';
export type Judged = { verdict: Verdict; write: boolean; replace: Replace };

/**
 * The whole rule, as one pure function (32.20). `write` is whether this browser may write this passkey
 * after this read; `replace` is whether it may write over bytes it could not take. Both also need what
 * they need today (a read that counts; a confirmation for "Replace").
 */
export function judge({ mine, pin: held, attachment, opened, ownWrite = false, holds = true }: ReadFacts): Judged {
  if (mine === null) return { verdict: 'no-key', write: false, replace: 'withheld' };
  let pin = held;
  if (pin !== null && !same(pin.check, mine)) {
    // Only a pin a read confirmed, or one the passkey's own authenticator cannot be asked about, says the key changed.
    if (!(pin.provisional && attachment === 'platform')) return { verdict: 'key-changed', write: false, replace: 'withheld' };
    // A key no read ever confirmed, on a passkey that holds nothing this browser does not hold: nothing can be lost by writing it again.
    if (opened === 'empty' || (opened === 'value-key' && ownWrite)) return { verdict: 'rekey', write: true, replace: 'offer' };
    // C1: a provisional pin yields to the passkey's own answer. The read is judged under the read key, still provisional.
    pin = { check: mine, provisional: true };
  }
  const established = pin !== null;
  if (opened === 'ok') return { verdict: 'vouched', write: true, replace: 'offer' };
  // An empty passkey takes its first value from a browser whose key is established, or from the passkey's own authenticator.
  if (opened === 'empty') return { verdict: 'empty', write: established || attachment === 'platform', replace: 'withheld' };
  // C3: only a pin a read confirmed is offered "Replace anyway" over another key's check.
  if (opened === 'value-key') return pin !== null && !pin.provisional ? { verdict: 'unvouched', write: false, replace: 'warned' } : { verdict: 'other-key', write: false, replace: 'withheld' };
  // A newer Studio wrote it: an older build never replaces it.
  if (opened === 'newer-format') return { verdict: 'unvouched', write: false, replace: 'withheld' };
  const offered = holds ? 'offer' : 'withheld';
  // This reader's own key check with a failed tag, or bytes that are no format 8 value: no honest holder of another key wrote them.
  if (established || opened === 'value-mac') return { verdict: 'unvouched', write: false, replace: offered };
  // C2: with no pin, such bytes are treated as an empty passkey is: replaceable from the passkey's own authenticator.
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
  const differs = pin !== null && !same(pin.check, mine);
  if (event.kind === 'created') return pin === null && event.attachment === 'platform' ? { check: mine, provisional: true } : pin;
  if (event.kind === 'wrote') return pin === null ? { check: mine, provisional: true } : pin;
  // A read. A value that verified confirms the read key, over no pin, the same pin, or a provisional pin the passkey's own authenticator contradicts.
  if (event.verdict === 'vouched') return differs && event.attachment !== 'platform' ? pin : { check: mine, provisional: false };
  if (event.verdict === 'key-changed' || event.verdict === 'no-key') return pin;
  // A provisional pin that the passkey's own authenticator contradicts moves to the read key and stays provisional (rekey, and C1's other rows).
  return differs && event.attachment === 'platform' ? { check: mine, provisional: true } : pin;
}

// ---- Which ceremony carries PRF (DESIGN 32.19, part 3) ----

/** Every call Studio makes under its relying party (the table of MP2-224). */
export type Ceremony = 'create' | 'read' | 'head' | 'close' | 'account-close' | 'authority' | 'key-accept' | 'save';
/** The ceremonies whose assertion leaves the device: into a link, a key history, or the usage endpoint. */
export const ASSERTION_LEAVES: readonly Ceremony[] = ['head', 'close', 'account-close', 'authority', 'key-accept'];

type Extensions = { prf?: { eval: { first: Bytes } }; largeBlob?: { support: 'preferred' } | { read: true } | { write: Uint8Array } };

/**
 * The extensions each call asks for: the rule `passkey.ts` is held to. PRF rides the creation and the
 * reads and nothing else. A write never carries it: the bytes are fixed before the call, so the key
 * the call would return could not have made them.
 */
export function extensionsFor(ceremony: Ceremony, input: Bytes, parts: { write?: Uint8Array | null; read?: boolean } = {}): Extensions {
  if (ceremony === 'create') return { largeBlob: { support: 'preferred' }, prf: { eval: { first: input } } };
  if (ceremony === 'read') return { largeBlob: { read: true }, prf: { eval: { first: input } } };
  if (parts.write) return { largeBlob: { write: parts.write } };
  // Delete account's call signs and reads (32.18, the folds). It still carries no PRF: its assertion goes to the usage endpoint.
  return ceremony === 'account-close' && parts.read ? { largeBlob: { read: true } } : {};
}

/** A software stand-in for one credential's PRF: WebAuthn hashes the input under its own tag, then the authenticator keys it with a secret held with the credential. */
export async function softwarePrf(secret: Uint8Array = crypto.getRandomValues(new Uint8Array(32))) {
  const key = await crypto.subtle.importKey('raw', secret as Bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return async (input: Uint8Array): Promise<Bytes> => new Uint8Array(await crypto.subtle.sign('HMAC', key, await sha256(concat(utf8('WebAuthn PRF'), Uint8Array.of(0), input))));
}

// ---- The chain of names, and how long a read counts (DESIGN 32.16; unchanged by 32.19) ----

/**
 * What a read tells a browser about the write it found, from the names it remembers for that passkey:
 * `last`, the value it last read from or wrote to it, and `seen`, every one before it.
 *   same           the value it last saw
 *   next           built on the value it last saw
 *   rolled-back    a value it saw before and saw replaced: put back
 *   replaced       built on an older value it knew: the writer had not seen `last`
 *   unknown        built on a value it never saw: only what the value holds can say whether anything is missing
 * A browser with no memory of the passkey has nothing to compare: `first`.
 */
export type Lineage = 'first' | 'same' | 'next' | 'rolled-back' | 'replaced' | 'unknown';
export function lineageOf(value: { digest: Uint8Array; previous: Uint8Array }, memory: { last: Uint8Array | null; seen: readonly Uint8Array[] }): Lineage {
  if (memory.last === null) return 'first';
  if (same(value.digest, memory.last)) return 'same';
  if (same(value.previous, memory.last)) return 'next';
  if (memory.seen.some((d) => same(d, value.digest))) return 'rolled-back';
  if (memory.seen.some((d) => same(d, value.previous))) return 'replaced';
  return 'unknown';
}

/**
 * How long a passkey read counts before a write (MP2-227, 32.18). `readAt` is the read, and no write
 * moves it. `awayFor` is the longest unbroken stretch since the read in which the page was hidden or
 * took none of the input events 32.18 lists (N8). The product's function is Studio's; this is the rule it is held to.
 */
export const READ_CAP_MS = 8 * 60 * 60_000;
export const READ_AWAY_MS = 30 * 60_000;
export const readIsFresh = ({ readAt, awayFor, now }: { readAt: number; awayFor: number; now: number }) => now >= readAt && now - readAt < READ_CAP_MS && awayFor < READ_AWAY_MS;
