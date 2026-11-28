// SOFTWARE-KEY FIXTURES throughout (see press.ts).
//
// Pack format 1 (DESIGN.md section 21): exact round trip to the canonical bytes for generated links,
// every derivation's fallback, the DEFLATE encoder against zlib, and the pack vectors byte for byte.
import { describe, expect, test } from 'bun:test';
import { inflateRawSync } from 'node:zlib';
import { decodeBase64Url, encodeBase64Url } from '../../src/base64url';
import { inflateRaw } from '../../src/inflate';
import { canonicalize, type JsonValue } from '../../src/json';
import { sha256 } from '../../src/records';
import { encodeLinkFile, encodeLinkJson } from '../../src/v2/codec';
import { deflateRaw } from '../../src/v2/deflate';
import { DICTIONARY_1, DICTIONARY_1_SHA256 } from '../../src/v2/dictionary';
import { packFrame } from '../../src/v2/frame';
import { dictionaryBlock, packJson, unpackJson } from '../../src/v2/pack';
import type { Link } from '../../src/v2/link';
import { inspectJson, makePress, NOW, PROFILE, verdict } from './press';
import { png } from './raster';
import { loadVectors } from './vectors';
import { inspectLink } from '../../src/v2/link';

/** A small deterministic generator, so a failure names its seed. */
function random(seed: number) {
  let state = seed >>> 0 || 1;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
  return { next, int: (n: number) => Math.floor(next() * n), bytes: (n: number) => Uint8Array.from({ length: n }, () => Math.floor(next() * 256)) };
}

const roundTrip = async (value: JsonValue) => {
  const pack = await packJson(value);
  expect(new TextDecoder().decode(await unpackJson(pack))).toBe(canonicalize(value));
  return pack;
};

const TITLES = ['Field notes', 'Ünïcödé, ½ and 🐝', '', 'A'.repeat(160), '2026-01-01T00:00:00.000Z', 'mtyj1_GdPi1xueYVK477qAmtyj1_GdPi1x', 'tab\there "quoted" \\ back'];

describe('pack round trip (section 21)', () => {
  test('generated links: sizes, images, titles; every one unpacks to its canonical bytes and verifies the same', async () => {
    const press = await makePress();
    const images = new Map([[5, [await png(3, 3, 9)]], [7, [await png(4, 4, 1), await png(5, 5, 2)]]]);
    const published = await press.editions(70, images, (s) => `<p>${TITLES[s % TITLES.length]!.replace(/[<>&"]/g, '')} ${s}</p>`);
    let checked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const r = random(seed);
      const n = 1 + r.int(70);
      const state = await press.state(published.slice(0, n), n + r.int(3));
      const link = await state.link(1 + r.int(n));
      const pack = await roundTrip(link as never);
      const file = await inspectLink({ form: 'file', bytes: pack }, { profile: PROFILE, now: NOW });
      const json = await inspectJson(link, { contentPolicy: undefined });
      expect(file.status).toBe(json.status);
      checked++;
    }
    expect(checked).toBe(40);
  }, 60_000);

  test('a member that differs from what the link determines is carried as it is', async () => {
    const press = await makePress();
    const state = await press.state(await press.editions(5));
    const link = (await state.link(4)) as Link;
    const other = encodeBase64Url(new Uint8Array(32).fill(7));
    const variants: Array<(l: Link) => void> = [
      (l) => (l.head.root = other),
      (l) => (l.head.publicationHash = other),
      (l) => (l.authorization.credentialId = other),
      (l) => (l.authorization.keyId = other),
      (l) => (l.head.publisherId = other),
      (l) => (l.path[0] = other),
      (l) => (l.authorization.commitmentHash = other),
      (l) => ((l.records.find((x) => x.kind === 'edition') as { documentHash: string }).documentHash = other),
      (l) => ((l.records.find((x) => x.kind === 'publisher') as { publisherId: string }).publisherId = other),
      (l) => (l.authorityChain[0]!.body.activeKeys[0]!.keyId = other),
      (l) => (l.authorization.signature = encodeBase64Url(new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x00, 0x02, 0x01, 0x01]))), // r = 0: minimal but short
      (l) => (l.authorization.signature = encodeBase64Url(new Uint8Array([0x30, 0x07, 0x02, 0x02, 0x00, 0x01, 0x02, 0x01, 0x01]))), // a non-minimal integer
      (l) => (l.authorization.authenticatorData = encodeBase64Url(new Uint8Array(37).fill(1))), // another relying party
      (l) => (l.authorization.authenticatorData = encodeBase64Url(new Uint8Array(40))), // extensions present
      (l) => (l.authorization.clientDataJSON = encodeBase64Url(new TextEncoder().encode('{"type":"webauthn.get"}'))),
    ];
    for (const change of variants) {
      const variant = structuredClone(link);
      change(variant);
      await roundTrip(variant as never);
    }
  });

  test('every clientDataJSON form a browser writes, and a member order none writes', async () => {
    const press = await makePress();
    const state = await press.state(await press.editions(2));
    const link = (await state.link(2)) as Link;
    const text = new TextDecoder().decode(decodeBase64Url(link.authorization.clientDataJSON));
    const challenge = /"challenge":"([^"]+)"/.exec(text)![1]!;
    const origin = 'https://studio.manifest.page';
    const forms = [
      `{"type":"webauthn.get","challenge":"${challenge}","origin":"${origin}","crossOrigin":false}`,
      `{"type":"webauthn.get","challenge":"${challenge}","origin":"${origin}"}`,
      `{"type":"webauthn.get","challenge":"${challenge}","origin":"${origin}","crossOrigin":false,"other_keys_can_be_added_here":"do not compare clientDataJSON against a template. See https://goo.gl/yabPex"}`,
      `{"challenge":"${challenge}","type":"webauthn.get","origin":"${origin}"}`,
      `{"type":"webauthn.get","challenge":"${challenge}","origin":"http://studio.manifest.localhost:4321","crossOrigin":false}`,
    ];
    const sizes: number[] = [];
    for (const form of forms) {
      const variant = structuredClone(link);
      variant.authorization.clientDataJSON = encodeBase64Url(new TextEncoder().encode(form));
      sizes.push((await roundTrip(variant as never)).length);
    }
    // The three browser forms are rebuilt from the challenge; the reordered one travels whole.
    expect(sizes[3]!).toBeGreaterThan(Math.max(sizes[0]!, sizes[1]!, sizes[2]!) + 20);
  });

  test('unusual JSON values: a non-link, unknown members, strings that look like bytes or times', async () => {
    for (const value of [null, 0, 'x', [], {}, { a: [1, 0, 9_007_199_254_740_991] }, { title: 'AAAAAAAAAAAAAAAAAAAAAA' }, { t: '2026-02-30T00:00:00.000Z' }, { t: '0000-01-01T00:00:00.000Z' }, { t: '9999-12-31T23:59:59.999Z' }, { zz: { v: 2, kind: 'head' } }] as JsonValue[]) {
      await roundTrip(value);
    }
  });

  test('values outside protocol JSON do not pack', async () => {
    await expect(packJson({ a: -1 })).rejects.toThrow('non-negative');
    await expect(packJson({ a: 1.5 })).rejects.toThrow();
  });

  test('a cancelled unpack stops with PROCESSING_LIMIT', async () => {
    const pack = await encodeLinkFile(loadVectors<{ vectors: Array<{ link: Link }> }>('link.json').vectors[0]!.link);
    const controller = new AbortController();
    controller.abort();
    await expect(unpackJson(pack, { signal: controller.signal })).rejects.toMatchObject({ code: 'PROCESSING_LIMIT' });
  });
});

describe('the DEFLATE encoder and the dictionary (section 21.6)', () => {
  test('its output inflates with zlib and with the package inflater behind the dictionary block', () => {
    const r = random(9);
    const text = new TextEncoder().encode('the quick brown fox jumps over the lazy dog, again and again. '.repeat(40));
    for (const data of [new Uint8Array(), Uint8Array.of(0), r.bytes(70_000), text, new Uint8Array(300_000)]) {
      for (const dictionary of [new Uint8Array(), DICTIONARY_1]) {
        const stream = deflateRaw(data, dictionary);
        expect(Buffer.compare(inflateRawSync(stream, dictionary.length ? { dictionary } : {}), Buffer.from(data))).toBe(0);
        const { output, consumed } = inflateRaw(new Uint8Array([...dictionaryBlock(dictionary), ...stream]), dictionary.length + data.length);
        expect(consumed).toBe(dictionary.length + 5 + stream.length);
        expect(Buffer.compare(Buffer.from(output.subarray(dictionary.length)), Buffer.from(data))).toBe(0);
      }
    }
  });

  test('dictionary 1 has the bytes the design names', async () => {
    expect(DICTIONARY_1.length).toBe(4_094);
    expect(Buffer.from(await sha256(DICTIONARY_1)).toString('hex')).toBe(DICTIONARY_1_SHA256);
    expect(DICTIONARY_1.every((b) => b >= 0x20 && b < 0x7f)).toBe(true);
  });
});

type PackVector = { why: string; link: Link; frame: string; frameLength: number; pack: string };

describe('pack.json vectors', () => {
  const file = loadVectors<{ dictionarySha256: string; vectors: PackVector[] }>('pack.json');
  test('the dictionary hash matches', () => expect(file.dictionarySha256).toBe(DICTIONARY_1_SHA256));
  for (const vector of file.vectors) {
    test(vector.why, async () => {
      const frame = await packFrame(JSON.parse(new TextDecoder().decode(encodeLinkJson(vector.link))) as JsonValue);
      expect(frame.length).toBe(vector.frameLength);
      expect(encodeBase64Url(frame)).toBe(vector.frame);
      expect(encodeBase64Url(await encodeLinkFile(vector.link))).toBe(vector.pack);
      expect(new TextDecoder().decode(await unpackJson(decodeBase64Url(vector.pack)))).toBe(canonicalize(vector.link as never));
    });
  }
});

describe('pack.json branding links (DESIGN.md section 28)', () => {
  const file = loadVectors<{ branding: PackVector[] }>('pack.json');
  test('there are links for the widened look', () => expect(file.branding.length).toBeGreaterThan(0));
  for (const vector of file.branding) {
    test(vector.why, async () => {
      const frame = await packFrame(JSON.parse(new TextDecoder().decode(encodeLinkJson(vector.link))) as JsonValue);
      expect(frame.length).toBe(vector.frameLength);
      expect(encodeBase64Url(frame)).toBe(vector.frame);
      expect(encodeBase64Url(await encodeLinkFile(vector.link))).toBe(vector.pack);
      const unpacked = JSON.parse(new TextDecoder().decode(await unpackJson(decodeBase64Url(vector.pack)))) as Link;
      expect(unpacked).toEqual(vector.link);
      expect(await verdict(vector.link)).toBe('verified');
    });
  }
});
