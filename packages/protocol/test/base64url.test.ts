import { describe, expect, test } from 'bun:test';
import { decodeBase64Url, encodeBase64Url } from '../src/base64url';

/** The implementation this one replaced, kept as the reference its output must equal. */
function referenceEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function referenceDecode(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return referenceEncode(bytes) === text ? bytes : null;
}

const random = (n: number) => {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return bytes;
};

describe('base64url', () => {
  test('equals the previous encoder and round-trips for every length from 0 to 300', () => {
    for (let n = 0; n <= 300; n++) {
      for (let trial = 0; trial < 4; trial++) {
        const bytes = random(n);
        const text = encodeBase64Url(bytes);
        expect(text).toBe(referenceEncode(bytes));
        expect(decodeBase64Url(text)).toEqual(bytes);
      }
    }
  });

  test('refuses exactly what the previous decoder refused', () => {
    const cases = ['A', 'AAAAA', 'AB', 'AC', 'AAB', 'AAC', 'AA==', 'AA=', 'a+b/', 'ab c', 'éAAA', 'AAAĀ', '%41AA', ''];
    for (let n = 0; n < 300; n++) {
      const text = encodeBase64Url(random(n % 40));
      const at = text.length === 0 ? 0 : n % text.length;
      cases.push(text.slice(0, at) + 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_+/=!'[n % 68] + text.slice(at + 1));
    }
    for (const text of cases) {
      const expected = referenceDecode(text);
      if (expected === null) expect(() => decodeBase64Url(text)).toThrow();
      else expect(decodeBase64Url(text)).toEqual(expected);
    }
  });

  test('encodes and decodes 16 MB well inside a time bound', () => {
    const bytes = new Uint8Array(16 * 1024 * 1024);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 2654435761) >>> 24;
    const start = performance.now();
    const text = encodeBase64Url(bytes);
    const back = decodeBase64Url(text);
    expect(performance.now() - start).toBeLessThan(5_000);
    expect(text.length).toBe(Math.ceil((bytes.length * 4) / 3));
    expect(back.length).toBe(bytes.length);
    expect(back[bytes.length - 1]).toBe(bytes[bytes.length - 1]!);
  });
});
