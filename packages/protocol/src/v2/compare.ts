/**
 * Comparing heads of one publication (MP2-060, MP2-061, MP2-087, as revised by MP2-124): from
 * verified links only, with no store and nothing fetched. A head is signed by a key active in the
 * last epoch of the key history (MP2-190), so fork evidence carries the proof and the key history
 * that prove each head. A newer link proves it extends an older head when the subtree hashes it
 * carries, pooled over every link of the same head, determine the root of the older head's leaves.
 */
import { encodeBase64Url } from '../base64url';
import type { AuthorityCertificate, Digest, PublisherRecord } from '../records';
import type { Link, VerifiedLink } from './link';
import { consistencyRanges, Subtrees } from './tree';
import { recordHash2, type Head, type WebAuthnProof2 } from './types';

/** Everything needed to re-verify one publication head on its own: its proof and the key history. */
export type HeadEvidence = {
  authorization: WebAuthnProof2;
  authorityChain: readonly AuthorityCertificate[];
  publisher: PublisherRecord;
  head: Head;
};

/** Which MP2-060 rule found the fork. */
export type ForkRule = 'publisher' | 'revision' | 'size' | 'publication' | 'prefix';

export type ForkEvidence = {
  rule: ForkRule;
  held: HeadEvidence;
  candidate: HeadEvidence;
  /**
   * For `prefix`: an RFC 9162 consistency proof from the held size to the candidate size, built
   * from the candidate's verified subtrees. Null for the other rules, or when the carried subtrees
   * do not give every proof node.
   */
  consistency: Digest[] | null;
};

/**
 * MP2-060's outcome for a held head A and a candidate B of one publication:
 * `same`, `extends` (B extends A), `older` (B's revision is lower: B does not replace A),
 * `unverified` (CONTINUITY_UNVERIFIED: B's link cannot show its first A.size leaves), or
 * `conflict` (BRANCH_CONFLICT, with evidence). `unrelated` means another publication.
 */
export type HeadRelation =
  | { relation: 'same' }
  | { relation: 'extends' }
  | { relation: 'older' }
  | { relation: 'unverified' }
  | { relation: 'unrelated' }
  | { relation: 'conflict'; evidence: ForkEvidence };

/** The parts of a verified link that a comparison reads. */
export type ComparableHead = Pick<VerifiedLink, 'head' | 'headHash' | 'publication' | 'publisher' | 'subtrees'> & {
  link: Pick<Link, 'authorityChain' | 'authorization'>;
};

export const evidenceOf = (x: ComparableHead): HeadEvidence => ({
  authorization: x.link.authorization,
  authorityChain: x.link.authorityChain,
  publisher: x.publisher,
  head: x.head,
});

/**
 * MP2-060 rules in order for held A and candidate B, as revised by MP2-124. `pool` defaults to B's own verified subtrees; pass a pool
 * merged over every link of B's head (poolSubtrees) to use them all.
 */
export async function relateHeads(held: ComparableHead, candidate: ComparableHead, pool: Subtrees = candidate.subtrees): Promise<HeadRelation> {
  const [a, b] = [held.head, candidate.head];
  if (a.publicationId !== b.publicationId) return { relation: 'unrelated' };
  const conflict = (rule: ForkRule, consistency: Digest[] | null = null): HeadRelation => ({
    relation: 'conflict',
    evidence: { rule, held: evidenceOf(held), candidate: evidenceOf(candidate), consistency },
  });
  if (a.publisherId !== b.publisherId) return conflict('publisher');
  if (b.revision < a.revision) return { relation: 'older' };
  if (b.revision === a.revision) return held.headHash === candidate.headHash ? { relation: 'same' } : conflict('revision');
  if (b.size < a.size) return conflict('size');
  const [pa, pb] = [held.publication, candidate.publication];
  if (pb.revision < pa.revision) return conflict('publication');
  if (pb.revision === pa.revision && (await recordHash2(pa)) !== (await recordHash2(pb))) return conflict('publication');
  if (pool.size !== b.size || encodeBase64Url(pool.root) !== b.root) throw new RangeError('the pool belongs to another head');
  const prefix = await pool.prefixRoot(a.size);
  if (prefix === null) return { relation: 'unverified' };
  if (encodeBase64Url(prefix) === a.root) return { relation: 'extends' };
  const proof = a.size === 0 || a.size === b.size ? [] : await Promise.all(consistencyRanges(a.size, b.size).map((range) => pool.subtree(range)));
  return conflict('prefix', proof.every((h) => h !== null) ? proof.map((h) => encodeBase64Url(h!)) : null);
}

/** One Subtrees holding every hash verified under one head, from all the links that carry it. */
export function poolSubtrees(links: readonly ComparableHead[]): Subtrees {
  const first = links[0];
  if (!first) throw new RangeError('pool at least one link');
  const pool = new Subtrees(first.subtrees.size, first.subtrees.root);
  for (const link of links) {
    if (link.headHash !== first.headHash) throw new RangeError('pooled links must carry one head');
    for (const [range, hash] of link.subtrees.entries()) pool.learn(range, hash);
  }
  return pool;
}

/** After `extends`, the older head's verified subtrees are the newer tree's too (MP2-087). */
export function absorb(pool: Subtrees, older: Subtrees) {
  for (const [range, hash] of older.entries()) pool.learn(range, hash);
}
