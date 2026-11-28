/**
 * A raw DEFLATE encoder (RFC 1951) with a preset dictionary, for the pack (DESIGN.md section 21.6).
 * CompressionStream takes no dictionary, so the pack carries its own encoder. It is deterministic:
 * the same input gives the same bytes on every engine, which lets the pack vectors pin exact links.
 *
 * LZ77 runs over the dictionary followed by the data, with hash chains and zlib's lazy matching;
 * matches may reach back into the dictionary. Each block of up to 16,384 symbols takes the smaller of
 * the fixed and a dynamic Huffman code. The decoder is the package's own inflater (inflate.ts), given
 * the dictionary as a leading stored block (section 21.6).
 */
type Bytes = Uint8Array<ArrayBuffer>;

const WINDOW = 32_768;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const MAX_CHAIN = 4_096;
const NICE = 258;
const GOOD = 32;
const BLOCK_SYMBOLS = 16_384;

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DISTANCE_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const LENGTH_CODE = new Uint16Array(MAX_MATCH + 1);
for (let code = 0; code < 29; code++) for (let l = LENGTH_BASE[code]!; l < (LENGTH_BASE[code + 1] ?? 259); l++) LENGTH_CODE[l] = code;
LENGTH_CODE[258] = 28;
const distanceCode = (distance: number) => {
  let code = 0;
  while (code < 29 && DISTANCE_BASE[code + 1]! <= distance) code++;
  return code;
};

class BitWriter {
  #out = new Uint8Array(1024);
  #length = 0;
  #buffer = 0;
  #count = 0;

  write(value: number, bits: number) {
    this.#buffer |= value << this.#count;
    this.#count += bits;
    while (this.#count >= 8) {
      this.#push(this.#buffer & 0xff);
      this.#buffer >>>= 8;
      this.#count -= 8;
    }
  }

  /** Writes a Huffman code, which DEFLATE stores most significant bit first. */
  code(code: number, length: number) {
    let reversed = 0;
    for (let i = 0; i < length; i++) reversed |= ((code >>> i) & 1) << (length - 1 - i);
    this.write(reversed, length);
  }

  #push(byte: number) {
    if (this.#length === this.#out.length) {
      const grown = new Uint8Array(this.#out.length * 2);
      grown.set(this.#out);
      this.#out = grown;
    }
    this.#out[this.#length++] = byte;
  }

  /** Pads to a byte boundary with zero bits, as a stored block's header requires. */
  align() {
    if (this.#count > 0) this.write(0, 8 - this.#count);
  }

  finish(): Bytes {
    if (this.#count > 0) this.#push(this.#buffer & 0xff);
    this.#buffer = 0;
    this.#count = 0;
    return this.#out.slice(0, this.#length);
  }
}

/** Code lengths of an optimal prefix code, limited to `limit` bits by flattening the counts. */
function codeLengths(frequencies: ArrayLike<number>, limit: number): Uint8Array {
  const n = frequencies.length;
  let counts = Array.from(frequencies);
  for (;;) {
    const lengths = huffmanLengths(counts);
    if (Math.max(...lengths) <= limit) return lengths;
    counts = counts.map((c) => (c === 0 ? 0 : Math.max(1, c >> 1)));
    if (counts.length !== n) throw new Error('unreachable');
  }
}

function huffmanLengths(counts: number[]): Uint8Array {
  const lengths = new Uint8Array(counts.length);
  const used = counts.map((count, symbol) => ({ count, symbol })).filter((s) => s.count > 0);
  if (used.length === 0) return lengths;
  if (used.length === 1) {
    lengths[used[0]!.symbol] = 1;
    return lengths;
  }
  type Node = { count: number; order: number; symbol?: number; left?: Node; right?: Node };
  let order = 0;
  const nodes: Node[] = used.map((s) => ({ count: s.count, order: order++, symbol: s.symbol }));
  const byWeight = (a: Node, b: Node) => a.count - b.count || a.order - b.order;
  nodes.sort(byWeight);
  // Two queues: leaves in weight order, and merged nodes, which are created in weight order.
  const merged: Node[] = [];
  const take = () => (merged.length === 0 || (nodes.length > 0 && byWeight(nodes[0]!, merged[0]!) <= 0) ? nodes.shift()! : merged.shift()!);
  while (nodes.length + merged.length > 1) {
    const left = take();
    const right = take();
    merged.push({ count: left.count + right.count, order: order++, left, right });
  }
  const stack: Array<[Node, number]> = [[merged[0] ?? nodes[0]!, 0]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop()!;
    if (node.symbol !== undefined) lengths[node.symbol] = depth;
    else stack.push([node.left!, depth + 1], [node.right!, depth + 1]);
  }
  return lengths;
}

/** Canonical codes for lengths (RFC 1951 section 3.2.2). */
function canonicalCodes(lengths: Uint8Array): Uint16Array {
  const count = new Uint16Array(16);
  for (const l of lengths) if (l) count[l]!++;
  const next = new Uint16Array(16);
  let code = 0;
  for (let bits = 1; bits < 16; bits++) {
    code = (code + count[bits - 1]!) << 1;
    next[bits] = code;
  }
  const codes = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i++) if (lengths[i]) codes[i] = next[lengths[i]!]!++;
  return codes;
}

const FIXED_LITERAL = Uint8Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8));
const FIXED_DISTANCE = new Uint8Array(30).fill(5);

/** A symbol: a literal (distance 0) or a match. */
type Symbols = { length: Uint16Array; distance: Uint16Array; size: number };

function lz77(window: Uint8Array, start: number): Symbols {
  const n = window.length;
  const head = new Int32Array(1 << 15).fill(-1);
  const previous = new Int32Array(n).fill(-1);
  const hash = (i: number) => ((window[i]! << 10) ^ (window[i + 1]! << 5) ^ window[i + 2]!) & 0x7fff;
  const insert = (i: number) => {
    if (i + MIN_MATCH > n) return;
    const h = hash(i);
    previous[i] = head[h]!;
    head[h] = i;
  };
  const longest = (i: number, atLeast: number, chainLimit = MAX_CHAIN) => {
    let best = atLeast;
    let bestDistance = 0;
    if (i + MIN_MATCH > n) return { length: 0, distance: 0 };
    const limit = Math.min(MAX_MATCH, n - i);
    let candidate = head[hash(i)]!;
    for (let chain = 0; candidate >= 0 && i - candidate <= WINDOW && chain < chainLimit; chain++, candidate = previous[candidate]!) {
      if (window[candidate + best] !== window[i + best]) continue;
      let l = 0;
      while (l < limit && window[candidate + l] === window[i + l]) l++;
      if (l > best) {
        best = l;
        bestDistance = i - candidate;
        if (l >= NICE || l === limit) break;
      }
    }
    return bestDistance === 0 ? { length: 0, distance: 0 } : { length: best, distance: bestDistance };
  };

  for (let i = 0; i < start; i++) insert(i);
  const lengthOut = new Uint16Array(n - start + 1);
  const distanceOut = new Uint16Array(n - start + 1);
  let size = 0;
  const literal = (i: number) => {
    lengthOut[size] = window[i]!;
    distanceOut[size++] = 0;
  };
  let i = start;
  while (i < n) {
    const match = longest(i, MIN_MATCH - 1);
    if (match.length >= MIN_MATCH && match.length < NICE && i + 1 < n) {
      // zlib's lazy evaluation: prefer a longer match starting one byte later, searching less after a good match.
      insert(i);
      const next = longest(i + 1, match.length, match.length >= GOOD ? MAX_CHAIN >> 2 : MAX_CHAIN);
      if (next.length > match.length) {
        literal(i);
        i++;
        continue;
      }
      lengthOut[size] = match.length;
      distanceOut[size++] = match.distance;
      for (let k = 1; k < match.length; k++) insert(i + k);
      i += match.length;
      continue;
    }
    if (match.length >= MIN_MATCH) {
      lengthOut[size] = match.length;
      distanceOut[size++] = match.distance;
      for (let k = 0; k < match.length; k++) insert(i + k);
      i += match.length;
      continue;
    }
    insert(i);
    literal(i);
    i++;
  }
  return { length: lengthOut, distance: distanceOut, size };
}

/** Writes symbols [from, to), which cover `raw`, as the smallest of a stored, fixed or dynamic block. */
function writeBlock(out: BitWriter, symbols: Symbols, from: number, to: number, last: boolean, raw: Uint8Array) {
  const literalCounts = new Uint32Array(286);
  const distanceCounts = new Uint32Array(30);
  for (let s = from; s < to; s++) {
    if (symbols.distance[s] === 0) literalCounts[symbols.length[s]!]!++;
    else {
      literalCounts[257 + LENGTH_CODE[symbols.length[s]!]!]!++;
      distanceCounts[distanceCode(symbols.distance[s]!)]!++;
    }
  }
  literalCounts[256] = 1;
  const literalLengths = codeLengths(literalCounts, 15);
  const distanceLengths = codeLengths(distanceCounts, 15);
  if (distanceLengths.every((l) => l === 0)) distanceLengths[0] = 1;

  let literalCount = 286;
  while (literalCount > 257 && literalLengths[literalCount - 1] === 0) literalCount--;
  let distanceCount = 30;
  while (distanceCount > 1 && distanceLengths[distanceCount - 1] === 0) distanceCount--;
  // Run-length encode the code lengths with symbols 16, 17 and 18.
  const all = [...literalLengths.subarray(0, literalCount), ...distanceLengths.subarray(0, distanceCount)];
  const runs: Array<[number, number, number]> = []; // symbol, extra value, extra bits
  for (let i = 0; i < all.length; ) {
    const value = all[i]!;
    let run = 1;
    while (i + run < all.length && all[i + run] === value) run++;
    let left = run;
    if (value === 0) {
      while (left >= 11) {
        const take = Math.min(left, 138);
        runs.push([18, take - 11, 7]);
        left -= take;
      }
      if (left >= 3) {
        runs.push([17, left - 3, 3]);
        left = 0;
      }
    } else {
      runs.push([value, 0, 0]);
      left--;
      while (left >= 3) {
        const take = Math.min(left, 6);
        runs.push([16, take - 3, 2]);
        left -= take;
      }
    }
    for (; left > 0; left--) runs.push([value, 0, 0]);
    i += run;
  }
  const lengthCounts = new Uint32Array(19);
  for (const [symbol] of runs) lengthCounts[symbol]!++;
  const lengthLengths = codeLengths(lengthCounts, 7);
  let lengthCount = 19;
  while (lengthCount > 4 && lengthLengths[CODE_LENGTH_ORDER[lengthCount - 1]!] === 0) lengthCount--;

  const cost = (lit: Uint8Array, dist: Uint8Array) => {
    let bits = 0;
    for (let s = 0; s < 286; s++) bits += literalCounts[s]! * lit[s]!;
    for (let s = 0; s < 30; s++) bits += distanceCounts[s]! * dist[s]!;
    for (let c = 0; c < 29; c++) bits += literalCounts[257 + c]! * LENGTH_EXTRA[c]!;
    for (let c = 0; c < 30; c++) bits += distanceCounts[c]! * DISTANCE_EXTRA[c]!;
    return bits;
  };
  let header = 14 + 3 * lengthCount;
  for (const [symbol, , extra] of runs) header += lengthLengths[symbol]! + extra;
  const dynamic = cost(literalLengths, distanceLengths) + header;
  const fixed = cost(FIXED_LITERAL, FIXED_DISTANCE);

  const stored = 3 + 7 + 32 + raw.length * 8;
  if (stored < Math.min(fixed, dynamic) && raw.length <= 0xffff) {
    out.write(last ? 1 : 0, 1);
    out.write(0, 2);
    out.align();
    out.write(raw.length & 0xff, 8);
    out.write(raw.length >>> 8, 8);
    out.write(~raw.length & 0xff, 8);
    out.write((~raw.length >>> 8) & 0xff, 8);
    for (const byte of raw) out.write(byte, 8);
    return;
  }
  out.write(last ? 1 : 0, 1);
  let lit: Uint8Array;
  let dist: Uint8Array;
  if (fixed <= dynamic) {
    out.write(1, 2);
    lit = FIXED_LITERAL;
    dist = FIXED_DISTANCE;
  } else {
    out.write(2, 2);
    out.write(literalCount - 257, 5);
    out.write(distanceCount - 1, 5);
    out.write(lengthCount - 4, 4);
    for (let i = 0; i < lengthCount; i++) out.write(lengthLengths[CODE_LENGTH_ORDER[i]!]!, 3);
    const lengthCodes = canonicalCodes(lengthLengths);
    for (const [symbol, extra, bits] of runs) {
      out.code(lengthCodes[symbol]!, lengthLengths[symbol]!);
      if (bits) out.write(extra, bits);
    }
    lit = literalLengths;
    dist = distanceLengths;
  }
  const literalCodes = canonicalCodes(lit);
  const distanceCodes = canonicalCodes(dist);
  for (let s = from; s < to; s++) {
    const length = symbols.length[s]!;
    const distance = symbols.distance[s]!;
    if (distance === 0) {
      out.code(literalCodes[length]!, lit[length]!);
      continue;
    }
    const lc = LENGTH_CODE[length]!;
    out.code(literalCodes[257 + lc]!, lit[257 + lc]!);
    if (LENGTH_EXTRA[lc]) out.write(length - LENGTH_BASE[lc]!, LENGTH_EXTRA[lc]!);
    const dc = distanceCode(distance);
    out.code(distanceCodes[dc]!, dist[dc]!);
    if (DISTANCE_EXTRA[dc]) out.write(distance - DISTANCE_BASE[dc]!, DISTANCE_EXTRA[dc]!);
  }
  out.code(literalCodes[256]!, lit[256]!);
}

/** One raw DEFLATE stream of `data`, whose matches may refer into `dictionary` (at most 32 KiB). */
export function deflateRaw(data: Uint8Array, dictionary: Uint8Array = new Uint8Array()): Bytes {
  if (dictionary.length > WINDOW) throw new RangeError('a preset dictionary is at most 32 KiB');
  const window = new Uint8Array(dictionary.length + data.length);
  window.set(dictionary);
  window.set(data, dictionary.length);
  const symbols = lz77(window, dictionary.length);
  const out = new BitWriter();
  if (symbols.size === 0) {
    writeBlock(out, symbols, 0, 0, true, data);
    return out.finish();
  }
  let at = dictionary.length;
  for (let from = 0; from < symbols.size; from += BLOCK_SYMBOLS) {
    const to = Math.min(symbols.size, from + BLOCK_SYMBOLS);
    let covered = 0;
    for (let s = from; s < to; s++) covered += symbols.distance[s] === 0 ? 1 : symbols.length[s]!;
    writeBlock(out, symbols, from, to, to === symbols.size, window.subarray(at, at + covered));
    at += covered;
  }
  return out.finish();
}
