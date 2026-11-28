import { describe, expect, test } from 'bun:test';
import { decodeBase64Url as b, encodeBase64Url as e } from '../../src/base64url';
import { sha256 } from '../../src/records';
import {
  checkConsistency,
  consistencyProof,
  fullTree,
  inclusionPath,
  inclusionRanges,
  isPowerOfTwo,
  peaks,
  split,
  Subtrees,
  verifyInclusion,
  type Bytes,
  type Consistency,
} from '../../src/v2/tree';
import { loadVectors, tracker } from './vectors';

type TreeVector = { size: number; leaves: string[] | string; leafFirst: string | null; leafLast: string | null; root: string; peaks: { start: number; size: number; hash: string }[]; pages: { start: number; size: number; digest: string }[] };
type InclusionVector = { expect: 'valid' | 'INVALID_PROOF'; size: number; index: number; leaf: string; root: string; siblings: string[] };
type ConsistencyVector = { expect: 'valid' | 'older' | 'conflict' | 'invalid'; oldSize: number; newSize: number; oldRoot: string; newRoot: string; proof: string[] };

const trees = loadVectors<{ pageSize: number; allLeaves300: string[]; vectors: TreeVector[] }>('trees.json');
const inclusion = loadVectors<{ vectors: InclusionVector[] }>('inclusion.json').vectors;
const consistency = loadVectors<{ vectors: ConsistencyVector[] }>('consistency.json').vectors;

// ---- A naive RFC 9162 section 2.1 reference, straight from the definitions ----

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, (at += p.length) - p.length);
  return out;
};
const H = (bytes: Uint8Array) => sha256(bytes);
const naive = (leaves: Uint8Array[]) => {
  const memo = new Map<string, Promise<Bytes>>();
  const mth = (start: number, n: number): Promise<Bytes> => {
    const k = `${start}:${n}`;
    if (!memo.has(k)) {
      memo.set(
        k,
        n === 0
          ? H(new Uint8Array())
          : n === 1
            ? H(concat(new Uint8Array([0]), leaves[start]!))
            : (async () => H(concat(new Uint8Array([1]), await mth(start, split(n)), await mth(start + split(n), n - split(n)))))(),
      );
    }
    return memo.get(k)!;
  };
  // PATH(m, D[n]) of section 2.1.3.1.
  const path = async (m: number, start: number, n: number): Promise<Bytes[]> => {
    if (n === 1) return [];
    const k = split(n);
    return m < k ? [...(await path(m, start, k)), await mth(start + k, n - k)] : [...(await path(m - k, start + k, n - k)), await mth(start, k)];
  };
  // SUBPROOF(m, D[n], b) of section 2.1.4.1.
  const subproof = async (m: number, start: number, n: number, whole: boolean): Promise<Bytes[]> => {
    if (m === n) return whole ? [] : [await mth(start, n)];
    const k = split(n);
    return m <= k
      ? [...(await subproof(m, start, k, whole)), await mth(start + k, n - k)]
      : [...(await subproof(m - k, start + k, n - k, false)), await mth(start, k)];
  };
  return { mth, path, proof: (m: number, n: number) => subproof(m, 0, n, true) };
};

const leavesFor = async (n: number, salt = 0) => Promise.all(Array.from({ length: n }, (_, i) => sha256(new TextEncoder().encode(`leaf ${salt} ${i}`))));
const flip = (bytes: Uint8Array) => {
  const copy = new Uint8Array(bytes);
  copy[0]! ^= 1;
  return copy;
};

// ---- Vectors ----

describe('trees.json', () => {
  const seen = tracker('trees.json', trees.vectors);
  for (const [i, vector] of trees.vectors.entries()) {
    test(`size ${vector.size}: root and peaks`, async () => {
      const leaves = trees.allLeaves300.slice(0, vector.size);
      if (Array.isArray(vector.leaves)) expect(vector.leaves).toEqual(leaves);
      expect(vector.leafFirst).toBe(leaves[0] ?? null);
      expect(vector.leafLast).toBe(leaves.at(-1) ?? null);
      const tree = await fullTree(leaves.map(b));
      expect(e(tree.root)).toBe(vector.root);
      expect(peaks(vector.size)).toEqual(vector.peaks.map(({ start, size }) => ({ start, size })));
      for (const peak of vector.peaks) expect(e(await tree.subtree(peak))).toBe(peak.hash);
      seen.mark(i);
    });
  }
  seen.expectAll();
});

describe('inclusion.json', () => {
  const seen = tracker('inclusion.json', inclusion);
  for (const [i, vector] of inclusion.entries()) {
    test(`${vector.expect}: size ${vector.size}, index ${vector.index}`, async () => {
      const ok = await verifyInclusion({ leaf: b(vector.leaf), index: vector.index, size: vector.size, path: vector.siblings.map(b), root: b(vector.root) });
      if (vector.expect === 'valid') {
        expect(ok).toBe(true);
        const tree = await fullTree(trees.allLeaves300.slice(0, vector.size).map(b));
        expect((await inclusionPath(tree, vector.index)).map(e)).toEqual(vector.siblings);
      } else if (vector.expect === 'INVALID_PROOF') {
        expect(ok).toBe(false);
      } else throw new Error(`unhandled expectation ${String(vector.expect)}`);
      seen.mark(i);
    });
  }
  seen.expectAll();
});

describe('consistency.json', () => {
  const seen = tracker('consistency.json', consistency);
  const want: Record<ConsistencyVector['expect'], Consistency[]> = { valid: ['extends', 'same'], older: ['older'], conflict: ['conflict'], invalid: ['invalid'] };
  for (const [i, vector] of consistency.entries()) {
    test(`${vector.expect}: ${vector.oldSize} to ${vector.newSize}`, async () => {
      if (!(vector.expect in want)) throw new Error(`unhandled expectation ${vector.expect}`);
      const outcome = await checkConsistency({ size: vector.oldSize, root: b(vector.oldRoot) }, { size: vector.newSize, root: b(vector.newRoot) }, vector.proof.map(b));
      expect(want[vector.expect]).toContain(outcome);
      if (vector.expect === 'valid') {
        expect(outcome).toBe(vector.oldSize === vector.newSize ? 'same' : 'extends');
        const tree = await fullTree(trees.allLeaves300.slice(0, vector.newSize).map(b));
        expect((await consistencyProof(tree, vector.oldSize)).map(e)).toEqual(vector.proof);
      }
      seen.mark(i);
    });
  }
  seen.expectAll();
});

// ---- Properties against the naive reference ----

describe('against the naive RFC 9162 reference', () => {
  test('roots, inclusion paths and their verification at every size and index up to 300', async () => {
    const leaves = await leavesFor(300);
    const reference = naive(leaves);
    for (let n = 1; n <= 300; n++) {
      const tree = await fullTree(leaves.slice(0, n));
      expect(e(tree.root)).toBe(e(await reference.mth(0, n)));
      for (let m = 0; m < n; m++) {
        const path = await inclusionPath(tree, m);
        expect(path.map(e)).toEqual((await reference.path(m, 0, n)).map(e));
        const proof = { leaf: leaves[m]!, index: m, size: n, path, root: tree.root };
        expect(await verifyInclusion(proof)).toBe(true);
        if (path.length > 0) {
          expect(await verifyInclusion({ ...proof, path: [flip(path[0]!), ...path.slice(1)] })).toBe(false);
          expect(await verifyInclusion({ ...proof, path: path.slice(0, -1) })).toBe(false);
        }
        expect(await verifyInclusion({ ...proof, path: [...path, tree.root] })).toBe(false);
        expect(await verifyInclusion({ ...proof, leaf: flip(leaves[m]!) })).toBe(false);
      }
    }
  }, 60_000);

  test('consistency proofs and their verification for every pair of sizes up to 160', async () => {
    const leaves = await leavesFor(160);
    const reference = naive(leaves);
    for (let n = 1; n <= 160; n++) {
      const tree = await fullTree(leaves.slice(0, n));
      for (let m = 0; m <= n; m++) {
        const proof = await consistencyProof(tree, m);
        if (m > 0 && m < n) expect(proof.map(e)).toEqual((await reference.proof(m, n)).map(e));
        const older = { size: m, root: await reference.mth(0, m) };
        const newer = { size: n, root: tree.root };
        expect(await checkConsistency(older, newer, proof)).toBe(m === n ? 'same' : 'extends');
        if (proof.length > 0) {
          expect(await checkConsistency(older, newer, proof.slice(1))).toBe('invalid');
          expect(await checkConsistency(older, newer, [...proof, proof[0]!])).toBe('invalid');
          expect(await checkConsistency(older, { ...newer, root: flip(newer.root) }, proof)).toBe('invalid');
          expect(['invalid', 'conflict']).toContain(await checkConsistency({ ...older, root: flip(older.root) }, newer, proof));
        }
      }
    }
  }, 60_000);

  test('a fork at a size that is not a power of two is a conflict, not invalid', async () => {
    const leaves = await leavesFor(100);
    const forked = [...leaves.slice(0, 40), ...(await leavesFor(60, 1))];
    for (const m of [3, 7, 33, 39, 50, 99]) {
      if (isPowerOfTwo(m)) continue;
      const tree = await fullTree(m <= 40 ? [...leaves.slice(0, m - 1), ...(await leavesFor(101 - m, 2))] : forked);
      const older = { size: m, root: (await fullTree(leaves.slice(0, m))).root };
      expect(await checkConsistency(older, { size: tree.size, root: tree.root }, await consistencyProof(tree, m))).toBe('conflict');
    }
  });

  test('random sizes beyond 300, up to the 65,536-edition limit', async () => {
    const sizes = [301, 511, 512, 513, 1_000, 2_049, 4_097, 65_536];
    const leaves = await leavesFor(65_536);
    let seed = 7;
    const random = (n: number) => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31), seed % n);
    for (const n of sizes) {
      const part = leaves.slice(0, n);
      const tree = await fullTree(part);
      const reference = naive(part);
      expect(e(tree.root)).toBe(e(await reference.mth(0, n)));
      for (let trial = 0; trial < 6; trial++) {
        const m = random(n);
        const path = await inclusionPath(tree, m);
        expect(path.length).toBeLessThanOrEqual(16);
        expect(path.map(e)).toEqual((await reference.path(m, 0, n)).map(e));
        expect(await verifyInclusion({ leaf: part[m]!, index: m, size: n, path, root: tree.root })).toBe(true);
        const old = 1 + random(n - 1);
        const proof = await consistencyProof(tree, old);
        expect(proof.length).toBeLessThanOrEqual(32);
        expect(proof.map(e)).toEqual((await reference.proof(old, n)).map(e));
        expect(await checkConsistency({ size: old, root: await reference.mth(0, old) }, { size: n, root: tree.root }, proof)).toBe('extends');
      }
    }
  }, 120_000);
});

describe('peaks', () => {
  test('the newest edition’s inclusion path determines the root of the first n-1 leaves, for every n up to 600', async () => {
    const leaves = await leavesFor(600);
    const reference = naive(leaves);
    for (let n = 2; n <= 600; n++) {
      const tree = await fullTree(leaves.slice(0, n));
      const known = new Subtrees(n, tree.root);
      const ranges = inclusionRanges(n, n - 1);
      const path = await inclusionPath(tree, n - 1);
      ranges.forEach((range, i) => known.learn(range, path[i]!));
      expect(e((await known.prefixRoot(n - 1))!)).toBe(e(await reference.mth(0, n - 1)));
    }
  }, 60_000);

  test('a prefix the known subtrees do not determine is null, not a guess', async () => {
    const leaves = await leavesFor(100);
    const tree = await fullTree(leaves);
    const known = new Subtrees(100, tree.root);
    known.learn({ start: 96, size: 4 }, await tree.subtree({ start: 96, size: 4 }));
    expect(await known.prefixRoot(40)).toBeNull();
    expect(e((await known.prefixRoot(100))!)).toBe(e(tree.root));
    expect(e((await known.prefixRoot(0))!)).toBe(e(await sha256(new Uint8Array())));
  });

  test('sizes outside 0..65,536 are refused before any hashing', async () => {
    expect(() => peaks(65_537)).toThrow(RangeError);
    expect(() => inclusionRanges(10, 10)).toThrow(RangeError);
    expect(await checkConsistency({ size: 1, root: new Uint8Array(32) }, { size: 65_537, root: new Uint8Array(32) }, [])).toBe('invalid');
    expect(await checkConsistency({ size: 1, root: new Uint8Array(32) }, { size: 3, root: new Uint8Array(32) }, Array(33).fill(new Uint8Array(32)))).toBe('invalid');
  });
});
