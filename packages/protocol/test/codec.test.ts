import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  encodeBase64Url,
  encodeBundleUrl,
  gunzipBounded,
  inspectBundle,
  LIMITS,
  ORIGINS,
  parseCanonicalJson,
  ProtocolError,
  type Bundle,
  type Inspection, type UncheckedInspection,
  type Transport,
} from '../src';
import { crc32, gzip } from '../src/codec';
import { PROFILE } from './software-authenticator';

const CONFORMANCE = join(import.meta.dir, '../../../spec/conformance');
const validJson = new Uint8Array(await Bun.file(join(CONFORMANCE, 'fixtures/valid.bundle.json')).arrayBuffer());
const validUrl = (await Bun.file(join(CONFORMANCE, 'fixtures/valid.url.txt')).text()).trimEnd();
const validBundle = JSON.parse(new TextDecoder().decode(validJson)) as Bundle;
const vectors = await Bun.file(join(CONFORMANCE, 'vectors.json')).json();

const gz = (data: string | Uint8Array) => new Uint8Array(gzipSync(data, { level: 9 }));
const code = async (work: Promise<unknown> | (() => unknown)) => {
  try {
    await (typeof work === 'function' ? work() : work);
    return 'OK';
  } catch (error) {
    if (error instanceof ProtocolError) return error.code;
    throw error;
  }
};
const inspected = (inspection: Inspection | UncheckedInspection) => ('error' in inspection ? inspection.error.code : 'OK');
const inspect = (transport: Transport) => inspectBundle(transport, { profile: PROFILE }).then(inspected);
const decoder = new TextDecoder();

describe('bounded gzip decoding', () => {
  const basic = gz('{}');
  const header = (flags: number, fields: number[] | Uint8Array = []) => new Uint8Array([...basic.subarray(0, 3), flags, ...basic.subarray(4, 10), ...fields]);
  const withBody = (head: Uint8Array) => new Uint8Array([...head, ...basic.subarray(10)]);
  const ascii = (text: string) => [...new TextEncoder().encode(text)];

  const allFieldsHead = header(0x1f, [3, 0, ...ascii('xyz'), ...ascii('filename'), 0, ...ascii('comment'), 0]);
  const crc = crc32(allFieldsHead) & 0xffff;
  const allFields = new Uint8Array([...allFieldsHead, crc & 0xff, crc >> 8]);

  test.each([
    ['every optional field with a correct header CRC', withBody(allFields)],
    ['a header exactly at the 1,024-byte cap', withBody(header(0x08, [...ascii('n'.repeat(LIMITS.gzipHeaderBytes - 11)), 0]))],
  ])('accepts %s', async (_, data) => {
    expect(decoder.decode(await gunzipBounded(data))).toBe('{}');
  });

  const n = LIMITS.gzipHeaderBytes;
  test.each([
    ['a truncated fixed header', basic.subarray(0, 9), 'INVALID_GZIP'],
    ['reserved flags', withBody(header(0x20)), 'INVALID_GZIP'],
    ['another compression method', new Uint8Array([...basic.subarray(0, 2), 0, ...basic.subarray(3)]), 'INVALID_GZIP'],
    ['a truncated XLEN', header(0x04, [3]), 'INVALID_GZIP'],
    ['a truncated FEXTRA', header(0x04, [3, 0, ...ascii('xy')]), 'INVALID_GZIP'],
    ['a truncated FNAME', header(0x08, ascii('filename')), 'INVALID_GZIP'],
    ['a truncated FCOMMENT', header(0x10, ascii('comment')), 'INVALID_GZIP'],
    ['a truncated FHCRC', header(0x02, [0]), 'INVALID_GZIP'],
    ['a wrong FHCRC', withBody(new Uint8Array([...allFields.subarray(0, -1), allFields.at(-1)! ^ 1])), 'INVALID_GZIP'],
    ['an oversized FNAME', withBody(header(0x08, [...ascii('n'.repeat(n - 10)), 0])), 'SIZE_LIMIT'],
    ['an oversized FCOMMENT', withBody(header(0x10, [...ascii('c'.repeat(n - 10)), 0])), 'SIZE_LIMIT'],
    ['an oversized FEXTRA', withBody(header(0x04, [(n - 11) & 0xff, (n - 11) >> 8, ...ascii('x'.repeat(n - 11))])), 'SIZE_LIMIT'],
    ['an FHCRC beyond the header limit', withBody(header(0x0a, [...ascii('n'.repeat(n - 11)), 0, 0, 0])), 'SIZE_LIMIT'],
    ['a compressed file above 2 MiB', new Uint8Array([...basic, ...new Uint8Array(LIMITS.fileCompressedBytes + 1 - basic.length)]), 'SIZE_LIMIT'],
    ['a gzip bomb one byte past 1 MiB', gz('x'.repeat(LIMITS.bundleDecodedBytes + 1)), 'SIZE_LIMIT'],
    ['concatenated members', new Uint8Array([...basic, ...basic]), 'INVALID_GZIP'],
    ['a truncated member', basic.subarray(0, -1), 'INVALID_GZIP'],
    ['trailing data', new Uint8Array([...basic, 0]), 'INVALID_GZIP'],
    ['a corrupted CRC32 trailer', new Uint8Array([...basic.subarray(0, -8), basic.at(-8)! ^ 1, ...basic.subarray(-7)]), 'INVALID_GZIP'],
    ['a wrong ISIZE trailer', new Uint8Array([...basic.subarray(0, -4), basic.at(-4)! ^ 1, ...basic.subarray(-3)]), 'INVALID_GZIP'],
  ] as const)('rejects %s with %s', async (_, data, expected) => {
    expect(await code(gunzipBounded(data))).toBe(expected);
  });

  test('accepts exactly 1 MiB of output', async () => {
    expect(await gunzipBounded(gz('x'.repeat(LIMITS.bundleDecodedBytes)))).toHaveLength(LIMITS.bundleDecodedBytes);
  });

  test('writes one member with mtime zero that a standard decoder reads back', async () => {
    const data = new Uint8Array(new TextEncoder().encode('{"text":"é🗞️"}'.repeat(100)));
    const compressed = await gzip(data);
    expect([...compressed.subarray(4, 8)]).toEqual([0, 0, 0, 0]);
    expect(new Uint8Array(Bun.gunzipSync(compressed))).toEqual(data);
    expect(await gunzipBounded(compressed)).toEqual(data);
  });
});

describe('canonical JSON input', () => {
  test.each([
    ['a byte-order mark', new Uint8Array([0xef, 0xbb, 0xbf, ...validJson]), 'INVALID_JSON'],
    ['malformed UTF-8', new Uint8Array([...validJson.subarray(0, -1), 0xff]), 'INVALID_UTF8'],
    ['leading whitespace', new TextEncoder().encode(` ${decoder.decode(validJson)}`), 'INVALID_JSON'],
    ['reordered members', new TextEncoder().encode('{"b":1,"a":2}'), 'INVALID_JSON'],
    ['duplicate members', new TextEncoder().encode('{"a":1,"a":2}'), 'INVALID_JSON'],
    ['nesting past 32 levels', new TextEncoder().encode('['.repeat(34) + ']'.repeat(34)), 'SIZE_LIMIT'],
    ['more than 1 MiB', new Uint8Array(LIMITS.bundleDecodedBytes + 1).fill(0x20), 'SIZE_LIMIT'],
  ] as const)('rejects %s with %s', async (_, data, expected) => {
    expect(await code(() => parseCanonicalJson(data))).toBe(expected);
  });

  test.each([
    ['canonical JSON', (bytes: Uint8Array): Transport => ({ form: 'json', bytes })],
    ['a gzip file', (bytes: Uint8Array): Transport => ({ form: 'file', bytes: gz(bytes) })],
  ])('an unsigned draft payload is never a published bundle through %s', async (_, wrap) => {
    const draft = new TextEncoder().encode(
      '{"assets":[],"createdAt":"2026-11-21T00:00:00.000Z","draft":true,"kind":"draft","markdown":"Local draft text","title":"Unsigned recovery","v":1}',
    );
    expect(await inspect(wrap(draft))).toBe('SCHEMA_INVALID');
  });
});

describe('share URLs', () => {
  const edition = vectors.identifiers.recordHashes.edition as string;
  const payload = validUrl.slice(validUrl.indexOf('#p=') + 3);
  const base = `${ORIGINS.reader}/read`;

  test.each([
    ['the selected edition after p', `${validUrl}&e=${edition}`],
    ['the selected edition before p', `${base}#e=${edition}&p=${payload}`],
  ])('accepts %s', async (_, url) => {
    expect(await inspect({ form: 'url', url })).toBe('OK');
  });

  test.each([
    ['another host', validUrl.replace('manifest.page', 'manifest.page.invalid'), 'INVALID_TRANSPORT'],
    ['http', validUrl.replace('https:', 'http:'), 'INVALID_TRANSPORT'],
    ['a query string', validUrl.replace('/read#', '/read?x=1#'), 'INVALID_TRANSPORT'],
    ['a duplicate p', `${validUrl}&p=${payload}`, 'INVALID_TRANSPORT'],
    ['a duplicate e', `${validUrl}&e=${edition}&e=${edition}`, 'INVALID_TRANSPORT'],
    ['an unknown parameter', `${validUrl}&x=1`, 'INVALID_TRANSPORT'],
    ['an empty parameter', `${validUrl}&e=`, 'INVALID_TRANSPORT'],
    ['a trailing separator', `${validUrl}&`, 'INVALID_TRANSPORT'],
    ['a percent-encoded payload', validUrl.replace('#p=', '#p=%41'), 'INVALID_TRANSPORT'],
    ['a missing p', `${base}#e=${edition}`, 'INVALID_TRANSPORT'],
    ['a truncated e', `${validUrl}&e=${edition.slice(0, -1)}`, 'INVALID_TRANSPORT'],
    ['an e that is not listed', `${validUrl}&e=${vectors.identifiers.recordHashes.document}`, 'INVALID_TRANSPORT'],
    ['a trailing newline', `${validUrl}\n`, 'INVALID_TRANSPORT'],
    ['noncanonical Base64url trailing bits', `${base}#p=${payload.slice(0, -1)}${String.fromCharCode(payload.charCodeAt(payload.length - 1) + 1)}`, 'INVALID_TRANSPORT'],
    ['a URL past 32,768 characters', `${base}#p=${'A'.repeat(LIMITS.shareUrlCharacters)}`, 'SIZE_LIMIT'],
    ['a payload past 24,000 compressed bytes', `${base}#p=${encodeBase64Url(new Uint8Array(LIMITS.urlCompressedBytes + 3))}`, 'SIZE_LIMIT'],
  ])('rejects %s with %s', async (_, url, expected) => {
    expect(await inspect({ form: 'url', url })).toBe(expected);
  });

  test('encoding produces a URL that inspects with its selected edition', async () => {
    const url = await encodeBundleUrl(validBundle, edition);
    expect(url.startsWith(`${base}#p=`)).toBe(true);
    expect(url.length).toBeLessThan(LIMITS.shareUrlWarningCharacters);
    const inspection = await inspectBundle({ form: 'url', url }, { profile: PROFILE });
    expect(inspection.status === 'verified-unchecked-content' && inspection.verified.selectedEdition).toBe(edition);
  });

  test('encoding refuses a bundle too large for a URL and points to file export', async () => {
    const noise = encodeBase64Url(crypto.getRandomValues(new Uint8Array(30_000)));
    const large = structuredClone(validBundle);
    const source = large.records.find((entry) => entry.record.kind === 'source')!.record as { text: string };
    source.text = noise;
    const error = await encodeBundleUrl(large).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProtocolError);
    expect(error).toMatchObject({ code: 'SIZE_LIMIT', resolution: 'export-as-file' });
  });
});
