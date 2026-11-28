// SOFTWARE-KEY FIXTURES throughout (see press.ts).
import { describe, expect, test } from 'bun:test';
import { decodeBase64Url as b } from '../../src/base64url';
import { relateHeads, type ComparableHead } from '../../src/v2/compare';
import { verifyAuthorityChain } from '../../src/authority';
import type { HeadEvidence } from '../../src/v2/compare';
import { linkOf, verifyHeadProof, type Link as Link, type VerifiedLink as VerifiedLink } from '../../src/v2/link';
import { checkConsistency } from '../../src/v2/tree';
import { epochZeroHash, recordHash2 } from '../../src/v2/types';

/** Fork evidence re-verifies on its own: the key history and the head's proof by a key active in its last epoch. */
async function checkEvidence(side: HeadEvidence) {
  const authority = await verifyAuthorityChain(side.publisher, side.authorityChain, PROFILE, '/authorityChain', '/publisher', { epochZeroApproval: 'optional' });
  expect((await verifyHeadProof(side.head, side.authorization, await epochZeroHash(side.authorityChain), authority, PROFILE)).keyId).toBe(side.authorization.keyId);
}
import { inspectJson, makePress, PROFILE } from './press';
import { loadVectors, tracker } from './vectors';

type Merge = { why: string; held: { size: number; root: string; link: string }; expect: 'same' | 'extends' | 'unverified' | 'conflict'; listedAfterMerge: number; newer: Link };
const links = loadVectors<{ vectors: Array<{ link: Link }> }>('link.json').vectors;
const merges = loadVectors<{ vectors: Merge[] }>('merges.json').vectors;

async function verified(link: Link): Promise<VerifiedLink> {
  const result = await inspectJson(link);
  if (result.status !== 'verified') throw new Error(`expected a verified link, got ${result.status} ${result.status === 'rejected' ? result.error.code : ''}`);
  return result.verified;
}

describe('merges.json (MP2-060, MP2-087)', () => {
  const seen = tracker('merges.json', merges);
  for (const [i, merge] of merges.entries()) {
    test(`${merge.expect}: ${merge.why}`, async () => {
      expect(merge.held.link).toBe('link.json vectors[0]');
      const held = await verified(links[0]!.link);
      expect([held.size, held.head.root]).toEqual([merge.held.size, merge.held.root]);
      const newer = await verified(merge.newer);
      const relation = await relateHeads(held, newer);
      expect(relation.relation).toBe(merge.expect);
      if (relation.relation === 'conflict') {
        // The evidence re-verifies on its own and its consistency proof shows the fork.
        const { held: a, candidate: c, consistency, rule } = relation.evidence;
        expect(rule).toBe('prefix');
        for (const side of [a, c]) await checkEvidence(side);
        const outcome = await checkConsistency({ size: a.head.size, root: b(a.head.root) }, { size: c.head.size, root: b(c.head.root) }, consistency!.map(b));
        expect(outcome).toBe('conflict');
      }
      seen.mark(i);
    });
  }
  seen.expectAll();
});

describe('relating heads', () => {
  const press = makePress();

  test('the newest edition’s link proves the head one edition before it', async () => {
    const p = await press;
    const published = await p.editions(9);
    const h8 = await verified(await (await p.state(published.slice(0, 8), 8)).link(3));
    const h9 = await verified(await (await p.state(published, 9)).link(9));
    expect((await relateHeads(h8, h9)).relation).toBe('extends');
    expect((await relateHeads(h9, h8)).relation).toBe('older');
  });

  test('rules 3 to 6: older, same, and each conflict', async () => {
    const p = await press;
    const published = await p.editions(10);
    const s9 = await p.state(published.slice(0, 9), 9);
    const a = await verified(await s9.link(9));
    expect((await relateHeads(a, await verified(await s9.link(9)))).relation).toBe('same');
    // Same revision, another head: two browsers signing without syncing.
    const twin = await verified(await (await p.state(published.slice(0, 8), 9)).link(8));
    expect(await rule(a, twin)).toBe('revision');
    // A higher revision that drops an edition.
    expect(await rule(a, await verified(await (await p.state(published.slice(0, 8), 10)).link(8)))).toBe('size');
    // A higher revision under a lower publication revision.
    const renamed = { ...p.publication, revision: 2, previous: await recordHash2(p.publication), title: 'Renamed' };
    const b2 = await verified(await withPublication(p, published.slice(0, 9), renamed, 11));
    expect((await relateHeads(a, b2)).relation).toBe('extends');
    expect(await rule(b2, await verified(await (await p.state(published, 12)).link(10)))).toBe('publication');
  });

  test('rule 1, and another publication, from constructed heads', async () => {
    const p = await press;
    const a = await verified(await (await p.state(await p.editions(1), 1)).link(1));
    const otherPublisher = { ...a, head: { ...a.head, publisherId: a.head.root } } as ComparableHead;
    expect(await rule(a, otherPublisher)).toBe('publisher');
    const otherPublication = { ...a, head: { ...a.head, publicationId: a.head.root } } as ComparableHead;
    expect((await relateHeads(a, otherPublication)).relation).toBe('unrelated');
  });
});

async function rule(held: ComparableHead, candidate: ComparableHead) {
  const relation = await relateHeads(held, candidate);
  return relation.relation === 'conflict' ? relation.evidence.rule : relation.relation;
}

async function withPublication(p: Awaited<ReturnType<typeof makePress>>, published: Awaited<ReturnType<typeof p.editions>>, publication: typeof p.publication, revision: number) {
  const state = await p.state(published, revision, publication);
  return linkOf(state.signed, state.log, published.at(-1)!);
}
