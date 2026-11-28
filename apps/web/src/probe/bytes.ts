// Byte helpers for the probe. Pure: no DOM, no WebAuthn.

export const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export const toBytes = (value: ArrayBuffer | ArrayBufferView): Uint8Array =>
  value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);

const isBinary = (value: unknown): value is ArrayBuffer | ArrayBufferView => value instanceof ArrayBuffer || ArrayBuffer.isView(value);

/**
 * A readable one-line rendering of a value the browser returned. Binary values show their length
 * and first bytes, which JSON.stringify would turn into {}.
 */
export function show(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (isBinary(value)) {
    const bytes = toBytes(value);
    return `<${bytes.length} bytes${bytes.length ? ' ' + hex(bytes.subarray(0, 8)) + (bytes.length > 8 ? '…' : '') : ''}>`;
  }
  if (Array.isArray(value)) return `[${value.map(show).join(', ')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    return `{${entries.map(([key, inner]) => `${key}: ${show(inner)}`).join(', ')}}`;
  }
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

/** A field that may be absent, so "absent" and "false" stay apart. */
export function field(object: unknown, ...path: string[]): string {
  let current: unknown = object;
  for (const key of path) {
    if (current === null || typeof current !== 'object' || !(key in current)) return 'absent';
    current = (current as Record<string, unknown>)[key];
  }
  return show(current);
}

/** An ECDSA signature in DER, as WebAuthn returns it, to the r‖s form WebCrypto verifies. */
export function derToRaw(der: Uint8Array, half = 32): Uint8Array {
  let offset = 0;
  const expect = (byte: number) => {
    if (der[offset++] !== byte) throw new Error('not a DER ECDSA signature');
  };
  const length = () => {
    const first = der[offset++]!;
    if (first < 0x80) return first;
    let value = 0;
    for (let i = 0; i < (first & 0x7f); i++) value = (value << 8) | der[offset++]!;
    return value;
  };
  expect(0x30);
  length();
  const raw = new Uint8Array(half * 2);
  for (const slot of [0, 1]) {
    expect(0x02);
    const size = length();
    let integer = der.subarray(offset, offset + size);
    offset += size;
    while (integer.length > half && integer[0] === 0) integer = integer.subarray(1);
    if (integer.length > half) throw new Error('signature integer too long');
    raw.set(integer, slot * half + half - integer.length);
  }
  return raw;
}
