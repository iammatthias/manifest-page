/** RFC 9162 section 2.1 Merkle tree over raw 32-byte record hashes (PROTOCOL.md section 5.1). */
import { LIMITS } from './limits';
import { sha256 } from './records';

type Bytes = Uint8Array<ArrayBuffer>;

const node = (prefix: number, ...parts: Uint8Array[]) => {
  const input = new Uint8Array(1 + parts.reduce((sum, part) => sum + part.length, 0));
  input[0] = prefix;
  let at = 1;
  for (const part of parts) input.set(part, (at += part.length) - part.length);
  return sha256(input);
};

/** The largest power of two strictly less than n, for n > 1. */
function split(n: number) {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

/** Every subtree hash of the tree, keyed by `start:size`, so proofs reuse one pass. */
export type MerkleTree = { leafCount: number; root: Bytes; nodes: ReadonlyMap<string, Bytes> };

export async function buildMerkleTree(leaves: readonly Uint8Array[]): Promise<MerkleTree> {
  if (leaves.some((leaf) => leaf.length !== 32)) throw new RangeError('Merkle leaves are raw 32-byte record hashes');
  const nodes = new Map<string, Bytes>();
  const subtree = async (start: number, size: number): Promise<Bytes> => {
    const hash =
      size === 1
        ? await node(0x00, leaves[start]!)
        : await Promise.all([subtree(start, split(size)), subtree(start + split(size), size - split(size))]).then(
            ([left, right]) => node(0x01, left, right),
          );
    nodes.set(`${start}:${size}`, hash);
    return hash;
  };
  const root = leaves.length === 0 ? await sha256(new Uint8Array()) : await subtree(0, leaves.length);
  return { leafCount: leaves.length, root, nodes };
}

export const merkleRoot = async (leaves: readonly Uint8Array[]) => (await buildMerkleTree(leaves)).root;

/** Audit path for `index`, ordered from the leaf's sibling up to the root's children. */
export function inclusionProof(tree: MerkleTree, index: number): Bytes[] {
  if (!Number.isInteger(index) || index < 0 || index >= tree.leafCount) throw new RangeError('leaf index outside tree');
  const path: Bytes[] = [];
  let start = 0;
  let size = tree.leafCount;
  const subtree = (from: number, count: number) => tree.nodes.get(`${from}:${count}`)!;
  while (size > 1) {
    const k = split(size);
    if (index < start + k) {
      path.push(subtree(start + k, size - k));
      size = k;
    } else {
      path.push(subtree(start, k));
      [start, size] = [start + k, size - k];
    }
  }
  return path.reverse();
}

/**
 * Recomputes the root from a leaf and its audit path, requiring every sibling to be consumed
 * exactly once. Returns false for any malformed parameter rather than throwing.
 */
export async function verifyInclusion(proof: {
  leaf: Uint8Array;
  index: number;
  leafCount: number;
  siblings: readonly Uint8Array[];
  root: Uint8Array;
}): Promise<boolean> {
  const { leaf, index, leafCount, siblings, root } = proof;
  if (leaf.length !== 32 || root.length !== 32 || !Number.isInteger(leafCount) || leafCount < 1) return false;
  if (leafCount > LIMITS.snapshotLeaves || !Number.isInteger(index) || index < 0 || index >= leafCount) return false;
  if (siblings.length > LIMITS.proofSiblings || siblings.some((sibling) => sibling.length !== 32)) return false;

  // Descend to the leaf to learn which side each sibling sits on, deepest first.
  const leftSibling: boolean[] = [];
  let [start, size] = [0, leafCount];
  while (size > 1) {
    const k = split(size);
    if (index < start + k) {
      leftSibling.push(false);
      size = k;
    } else {
      leftSibling.push(true);
      [start, size] = [start + k, size - k];
    }
  }
  if (leftSibling.length !== siblings.length) return false;
  leftSibling.reverse();

  let hash = await node(0x00, leaf);
  for (const [level, sibling] of siblings.entries()) {
    hash = leftSibling[level] ? await node(0x01, sibling, hash) : await node(0x01, hash, sibling);
  }
  return hash.length === root.length && hash.every((byte, i) => byte === root[i]);
}
