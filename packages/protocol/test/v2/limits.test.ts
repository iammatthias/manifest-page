// SOFTWARE-KEY FIXTURES throughout (see press.ts).
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { deflateRaw } from '../../src/v2/deflate';
import { DICTIONARY_1 } from '../../src/v2/dictionary';
import { PACK_FORMAT, packJson } from '../../src/v2/pack';
import { encodeBase64Url } from '../../src/base64url';
import { canonicalize } from '../../src/json';
import type { AuthorityCertificate, DocumentRecord, EditionRecord } from '../../src/records';
import { encodeLinkJson } from '../../src/v2/codec';
import type { LinkContentPolicy } from '../../src/v2/inspect';
import { inspectLink } from '../../src/v2/link';
import { recordHash2 } from '../../src/v2/types';
import type { Link } from '../../src/v2/link';
import { inspectJson, makePress, NOW, PROFILE, standInPolicy, verdict } from './press';
import { png } from './raster';
import { loadVectors } from './vectors';

const valid = loadVectors<{ vectors: Array<{ link: Link; url?: string }> }>('link.json').vectors[0]!;

// ---- Counters on the WebCrypto calls that hashing and signature checks make ----

const subtle = crypto.subtle;
const original = { verify: subtle.verify, digest: subtle.digest, importKey: subtle.importKey };
const calls = { verify: 0, digest: 0, importKey: 0 };
beforeEach(() => {
  calls.verify = calls.digest = calls.importKey = 0;
  for (const name of ['verify', 'digest', 'importKey'] as const) {
    Object.defineProperty(subtle, name, {
      configurable: true,
      value: (...args: unknown[]) => {
        calls[name]++;
        return (original[name] as (...a: unknown[]) => unknown).apply(subtle, args);
      },
    });
  }
});
afterEach(() => {
  for (const name of ['verify', 'digest', 'importKey'] as const) Object.defineProperty(subtle, name, { configurable: true, value: original[name] });
});

const json = (value: unknown) => ({ form: 'json' as const, bytes: new TextEncoder().encode(canonicalize(value as never)) });
const code = async (transport: Parameters<typeof inspectLink>[0]): Promise<string> => {
  const result = await inspectLink(transport, { profile: PROFILE, now: NOW, contentPolicy: standInPolicy });
  return result.status === 'rejected' || result.status === 'content-rejected' ? result.error.code : result.status;
};

describe('every bound is checked before hashing and before any signature (MP2-070 steps 1 to 3)', () => {
  const link = valid.link;
  const doc = link.records.find((r) => r.kind === 'document')!;
  const cases: Array<[string, Parameters<typeof inspectLink>[0], string]> = [
    ['a URL over 32,768 characters', { form: 'url', url: `https://manifest.page/read#v=2&p=${'A'.repeat(32_800)}` }, 'SIZE_LIMIT'],
    ['a URL payload over 24,000 compressed bytes', { form: 'url', url: `https://manifest.page/read#v=2&p=${encodeBase64Url(new Uint8Array(24_001))}` }, 'SIZE_LIMIT'],
    ['a file over 2 MiB', { form: 'file', bytes: new Uint8Array(2_097_153) }, 'SIZE_LIMIT'],
    ['a file whose pack inflates past 8 MiB', { form: 'file', bytes: new Uint8Array([PACK_FORMAT, ...deflateRaw(new Uint8Array(8 * 1_048_576 + 1), DICTIONARY_1)]) }, 'SIZE_LIMIT'],
    ['JSON nested past 32 levels', json(JSON.parse(`${'['.repeat(34)}${']'.repeat(34)}`)), 'SIZE_LIMIT'],
    ['ten records', json({ ...link, records: [...link.records, doc, doc, doc, doc, doc, doc] }), 'SCHEMA_INVALID'],
    ['a path of 17 digests', json({ ...link, path: Array(17).fill(link.head.root) }), 'SCHEMA_INVALID'],
    ['34 certificates', json({ ...link, authorityChain: Array(34).fill(link.authorityChain[0]) }), 'SCHEMA_INVALID'],
    ['ten approvals', json({ ...link, authorityChain: [{ ...link.authorityChain[0]!, approvals: Array(10).fill(link.authorization) } as AuthorityCertificate] }), 'SCHEMA_INVALID'],
    ['a head of 65,537 editions', json({ ...link, head: { ...link.head, size: 65_537 } }), 'SCHEMA_INVALID'],
    ['clientDataJSON over 4,096 bytes', json({ ...link, authorization: { ...link.authorization, clientDataJSON: encodeBase64Url(new Uint8Array(4_097)) } }), 'SCHEMA_INVALID'],
    ['a document over 262,144 UTF-8 bytes', json({ ...link, records: link.records.map((r) => (r.kind === 'document' ? { ...r, html: 'é'.repeat(131_073) } : r)) }), 'SIZE_LIMIT'],
    ['an image over 16,384 bytes', json({ ...link, records: [...link.records, { v: 1, kind: 'asset', mediaType: 'image/png', width: 1, height: 1, byteLength: 16_385, data: 'AA' }] }), 'SCHEMA_INVALID'],
  ];
  for (const [what, transport, expected] of cases) {
    test(`${what}: ${expected}, with no hash and no signature check`, async () => {
      expect(await code(transport)).toBe(expected);
      expect(calls).toEqual({ verify: 0, digest: 0, importKey: 0 });
    });
  }

  // The same count bounds through the pack (DESIGN.md section 21.5): past any of them the frame
  // derives nothing, so unpacking hashes nothing either and step 3 refuses with the same code.
  const COUNTS = ['ten records', 'a path of 17 digests', '34 certificates', 'ten approvals', 'a head of 65,537 editions', '17 peaks before the pages', '2,049 pages', 'a page of 33 entries', '16,385 content records'];
  for (const [what, transport, expected] of cases.filter(([what]) => COUNTS.includes(what))) {
    test(`packed as a file, ${what}: ${expected}, with no hash and no signature check`, async () => {
      const pack = await packJson(JSON.parse(new TextDecoder().decode((transport as { bytes: Uint8Array }).bytes)));
      calls.verify = calls.digest = calls.importKey = 0;
      expect(await code({ form: 'file', bytes: pack })).toBe(expected);
      expect(calls).toEqual({ verify: 0, digest: 0, importKey: 0 });
    });
  }

  test('the valid link itself does hash and verify, so the counters see the work', async () => {
    expect(await code({ form: 'url', url: valid.url! })).toBe('verified');
    // Epoch 0 carries no approval (DESIGN 24.12 item 1): the head proof is the one signature.
    expect(calls.verify).toBe(1);
    expect(calls.digest).toBeGreaterThan(10);
  });

  test('a link whose key history names a missing publisher fails before any signature check', async () => {
    expect(await code(json({ ...link, records: link.records.filter((r) => r.kind !== 'publisher') }))).toBe('MISSING_CONTENT');
    expect(calls.verify).toBe(0);
  });

  test('a head proof naming a key the last epoch does not hold fails before its signature is checked', async () => {
    expect(await code(json({ ...link, authorization: { ...link.authorization, keyId: link.head.root } }))).toBe('INVALID_AUTHORITY');
    expect(calls.verify).toBe(0);
  });
});

describe('the 10-second ceiling covers cryptographic waits, the policy and cancellation', () => {
  test('a signature check that never settles in time ends in PROCESSING_LIMIT at the ceiling', async () => {
    let settled = false;
    Object.defineProperty(subtle, 'verify', { configurable: true, value: (...args: unknown[]) => new Promise((resolve) => setTimeout(() => ((settled = true), resolve((original.verify as (...a: unknown[]) => unknown).apply(subtle, args))), 2_000)) });
    const result = await inspectLink({ form: 'url', url: valid.url! }, { profile: PROFILE, now: NOW, contentPolicy: standInPolicy, processingMilliseconds: 50 });
    expect(result.status === 'rejected' && result.error.code).toBe('PROCESSING_LIMIT');
    // The result came while the signature check was still pending.
    expect(settled).toBe(false);
  });

  test('a slow policy, approving or refusing, ends in PROCESSING_LIMIT', async () => {
    for (const ok of [true, false]) {
      let settled = false;
      const slow: LinkContentPolicy = () => new Promise((resolve) => setTimeout(() => ((settled = true), resolve(ok ? { ok: true, assetHashes: [] } : { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: 'late' })), 2_000));
      const result = await inspectLink({ form: 'url', url: valid.url! }, { profile: PROFILE, now: NOW, contentPolicy: slow, processingMilliseconds: 100 });
      expect(result.status === 'rejected' && result.error.code).toBe('PROCESSING_LIMIT');
      expect(settled).toBe(false);
    }
  });

  test('a cancelled signal stops before inflating', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await inspectLink({ form: 'url', url: valid.url! }, { profile: PROFILE, now: NOW, signal: controller.signal });
    expect(result.status === 'rejected' && result.error.code).toBe('PROCESSING_LIMIT');
    expect(calls.digest).toBe(0);
  });

  test('a ceiling above 10 seconds is clamped to it', async () => {
    const result = await inspectLink({ form: 'url', url: valid.url! }, { profile: PROFILE, now: NOW, processingMilliseconds: 60_000 });
    expect(result.status).toBe('verified-unchecked-content');
  });
});

describe('the input is read once and the policy sees frozen records', () => {
  test('changing the caller’s bytes during the inspection changes nothing', async () => {
    const bytes = encodeLinkJson(valid.link);
    const pending = inspectLink({ form: 'json', bytes }, { profile: PROFILE, now: NOW, contentPolicy: standInPolicy });
    bytes.fill(0x20);
    expect((await pending).status).toBe('verified');
  });

  test('the policy cannot change a document it was given', async () => {
    let frozen = false;
    const policy: LinkContentPolicy = ({ document, editions }) => {
      frozen = Object.isFrozen(document) && editions.every(Object.isFrozen);
      return { ok: true, assetHashes: [] };
    };
    expect((await inspectJson(valid.link, { contentPolicy: policy })).status).toBe('verified');
    expect(frozen).toBe(true);
  });
});

describe('step 8, images, and step 9, the used-image rule (MP2-042, MP2-070)', () => {
  test('a signed image whose declared size differs from its bytes is INVALID_ASSET, before the policy runs', async () => {
    const press = await makePress();
    const published = await press.editions(1, new Map([[1, [await png(4, 4, 1, { width: 5 })]]]));
    let policyRan = false;
    const link = await (await press.state(published)).link(1);
    expect(await verdict(link, { contentPolicy: () => ((policyRan = true), { ok: true, assetHashes: [] }) })).toBe('INVALID_ASSET');
    expect(policyRan).toBe(false);
    // Without a policy the raster check still runs.
    expect(await verdict(link, { contentPolicy: undefined })).toBe('INVALID_ASSET');
  });

  test('a document that shows an image its edition does not list, or the reverse, is CONTENT_POLICY_VIOLATION', async () => {
    const press = await makePress();
    const image = await png(4, 4, 7);
    const [published] = await press.editions(1, new Map([[1, [image]]]));
    const state = await press.state([published!]);
    expect(await verdict(await state.link(1))).toBe('verified');
    // The document no longer shows the listed image.
    const silent = { ...published!, document: { ...published!.document, html: '<p>No picture here.</p>' } };
    expect(await verdict(await (await press.state([await rehashed(silent)])).link(1))).toBe('CONTENT_POLICY_VIOLATION');
    // The document shows a second image the edition does not list.
    const extra = { ...published!, document: { ...published!.document, html: `${published!.document.html}<img data-asset="${valid.link.head.root}" alt="">` } };
    expect(await verdict(await (await press.state([await rehashed(extra)])).link(1))).toBe('CONTENT_POLICY_VIOLATION');
  });
});

/** The edition re-pointed at its changed document. */
async function rehashed<T extends { edition: EditionRecord; document: DocumentRecord }>(published: T): Promise<T> {
  return { ...published, edition: { ...published.edition, documentHash: await recordHash2(published.document) } };
}
