// Saves release review finding L4 / V7 on the value side. SYNTHETIC: software keys stand in for passkeys, and a synthetic
// PRF output per software credential stands in for a passkey's PRF (./session.ts); nothing here is a passkey ceremony.
//
// Format 8 (DESIGN 32.19 part 1): a frame edited behind the honest envelope by a party with no key fails the tag
// (step 4) before any frame is parsed, so it is `unvouched`. The malformed frame itself is reached through `sealedBy`,
// a holder of the passkey's key, whose tag verifies: the frame is then parsed (step 5) and refused `unreadable`.
import { expect, test } from 'bun:test';
import { decodeCbor, encodeCbor, Tagged, type CborValue } from '../../../protocol/src/v2/cbor';
import { FRAME_TAGS, MEMBERS, TAG } from '../../../protocol/src/v2/frame';
import { encodeBase64Url } from '@manifest/protocol';
import { deriveValueKey, sealValue, valueMacInput } from '@manifest/protocol/v2';
import { deflateRaw } from '../../../protocol/src/v2/deflate';
import { DICTIONARY_1 } from '../../../protocol/src/v2/dictionary';
import { softwarePrfOutput } from './session';
import { identityBlob, v2World } from './support';
import { bodyOf, bytesOfBody, merge, started } from './trust-support';

/** `body` sealed under the synthetic key of `credentialId`: a holder of that passkey's key writes CBOR no encoder made (32.19 part 6). */
async function sealedBody(credentialId: string, body: CborValue) {
  const key = await deriveValueKey(await softwarePrfOutput(credentialId));
  const stream = deflateRaw(encodeCbor(body), DICTIONARY_1);
  const previous = new Uint8Array(32);
  return encodeBase64Url(sealValue(key.keyCheck, previous, await key.tag(valueMacInput(key.keyCheck, previous, stream)), stream));
}

/** The author's value with the publisher record's founding key, in the frame, replaced by a tagged hole. */
async function holeInFoundingKey() {
  const a = await v2World();
  await started(a, a.authenticator, 'Zine', 'A1');
  const honest = identityBlob(a)!;
  const body = (await bodyOf(honest, encodeBase64Url(a.authenticator.credentialId))) as CborValue[];
  const frame = body[0] as Uint8Array;
  const tree = decodeCbor(frame, { maxDepth: 64, maxItems: frame.length, tags: FRAME_TAGS }) as Map<number, CborValue>;
  const publisher = (tree.get(MEMBERS.indexOf('records' as never)) as CborValue[])[0] as Tagged;
  const members = publisher.value as CborValue[];
  const replaced = members[2];
  members[2] = new Tagged(TAG.signature, 0);
  body[0] = encodeCbor(tree);
  // `hostile`: behind the honest envelope with no key. `keyHeld`: sealed by a holder of the passkey's key.
  return { a, replaced, hostile: bytesOfBody(body, honest), keyHeld: await sealedBody(encodeBase64Url(a.authenticator.credentialId), body) };
}

test('L4 setup: the founding key the edit replaces is a shaped key descriptor', async () => {
  const { replaced } = await holeInFoundingKey();
  expect(replaced instanceof Tagged && replaced.tag === TAG.shaped).toBe(true);
});

// MP2-202 (DESIGN 29.9) makes bytes that decode and do not unpack a result, `refused` and `unreadable`, never a thrown failure; the claim kept is that no such value reaches the caller as INTERNAL_ERROR.
const outcomeOf = (response: Awaited<ReturnType<typeof merge>>) => (response.ok ? `${response.data.outcome}:${response.data.reason}` : response.error.code);

test('L4 / V7: a frame with a hole in a key descriptor, planted with no key, is refused whole as unvouched, not an internal error', async () => {
  // Format 8: the planted frame fails the tag before it is parsed (rule 2). The sealedBy test below reaches the parse.
  const { a, hostile } = await holeInFoundingKey();
  expect(outcomeOf(await merge(a, hostile))).toBe('refused:unvouched');
});

test('L4 / V7, through a key holder (sealedBy): a frame with a hole in a key descriptor is refused as a bad argument, not an internal error', async () => {
  const { a, keyHeld } = await holeInFoundingKey();
  expect(outcomeOf(await merge(a, keyHeld))).toBe('refused:unreadable');
});

test('L4 setup: base64url bytes of a whole length that are no value are refused as a bad argument', async () => {
  const a = await v2World();
  expect(outcomeOf(await merge(a, 'AAAA'))).toBe('refused:unreadable');
});

test('L4 / V7: base64url bytes whose length is 1 mod 4 are refused as a bad argument, not an internal error', async () => {
  const a = await v2World();
  const response = await merge(a, 'AAAAA');
  expect(response.ok ? 'merged' : response.error.code).toBe('INVALID_ARGUMENT');
});

test('L4 / V7: a file whose base64url bytes are 1 mod 4 long is refused as a bad encoding, not an internal error', async () => {
  const a = await v2World();
  const response = await a.call2('link.inspect', { input: { kind: 'file', bytes: 'AAAAA' } });
  expect(response.ok ? 'read' : [response.error.code, response.error.fieldPath]).toEqual(['INVALID_ENCODING', '/params/input/bytes']);
});
