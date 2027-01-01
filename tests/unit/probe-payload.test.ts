import { describe, expect, test } from 'bun:test';
import { deflateSync } from 'node:zlib';
import { derToRaw } from '../../apps/web/src/probe/bytes';
import { maxSearchWrites, makePayload, nextSize, recordWrite, resolutionAt, SEARCH_CAP, verifyPayload, writeRefusal, type Bounds } from '../../apps/web/src/probe/payload';

describe('probe blob', () => {
  test('the same size and counter give the same bytes on any device', () => {
    expect(makePayload(900, 7)).toEqual(makePayload(900, 7));
    expect(makePayload(900, 7)).not.toEqual(makePayload(900, 8));
    expect(makePayload(64, 1).subarray(0, 4)).toEqual(new Uint8Array([0x4d, 0x50, 0x4c, 0x42]));
  });

  test.each([13, 64, 900, 65_536])('a %i-byte blob verifies with its size and counter', (size) => {
    expect(verifyPayload(makePayload(size, 42))).toEqual({ kind: 'valid', size, counter: 42 });
  });

  test('compression cannot shrink it', () => {
    expect(deflateSync(makePayload(4096, 3)).length).toBeGreaterThan(4096);
  });

  test('a changed byte, a cut blob, an empty blob and foreign bytes are told apart', () => {
    const changed = makePayload(256, 5);
    changed[200]! ^= 1;
    expect(verifyPayload(changed)).toEqual({ kind: 'corrupt', size: 256, counter: 5, firstBadByte: 200 });
    expect(verifyPayload(makePayload(256, 5).subarray(0, 100))).toEqual({ kind: 'wrong-length', declared: 256, actual: 100, counter: 5 });
    expect(verifyPayload(new Uint8Array())).toEqual({ kind: 'empty' });
    expect(verifyPayload(new TextEncoder().encode('pointer bytes from somewhere else'))).toEqual({ kind: 'not-probe' });
  });
});

describe('find the largest', () => {
  const run = (limit: number) => {
    let bounds: Bounds = { written: null, refused: null };
    const sizes: number[] = [];
    for (let size = nextSize(bounds); size !== null; size = nextSize(bounds)) {
      sizes.push(size);
      bounds = recordWrite(bounds, size, size <= limit);
    }
    return { bounds, sizes };
  };

  test.each([960, 1024, 2000, 65_536, 100_000, 131_073, 1_500_000, 4_000_000])('a passkey holding %i bytes is bracketed within the resolution', (limit) => {
    const { bounds, sizes } = run(limit);
    expect(bounds.written!).toBeLessThanOrEqual(limit);
    expect(bounds.refused!).toBeGreaterThan(limit);
    expect(bounds.refused! - bounds.written!).toBeLessThanOrEqual(resolutionAt(bounds.written!));
    expect(sizes.length).toBeLessThanOrEqual(maxSearchWrites());
  });

  test('it keeps doubling past 128 KiB to the 4 MiB ceiling', () => {
    expect(run(Infinity).sizes.slice(-4)).toEqual([524_288, 1_048_576, 2_097_152, 4_194_304]);
  });

  test('it climbs by doubling and stops climbing at the first refusal', () => {
    expect(run(960).sizes.slice(0, 5)).toEqual([64, 128, 256, 512, 1024]);
  });

  test('a passkey that takes everything stops at the cap', () => {
    expect(run(Infinity).bounds).toEqual({ written: SEARCH_CAP, refused: null });
  });

  test('a passkey that refuses the smallest write ends at once', () => {
    expect(run(0)).toEqual({ bounds: { written: null, refused: 64 }, sizes: [64] });
  });

  test('the announced prompt count covers every limit', () => {
    const most = maxSearchWrites();
    for (const limit of [0, 63, 64, 960, 1023, 4097, 65_535, 131_071, Infinity]) expect(run(limit).sizes.length).toBeLessThanOrEqual(most);
    expect(most).toBeLessThan(30);
  });
});

describe('signature form', () => {
  test('a DER ECDSA signature becomes r and s padded to 32 bytes each', async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const data = new TextEncoder().encode('signed');
    for (let i = 0; i < 20; i++) {
      const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, data));
      expect(derToRaw(toDer(raw))).toEqual(raw);
      expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, new Uint8Array(derToRaw(toDer(raw))), data)).toBe(true);
    }
  });

  test('short integers are left-padded', () => {
    const r = new Uint8Array(32).fill(1);
    r[0] = 0;
    const raw = new Uint8Array(64);
    raw.set(r);
    raw.set(new Uint8Array(32).fill(0xff), 32);
    expect(derToRaw(toDer(raw))).toEqual(raw);
  });
});

/** The DER form WebAuthn authenticators return: minimal integers, a zero byte before a set high bit. */
function toDer(raw: Uint8Array): Uint8Array {
  const integer = (bytes: Uint8Array) => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    const trimmed = bytes.subarray(start);
    const body = trimmed[0]! & 0x80 ? new Uint8Array([0, ...trimmed]) : trimmed;
    return [0x02, body.length, ...body];
  };
  const body = [...integer(raw.subarray(0, 32)), ...integer(raw.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

describe('which passkeys the probe writes to', () => {
  test('only one it created, and never one whose blob was read back as something else', () => {
    expect(writeRefusal({ credentialId: 'mine', source: 'created' }, new Set())).toBeNull();
    // The owner's Studio passkey, picked at "Read with any passkey": read, never written or signalled.
    expect(writeRefusal({ credentialId: 'studio', source: 'adopted' }, new Set())).toContain('not created by this probe');
    expect(writeRefusal({ credentialId: 'mine', source: 'created' }, new Set(['mine']))).toContain('not a probe blob');
  });
});
