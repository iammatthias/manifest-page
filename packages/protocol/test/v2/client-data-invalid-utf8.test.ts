// SOFTWARE-KEY FIXTURES: the link is vectors/link.json's first vector.
//
// VK-2 (factory/reviews/codex-v2-value-key.md): clientDataJSON bytes that are not valid UTF-8 take
// the whole-byte form. A tagged form is used only when unpacking it gives the same bytes (21.4, 21.5).
import { expect, test } from 'bun:test';
import { decodeBase64Url, encodeBase64Url } from '../../src/base64url';
import { packJson, unpackJson } from '../../src/v2/pack';
import { parseLink, type Link } from '../../src/v2/link';
import { loadVectors } from './vectors';

const base = loadVectors<{ vectors: Array<{ link: Link }> }>('link.json').vectors[0]!.link;

/** The vector with one byte of clientDataJSON replaced, as Codex's input: the first byte of `studio` becomes 0xff. */
function withByte(byte: number): Link {
  const link = structuredClone(base);
  const bytes = decodeBase64Url(link.authorization.clientDataJSON);
  bytes[new TextDecoder().decode(bytes).indexOf('studio')] = byte;
  (link.authorization as { clientDataJSON: string }).clientDataJSON = encodeBase64Url(bytes);
  return link;
}

const roundTrip = async (link: Link) => JSON.parse(new TextDecoder().decode(await unpackJson(await packJson(link as never)))) as Link;

test('clientDataJSON with an invalid UTF-8 byte packs and unpacks to the same 141 bytes', async () => {
  const bad = withByte(0xff);
  expect(parseLink(bad)).toBeTruthy();
  const out = await roundTrip(bad);
  expect(decodeBase64Url(out.authorization.clientDataJSON).length).toBe(141);
  expect(out.authorization.clientDataJSON).toBe(bad.authorization.clientDataJSON);
});

test('a lone continuation byte in clientDataJSON also round trips', async () => {
  const bad = withByte(0x80);
  expect((await roundTrip(bad)).authorization.clientDataJSON).toBe(bad.authorization.clientDataJSON);
});

test('the valid vector still round trips', async () => {
  expect((await roundTrip(base)).authorization.clientDataJSON).toBe(base.authorization.clientDataJSON);
});
