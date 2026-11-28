// SOFTWARE-KEY FIXTURES: the identity press's deterministic keys. Never a passkey.
// Saves release review finding L7 (factory/reviews/release-review-2026-11-23.md).
import { expect, test } from 'bun:test';
import { decodeBase64Url, encodeBase64Url } from '../../src/base64url';
import { decodeLinkTransport, encodeLinkFile, encodeLinkJson } from '../../src/v2/codec';
import type { Link } from '../../src/v2/link';
import { makeIdentityPress } from './identity-press';

const press = await makeIdentityPress();
const link = await (await press.state(await press.editions(await press.publication(7), 2))).link(2);
const BOM = [0xef, 0xbb, 0xbf];

/** `link` with a UTF-8 byte order mark put before its head proof's clientDataJSON. */
function withBom(l: Link): Link {
  const copy = structuredClone(l);
  copy.authorization.clientDataJSON = encodeBase64Url(new Uint8Array([...BOM, ...decodeBase64Url(copy.authorization.clientDataJSON)]));
  return copy;
}

const roundTrip = async (l: Link) => Buffer.from(await decodeLinkTransport({ form: 'file', bytes: await encodeLinkFile(l) })).equals(Buffer.from(encodeLinkJson(l)));

test('L7 precondition: a file gives back the link’s canonical bytes', async () => {
  expect(await roundTrip(link)).toBe(true);
});

test('L7: a file keeps a leading byte order mark in clientDataJSON', async () => {
  expect(await roundTrip(withBom(link))).toBe(true);
});
