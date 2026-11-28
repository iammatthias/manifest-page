// SOFTWARE-KEY FIXTURES: the identity press's deterministic keys. Never a passkey.
// Saves release review finding L4, its link side (factory/reviews/release-review-2026-11-23.md).
import { expect, test } from 'bun:test';
import { encodeBase64Url } from '../../src/base64url';
import { encodeLinkFile, encodeLinkUrl } from '../../src/v2/codec';
import { deflateRaw } from '../../src/v2/deflate';
import { DICTIONARY_1 } from '../../src/v2/dictionary';
import { inspectLink } from '../../src/v2/link';
import { inflateWithDictionary, PACK_FORMAT } from '../../src/v2/pack';
import { makeIdentityPress } from './identity-press';
import { NOW, PROFILE, standInPolicy } from './press';

const press = await makeIdentityPress();
const zine = await press.publication(7);
const link = await (await press.state(await press.editions(zine, 3), { signer: press.second, authorityChain: press.chains.added })).link(3);
const frame = inflateWithDictionary((await encodeLinkFile(link)).subarray(1), 1 << 20);
/** Byte 536 of this frame sits in a key descriptor's slot; 33 makes it a hole the unpacker cannot fill. */
const crafted = frame.slice();
crafted[536] = 33;
const url = `https://manifest.page/read#v=2&p=${encodeBase64Url(new Uint8Array([PACK_FORMAT, ...deflateRaw(crafted, DICTIONARY_1)]))}`;

const settled = (u: string) =>
  inspectLink({ form: 'url', url: u }, { profile: PROFILE, contentPolicy: standInPolicy, now: NOW }).then(
    (result) => ({ threw: null, status: result.status }),
    (error: Error) => ({ threw: error.constructor.name, status: null }),
  );

test('L4 precondition: the frame before the change verifies, and its byte 536 is 32', async () => {
  expect(frame[536]).toBe(32);
  expect(await settled(await encodeLinkUrl(link))).toEqual({ threw: null, status: 'verified' });
});

test('L4: a frame with a hole in a key descriptor is a structured rejection, not a thrown Unavailable', async () => {
  expect(await settled(url)).toEqual({ threw: null, status: 'rejected' });
});

test('L4: a p of length 1 mod 4 is a structured INVALID_TRANSPORT on the link side', async () => {
  const result = await inspectLink({ form: 'url', url: 'https://manifest.page/read#v=2&p=AAAAA' }, { profile: PROFILE, contentPolicy: standInPolicy, now: NOW });
  expect(result.status === 'rejected' && result.error.code).toBe('INVALID_TRANSPORT');
});
