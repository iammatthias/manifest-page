/**
 * The publication log's tree (DESIGN.md MP2-015, MP2-016, MP2-021, MP2-062): RFC 9162 section 2.1
 * over the raw 32-byte record hashes of a publication's editions in sequence order.
 *
 * Shapes are computed as ranges first, with no hashing, so every proof is fixed by the sizes alone
 * and only then filled in or checked. Hashing goes through WebCrypto, so the hashing functions are
 * async. Every function bounds its sizes before doing any work.
 */
import { verifyInclusion as verifyInclusionV1 } from '../merkle';
import { sha256 } from '../records';
import { LIMITS2 } from './limits';

export type Bytes = Uint8Array<ArrayBuffer>;

/** A subtree by its first leaf (zero-based) and leaf count. */
export type Range = { readonly start: number; readonly size: number };

/** The map key of a range in `derive`'s known hashes. */
export const rangeKey = ({ start, size }: Range) => `${start}:${size}`;
const key = rangeKey;

const equalBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);

function requireSize(n: number, minimum = 0) {
  if (!Number.isSafeInteger(n) || n < minimum || n > LIMITS2.headSize) throw new RangeError(`tree size ${n} outside ${minimum}..${LIMITS2.headSize}`);
}

/** The largest power of two strictly less than n, for n > 1 (RFC 9162 section 2.1.1). */
export function split(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

export const isPowerOfTwo = (n: number) => Number.isSafeInteger(n) && n > 0 && (n & (n - 1)) === 0;

export const leafHash = (leaf: Uint8Array) => {
  const input = new Uint8Array(1 + leaf.length);
  input.set(leaf, 1);
  return sha256(input);
};

export const nodeHash = (left: Uint8Array, right: Uint8Array) => {
  const input = new Uint8Array(1 + left.length + right.length);
  input[0] = 1;
  input.set(left, 1);
  input.set(right, 1 + left.length);
  return sha256(input);
};

/** MTH of the empty tree: SHA-256 of the empty string. */
export const emptyRoot = () => sha256(new Uint8Array());

/** The peaks of a tree of n leaves: the complete subtrees of n's binary decomposition, left to right. */
export function peaks(n: number): Range[] {
  requireSize(n);
  const out: Range[] = [];
  let start = 0;
  for (let bit = 1 << 16; bit >= 1; bit >>= 1) {
    if (n & bit) {
      out.push({ start, size: bit });
      start += bit;
    }
  }
  return out;
}

/** The ranges of leaf `index`'s RFC 9162 audit path in a tree of n leaves, the leaf's sibling first. */
export function inclusionRanges(n: number, index: number): Range[] {
  requireSize(n, 1);
  if (!Number.isSafeInteger(index) || index < 0 || index >= n) throw new RangeError('leaf index outside the tree');
  const out: Range[] = [];
  let [start, size] = [0, n];
  while (size > 1) {
    const k = split(size);
    if (index < start + k) {
      out.push({ start: start + k, size: size - k });
      size = k;
    } else {
      out.push({ start, size: k });
      [start, size] = [start + k, size - k];
    }
  }
  return out.reverse();
}

/** The ranges of RFC 9162 section 2.1.4.1 PROOF(m, D[n]), for 0 < m < n. */
export function consistencyRanges(m: number, n: number): Range[] {
  requireSize(n, 1);
  if (!Number.isSafeInteger(m) || m < 1 || m >= n) throw new RangeError('consistency proof needs 0 < m < n');
  const sub = (m: number, start: number, n: number, whole: boolean): Range[] => {
    if (m === n) return whole ? [] : [{ start, size: n }];
    const k = split(n);
    if (m <= k) return [...sub(m, start, k, whole), { start: start + k, size: n - k }];
    return [...sub(m - k, start + k, n - k, false), { start, size: k }];
  };
  return sub(m, 0, n, true);
}

/** Every subtree hash of a tree whose leaves are all known: what a publisher holds. */
export type FullTree = {
  readonly size: number;
  readonly root: Bytes;
  /** MTH(D[start:start+size]) for any range inside the tree. */
  subtree(range: Range): Promise<Bytes>;
};

export async function fullTree(leaves: readonly Uint8Array[]): Promise<FullTree> {
  requireSize(leaves.length);
  if (leaves.some((leaf) => leaf.length !== 32)) throw new RangeError('leaves are raw 32-byte record hashes');
  const own = leaves.map((leaf) => new Uint8Array(leaf));
  const memo = new Map<string, Bytes>();
  const subtree = async (range: Range): Promise<Bytes> => {
    const { start, size } = range;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(size) || start < 0 || size < 1 || start + size > own.length) {
      throw new RangeError('range outside the tree');
    }
    const hit = memo.get(key(range));
    if (hit) return hit;
    const k = split(size);
    const value = size === 1 ? await leafHash(own[start]!) : await nodeHash(await subtree({ start, size: k }), await subtree({ start: start + k, size: size - k }));
    memo.set(key(range), value);
    return value;
  };
  const root = own.length === 0 ? await emptyRoot() : await subtree({ start: 0, size: own.length });
  return { size: own.length, root, subtree };
}

/** The audit path of leaf `index`, sibling first (RFC 9162 section 2.1.3.1). */
export const inclusionPath = (tree: FullTree, index: number) => Promise.all(inclusionRanges(tree.size, index).map((r) => tree.subtree(r)));

/** PROOF(m, D[n]) for 0 < m < n; empty when m is 0 or m equals n (MP2-062). */
export async function consistencyProof(tree: FullTree, m: number): Promise<Bytes[]> {
  if (m === 0 || m === tree.size) return [];
  return Promise.all(consistencyRanges(m, tree.size).map((r) => tree.subtree(r)));
}

/**
 * RFC 9162 section 2.1.3.2 with exact consumption (MP2-021). `size` must be the signed head's
 * size, never a value taken from the proof. Malformed input returns false.
 */
export const verifyInclusion = (proof: { leaf: Uint8Array; index: number; size: number; path: readonly Uint8Array[]; root: Uint8Array }) =>
  verifyInclusionV1({ leaf: proof.leaf, index: proof.index, leafCount: proof.size, siblings: proof.path, root: proof.root });

/**
 * What a consistency proof between two tree states shows (MP2-061 wording):
 * - `same`: equal sizes and roots.
 * - `extends`: the newer tree's first m leaves hash to the older root.
 * - `older`: the candidate is smaller than the held state.
 * - `conflict`: equal sizes with different roots, or a proof that reaches the newer root but
 *   gives another root for its first m leaves. Both trees are internally consistent and disagree.
 * - `invalid`: the proof is malformed or reaches neither root.
 *
 * When m is a power of two the proof omits the old root (the verifier supplies it), so a fork at
 * such a size shows as `invalid`, not `conflict`.
 */
export type Consistency = 'same' | 'extends' | 'older' | 'conflict' | 'invalid';

export async function checkConsistency(
  older: { size: number; root: Uint8Array },
  newer: { size: number; root: Uint8Array },
  proof: readonly Uint8Array[],
): Promise<Consistency> {
  const [m, n] = [older.size, newer.size];
  for (const size of [m, n]) if (!Number.isSafeInteger(size) || size < 0 || size > LIMITS2.headSize) return 'invalid';
  if (older.root.length !== 32 || newer.root.length !== 32) return 'invalid';
  if (proof.length > LIMITS2.consistencyHashes || proof.some((p) => p.length !== 32)) return 'invalid';
  if (m > n) return 'older';
  if (m === n) {
    if (proof.length !== 0) return 'invalid';
    return equalBytes(older.root, newer.root) ? 'same' : 'conflict';
  }
  if (m === 0) return proof.length === 0 && equalBytes(older.root, await emptyRoot()) ? 'extends' : 'invalid';
  if (proof.length === 0) return 'invalid';

  // RFC 9162 section 2.1.4.2, steps 1-7.
  const path = isPowerOfTwo(m) ? [older.root, ...proof] : [...proof];
  let fn = m - 1;
  let sn = n - 1;
  while (fn & 1) [fn, sn] = [fn >> 1, sn >> 1];
  let fr: Uint8Array = path[0]!;
  let sr: Uint8Array = path[0]!;
  for (const c of path.slice(1)) {
    if (sn === 0) return 'invalid';
    if (fn & 1 || fn === sn) {
      fr = await nodeHash(c, fr);
      sr = await nodeHash(c, sr);
      while (!(fn & 1) && fn !== 0) [fn, sn] = [fn >> 1, sn >> 1];
    } else {
      sr = await nodeHash(sr, c);
    }
    [fn, sn] = [fn >> 1, sn >> 1];
  }
  if (sn !== 0 || !equalBytes(sr, newer.root)) return 'invalid';
  return equalBytes(fr, older.root) ? 'extends' : 'conflict';
}

/** MTH(D[range]) from `known` (keyed by rangeKey) by RFC 9162's split, memoising what it derives; null when undetermined. */
export async function derive(known: Map<string, Bytes>, range: Range): Promise<Bytes | null> {
  const { start, size } = range;
  const hit = known.get(key(range));
  if (hit) return hit;
  if (size <= 1) return null;
  const k = split(size);
  const left = await derive(known, { start, size: k });
  if (!left) return null;
  const right = await derive(known, { start: start + k, size: size - k });
  if (!right) return null;
  const value = await nodeHash(left, right);
  known.set(key(range), value);
  return value;
}

/**
 * MTH of a tree of `size` leaves computed only from `pieces` (subtree hashes by range, leaves as
 * size-1 ranges holding their leaf hash), or null when they do not determine it. The root is not
 * assumed: a caller compares the result with the signed one.
 */
export async function rootFrom(size: number, pieces: Iterable<readonly [Range, Uint8Array]>): Promise<Bytes | null> {
  requireSize(size);
  if (size === 0) return emptyRoot();
  const known = new Map<string, Bytes>();
  for (const [range, hash] of pieces) {
    if (range.start < 0 || range.size < 1 || range.start + range.size > size || hash.length !== 32) return null;
    known.set(key(range), new Uint8Array(hash));
  }
  return derive(known, { start: 0, size });
}

/**
 * Subtree hashes known to belong to one tree of `size` leaves with `root`: what a verifier has
 * learned from a link (its inclusion path). `subtree` derives any
 * range from known ones by RFC 9162's split and returns null when they do not determine it.
 * Leaves are kept as their leaf hashes (size-1 ranges).
 */
export class Subtrees {
  readonly size: number;
  readonly root: Bytes;
  readonly #known = new Map<string, Bytes>();

  constructor(size: number, root: Uint8Array) {
    requireSize(size);
    if (root.length !== 32) throw new RangeError('root is 32 bytes');
    this.size = size;
    this.root = new Uint8Array(root);
    if (size > 0) this.#known.set(key({ start: 0, size }), this.root);
  }

  /** Records a subtree hash. The caller has verified it under this root. */
  learn(range: Range, hash: Uint8Array) {
    if (range.start < 0 || range.size < 1 || range.start + range.size > this.size) throw new RangeError('range outside the tree');
    if (hash.length !== 32) throw new RangeError('subtree hashes are 32 bytes');
    this.#known.set(key(range), new Uint8Array(hash));
  }

  /** Every hash this one knows, for pooling with another Subtrees of the same tree. */
  entries(): Array<[Range, Bytes]> {
    return [...this.#known].map(([k, hash]) => {
      const [start, size] = k.split(':').map(Number) as [number, number];
      return [{ start, size }, hash];
    });
  }

  /** MTH(D[start:start+size]) from what is known, or null when that does not determine it. */
  subtree(range: Range): Promise<Bytes | null> {
    const { start, size } = range;
    if (size < 1 || start < 0 || start + size > this.size) return Promise.resolve(null);
    return derive(this.#known, range);
  }

  /** MTH(D[0:m]), the root of this tree's first m leaves, when known (MP2-087). */
  async prefixRoot(m: number): Promise<Bytes | null> {
    if (!Number.isSafeInteger(m) || m < 0 || m > this.size) return null;
    if (m === 0) return emptyRoot();
    return this.subtree({ start: 0, size: m });
  }
}
