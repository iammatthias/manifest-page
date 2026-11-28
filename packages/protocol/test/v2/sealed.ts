// SOFTWARE FIXTURE, not a passkey's PRF: one fixed synthetic PRF output and the two functions the
// body tests use to reach what a value holds now that every value is read by one reader that needs a
// key (value.ts `openValue`). Nothing here decodes a stream without the key: `openSealed` verifies the
// tag like any reader, and `withStream` / `withEnvelopeKept` make the two bytes-edits a test needs,
// the second being what a party without the key can do.
import { sha256 } from '../../src/records';
import { encodeValueBody, openValue, type Value, type ValueRefusal } from '../../src/v2/value';
import { ENVELOPE_BYTES, KEY_CHECK_BYTES, NO_VALUE, deriveValueKey, sealValue, valueMacInput } from '../../src/v2/value-key';
import { PROFILE } from '../software-authenticator';

type Bytes = Uint8Array<ArrayBuffer>;

/** SOFTWARE FIXTURE: a synthetic PRF output, public and fixed. It is not a passkey's PRF. */
export const FIXTURE_PRF: Bytes = (await sha256(new TextEncoder().encode('fixture prf output sealed.ts'))) as Bytes;
export const fixtureKey = await deriveValueKey(FIXTURE_PRF);

/** A refusal of `openSealed`: `code` is the reader's refusal. */
export class Refusal extends Error {
  constructor(readonly code: ValueRefusal) {
    super(code);
    this.name = 'Refusal';
  }
}

/** A stream sealed under the fixture key, after `previous` (none by default). */
export async function sealStream(stream: Uint8Array, previous: Uint8Array = NO_VALUE): Promise<Bytes> {
  return sealValue(fixtureKey.keyCheck, previous, await fixtureKey.tag(valueMacInput(fixtureKey.keyCheck, previous, stream)), stream);
}

/** The value as the body encoder writes it, sealed under the fixture key. */
export async function sealValue8(value: Value): Promise<Bytes> {
  return sealStream(await encodeValueBody(value));
}

/** The reader's answer to `bytes` under the fixture key, a reader that holds no publisher, and the first active key as the passkey read. */
export const readSealed = (bytes: Uint8Array) => openValue(bytes, { profile: PROFILE, held: null, key: fixtureKey, readBy: (active) => active[0]?.keyId ?? null });

/** The value `bytes` holds, or a thrown `Refusal` whose `code` is why the reader refused it. */
export async function openSealed(bytes: Uint8Array): Promise<Value> {
  const opened = await readSealed(bytes);
  if (!opened.ok) throw new Refusal(opened.refusal);
  return opened.value;
}

/** A stream packValue wrote, sealed and read. */
export const openStream = async (stream: Uint8Array) => openSealed(await sealStream(stream));

/** The bytes after the 81-byte envelope. */
export const streamOf = (bytes: Uint8Array): Bytes => bytes.slice(ENVELOPE_BYTES) as Bytes;

/** The same envelope's key check and `previous`, a new valid tag over `stream`: for a test that edits the body and expects the body's own rule to refuse it. */
export async function withStream(bytes: Uint8Array, stream: Uint8Array): Promise<Bytes> {
  const keyCheck = bytes.subarray(1, 1 + KEY_CHECK_BYTES);
  const previous = bytes.subarray(1 + KEY_CHECK_BYTES, ENVELOPE_BYTES - 32);
  return sealValue(keyCheck, previous, await fixtureKey.tag(valueMacInput(keyCheck, previous, stream)), stream);
}

/** The old envelope, tag and all, in front of `stream`: what a party without the key can do. The reader refuses it as `value-mac`. */
export const withEnvelopeKept = (bytes: Uint8Array, stream: Uint8Array): Bytes => Uint8Array.from([...bytes.subarray(0, ENVELOPE_BYTES), ...stream]);
