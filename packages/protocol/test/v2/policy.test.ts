// factory/protocol-v2/policy.json against the limits the package enforces: LIMITS2 for what
// version 2 adds, LIMITS (kept equal to spec/policy.json by schema.test.ts) for what it inherits.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeBase64Url } from '../../src/base64url';
import { LIMITS, ORIGINS } from '../../src/limits';
import { inspectLink } from '../../src/v2/link';
import { encodeCbor } from '../../src/v2/cbor';
import { deflateRaw } from '../../src/v2/deflate';
import { DICTIONARY_1 } from '../../src/v2/dictionary';
import { PACK_FORMAT } from '../../src/v2/pack';
import { LIMITS2 } from '../../src/v2/limits';
import { NOW, PROFILE } from './press';

const ROOT = join(import.meta.dir, '../../../..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const policy = read('factory/protocol-v2/policy.json');
const v1 = read('spec/policy.json');

const code = async (transport: Parameters<typeof inspectLink>[0]) => {
  const result = await inspectLink(transport, { profile: PROFILE, now: NOW });
  return result.status === 'rejected' ? result.error.code : result.status;
};

describe('factory/protocol-v2/policy.json', () => {
  test('its version 2 limits are exactly LIMITS2, a pending limit counted once the package has it', () => {
    expect(policy.protocolVersion).toBe(2);
    const pending: Record<string, { value: number }> = policy.pending.limits;
    const stated = Object.fromEntries(Object.keys(LIMITS2).map((name) => [name, policy.limits[name] ?? pending[name]?.value]));
    expect(stated).toEqual({ ...LIMITS2 });
    // Nothing in `limits` that the package lacks.
    expect(Object.keys(policy.limits).filter((name) => !(name in LIMITS2))).toEqual([]);
  });

  test('its origins are spec/policy.json’s and the package’s', () => {
    expect(policy.origins).toEqual(v1.origins);
    expect(policy.origins).toEqual({ ...ORIGINS });
  });

  test('its inherited limits equal LIMITS and spec/policy.json', () => {
    const limits: Record<string, number> = LIMITS;
    for (const [name, value] of Object.entries(policy.inheritedLimits as Record<string, number>)) {
      expect([name, limits[name]]).toEqual([name, value]);
      expect([name, v1.limits[name]]).toEqual([name, value]);
    }
  });

  test('every version 1 limit the package enforces is inherited or named as not inherited', () => {
    const listed = new Set([...Object.keys(policy.inheritedLimits), ...Object.keys(policy.notInherited)]);
    expect(Object.keys(LIMITS).filter((name) => !listed.has(name))).toEqual([]);
  });

  test('the pending file bound is recorded as chosen', () => {
    expect(policy.pending.limits.fileDecodedBytes.value).toBe(8 * 1_048_576);
    expect(policy.pending.limits.fileDecodedBytes.implemented).toBe(true);
  });
});

describe('the decoded bounds: 1 MiB for a link, 8 MiB for a file (section 21.7)', () => {
  /** A pack whose frame is one CBOR text string that canonicalizes to exactly `json` bytes. */
  const packOfJsonLength = (json: number) => {
    // Each U+0001 is 1 frame byte and 6 JSON bytes (\u0001); the quotes add 2.
    const escaped = Math.floor((json - 2) / 6);
    const text = '\u0001'.repeat(escaped) + 'a'.repeat(json - 2 - 6 * escaped);
    return new Uint8Array([PACK_FORMAT, ...deflateRaw(encodeCbor(text), DICTIONARY_1)]);
  };
  /** A pack whose frame is exactly `bytes` long and malformed after its first item. */
  const packOfFrameLength = (bytes: number) => {
    const frame = new Uint8Array(bytes);
    frame[0] = 0xf6;
    return new Uint8Array([PACK_FORMAT, ...deflateRaw(frame, DICTIONARY_1)]);
  };
  const url = (pack: Uint8Array) => ({ form: 'url', url: `https://manifest.page/read#v=2&p=${encodeBase64Url(pack)}` }) as const;
  const file = (pack: Uint8Array) => ({ form: 'file', bytes: pack }) as const;

  for (const [name, limit, form] of [['a link', LIMITS.bundleDecodedBytes, url], ['a file', LIMITS2.fileDecodedBytes, file]] as const) {
    test(`${name}: a frame of exactly ${limit} bytes inflates, one byte more is SIZE_LIMIT`, async () => {
      expect(await code(form(packOfFrameLength(limit)))).toBe('INVALID_JSON');
      expect(await code(form(packOfFrameLength(limit + 1)))).toBe('SIZE_LIMIT');
    });
    test(`${name}: canonical JSON of exactly ${limit} bytes is read, one byte more is SIZE_LIMIT`, async () => {
      expect(await code(form(packOfJsonLength(limit)))).toBe('SCHEMA_INVALID');
      expect(await code(form(packOfJsonLength(limit + 1)))).toBe('SIZE_LIMIT');
    });
  }
});
