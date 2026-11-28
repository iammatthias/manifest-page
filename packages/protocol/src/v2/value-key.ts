/**
 * The envelope of value format 8 (DESIGN.md 32.19 part 1, 32.20): a passkey's stored value is
 * authenticated by a key derived from that passkey's PRF output.
 *
 *   prf input      = SHA-256("manifest:prf:value-key:1"), sent as prf.eval.first: one input for every passkey
 *   mac key        = HKDF-SHA-256(PRF output, salt 32 zero bytes, info "manifest:value-mac:1"), HMAC-SHA-256, not extractable
 *   key check      = HKDF-SHA-256(PRF output, salt 32 zero bytes, info "manifest:value-key-check:1"), 16 bytes
 *   value          = 0x08 || key check (16) || previous (32) || tag (32) || stream
 *   tag            = HMAC-SHA-256(mac key, "manifest:value:8" NUL key check || previous || stream)
 *   a value's name = SHA-256(0x01 || the value without its 32 tag bytes), for bytes of this layout
 *
 * The PRF input separates this purpose from any other at the authenticator, and the HKDF `info`
 * separates the MAC key from the key check. This file derives the key, splits and judges the envelope,
 * names values, and relates key histories. What the stream holds is `openValue`'s (value.ts).
 */
import { canonicalize, type JsonValue } from '../json';
import { sha256, type AuthorityCertificate } from '../records';

type Bytes = Uint8Array<ArrayBuffer>;

export const ENVELOPE_FORMAT = 8;
export const KEY_CHECK_BYTES = 16;
const NAME_BYTES = 32;
const TAG_BYTES = 32;
/** Everything in front of the stream: the format byte, the key check, the name of the value before, the tag. */
export const ENVELOPE_BYTES = 1 + KEY_CHECK_BYTES + NAME_BYTES + TAG_BYTES;
/** `previous` for a value written to a passkey that held none, and the name of no bytes. */
export const NO_VALUE: Bytes = new Uint8Array(NAME_BYTES);

const utf8 = (text: string) => new TextEncoder().encode(text);
function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
export const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The one PRF input Studio evaluates for this purpose. Any other use of PRF takes another string. */
export const valueKeyPrfInput = async (): Promise<Bytes> => (await sha256(utf8('manifest:prf:value-key:1'))) as Bytes;

/**
 * A reader's handle on the key one passkey read derived: which key it is, and a check of a tag under
 * it. The key itself stays with whoever derived it.
 */
export type ValueKey = { readonly keyCheck: Uint8Array; verify(input: Uint8Array, tag: Uint8Array): Promise<boolean> };
/** The same, for the browser that writes: it can also make a tag. */
export type ValueSealKey = ValueKey & { tag(input: Uint8Array): Promise<Bytes> };

/**
 * From the 32 bytes a passkey's PRF returned to the key Studio keeps. The MAC key is imported not
 * extractable and lives only in the functions returned; the caller drops the 32 bytes.
 */
export async function deriveValueKey(prfOutput: Uint8Array): Promise<ValueSealKey> {
  const ikm = await crypto.subtle.importKey('raw', prfOutput as Bytes, 'HKDF', false, ['deriveKey', 'deriveBits']);
  const hkdf = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(info) });
  const mac = await crypto.subtle.deriveKey(hkdf('manifest:value-mac:1'), ikm, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
  const keyCheck = new Uint8Array(await crypto.subtle.deriveBits(hkdf('manifest:value-key-check:1'), ikm, KEY_CHECK_BYTES * 8));
  return {
    keyCheck,
    tag: async (input) => new Uint8Array(await crypto.subtle.sign('HMAC', mac, input as Bytes)),
    verify: (input, tag) => crypto.subtle.verify('HMAC', mac, tag as Bytes, input as Bytes),
  };
}

/** What the tag covers. Every part but the stream has a fixed length, so it is one unambiguous string. */
export function valueMacInput(keyCheck: Uint8Array, previous: Uint8Array, stream: Uint8Array): Bytes {
  if (keyCheck.length !== KEY_CHECK_BYTES || previous.length !== NAME_BYTES) throw new RangeError('a key check is 16 bytes and a value names its predecessor in 32');
  return concat(utf8('manifest:value:8'), Uint8Array.of(0), keyCheck, previous, stream);
}

/** A value from its parts, as its writer seals it at the tap. RangeError for parts of the wrong size. */
export function sealValue(keyCheck: Uint8Array, previous: Uint8Array, tag: Uint8Array, stream: Uint8Array): Bytes {
  if (keyCheck.length !== KEY_CHECK_BYTES || previous.length !== NAME_BYTES || tag.length !== TAG_BYTES) throw new RangeError('a value is a 16-byte key check, a 32-byte name and a 32-byte tag in front of its stream');
  return concat(Uint8Array.of(ENVELOPE_FORMAT), keyCheck, previous, tag, stream);
}

const hasLayout = (value: Uint8Array) => value.length > ENVELOPE_BYTES && value[0] === ENVELOPE_FORMAT;
const TAG_AT = 1 + KEY_CHECK_BYTES + NAME_BYTES;

/**
 * A value's name: what a later value carries as `previous`, and what a browser remembers of a value
 * it read or wrote. It leaves the tag out, so core names a write before the tap without holding a
 * key. So a name says nothing about whether the tag verifies: compare whole bytes where that matters
 * (32.20, C4). Total: other bytes are named by all of their bytes, and no bytes are `NO_VALUE`.
 */
export async function valueDigest(value: Uint8Array | null): Promise<Bytes> {
  if (value === null || value.length === 0) return NO_VALUE;
  if (!hasLayout(value)) return (await sha256(concat(Uint8Array.of(0), value))) as Bytes;
  return (await sha256(concat(Uint8Array.of(1), value.subarray(0, TAG_AT), value.subarray(TAG_AT + TAG_BYTES)))) as Bytes;
}

/** The name a value sealed from these parts will have, known before its tag exists. */
export const valueNameOf = async (keyCheck: Uint8Array, previous: Uint8Array, stream: Uint8Array): Promise<Bytes> => (await sha256(concat(Uint8Array.of(1, ENVELOPE_FORMAT), keyCheck, previous, stream))) as Bytes;

/**
 *   value-format        not a format 8 value: a format 6 or 7 value included
 *   envelope-malformed  first byte 8 and too short to hold an envelope and a stream
 *   value-key           the key check in the value is not this reader's: no tag is computed
 *   value-mac           the key check is this reader's and the tag does not verify
 */
export type EnvelopeRefusal = 'value-format' | 'envelope-malformed' | 'value-key' | 'value-mac';
export type Envelope = { previous: Bytes; stream: Bytes };

/**
 * Steps 1 to 4 of 32.19 part 1: everything a reader decides about who wrote the bytes. The key check
 * is compared before the tag and never in its place. Nothing is inflated.
 */
export async function readEnvelope(value: Uint8Array, key: ValueKey): Promise<{ ok: true; envelope: Envelope } | { ok: false; refusal: EnvelopeRefusal }> {
  if (value.length < 1 || value[0] !== ENVELOPE_FORMAT) return { ok: false, refusal: 'value-format' };
  if (!hasLayout(value)) return { ok: false, refusal: 'envelope-malformed' };
  const keyCheck = value.subarray(1, 1 + KEY_CHECK_BYTES);
  const previous = value.slice(1 + KEY_CHECK_BYTES, TAG_AT) as Bytes;
  const tag = value.subarray(TAG_AT, ENVELOPE_BYTES);
  const stream = value.slice(ENVELOPE_BYTES) as Bytes;
  if (!sameBytes(keyCheck, key.keyCheck)) return { ok: false, refusal: 'value-key' };
  if (!(await key.verify(valueMacInput(keyCheck, previous, stream), tag))) return { ok: false, refusal: 'value-mac' };
  return { ok: true, envelope: { previous, stream } };
}

/** The key check and the name of the value before, read from bytes of the envelope's layout with no check at all: for lineage, never for trust. */
export function envelopeNames(value: Uint8Array): { keyCheck: Bytes; previous: Bytes } | null {
  return hasLayout(value) ? { keyCheck: value.slice(1, 1 + KEY_CHECK_BYTES) as Bytes, previous: value.slice(1 + KEY_CHECK_BYTES, TAG_AT) as Bytes } : null;
}

/**
 * How `theirs` stands to `held` (32.18, N5): the same key history, an `older` one (a strict prefix of
 * `held`), a `longer` one (`held` is a strict prefix of it), or `diverged`. Two certificates are the
 * same when their bodies and approvals are. Epoch 0 is compared by its body alone, since its approval
 * is optional.
 */
export type HistoryRelation = 'same' | 'older' | 'longer' | 'diverged';
export async function relateHistories(held: readonly AuthorityCertificate[], theirs: readonly AuthorityCertificate[]): Promise<HistoryRelation> {
  const name = (c: AuthorityCertificate, i: number) => canonicalize((i === 0 ? c.body : { body: c.body, approvals: c.approvals }) as unknown as JsonValue);
  const shared = Math.min(held.length, theirs.length);
  for (let i = 0; i < shared; i++) if (name(held[i]!, i) !== name(theirs[i]!, i)) return 'diverged';
  return held.length === theirs.length ? 'same' : theirs.length < held.length ? 'older' : 'longer';
}
