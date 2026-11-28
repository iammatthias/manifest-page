// UNSIGNED DRAFT FIXTURES (spec/fixtures) and the software-key conformance corpus. MP-T011: the
// DraftShare codec is a separate type, route and decoder from signed bundles (DRAFTS.md).
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { deflateSync, gzipSync } from 'node:zlib';
import {
  canonicalize,
  decodeDraftShare,
  draftDigest,
  encodeBase64Url,
  encodeDraftShare,
  formatDraftUrl,
  inspectBundle,
  ProtocolError,
  recordHash,
  type AssetRecord,
  type DraftReferenceCheck,
  type DraftShare,
  type DraftTransport,
  type JsonValue,
} from '../src';
import { PROFILE } from './software-authenticator';

const SPEC = join(import.meta.dir, '../../../spec');
const bytesOf = async (path: string) => new Uint8Array(await Bun.file(join(SPEC, path)).arrayBuffer());
const fixtureJson = await bytesOf('fixtures/draft-share.json');
const fixtureFile = await bytesOf('fixtures/draft-share.manifest-draft');
const fixtureUrl = await Bun.file(join(SPEC, 'fixtures/draft-share.url.txt')).text();
const edges = await Bun.file(join(SPEC, 'contract-edge-validation.json')).json();
const fixture = JSON.parse(new TextDecoder().decode(fixtureJson)) as DraftShare;
const signedFile = await bytesOf('conformance/fixtures/valid.manifest');
const signedUrl = (await Bun.file(join(SPEC, 'conformance/fixtures/valid.url.txt')).text()).trim();
const signedJson = await bytesOf('conformance/fixtures/valid.bundle.json');

const gz = (bytes: Uint8Array | string) => new Uint8Array(gzipSync(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes));
const fileOf = (value: unknown): DraftTransport => ({ form: 'file', bytes: gz(canonicalize(value as JsonValue)) });
const changed = (updates: Record<string, unknown>) => ({ ...structuredClone(fixture), ...updates });

/** The ProtocolError code a decode fails with, or `accepted`. */
async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return 'accepted';
  } catch (error) {
    if (error instanceof ProtocolError) return error.resolution === 'request-new-copy' ? error.code : `${error.code}/${error.resolution}`;
    throw error;
  }
}
const decoded = (transport: DraftTransport) => outcome(() => decodeDraftShare(transport));

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc = (bytes: Uint8Array) => ~bytes.reduce((c, b) => crcTable[(c ^ b) & 0xff]! ^ (c >>> 8), 0xffffffff) >>> 0;
function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
  return out;
}
/** A real still RGB PNG of one colour. */
function png(width: number, height: number, fill: number) {
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) rows.fill(fill, y * (width * 3 + 1) + 1, (y + 1) * (width * 3 + 1));
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', new Uint8Array(deflateSync(rows))), chunk('IEND', new Uint8Array())];
  return new Uint8Array(parts.flatMap((part) => [...part]));
}

async function assetOf(data: Uint8Array, size = { width: 4, height: 4 }): Promise<{ hash: string; record: AssetRecord }> {
  const record: AssetRecord = { v: 1, kind: 'asset', mediaType: 'image/png', ...size, byteLength: data.length, data: encodeBase64Url(data) };
  return { hash: await recordHash(record), record };
}
const asset = (fill: number) => assetOf(png(4, 4, fill));

/** A stand-in for @manifest/content's draftReferences, which this package cannot import. */
const references: DraftReferenceCheck = (markdown) => {
  const images = [...markdown.matchAll(/!\[[^\]]*\]\(([^)]*)\)/g)].map((m) => m[1]!);
  const assets = images.filter((url) => /^asset:[A-Za-z0-9_-]{43}$/.test(url)).map((url) => url.slice(6));
  return { ok: true, assets, unresolved: images.length - assets.length };
};
const showing = (...hashes: string[]) => hashes.map((hash) => `![picture](asset:${hash})`).join('\n\n');

describe('the draft fixtures', () => {
  test('the file decodes to exactly the canonical fixture bytes, with the recorded digest', async () => {
    const result = await decodeDraftShare({ form: 'file', bytes: fixtureFile });
    expect(Buffer.from(result.json).equals(Buffer.from(fixtureJson))).toBe(true);
    expect(result.draft).toEqual(fixture);
    expect(result.digest).toBe(edges.draftDigest);
    expect(await draftDigest(fixture)).toBe(edges.draftDigest);
  });

  test('the link decodes to the same draft, and its payload is exactly the file bytes', async () => {
    const result = await decodeDraftShare({ form: 'url', url: fixtureUrl });
    expect(Buffer.from(result.json).equals(Buffer.from(fixtureJson))).toBe(true);
    expect(result.digest).toBe(edges.draftDigest);
    expect(formatDraftUrl(fixtureFile)).toBe(fixtureUrl);
  });

  test('the same gzip bytes decode on the Studio import route', async () => {
    const url = fixtureUrl.replace('https://manifest.page/draft#', 'https://studio.manifest.page/import#');
    expect((await decodeDraftShare({ form: 'url', url })).digest).toBe(edges.draftDigest);
  });

  test('encoding the fixture and decoding the result reproduces the canonical bytes in both forms', async () => {
    const link = await encodeDraftShare(fixture, { outputFormat: 'url' });
    expect(link.url!.startsWith('https://manifest.page/draft#d=')).toBe(true);
    expect(link.urlCharacters).toBe(link.url!.length);
    expect(link.digest).toBe(edges.draftDigest);
    expect(Buffer.from((await decodeDraftShare({ form: 'url', url: link.url! })).json).equals(Buffer.from(fixtureJson))).toBe(true);

    const file = await encodeDraftShare(fixture, { outputFormat: 'file' });
    expect({ url: file.url, urlCharacters: file.urlCharacters, byteLength: file.byteLength }).toEqual({ url: null, urlCharacters: null, byteLength: file.bytes.length });
    expect(Buffer.from((await decodeDraftShare({ form: 'file', bytes: file.bytes })).json).equals(Buffer.from(fixtureJson))).toBe(true);
  });

  test('a draft with assets round-trips', async () => {
    const [one, two] = [await asset(1), await asset(2)];
    const share = changed({ assets: [one, two], markdown: showing(one.hash, two.hash) }) as DraftShare;
    const encoded = await encodeDraftShare(share, { outputFormat: 'file', references });
    expect(encoded.status).toBe('checked');
    const decodedShare = await decodeDraftShare({ form: 'file', bytes: encoded.bytes }, { references });
    expect(decodedShare.status).toBe('checked');
    expect(decodedShare.draft).toEqual(share);
  });
});

describe('drafts and bundles never decode as each other', () => {
  test('the draft decoder refuses a bundle link and a bundle file (CE-013)', async () => {
    expect(await decoded({ form: 'url', url: signedUrl })).toBe('INVALID_TRANSPORT');
    expect(await decoded({ form: 'file', bytes: signedFile })).toBe('SCHEMA_INVALID');
    // A bundle payload moved onto the draft route is still a bundle.
    expect(await decoded({ form: 'url', url: formatDraftUrl(signedFile) })).toBe('SCHEMA_INVALID');
  });

  test('the bundle decoder refuses a draft link, a draft file and draft JSON (CE-012)', async () => {
    const code = async (transport: Parameters<typeof inspectBundle>[0]) => {
      const result = await inspectBundle(transport, { profile: PROFILE, contentPolicy: () => ({ ok: true }) });
      return result.status === 'rejected' ? result.error.code : result.status;
    };
    expect(await code({ form: 'url', url: fixtureUrl })).toBe('INVALID_TRANSPORT');
    expect(await code({ form: 'file', bytes: fixtureFile })).toBe('SCHEMA_INVALID');
    expect(await code({ form: 'json', bytes: fixtureJson })).toBe('SCHEMA_INVALID');
    // A draft payload moved onto the read route is still a draft.
    expect(await code({ form: 'url', url: fixtureUrl.replace('/draft#d=', '/read#p=') })).toBe('SCHEMA_INVALID');
  });

  test('a bundle record set wrapped as a draft is refused by the draft schema', async () => {
    expect(await decoded({ form: 'file', bytes: gz(signedJson) })).toBe('SCHEMA_INVALID');
  });
});

describe('draft rejections from DRAFTS.md and contract-edge-validation.json', () => {
  const cases: Array<[string, () => DraftTransport | Promise<DraftTransport>, string]> = [
    ['CE-007 draft false', () => fileOf(changed({ draft: false })), 'SCHEMA_INVALID'],
    ['CE-008 draft 1', () => fileOf(changed({ draft: 1 })), 'SCHEMA_INVALID'],
    ['CE-009 kind bundle', () => fileOf(changed({ kind: 'bundle' })), 'SCHEMA_INVALID'],
    ['CE-010 a forged publisherId', () => fileOf(changed({ publisherId: encodeBase64Url(new Uint8Array(32)) })), 'SCHEMA_INVALID'],
    ['CE-011 an injected signature', () => fileOf(changed({ signature: 'AA' })), 'SCHEMA_INVALID'],
    ['an injected authorization', () => fileOf(changed({ authorization: {} })), 'SCHEMA_INVALID'],
    ['a missing draft flag', () => fileOf(Object.fromEntries(Object.entries(fixture).filter(([key]) => key !== 'draft'))), 'SCHEMA_INVALID'],
    ['version 2', () => fileOf(changed({ v: 2 })), 'UNSUPPORTED_VERSION/update-application'],
    ['a 161-character title', () => fileOf(changed({ title: 'x'.repeat(161) })), 'SCHEMA_INVALID'],
    ['an empty publication title', () => fileOf(changed({ publication: { ...fixture.publication, title: '' } })), 'SCHEMA_INVALID'],
    ['an unknown publication member', () => fileOf(changed({ publication: { ...fixture.publication, publisherId: 'x' } })), 'SCHEMA_INVALID'],
    ['a lowercase accent', () => fileOf(changed({ publication: { ...fixture.publication, branding: { ...fixture.publication.branding, accent: '#355c4a' } } })), 'SCHEMA_INVALID'],
    ['an impossible createdAt', () => fileOf(changed({ createdAt: '2026-02-30T00:00:00.000Z' })), 'SCHEMA_INVALID'],
    ['four assets', async () => fileOf(changed({ assets: await Promise.all([1, 2, 3, 4].map(asset)) })), 'SCHEMA_INVALID'],
    ['an asset under another hash', async () => fileOf(changed({ assets: [{ ...(await asset(1)), hash: (await asset(2)).hash }] })), 'INVALID_HASH'],
    ['an asset whose byteLength is wrong', async () => {
      const { record } = await asset(1);
      const wrong = { ...record, byteLength: 23 };
      return fileOf(changed({ assets: [{ hash: await recordHash(wrong), record: wrong }] }));
    }, 'INVALID_ASSET'],
    ['a repeated asset', async () => fileOf(changed({ assets: [await asset(1), await asset(1)] })), 'SCHEMA_INVALID'],
    ['an asset edge over 1,024', async () => fileOf(changed({ assets: [{ ...(await asset(1)), record: { ...(await asset(1)).record, width: 1025 } }] })), 'SCHEMA_INVALID'],
    ['CE-014 truncated gzip', () => ({ form: 'file', bytes: fixtureFile.subarray(0, -1) }), 'INVALID_GZIP'],
    ['CE-015 trailing gzip data', () => ({ form: 'file', bytes: new Uint8Array([...fixtureFile, 0x78]) }), 'INVALID_GZIP'],
    ['CE-016 concatenated gzip members', () => ({ form: 'file', bytes: new Uint8Array([...fixtureFile, ...fixtureFile]) }), 'INVALID_GZIP'],
    ['CE-017 a repeated d parameter', () => ({ form: 'url', url: `${fixtureUrl}&d=AA` }), 'INVALID_TRANSPORT'],
    ['CE-018 an unknown parameter', () => ({ form: 'url', url: `${fixtureUrl}&publisher=x` }), 'INVALID_TRANSPORT'],
    ['CE-019 a padded d parameter', () => ({ form: 'url', url: `${fixtureUrl}=` }), 'INVALID_TRANSPORT'],
    ['an empty d parameter', () => ({ form: 'url', url: 'https://manifest.page/draft#d=' }), 'INVALID_TRANSPORT'],
    ['no d parameter', () => ({ form: 'url', url: 'https://manifest.page/draft#' }), 'INVALID_TRANSPORT'],
    ['a percent-encoded d parameter', () => ({ form: 'url', url: fixtureUrl.replace('#d=H4sI', '#d=%48%34sI') }), 'INVALID_TRANSPORT'],
    ['noncanonical Base64url bits', () => ({ form: 'url', url: 'https://manifest.page/draft#d=AB' }), 'INVALID_TRANSPORT'],
    ['a query string', () => ({ form: 'url', url: fixtureUrl.replace('/draft#', '/draft?x=1#') }), 'INVALID_TRANSPORT'],
    ['plain http', () => ({ form: 'url', url: fixtureUrl.replace('https://', 'http://') }), 'INVALID_TRANSPORT'],
    ['another host', () => ({ form: 'url', url: fixtureUrl.replace('manifest.page', 'example.com') }), 'INVALID_TRANSPORT'],
    ['the signed reader route', () => ({ form: 'url', url: fixtureUrl.replace('/draft#d=', '/read#d=') }), 'INVALID_TRANSPORT'],
    ['CE-020 pretty-printed JSON', () => ({ form: 'file', bytes: gz(JSON.stringify(fixture, null, 2)) }), 'INVALID_JSON'],
    ['duplicate JSON members', () => ({ form: 'file', bytes: gz(new TextDecoder().decode(fixtureJson).replace('{"assets":[],', '{"assets":[],"assets":[],')) }), 'INVALID_JSON'],
    ['malformed UTF-8', () => ({ form: 'file', bytes: gz(new Uint8Array([0x7b, 0xff, 0x7d])) }), 'INVALID_UTF8'],
    ['JSON nested 33 levels', () => fileOf(changed({ markdown: 'x', extra: JSON.parse('['.repeat(33) + ']'.repeat(33)) })), 'SIZE_LIMIT'],
    ['CE-021 more than 1 MiB decoded', () => ({ form: 'file', bytes: gz('x'.repeat(1_048_577)) }), 'SIZE_LIMIT'],
    ['a file over 2 MiB compressed', () => ({ form: 'file', bytes: new Uint8Array(2_097_153) }), 'SIZE_LIMIT'],
    ['a link over 32,768 characters', () => ({ form: 'url', url: `https://manifest.page/draft#d=${'A'.repeat(32_740)}` }), 'SIZE_LIMIT'],
    ['a link payload over 24,000 bytes', () => ({ form: 'url', url: `https://manifest.page/draft#d=${encodeBase64Url(new Uint8Array(24_001))}` }), 'SIZE_LIMIT'],
  ];
  for (const [name, transport, code] of cases) {
    test(`${name} is ${code}`, async () => {
      expect(await decoded(await transport())).toBe(code);
    });
  }

  test('encoding validates the draft the same way before writing anything', async () => {
    const encode = (share: unknown) => outcome(() => encodeDraftShare(share as DraftShare, { outputFormat: 'url' }));
    expect(await encode(changed({ publisherId: encodeBase64Url(new Uint8Array(32)) }))).toBe('SCHEMA_INVALID');
    expect(await encode(changed({ draft: false }))).toBe('SCHEMA_INVALID');
    expect(await encode(changed({ assets: [{ ...(await asset(1)), hash: (await asset(2)).hash }] }))).toBe('INVALID_HASH');
  });

  test('a draft too large for a link fails with the file resolution, and the file form still works', async () => {
    const random = encodeBase64Url(crypto.getRandomValues(new Uint8Array(30_000)));
    const share = changed({ markdown: random }) as DraftShare;
    expect(await outcome(() => encodeDraftShare(share, { outputFormat: 'url' }))).toBe('SIZE_LIMIT/export-as-file');
    const file = await encodeDraftShare(share, { outputFormat: 'file' });
    expect((await decodeDraftShare({ form: 'file', bytes: file.bytes })).draft.markdown).toBe(random);
  });

  test('a draft over 1 MiB of canonical JSON fails with reduce-input', async () => {
    const share = changed({ markdown: 'x'.repeat(1_048_576) }) as DraftShare;
    expect(await outcome(() => encodeDraftShare(share, { outputFormat: 'file' }))).toBe('SIZE_LIMIT/reduce-input');
  });
});

describe('codex-wave2 finding 1: images and assets resolve exactly, and every asset is a checked raster', async () => {
  const one = await asset(1);
  const two = await asset(2);
  const hills = new Uint8Array(await Bun.file(join(import.meta.dir, 'fixtures/raster/hills.png')).arrayBuffer());
  const both = async (share: unknown) => {
    const file = fileOf(share);
    return [await outcome(() => encodeDraftShare(share as DraftShare, { outputFormat: 'file', references })), await outcome(() => decodeDraftShare(file, { references }))];
  };

  test('an image whose asset the draft does not carry is refused', async () => {
    const share = changed({ markdown: '![Hills](asset:rMNbZpyXundC06v9vNEAdVJEIWLFrcFj38QyN2cv8u0)', assets: [] });
    expect(await both(share)).toEqual(['INVALID_ASSET', 'INVALID_ASSET']);
  });

  test('an image that is not an asset is refused', async () => {
    expect(await both(changed({ markdown: '![Hills](https://example.com/hills.png)', assets: [] }))).toEqual(['INVALID_ASSET', 'INVALID_ASSET']);
  });

  test('an asset the Markdown never shows is refused', async () => {
    expect(await both(changed({ markdown: showing(one.hash), assets: [one, two] }))).toEqual(['INVALID_ASSET', 'INVALID_ASSET']);
  });

  test('a reference check that cannot read the Markdown refuses with a processing limit', async () => {
    const tooHard: DraftReferenceCheck = () => ({ ok: false, message: 'too costly to parse' });
    expect(await outcome(() => decodeDraftShare(fileOf(fixture), { references: tooHard }))).toBe('PROCESSING_LIMIT/reduce-input');
  });

  test('without a reference check the result says the references were not checked', async () => {
    const share = changed({ markdown: '![Hills](asset:rMNbZpyXundC06v9vNEAdVJEIWLFrcFj38QyN2cv8u0)', assets: [] }) as DraftShare;
    expect((await encodeDraftShare(share, { outputFormat: 'file' })).status).toBe('unchecked-references');
    expect((await decodeDraftShare(fileOf(share))).status).toBe('unchecked-references');
  });

  test('bytes that are not a PNG under an image/png record are refused', async () => {
    const fake = await assetOf(new Uint8Array(24).fill(1));
    expect(await both(changed({ markdown: showing(fake.hash), assets: [fake] }))).toEqual(['INVALID_ASSET', 'INVALID_ASSET']);
  });

  test('a real 96 by 60 PNG declared as 95 by 60 is refused', async () => {
    const wrong = await assetOf(hills, { width: 95, height: 60 });
    expect(await both(changed({ markdown: showing(wrong.hash), assets: [wrong] }))).toEqual(['INVALID_ASSET', 'INVALID_ASSET']);
    const right = await assetOf(hills, { width: 96, height: 60 });
    expect(await both(changed({ markdown: showing(right.hash), assets: [right] }))).toEqual(['accepted', 'accepted']);
  });

  test('the raster check runs without a reference check too', async () => {
    const fake = await assetOf(new Uint8Array(24).fill(1));
    expect(await decoded(fileOf(changed({ markdown: showing(fake.hash), assets: [fake] })))).toBe('INVALID_ASSET');
  });
});

describe('codex-wave2 finding 2: the digest is the digest of the bytes returned', () => {
  test('changing the draft while it is being encoded changes neither the bytes nor the digest', async () => {
    const share = structuredClone(fixture);
    const pending = encodeDraftShare(share, { outputFormat: 'file' });
    await Promise.resolve();
    share.title = 'Changed during compression';
    const encoded = await pending;
    const back = await decodeDraftShare({ form: 'file', bytes: encoded.bytes });
    expect(back.draft.title).toBe(fixture.title);
    expect(encoded.digest).toBe(back.digest);
    expect(encoded.digest).toBe(edges.draftDigest);
  });

  test('the decoded draft is a copy that later changes to the input cannot reach', async () => {
    const share = structuredClone(fixture);
    const encoded = await encodeDraftShare(share, { outputFormat: 'file' });
    share.markdown = 'changed';
    expect(await draftDigest((await decodeDraftShare({ form: 'file', bytes: encoded.bytes })).draft)).toBe(encoded.digest);
  });
});
