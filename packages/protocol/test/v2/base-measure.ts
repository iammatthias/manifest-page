// What a base adds to a value (DESIGN 29.3 item 3), measured as value-measure.ts measures a proof:
// 1 and 50 publications of title-only entries, packed whole, with no proof against with a base each.
// SOFTWARE-KEY FIXTURES, Bun on this machine. Run: bun packages/protocol/test/v2/base-measure.ts
import { packValue, type ValueState } from '../../src/v2/value';
import { makeAuthor } from './value-fixtures';

const author = await makeAuthor();
const records = await Promise.all(Array.from({ length: 50 }, (_, i) => author.publication(i + 1)));
const size = async (state: ValueState) => (await packValue(state, 1 << 30)).bytes.length;

/** n publications of `count` entries at revision count + 1, unproven; with a base, the signed head of the first `baseSize` entries. */
async function measure(n: number, count: number, baseSize: number) {
  const helds = await Promise.all(records.slice(0, n).map((r) => author.held(r, count, { revision: count + 1 })));
  const unsigned = await author.state(helds, { signed: false });
  const proven = await author.state(helds);
  const bases = new Map(await Promise.all(records.slice(0, n).map(async (r) => [r.publicationId, (await author.held(r, baseSize, { revision: baseSize })).head] as const)));
  const based: ValueState = { ...unsigned, publications: await Promise.all(unsigned.publications.map(async (p) => { const head = bases.get(p.publication.publication.publicationId)!; return { ...p, base: { head, proof: await author.signHead(head) } }; })) };
  const [u, s, b] = [await size(unsigned), await size(proven), await size(based)];
  return { u, s, b, perProof: (s - u) / n, perBase: (b - u) / n };
}

console.log('| Publications | entries, base size | no proof B | proof each B | base each B | per proof | per base |');
console.log('| --- | --- | --- | --- | --- | --- | --- |');
for (const [n, count, baseSize] of [[1, 1, 1], [50, 1, 1], [1, 2, 1], [50, 2, 1]] as const) {
  const m = await measure(n, count, baseSize);
  console.log(`| ${n} | ${count}, ${baseSize} | ${m.u} | ${m.s} | ${m.b} | ${m.perProof.toFixed(0)} | ${m.perBase.toFixed(0)} |`);
}
