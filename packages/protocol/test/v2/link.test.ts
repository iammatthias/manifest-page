// SOFTWARE-KEY FIXTURES throughout (see press.ts).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeBase64Url } from '../../src/base64url';
import { gzip } from '../../src/codec';
import { canonicalize } from '../../src/json';
import { decodeLinkTransport, encodeLinkFile, encodeLinkJson, encodeLinkUrl, linkPayload, OLDER_FORMAT_MESSAGE } from '../../src/v2/codec';
import { inspectLink } from '../../src/v2/link';
import { inflateRaw } from '../../src/inflate';
import { deflateRaw } from '../../src/v2/deflate';
import { DICTIONARY_1 } from '../../src/v2/dictionary';
import { packFrame } from '../../src/v2/frame';
import { PACK_FORMAT } from '../../src/v2/pack';
import type { Link } from '../../src/v2/link';
import { modelV2 } from './model';
import { inspectJson, NOW, PROFILE, standInPolicy, verdict } from './press';
import { loadVectors, tracker } from './vectors';

type LinkVector = { rule: string; expect: string; why?: string; edition?: number; link: Link; url?: string };
const vectors = loadVectors<{ vectors: LinkVector[] }>('link.json').vectors;
const SPEC = join(import.meta.dir, '../../../../spec');

const rejected = async (url: string) => {
  const result = await inspectLink({ form: 'url', url }, { profile: PROFILE, now: NOW, contentPolicy: standInPolicy });
  return result.status === 'rejected' ? result.error.code : result.status;
};

describe('link.json', () => {
  const seen = tracker('link.json', vectors);
  for (const [i, vector] of vectors.entries()) {
    test(`${vector.expect}: ${vector.why ?? `edition ${vector.edition}`}`, async () => {
      if (vector.expect === 'valid') {
        const result = await inspectJson(vector.link);
        expect(result.status).toBe('verified');
        if (result.status !== 'verified') return;
        expect(result.verified.entry?.sequence).toBe(vector.edition!);
        expect(result.verified.size).toBe(9);
        // The URL decodes to the canonical link, and verifies the same way.
        expect(new TextDecoder().decode(await decodeLinkTransport({ form: 'url', url: vector.url! }))).toBe(canonicalize(vector.link as never));
        expect(await rejected(vector.url!)).toBe('verified');
        // The pack encoder is deterministic, so the URL is reproduced exactly.
        expect(await encodeLinkUrl(vector.link)).toBe(vector.url!);
      } else if (vector.expect === 'CONTENT_POLICY_VIOLATION') {
        const result = await inspectJson(vector.link);
        expect(result.status).toBe('content-rejected');
        if (result.status === 'content-rejected') expect(result.error.code).toBe('CONTENT_POLICY_VIOLATION');
        // Without a policy the link is signed and structurally valid, but never the reading state.
        expect((await inspectJson(vector.link, { contentPolicy: undefined })).status).toBe('verified-unchecked-content');
        expect(await rejected(vector.url!)).toBe('content-rejected');
      } else {
        expect(await verdict(vector.link)).toBe(vector.expect);
      }
      seen.mark(i);
    });
  }
  seen.expectAll();

  test('the model reaches the same verdict on every vector (differential)', async () => {
    const { verifyLink } = await modelV2();
    for (const vector of vectors) {
      const model = await verifyLink(structuredClone(vector.link), 32);
      const ours = await verdict(vector.link, { contentPolicy: undefined });
      expect(model.ok ? 'valid' : model.code).toBe(ours === 'verified-unchecked-content' ? 'valid' : ours);
    }
  });
});

describe('transport (MP2-045, MP2-001, MP2-002)', () => {
  const valid = vectors[0]!.url!;
  const payload = valid.slice(valid.indexOf('&p=') + 3);
  const base = 'https://manifest.page/read#';

  test('exactly v=2 then p, once each', async () => {
    expect(await rejected(`${base}p=${payload}&v=2`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(`${base}v=2&p=${payload}&p=${payload}`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(`${base}v=2&v=2&p=${payload}`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(`${base}v=2&p=${payload}&e=${'A'.repeat(43)}`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(`${base}v=2`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(`${base}v=2&p=`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(`${base}v=02&p=${payload}`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(`${base}v=two&p=${payload}`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(`https://manifest.page/draft#v=2&p=${payload}`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(`https://evil.example/read#v=2&p=${payload}`)).toBe('INVALID_TRANSPORT');
  });

  test('another version is UNSUPPORTED_VERSION, read before inflating', async () => {
    expect(await rejected(`${base}v=3&p=${payload}`)).toBe('UNSUPPORTED_VERSION');
    expect(await rejected(`${base}v=1&p=garbage`)).toBe('UNSUPPORTED_VERSION');
  });

  test('a version 1 link is UNSUPPORTED_VERSION with the older-format message (MP2-002)', async () => {
    const v1 = readFileSync(join(SPEC, 'conformance/fixtures/valid.url.txt'), 'utf8').trim();
    const result = await inspectLink({ form: 'url', url: v1 }, { profile: PROFILE, now: NOW });
    expect(result.status === 'rejected' && result.error.code).toBe('UNSUPPORTED_VERSION');
    expect(result.status === 'rejected' && result.error.message).toBe(OLDER_FORMAT_MESSAGE);
  });

  test('whitespace is not stripped: a trailing line feed is INVALID_TRANSPORT', async () => {
    expect(await rejected(`${valid}\n`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(` ${valid}`)).toBe('INVALID_TRANSPORT');
  });

  test('size bounds come first: the URL, then the compressed payload, before any inflate', async () => {
    expect(await rejected(`${base}v=2&p=${'A'.repeat(32_768)}`)).toBe('SIZE_LIMIT');
    // 24,001 compressed bytes, as Base64url, is refused on its length alone.
    expect(await rejected(`${base}v=2&p=${encodeBase64Url(new Uint8Array(24_001))}`)).toBe('SIZE_LIMIT');
    expect(() => linkPayload(`${base}v=2&p=${encodeBase64Url(new Uint8Array(24_001))}`)).toThrow('24,000');
  });

  test('Base64url must be canonical', async () => {
    // "BA" is the canonical form of one byte 0x04, the format byte alone; "BB" sets an unused bit. Five characters cannot be Base64url.
    expect(await rejected(`${base}v=2&p=BA`)).toBe('INVALID_GZIP');
    expect(await rejected(`${base}v=2&p=BB`)).toBe('INVALID_TRANSPORT');
    expect(await rejected(`${base}v=2&p=AAAAA`)).toBe('INVALID_TRANSPORT');
  });

  const inspectFile = async (bytes: Uint8Array) => {
    const result = await inspectLink({ form: 'file', bytes }, { profile: PROFILE, now: NOW, contentPolicy: standInPolicy });
    return result.status === 'rejected' ? result.error.code : result.status;
  };
  /** The current pack format around hand-made frame bytes. */
  const packed = (frame: Uint8Array) => new Uint8Array([PACK_FORMAT, ...deflateRaw(frame, DICTIONARY_1)]);

  test('the pack profile: a format byte, one DEFLATE stream, no trailing data, bounded output (section 21)', async () => {
    const pack = await encodeLinkFile(vectors[0]!.link);
    expect(pack[0]).toBe(PACK_FORMAT);
    expect(await inspectFile(pack)).toBe('verified');
    expect(await inspectFile(new Uint8Array([...pack, 0]))).toBe('INVALID_GZIP');
    expect(await inspectFile(pack.subarray(0, pack.length - 1))).toBe('INVALID_GZIP');
    // Format 1 is the form before the author head (section 22.9), 2 the author-head form (24.12), 3 the form before MP2-190; 5 is unknown.
    expect(await inspectFile(new Uint8Array([1, ...pack.subarray(1)]))).toBe('UNSUPPORTED_VERSION');
    expect(await inspectFile(new Uint8Array([2, ...pack.subarray(1)]))).toBe('UNSUPPORTED_VERSION');
    expect(await inspectFile(new Uint8Array([3, ...pack.subarray(1)]))).toBe('UNSUPPORTED_VERSION');
    expect(await inspectFile(new Uint8Array([5, ...pack.subarray(1)]))).toBe('UNSUPPORTED_VERSION');
    expect(await inspectFile(new Uint8Array([0, ...pack.subarray(1)]))).toBe('UNSUPPORTED_VERSION');
    // The stream refers into the dictionary, so a plain inflater cannot read it.
    expect(() => inflateRaw(pack.subarray(1), 1 << 20)).toThrow('distance before the start of output');
    // A stream that inflates past the file's 8 MiB stops at the bound.
    expect(await inspectFile(packed(new Uint8Array(8 * 1_048_576 + 1)))).toBe('SIZE_LIMIT');
    expect(await inspectFile(new Uint8Array(2_097_153))).toBe('SIZE_LIMIT');
  });

  test('a gzip member, the earlier form, is an older format (section 21.1)', async () => {
    const member = await gzip(encodeLinkJson(vectors[0]!.link));
    const result = await inspectLink({ form: 'file', bytes: member }, { profile: PROFILE, now: NOW });
    expect(result.status === 'rejected' && result.error.code).toBe('UNSUPPORTED_VERSION');
    expect(result.status === 'rejected' && result.error.message).toBe(OLDER_FORMAT_MESSAGE);
    expect(await rejected(`${base}v=2&p=${encodeBase64Url(member)}`)).toBe('UNSUPPORTED_VERSION');
  });

  test('the frame must be canonical CBOR of the subset, strict UTF-8, and its own canonical frame', async () => {
    const frame = await packFrame(vectors[0]!.link as never);
    expect(await inspectFile(packed(frame))).toBe('verified');
    expect(await inspectFile(packed(new Uint8Array([...frame, 0xf6])))).toBe('INVALID_JSON');
    // The same link with every derivable member written out is not its canonical frame.
    expect(await inspectFile(packed(await packFrame(vectors[0]!.link as never, { derive: false })))).toBe('INVALID_JSON');
    expect(await inspectFile(packed(Uint8Array.of(0x18, 0x05)))).toBe('INVALID_JSON'); // not the shortest form
    expect(await inspectFile(packed(Uint8Array.of(0xa2, 0x02, 0xf6, 0x01, 0xf6)))).toBe('INVALID_JSON'); // keys out of order
    expect(await inspectFile(packed(Uint8Array.of(0xa2, 0x01, 0xf6, 0x01, 0xf6)))).toBe('INVALID_JSON'); // a repeated key
    expect(await inspectFile(packed(Uint8Array.of(0x62, 0xff, 0xfe)))).toBe('INVALID_UTF8');
    expect(await inspectFile(packed(Uint8Array.of(0xf9, 0x3c, 0x00)))).toBe('INVALID_JSON'); // a float
    expect(await inspectFile(packed(Uint8Array.of(0x5f, 0xff)))).toBe('INVALID_JSON'); // indefinite length
    expect(await inspectFile(packed(Uint8Array.of(0xd8, 0x20, 0xf6)))).toBe('INVALID_JSON'); // a tag outside 6 to 10
    expect(await inspectFile(packed(Uint8Array.of(0x9a, 0xff, 0xff, 0xff, 0xff)))).toBe('INVALID_JSON'); // longer than the input
    expect(await inspectFile(packed(Uint8Array.of(0xa1, 0x02, 0xf7)))).toBe('INVALID_JSON'); // a hole nothing derives
    expect(await inspectFile(packed(new Uint8Array([...Array(70).fill(0x81), 0x80])))).toBe('INVALID_JSON'); // nested past 64
    // authenticatorData as tag 7 with a relying party other than the origin's host unpacks to valid
    // bytes, but the packer would carry those bytes whole: a second frame, refused.
    const host = new TextEncoder().encode('studio.manifest.page');
    const at = Buffer.from(frame).indexOf(Buffer.from(host));
    expect(frame[at - 1]).toBe(0x60 + host.length); // the text string head of tag 7's rpId
    const swapped = frame.slice();
    swapped[at + host.length - 1] = 0x66; // "pagf"
    expect(await inspectFile(packed(swapped))).toBe('INVALID_JSON');
    // Unchecked, this frame would unpack and be refused later, at the signature, with another code.
  });

  test('a file carries the same pack bytes as the URL', async () => {
    const file = await encodeLinkFile(vectors[0]!.link);
    expect(`https://manifest.page/read#v=2&p=${encodeBase64Url(file)}`).toBe(valid);
  });
});
