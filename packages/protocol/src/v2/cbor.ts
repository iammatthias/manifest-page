/**
 * The CBOR subset the pack frame uses (RFC 8949, deterministic encoding of section 4.2.1): unsigned
 * integers (protocol numbers are never negative), byte strings, text strings, arrays, maps, tags 6 to 8 and the simple values
 * false, true, null and undefined. Every length is the shortest form, nothing is indefinite, and map
 * keys are unsigned integers or text strings in the bytewise order of their encodings. Anything else
 * is rejected, so one value has exactly one encoding.
 *
 * Decoding is bounded: every length is checked against the remaining input before anything is read
 * or allocated, nesting stops at `maxDepth`, and the decoder counts items against `maxItems`.
 */
import { fail } from '../errors';

type Bytes = Uint8Array<ArrayBuffer>;

/** A tagged item. Only tags 6, 7 and 8 occur in a pack frame (DESIGN.md section 21). */
export class Tagged {
  constructor(
    readonly tag: number,
    readonly value: CborValue,
  ) {}
}

/** CBOR's simple value undefined (0xf7): in a pack frame, "derive this member". */
export const UNDEFINED: unique symbol = Symbol('cbor-undefined');

export type CborMap = Map<number | string, CborValue>;
export type CborValue = number | string | Bytes | boolean | null | typeof UNDEFINED | Tagged | CborValue[] | CborMap;

const malformed = (message: string): never => fail('INVALID_JSON', `pack frame: ${message}`);

export class CborWriter {
  #bytes = new Uint8Array(1024);
  #length = 0;

  #reserve(more: number) {
    if (this.#length + more <= this.#bytes.length) return;
    let size = this.#bytes.length * 2;
    while (size < this.#length + more) size *= 2;
    const grown = new Uint8Array(size);
    grown.set(this.#bytes.subarray(0, this.#length));
    this.#bytes = grown;
  }

  #head(major: number, argument: number) {
    if (!Number.isSafeInteger(argument) || argument < 0) throw new RangeError('CBOR argument out of range');
    this.#reserve(9);
    const b = this.#bytes;
    const m = major << 5;
    if (argument < 24) b[this.#length++] = m | argument;
    else if (argument < 0x100) (b[this.#length++] = m | 24), (b[this.#length++] = argument);
    else if (argument < 0x10000) (b[this.#length++] = m | 25), (b[this.#length++] = argument >>> 8), (b[this.#length++] = argument & 0xff);
    else if (argument < 0x100000000) {
      b[this.#length++] = m | 26;
      for (let shift = 24; shift >= 0; shift -= 8) b[this.#length++] = (argument >>> shift) & 0xff;
    } else {
      b[this.#length++] = m | 27;
      const high = Math.floor(argument / 0x100000000);
      const low = argument >>> 0;
      for (let shift = 24; shift >= 0; shift -= 8) b[this.#length++] = (high >>> shift) & 0xff;
      for (let shift = 24; shift >= 0; shift -= 8) b[this.#length++] = (low >>> shift) & 0xff;
    }
  }

  #raw(bytes: Uint8Array) {
    this.#reserve(bytes.length);
    this.#bytes.set(bytes, this.#length);
    this.#length += bytes.length;
  }

  write(value: CborValue): this {
    if (value === null) this.#raw(Uint8Array.of(0xf6));
    else if (value === true) this.#raw(Uint8Array.of(0xf5));
    else if (value === false) this.#raw(Uint8Array.of(0xf4));
    else if (value === UNDEFINED) this.#raw(Uint8Array.of(0xf7));
    else if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) throw new RangeError('only safe integers are encoded');
      if (value < 0) throw new RangeError('protocol numbers are non-negative');
      this.#head(0, value);
    } else if (typeof value === 'string') {
      const utf8 = new TextEncoder().encode(value);
      this.#head(3, utf8.length);
      this.#raw(utf8);
    } else if (value instanceof Uint8Array) {
      this.#head(2, value.length);
      this.#raw(value);
    } else if (value instanceof Tagged) {
      this.#head(6, value.tag);
      this.write(value.value);
    } else if (Array.isArray(value)) {
      this.#head(4, value.length);
      for (const item of value) this.write(item);
    } else {
      const entries = [...value].map(([key, item]) => [new CborWriter().write(key).bytes(), item] as const);
      entries.sort(([a], [b]) => compareBytes(a, b));
      this.#head(5, entries.length);
      for (let i = 0; i < entries.length; i++) {
        if (i > 0 && compareBytes(entries[i - 1]![0], entries[i]![0]) === 0) throw new RangeError('duplicate map key');
        this.#raw(entries[i]![0]);
        this.write(entries[i]![1]);
      }
    }
    return this;
  }

  bytes(): Bytes {
    return this.#bytes.slice(0, this.#length);
  }
}

export const encodeCbor = (value: CborValue): Bytes => new CborWriter().write(value).bytes();

export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
}

export type CborLimits = { maxDepth: number; maxItems: number; tags: ReadonlySet<number> };

/** The items of `input`, one well-formed item as encodeCbor writes it, counted as decodeCbor counts them, without building them. */
export function cborItems(input: Uint8Array): number {
  let position = 0;
  let items = 0;
  for (let pending = 1; pending > 0; pending--) {
    items++;
    const initial = input[position++]!;
    const major = initial >> 5;
    const info = initial & 0x1f;
    let n = info;
    if (major !== 7 && info >= 24) {
      n = 0;
      for (let width = 1 << (info - 24); width > 0; width--) n = n * 256 + input[position++]!;
    }
    if (major === 2 || major === 3) position += n;
    else if (major === 4) pending += n;
    else if (major === 5) pending += 2 * n;
    else if (major === 6) pending += 1;
  }
  return items;
}

const strictText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Decodes exactly one item filling `input`. Codes: INVALID_JSON for malformed or noncanonical CBOR, INVALID_UTF8. */
export function decodeCbor(input: Uint8Array, limits: CborLimits): CborValue {
  let position = 0;
  let items = 0;

  const byte = () => (position < input.length ? input[position++]! : malformed('truncated'));
  const argument = (info: number): number => {
    if (info < 24) return info;
    const width = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : malformed('reserved or indefinite length');
    if (position + width > input.length) malformed('truncated');
    let value = 0;
    for (let i = 0; i < width; i++) value = value * 256 + input[position++]!;
    if (!Number.isSafeInteger(value)) malformed('integer beyond 2^53 - 1');
    const minimum = width === 1 ? 24 : width === 2 ? 0x100 : width === 4 ? 0x10000 : 0x100000000;
    if (value < minimum) malformed('not the shortest encoding');
    return value;
  };
  const take = (length: number) => {
    if (length > input.length - position) malformed('length beyond the input');
    const out = input.subarray(position, position + length);
    position += length;
    return out;
  };

  const item = (depth: number): CborValue => {
    if (depth > limits.maxDepth) malformed('nested too deeply');
    if (++items > limits.maxItems) fail('SIZE_LIMIT', 'pack frame has too many items');
    const initial = byte();
    const major = initial >> 5;
    const info = initial & 0x1f;
    if (major === 7) {
      if (info === 20) return false;
      if (info === 21) return true;
      if (info === 22) return null;
      if (info === 23) return UNDEFINED;
      return malformed('unsupported simple value or float');
    }
    const n = argument(info);
    switch (major) {
      case 0:
        return n;
      case 1:
        return malformed('a negative integer: protocol numbers are non-negative');
      case 2:
        return take(n).slice();
      case 3:
        try {
          return strictText.decode(take(n));
        } catch {
          return fail('INVALID_UTF8', 'pack frame: malformed UTF-8 in a text string');
        }
      case 4: {
        if (n > input.length - position) malformed('array longer than the input');
        const out: CborValue[] = [];
        for (let i = 0; i < n; i++) out.push(item(depth + 1));
        return out;
      }
      case 5: {
        if (n * 2 > input.length - position) malformed('map longer than the input');
        const out: CborMap = new Map();
        let previous: Uint8Array | null = null;
        for (let i = 0; i < n; i++) {
          const start = position;
          const key = item(depth + 1);
          if (typeof key !== 'string' && !(typeof key === 'number' && key >= 0)) return malformed('map key is not an unsigned integer or text');
          const encoded = input.subarray(start, position);
          if (previous && compareBytes(previous, encoded) >= 0) malformed('map keys out of order or repeated');
          previous = encoded;
          out.set(key, item(depth + 1));
        }
        return out;
      }
      default: {
        if (!limits.tags.has(n)) malformed(`unsupported tag ${n}`);
        return new Tagged(n, item(depth + 1));
      }
    }
  };

  const value = item(0);
  if (position !== input.length) malformed('trailing bytes after the frame');
  return value;
}
