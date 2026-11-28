/**
 * Raw DEFLATE decoding (RFC 1951), after zlib's reference decoder `puff`. It reports how many input
 * bytes the stream used, so the gzip reader can reject trailing data and extra members on every
 * runtime instead of trusting a platform DecompressionStream to do it. Output growth is bounded.
 */
import { fail } from './errors';

type Bytes = Uint8Array<ArrayBuffer>;

const MAX_BITS = 15;
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DISTANCE_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const corrupt = (message: string): never => fail('INVALID_GZIP', `deflate stream: ${message}`);

/** A canonical Huffman code: how many codes have each length, and the symbols in code order. */
type Huffman = { count: Uint16Array; symbol: Uint16Array };

/** Builds a code from symbol lengths. Returns the unused code space: negative is over-subscribed. */
function huffman(lengths: ArrayLike<number>): { code: Huffman; left: number } {
  const count = new Uint16Array(MAX_BITS + 1);
  for (let i = 0; i < lengths.length; i++) count[lengths[i]!]!++;
  let left = 1;
  if (count[0] !== lengths.length) {
    for (let length = 1; length <= MAX_BITS; length++) {
      left = (left << 1) - count[length]!;
      if (left < 0) return { code: { count, symbol: new Uint16Array(0) }, left };
    }
  } else {
    left = 0;
  }
  const offsets = new Uint16Array(MAX_BITS + 1);
  for (let length = 1; length < MAX_BITS; length++) offsets[length + 1] = offsets[length]! + count[length]!;
  const symbol = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i++) if (lengths[i] !== 0) symbol[offsets[lengths[i]!]!++] = i;
  return { code: { count, symbol }, left };
}

/** puff accepts an incomplete code only when it is a single code of length one. */
function complete(lengths: ArrayLike<number>, what: string): Huffman {
  const { code, left } = huffman(lengths);
  if (left < 0 || (left > 0 && lengths.length !== code.count[0]! + code.count[1]!)) corrupt(`invalid ${what} code`);
  return code;
}

// The fixed distance code is deliberately incomplete: 30 symbols in a 5-bit space.
const FIXED_LENGTHS = huffman(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))).code;
const FIXED_DISTANCES = huffman(new Array(30).fill(5)).code;

/**
 * Inflates one raw DEFLATE stream from the start of `input`. Fails with SIZE_LIMIT as soon as the
 * output would pass `maximumOutput`, and with INVALID_GZIP on any malformed or truncated stream.
 */
export function inflateRaw(input: Uint8Array, maximumOutput: number): { output: Bytes; consumed: number } {
  let position = 0;
  let buffer = 0;
  let available = 0;
  let output = new Uint8Array(Math.min(maximumOutput, 65_536));
  let written = 0;

  const bits = (need: number): number => {
    let value = buffer;
    while (available < need) {
      if (position >= input.length) corrupt('truncated');
      value |= input[position++]! << available;
      available += 8;
    }
    buffer = value >>> need;
    available -= need;
    return value & ((1 << need) - 1);
  };

  const reserve = (more: number) => {
    if (written + more > maximumOutput) fail('SIZE_LIMIT', 'decompressed bundle exceeds 1 MiB');
    if (written + more <= output.length) return;
    let size = Math.max(1, output.length) * 2;
    while (size < written + more) size *= 2;
    const grown = new Uint8Array(Math.min(size, maximumOutput));
    grown.set(output.subarray(0, written));
    output = grown;
  };

  const decode = ({ count, symbol }: Huffman): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length <= MAX_BITS; length++) {
      code |= bits(1);
      const n = count[length]!;
      if (code - n < first) return symbol[index + (code - first)]!;
      index += n;
      first = (first + n) << 1;
      code <<= 1;
    }
    return corrupt('invalid code');
  };

  const stored = () => {
    buffer = 0;
    available = 0;
    if (position + 4 > input.length) corrupt('truncated');
    const length = input[position]! | (input[position + 1]! << 8);
    const check = input[position + 2]! | (input[position + 3]! << 8);
    if (length !== (~check & 0xffff)) corrupt('stored block length mismatch');
    position += 4;
    if (position + length > input.length) corrupt('truncated');
    reserve(length);
    output.set(input.subarray(position, position + length), written);
    written += length;
    position += length;
  };

  const codes = (lengths: Huffman, distances: Huffman) => {
    for (;;) {
      const symbol = decode(lengths);
      if (symbol < 256) {
        reserve(1);
        output[written++] = symbol;
        continue;
      }
      if (symbol === 256) return;
      const lengthIndex = symbol - 257;
      if (lengthIndex >= 29) corrupt('invalid length symbol');
      const length = LENGTH_BASE[lengthIndex]! + bits(LENGTH_EXTRA[lengthIndex]!);
      const distanceIndex = decode(distances);
      if (distanceIndex >= 30) corrupt('invalid distance symbol');
      const distance = DISTANCE_BASE[distanceIndex]! + bits(DISTANCE_EXTRA[distanceIndex]!);
      if (distance > written) corrupt('distance before the start of output');
      reserve(length);
      for (let i = 0; i < length; i++, written++) output[written] = output[written - distance]!;
    }
  };

  const dynamic = () => {
    const literalCount = bits(5) + 257;
    const distanceCount = bits(5) + 1;
    const codeLengthCount = bits(4) + 4;
    if (literalCount > 286 || distanceCount > 30) corrupt('too many codes');
    const codeLengths = new Uint8Array(19);
    for (let i = 0; i < codeLengthCount; i++) codeLengths[CODE_LENGTH_ORDER[i]!] = bits(3);
    const { code: codeLengthCode, left } = huffman(codeLengths);
    if (left !== 0) corrupt('incomplete code length code');
    const lengths = new Uint8Array(literalCount + distanceCount);
    for (let i = 0; i < lengths.length; ) {
      const symbol = decode(codeLengthCode);
      if (symbol < 16) {
        lengths[i++] = symbol;
        continue;
      }
      let repeat: number;
      let value = 0;
      if (symbol === 16) {
        if (i === 0) corrupt('repeat with no previous length');
        value = lengths[i - 1]!;
        repeat = 3 + bits(2);
      } else {
        repeat = symbol === 17 ? 3 + bits(3) : 11 + bits(7);
      }
      if (i + repeat > lengths.length) corrupt('too many lengths');
      lengths.fill(value, i, i + repeat);
      i += repeat;
    }
    if (lengths[256] === 0) corrupt('no end-of-block code');
    codes(complete(lengths.subarray(0, literalCount), 'literal'), complete(lengths.subarray(literalCount), 'distance'));
  };

  for (let last = 0; !last; ) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) stored();
    else if (type === 1) codes(FIXED_LENGTHS, FIXED_DISTANCES);
    else if (type === 2) dynamic();
    else corrupt('invalid block type');
  }
  return { output: output.slice(0, written), consumed: position };
}
