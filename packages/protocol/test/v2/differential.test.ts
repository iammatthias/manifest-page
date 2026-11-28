// Where the reference model in factory/protocol-v2 produces a value, this package produces the same
// bytes: tree shapes and hashes, proofs and links.
// SOFTWARE-KEY FIXTURES: the model's deterministic signer, private scalar 1.
import { describe, expect, test } from 'bun:test';
import { encodeBase64Url as e } from '../../src/base64url';
import { canonicalize } from '../../src/json';
import { publicationLog, type PublishedEdition } from '../../src/v2/build';
import { linkOf } from '../../src/v2/link';
import { consistencyProof, fullTree, inclusionPath, inclusionRanges, peaks } from '../../src/v2/tree';
import { modelTree, modelV2 } from './model';

const P = 32;

describe('tree values equal the model’s', () => {
  test('roots, peaks, inclusion paths and consistency proofs over a size sweep', async () => {
    const model = await modelTree();
    const leaves = await Promise.all(Array.from({ length: 300 }, (_, i) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(`d ${i}`)).then((x) => new Uint8Array(x))));
    for (const n of [1, 2, 3, 5, 8, 9, 31, 32, 33, 63, 64, 65, 100, 127, 128, 129, 200, 255, 256, 257, 300]) {
      const part = leaves.slice(0, n);
      const ours = await fullTree(part);
      const theirs = await model.leavesOracle(part);
      expect(e(ours.root)).toBe(e(theirs.root));
      expect(peaks(n)).toEqual(model.peaks(n));
      for (const index of new Set([0, 1, n >> 1, n - 2, n - 1].filter((i) => i >= 0 && i < n))) {
        expect(inclusionRanges(n, index)).toEqual(model.inclusionRanges(n, index));
        const path = await inclusionPath(ours, index);
        const expected = await Promise.all(model.inclusionRanges(n, index).map((r: { start: number; size: number }) => theirs.oracle(r)));
        expect(path.map(e)).toEqual(expected.map(e));
      }
      for (const m of new Set([1, n >> 1, n - 1].filter((m) => m > 0 && m < n))) {
        expect((await consistencyProof(ours, m)).map(e)).toEqual((await model.consistencyProof(m, n, theirs.oracle)).map(e));
      }
    }
  }, 60_000);
});

describe('links built here equal the model’s, byte for byte', () => {
  test('edition links at several sizes', async () => {
    const model = await modelV2();
    const press = await model.makePress();
    const issues: Array<{ edition: PublishedEdition['edition']; hash: string; document: PublishedEdition['document'] }> = [];
    for (let s = 1; s <= 100; s++) issues.push(await model.makeIssue(press, s, issues.at(-1)?.hash ?? null, `<p>Issue ${s}.</p>`));
    const published = issues.map((i): PublishedEdition => ({ edition: i.edition, document: i.document, assets: [], publication: press.publication }));
    for (const n of [1, 9, 32, 33, 40, 72, 100]) {
      const log = await model.logOf(issues, n, P);
      const signed = await model.signHead(press, log, n);
      const ours = await publicationLog(published.slice(0, n).map((p) => p.edition));
      expect(e(ours.tree.root)).toBe(signed.head.root);
      const context = { ...signed, authorityChain: press.authorityChain, publisher: press.publisher, publication: press.publication };
      for (const index of new Set([0, n >> 1, n - 1])) {
        expect(canonicalize(await linkOf(context, ours, published[index]!))).toBe(canonicalize(await model.makeLink(press, log, signed, index)));
      }
    }
  }, 120_000);
});
