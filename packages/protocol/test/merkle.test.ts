import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { buildMerkleTree, decodeBase64Url, encodeBase64Url, inclusionProof, merkleRoot, sha256, verifyInclusion } from '../src';

const vectors = await Bun.file(join(import.meta.dir, '../../../spec/conformance/vectors.json')).json();
type TreeVector = { leafCount: number; leaves: string[]; root: string; proofs: Array<{ index: number; siblings: string[] }> };
const trees = vectors.merkle as TreeVector[];

describe('Merkle vectors', () => {
  test.each(trees.map((tree) => [tree.leafCount, tree] as const))('the %d-leaf root and every proof reproduce', async (_, tree) => {
    const leaves = tree.leaves.map(decodeBase64Url);
    const built = await buildMerkleTree(leaves);
    expect(encodeBase64Url(built.root)).toBe(tree.root);
    for (const { index, siblings } of tree.proofs) {
      expect(inclusionProof(built, index).map(encodeBase64Url)).toEqual(siblings);
      const accepted = await verifyInclusion({
        leaf: leaves[index]!,
        index,
        leafCount: tree.leafCount,
        siblings: siblings.map(decodeBase64Url),
        root: built.root,
      });
      expect(accepted).toBe(true);
    }
  });

  const mutations: Array<[string, (p: { index: number; leafCount: number; siblings: Uint8Array[] }) => void]> = [
    ['a flipped sibling bit', (p) => (p.siblings[0]![0]! ^= 1)],
    ['a missing sibling', (p) => void p.siblings.pop()],
    ['an extra sibling', (p) => void p.siblings.push(new Uint8Array(32))],
    ['siblings rotated by one', (p) => void p.siblings.push(p.siblings.shift()!)],
    ['another index', (p) => (p.index = (p.index + 1) % p.leafCount)],
    ['an index past the tree', (p) => (p.index = p.leafCount)],
    ['a tree size that changes the path shape', (p) => (p.leafCount = 16)],
  ];

  test.each(mutations)('every 17-leaf proof fails with %s', async (_, mutate) => {
    const tree = trees.find((t) => t.leafCount === 17)!;
    const root = decodeBase64Url(tree.root);
    // Index 16 has a one-sibling path, which rotation leaves unchanged.
    for (const proof of tree.proofs.filter((p) => p.siblings.length > 1)) {
      const mutated = { index: proof.index, leafCount: 17, siblings: proof.siblings.map(decodeBase64Url) };
      mutate(mutated);
      const leaf = decodeBase64Url(tree.leaves[proof.index]!);
      expect(await verifyInclusion({ leaf, ...mutated, root })).toBe(false);
    }
  });

  test('a single-leaf tree accepts only the empty path', async () => {
    const leaf = await sha256(new Uint8Array([1]));
    const root = await merkleRoot([leaf]);
    expect(await verifyInclusion({ leaf, index: 0, leafCount: 1, siblings: [], root })).toBe(true);
    expect(await verifyInclusion({ leaf, index: 0, leafCount: 1, siblings: [leaf], root })).toBe(false);
  });

  test('a 65,536-leaf tree yields 16-sibling proofs that verify at both edges', async () => {
    const leaves = await Promise.all(Array.from({ length: 65_536 }, (_, i) => sha256(new TextEncoder().encode(`leaf-${i}`))));
    const tree = await buildMerkleTree(leaves);
    for (const index of [0, 32_768, 65_535]) {
      const siblings = inclusionProof(tree, index);
      expect(siblings).toHaveLength(16);
      expect(await verifyInclusion({ leaf: leaves[index]!, index, leafCount: 65_536, siblings, root: tree.root })).toBe(true);
    }
    expect(await verifyInclusion({ leaf: leaves[0]!, index: 0, leafCount: 65_537, siblings: [], root: tree.root })).toBe(false);
  });
});
