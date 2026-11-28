/**
 * RFC 9162 section 2.1 tree helpers for the version 2 model: the tree, inclusion proofs (from the
 * protocol package), consistency proofs (section 2.1.4), peaks, and pages. Every function takes
 * an oracle for subtree hashes so the same proof code runs over full leaves or over a store.
 */
import { buildMerkleTree, inclusionProof, verifyInclusion } from '../../packages/protocol/src/merkle';
import { decodeBase64Url as b64, encodeBase64Url as e64 } from '../../packages/protocol/src/base64url';
import { sha256 } from '../../packages/protocol/src/records';

export type Bytes = Uint8Array<ArrayBuffer>;

export const concat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, (at += p.length) - p.length);
  return out;
};
export const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
export const leafHash = (leaf: Uint8Array) => sha256(concat(new Uint8Array([0]), leaf));
export const nodeHash = (left: Uint8Array, right: Uint8Array) => sha256(concat(new Uint8Array([1]), left, right));

/** The largest power of two strictly less than n, for n > 1. */
export function split(n: number) {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}
export const isPowerOfTwo = (n: number) => n > 0 && (n & (n - 1)) === 0;

/** A subtree by its first leaf and leaf count. */
export type Range = { start: number; size: number };
/** Returns MTH(D[start:start+size]) for any node of the tree it was built for. */
export type Oracle = (range: Range) => Promise<Bytes>;

/** MTH over raw leaves, with every node memoised. */
export async function leavesOracle(leaves: readonly Uint8Array[]): Promise<{ root: Bytes; oracle: Oracle }> {
  const tree = await buildMerkleTree(leaves);
  const memo = new Map<string, Bytes>(tree.nodes as Map<string, Bytes>);
  const oracle: Oracle = async ({ start, size }) => {
    const key = `${start}:${size}`;
    const hit = memo.get(key);
    if (hit) return hit;
    const value = size === 1 ? await leafHash(leaves[start]!) : await nodeHash(await oracle({ start, size: split(size) }), await oracle({ start: start + split(size), size: size - split(size) }));
    memo.set(key, value);
    return value;
  };
  return { root: tree.root, oracle };
}

/** The peaks of a tree of n leaves: complete subtrees from the binary decomposition of n, left to right. */
export function peaks(n: number): Range[] {
  const out: Range[] = [];
  let start = 0;
  for (let bit = 2 ** 30; bit >= 1; bit /= 2) {
    if (n & bit) {
      out.push({ start, size: bit });
      start += bit;
    }
  }
  return out;
}

/** The RFC 9162 root from the peak hashes: H(p1, H(p2, ... H(pk-1, pk))). */
export async function foldPeaks(hashes: readonly Uint8Array[]): Promise<Bytes> {
  if (hashes.length === 0) return sha256(new Uint8Array());
  let acc = hashes.at(-1)! as Bytes;
  for (let i = hashes.length - 2; i >= 0; i--) acc = await nodeHash(hashes[i]!, acc);
  return acc;
}

/** Pages: aligned runs of P leaves. Page k covers [kP, kP+P); the tail is the last partial run. */
export const pageRanges = (n: number, P: number): Range[] =>
  Array.from({ length: Math.ceil(n / P) }, (_, k) => ({ start: k * P, size: Math.min(P, n - k * P) }));

/** The RFC 9162 audit path of leaf `index` in a tree of n leaves, as ranges, leaf's sibling first. */
export function inclusionRanges(n: number, index: number): Range[] {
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

/**
 * The siblings that take the last page (the page that ends at leaf n) to the root, nearest first.
 * The last page lies on the right edge of the tree, so every sibling is a left sibling and the root
 * is the fold acc = H(sibling, acc). Throws when the last page is not a node, which P being a power
 * of two rules out.
 */
export function lastPagePath(n: number, P: number): Range[] {
  const last = pageRanges(n, P).at(-1)!;
  const siblings: Range[] = [];
  let [start, size] = [0, n];
  while (!(start === last.start && size === last.size)) {
    if (size <= 1) throw new Error('the last page is not a node');
    const k = split(size);
    if (last.start < start + k) throw new Error('the last page is not a node');
    siblings.push({ start, size: k });
    [start, size] = [start + k, size - k];
  }
  return siblings.reverse();
}

/** RFC 9162 section 2.1.4.1, PROOF(m, D[n]), over an oracle. Requires 0 < m < n. */
export async function consistencyProof(m: number, n: number, oracle: Oracle): Promise<Bytes[]> {
  const sub = async (m: number, start: number, n: number, whole: boolean): Promise<Bytes[]> => {
    if (m === n) return whole ? [] : [await oracle({ start, size: n })];
    const k = split(n);
    if (m <= k) return [...(await sub(m, start, k, whole)), await oracle({ start: start + k, size: n - k })];
    return [...(await sub(m - k, start + k, n - k, false)), await oracle({ start, size: k })];
  };
  return sub(m, 0, n, true);
}

/** RFC 9162 section 2.1.4.2. Equal sizes need an empty proof and equal roots; size 0 extends to anything. */
export async function verifyConsistency(m: number, n: number, first: Uint8Array, second: Uint8Array, proof: readonly Uint8Array[]): Promise<boolean> {
  if (!Number.isInteger(m) || !Number.isInteger(n) || m < 0 || m > n) return false;
  if (proof.some((p) => p.length !== 32) || proof.length > 2 * 16) return false;
  if (m === n) return proof.length === 0 && equal(first, second);
  if (m === 0) return proof.length === 0;
  if (proof.length === 0) return false;
  const path = isPowerOfTwo(m) ? [first, ...proof] : [...proof];
  let fn = m - 1;
  let sn = n - 1;
  while (fn & 1) [fn, sn] = [fn >> 1, sn >> 1];
  let fr = path[0]! as Bytes;
  let sr = path[0]! as Bytes;
  for (const c of path.slice(1)) {
    if (sn === 0) return false;
    if (fn & 1 || fn === sn) {
      fr = await nodeHash(c, fr);
      sr = await nodeHash(c, sr);
      if (!(fn & 1)) while (!(fn & 1) && fn !== 0) [fn, sn] = [fn >> 1, sn >> 1];
    } else {
      sr = await nodeHash(sr, c);
    }
    [fn, sn] = [fn >> 1, sn >> 1];
  }
  return equal(fr, first) && equal(sr, second) && sn === 0;
}

// ---------------------------------------------------------------------------------------------
// Knowledge: subtree hashes a reader has verified under one head (merging links, MP2-060 rule 7, MP2-087).

const rangeKey = (r: Range) => `${r.start}:${r.size}`;

/** Subtree hash by range, each one verified under one signed head. Leaves are stored as size-1 ranges. */
export type Knowledge = { size: number; root: string; blocks: Map<string, Bytes> };

/** MTH(D[start:start+size]) from known blocks, or null when what is known does not determine it. */
export async function subtree(k: Knowledge, start: number, size: number): Promise<Bytes | null> {
  const hit = k.blocks.get(rangeKey({ start, size }));
  if (hit) return hit;
  if (size <= 1) return null;
  const half = split(size);
  const left = await subtree(k, start, half);
  if (!left) return null;
  const right = await subtree(k, start + half, size - half);
  if (!right) return null;
  const value = await nodeHash(left, right);
  k.blocks.set(rangeKey({ start, size }), value);
  return value;
}

/** What an edition link's inclusion path teaches: the leaf and every sibling (MP2-021 verified them). */
export async function knowledgeFromPath(head: { size: number; root: string }, index: number, leaf: string, path: string[]): Promise<Knowledge> {
  const blocks = new Map<string, Bytes>();
  blocks.set(rangeKey({ start: index, size: 1 }), await leafHash(b64(leaf)));
  inclusionRanges(head.size, index).forEach((r, i) => blocks.set(rangeKey(r), b64(path[i]!)));
  return { size: head.size, root: head.root, blocks };
}

export type Relation = 'same' | 'extends' | 'conflict' | 'unverified';

/** Is `older` (size m, root) a prefix of the tree the newer head's knowledge describes? */
export async function prefixOf(newer: Knowledge, older: { size: number; root: string }): Promise<Relation> {
  if (older.size === newer.size) return older.root === newer.root ? 'same' : 'conflict';
  if (older.size > newer.size) return 'conflict';
  if (older.size === 0) return 'extends';
  const root = await subtree(newer, 0, older.size);
  if (!root) return 'unverified';
  return e64(root) === older.root ? 'extends' : 'conflict';
}

export { inclusionProof, verifyInclusion, buildMerkleTree };
