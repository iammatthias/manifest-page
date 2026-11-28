/**
 * Unpadded Base64url (RFC 4648 section 5), strict as MP-PRO-012 requires: no padding, the URL-safe
 * alphabet only, no length of 1 mod 4, and zero unused bits in the last character. Both directions
 * use a lookup table and work in fixed-size chunks, so time and memory are linear in the input.
 */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const CODES = Uint8Array.from(ALPHABET, (c) => c.charCodeAt(0));
const VALUES = new Int8Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) VALUES[ALPHABET.charCodeAt(i)] = i;

/** Input bytes per output piece: a multiple of 3, so only the last piece has a partial group. */
const CHUNK = 3 * 8192;

export function encodeBase64Url(bytes: Uint8Array): string {
  const pieces: string[] = [];
  const out = new Uint8Array((CHUNK / 3) * 4);
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const end = Math.min(start + CHUNK, bytes.length);
    let o = 0;
    let i = start;
    for (; i + 2 < end; i += 3) {
      const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
      out[o++] = CODES[n >> 18]!;
      out[o++] = CODES[(n >> 12) & 63]!;
      out[o++] = CODES[(n >> 6) & 63]!;
      out[o++] = CODES[n & 63]!;
    }
    if (end - i === 1) {
      const n = bytes[i]!;
      out[o++] = CODES[n >> 2]!;
      out[o++] = CODES[(n & 3) << 4]!;
    } else if (end - i === 2) {
      const n = (bytes[i]! << 8) | bytes[i + 1]!;
      out[o++] = CODES[n >> 10]!;
      out[o++] = CODES[(n >> 4) & 63]!;
      out[o++] = CODES[(n & 15) << 2]!;
    }
    pieces.push(String.fromCharCode.apply(null, out.subarray(0, o) as unknown as number[]));
  }
  return pieces.join('');
}

const invalid = (): never => {
  throw new Error('invalid base64url');
};

function value(text: string, at: number): number {
  const code = text.charCodeAt(at);
  const v = code < 128 ? VALUES[code]! : -1;
  return v < 0 ? invalid() : v;
}

export function decodeBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const remainder = text.length % 4;
  if (remainder === 1) invalid();
  const bytes = new Uint8Array(((text.length - remainder) / 4) * 3 + (remainder === 0 ? 0 : remainder - 1));
  const whole = text.length - remainder;
  let o = 0;
  for (let i = 0; i < whole; i += 4) {
    const n = (value(text, i) << 18) | (value(text, i + 1) << 12) | (value(text, i + 2) << 6) | value(text, i + 3);
    bytes[o++] = n >> 16;
    bytes[o++] = (n >> 8) & 255;
    bytes[o++] = n & 255;
  }
  if (remainder === 2) {
    const n = (value(text, whole) << 6) | value(text, whole + 1);
    if (n & 15) throw new Error('invalid base64url trailing bits');
    bytes[o] = n >> 4;
  } else if (remainder === 3) {
    const n = (value(text, whole) << 12) | (value(text, whole + 1) << 6) | value(text, whole + 2);
    if (n & 3) throw new Error('invalid base64url trailing bits');
    bytes[o++] = n >> 10;
    bytes[o] = (n >> 2) & 255;
  }
  return bytes;
}
