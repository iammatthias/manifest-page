// SYNTHETIC keys: see ./support.ts. Continuing a publication in another browser (DESIGN.md
// sections 19, 20, 27): from one of the publisher's own links or files (format 4, which carry the
// head proof and the key history), or from the value the identity passkey holds. Browser B holds the
// same publisher and nothing else; the passkey syncs, so B signs with the same identity key.
// SYNTHETIC PRF: a synthetic PRF output per software credential stands in for a passkey's (./session.ts). A value is
// format 8: taken only when its tag verifies under the key of the passkey the host read (DESIGN 32.19, 32.20). Nothing
// here is device evidence.
import { describe, expect, test } from 'bun:test';
import { compareDigests, encodeBase64Url } from '@manifest/protocol';
import { deriveValueKey, sealValue, valueMacInput } from '@manifest/protocol/v2';
import { softwarePrfOutput } from './session';
import { accepting, commitWith, identityBlob, publishNext2, readable, readPasskey, secondBrowser, v2World, type Browser2, type Side, identityValue } from './support';
import { provided } from './trust-support';

/** A value is at most this many bytes on A's passkey in the value tests: it holds the fixed part alone (no carried entry, no base, no content). */
const FIXED_PART_ONLY = 700;

async function twoBrowsers(host: { pointerBudget?: number } = {}) {
  const w = await v2World({ host });
  const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
  const publication = { publicationId };
  // B accepts what reaches it unproven as shown before it signs (29.3 item 4).
  const b = accepting(await secondBrowser(w));
  // B's host reads the passkey before B writes (MP2-227). Nothing is published yet, so it holds nothing.
  await readPasskey(b, key);
  const bProject = b.projectId;
  const publishA = async (text: string) => (await publishNext2(w, key, publicationId, text)).published;
  const publishB = async (text: string) => (await publishNext2(b, key, publicationId, text)).published;
  const adopt = (url: string) => b.data2('publication.adopt', { projectId: bProject, input: { kind: 'url', url } });
  return { w, a: w, b, bProject, publication, key, publishA, publishB, adopt };
}

const logOf = async (b: Browser2, projectId: string) => (await b.data2('publication.list', { projectId, cursor: null, limit: 50 })).items.find((item) => item.log !== null) ?? null;

describe('publication.adopt', () => {
  test('a newest-edition link: stored, then the next edition publishes from this browser with one prompt', async () => {
    const { b, bProject, publication, key, publishA, publishB, adopt } = await twoBrowsers();
    await publishA('One');
    await publishA('Two');
    const three = await publishA('Three');
    const adopted = await adopt(three.url!);
    expect(adopted.publications).toEqual([
      { publicationId: publication.publicationId, outcome: 'adopted', stored: true, size: 3, held: 1, mayNotBeNewest: true, reason: null },
    ]);
    expect(adopted.merge).toMatchObject({ outcome: 'merged', changed: true, reason: null });
    // The head proof came with the link: B shares it at once, and publishes the next edition with one prompt.
    expect(await logOf(b, bProject)).toMatchObject({ publication: { title: 'Field Notes' }, log: { size: 3, signed: true, origin: 'adopted', heldFrom: 2 } });
    // B's passkey value may lack what the link brought: the copy is stale until B writes.
    expect((await b.data2('identity.read', { projectId: bProject })).passkey).toBe('stale');
    expect((await adopt(three.url!)).publications[0]).toMatchObject({ outcome: 'same', stored: false });

    const four = await publishB('Four');
    const read = await readable(four.url!);
    expect([read.entry.sequence, read.size, read.entry.edition.previous, read.signer.credentialId]).toEqual([4, 4, three.editionId, encodeBase64Url(key.credentialId)]);
    // Edition 3 is held, edition 1 is not.
    expect((await b.data2('link.export', { projectId: bProject, publicationId: publication.publicationId, editionId: three.editionId, outputFormat: 'url' })).sequence).toBe(3);
  });

  test('a file is adopted the same way', async () => {
    const { w, a, b, bProject, publication, publishA } = await twoBrowsers();
    const one = await publishA('One');
    const file = await a.data2('link.export', { projectId: w.projectId, publicationId: publication.publicationId, editionId: one.editionId, outputFormat: 'file' });
    expect((await b.data2('publication.adopt', { projectId: bProject, input: { kind: 'file', bytes: file.bytes } })).publications[0]).toMatchObject({ outcome: 'adopted', size: 1 });
    expect((await logOf(b, bProject))!.log!.origin).toBe('adopted');
  });

  test('a link to an older edition is refused with a reason that asks for the newest', async () => {
    const { w, a, b, bProject, publication, publishA } = await twoBrowsers();
    const one = await publishA('One');
    await publishA('Two');
    const old = await a.data2('link.export', { projectId: w.projectId, publicationId: publication.publicationId, editionId: one.editionId, outputFormat: 'url' });
    expect(await b.error2('publication.adopt', { projectId: bProject, input: { kind: 'url', url: old.url! } })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'not-newest-edition' });
    expect(await logOf(b, bProject)).toBeNull();
  });

  test('extends, then an older link is refused: this browser never goes backward', async () => {
    const { publishA, adopt } = await twoBrowsers();
    const one = await publishA('One');
    const two = await publishA('Two');
    expect((await adopt(one.url!)).publications[0]).toMatchObject({ outcome: 'adopted', size: 1 });
    expect((await adopt(two.url!)).publications[0]).toMatchObject({ outcome: 'extends', stored: true, size: 2, held: 2 });
    expect((await adopt(one.url!)).publications[0]).toMatchObject({ outcome: 'older', stored: false, size: 2, mayNotBeNewest: false, reason: expect.stringContaining('newer') });
  });

  test('two browsers that each published edition 2: each takes the other’s link; at equal revisions the lower head hash is kept in both, and only the other browser republishes its edition as 3', async () => {
    const { w, a, b, bProject, publication, key, publishA, publishB, adopt } = await twoBrowsers();
    const one = await publishA('One');
    await adopt(one.url!);
    const ours = await publishB('Two here');
    const theirs = await publishA('Two there');
    const bWins = compareDigests(ours.headHash, theirs.headHash) < 0;
    const inB = await adopt(theirs.url!);
    const inA = await a.data2('publication.adopt', { projectId: w.projectId, input: { kind: 'url', url: ours.url! } });
    expect([inA.publications[0]!.outcome, inB.publications[0]!.outcome]).toEqual(['conflict', 'conflict']);
    const [winner, loser] = bWins ? [inB, inA] : [inA, inB];
    const [loserBrowser, loserProject, loserOwn, kept] = bWins ? [a, w.projectId, theirs, ours] : [b, bProject, ours, theirs];
    expect(winner.merge.forks).toEqual([expect.objectContaining({ publicationId: publication.publicationId, kept: 'this-browser', forkPoint: 1, republished: [] })]);
    expect(loser.merge.forks).toEqual([expect.objectContaining({ publicationId: publication.publicationId, title: 'Field Notes', kept: 'other-browser', forkPoint: 1, republished: [expect.objectContaining({ from: 2, to: 3 })] })]);
    expect((await logOf(loserBrowser as Browser2, loserProject))!.log).toMatchObject({ signed: false, needsSignature: true });
    // The identity key's next signature covers the merged head, and the republished edition's link opens as edition 3 after the kept one.
    // The republished edition is after the kept proven head, so it is shown as unsigned and accepted first (29.3 item 4).
    const signer = accepting(loserBrowser as Side);
    const { ceremony } = await signer.data2('publication.prepareSign', { projectId: loserProject, publicationId: publication.publicationId });
    // B accepts on its own (twoBrowsers), so when B lost the list is in B's record, not the wrapper's.
    const shown = signer.shown.length > 0 ? signer.shown : (loserBrowser as { shown: typeof signer.shown }).shown.slice(-1);
    expect(shown.map((u) => u.entries.map((e) => e.sequence))).toEqual([[3]]);
    expect(await commitWith(loserBrowser as Side, key, ceremony!)).toMatchObject({ kind: 'sign', publication: { log: { signed: true } } });
    const exported = await loserBrowser.data2('link.export', { projectId: loserProject, publicationId: publication.publicationId, editionId: loser.merge.forks[0]!.republished[0]!.editionId, outputFormat: 'url' });
    const three = await readable(exported.url!);
    const own = await readable(loserOwn.url!);
    expect([three.entry.sequence, three.size, three.entry.edition.previous, three.entry.edition.title]).toEqual([3, 3, kept.editionId, own.entry.edition.title]);
    expect(three.entry.edition.documentHash).toBe(own.entry.edition.documentHash);
    // Links already shared still open.
    expect(own.entry.sequence).toBe(2);
  });

  const titleOf = async (x: Browser2, editionId: string) => ((await x.store.getRecord(editionId)) as unknown as { value: { record: { title: string } } }).value.record.title;

  test.each([
    ['two editions each after edition 1', ['A two', 'A three'], ['B two', 'B three']],
    ['two editions against one after edition 1', ['A two', 'A three'], ['B two']],
  ])('%s: whichever loses republishes every edition it holds past what is proven shared, and none is lost', async (_: string, inA: string[], inB: string[]) => {
    const { w, a, b, bProject, publication, publishA, publishB, adopt } = await twoBrowsers();
    const one = await publishA('One');
    await adopt(one.url!);
    let lastA = one;
    for (const t of inA) lastA = await publishA(t);
    let lastB = one;
    for (const t of inB) lastB = await publishB(t);
    const inBMerge = (await adopt(lastA.url!)).merge;
    const inAMerge = (await a.data2('publication.adopt', { projectId: w.projectId, input: { kind: 'url', url: lastB.url! } })).merge;
    const loserIsA = inAMerge.forks[0]?.kept === 'other-browser';
    expect([inAMerge.forks[0]?.kept, inBMerge.forks[0]?.kept].sort()).toEqual(['other-browser', 'this-browser']);
    const [loser, loserProject, loserOwn, kept, fork] = loserIsA ? [a, w.projectId, inA, inB, inAMerge.forks[0]!] : [b, bProject, inB, inA, inBMerge.forks[0]!];
    // The kept side's editions stay as they are; every one of the loser's own is republished on top, in order, after the kept tip.
    const republished = await Promise.all(fork.republished.map((r) => titleOf(loser, r.editionId)));
    expect(republished.slice(-loserOwn.length)).toEqual(loserOwn);
    expect(fork.republished[0]!.to).toBe(1 + kept.length + 1);
    const size = (await loser.data2('publication.list', { projectId: loserProject, cursor: null, limit: 10 })).items[0]!.log!.size;
    expect(size).toBe(1 + kept.length + fork.republished.length);
    console.log(`${_}: fork point ${fork.forkPoint}, republished ${JSON.stringify(republished)}`);
  });

  test('a newer link that cannot show it extends the held head is unverified and refused', async () => {
    const { publishA, adopt } = await twoBrowsers();
    await publishA('One');
    await publishA('Two');
    const three = await publishA('Three');
    await publishA('Four');
    await publishA('Five');
    const six = await publishA('Six');
    await adopt(three.url!);
    expect((await adopt(six.url!)).publications[0]).toMatchObject({ outcome: 'unverified', stored: false, size: 3, reason: expect.stringContaining('newest') });
  });

  test("another publisher's link is refused", async () => {
    const { b, bProject } = await twoBrowsers();
    const other = await v2World();
    const elsewhere = await other.publication('Elsewhere');
    const { published } = await publishNext2(other, other.authenticator, elsewhere.publicationId, 'Theirs');
    expect(await b.error2('publication.adopt', { projectId: bProject, input: { kind: 'url', url: published.url! } })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'another-publisher' });
  });
});

describe('value.merge with the identity passkey’s value', () => {
  /**
   * The value A's passkey holds, honestly packed at FIXED_PART_ONLY bytes: the fixed part alone, as a passkey of about 1 KB
   * holds for a long history. Checked here, so a packer change cannot turn these tests into ones about carried entries.
   */
  const pointerOnly = async (w: Awaited<ReturnType<typeof v2World>>) => {
    const value = await identityValue(w);
    expect(value.content).toEqual([]);
    for (const p of value.publications) expect([p.publication.editions ?? null, p.base]).toEqual([null, null]);
    return identityBlob(w)!;
  };
  /** The host's read of the passkey B was made with, which returned `bytes` (MP2-227): the key is derived, then the bytes are merged. */
  const merge = async (b: Browser2, bytes: string) => {
    const read = await b.session.read(b.session.credentialId, bytes);
    if (!read.ok) throw new Error(JSON.stringify(read.error));
    return read.data;
  };

  test('a value of the fixed part only restores the publication, its head vouched and without its proof, and the next edition publishes from it', async () => {
    const { w, b, bProject, publication, publishA, publishB, adopt } = await twoBrowsers({ pointerBudget: FIXED_PART_ONLY });
    await publishA('One');
    await publishA('Two');
    const three = await publishA('Three');
    expect(await merge(b, await pointerOnly(w))).toMatchObject({ outcome: 'merged', added: 1, changed: 1, needs: [], forks: [], reason: null, passkey: 'current' });
    // The head A's last ceremony signed arrives vouched (DESIGN 32.4): signed state, nothing shown. It used to arrive unsigned.
    expect(await logOf(b, bProject)).toMatchObject({ log: { size: 3, origin: 'value', heldFrom: 3, signed: false, standing: 'vouched', unsigned: null } });
    // The last ceremony's proof could not be in its own value, and a vouched head is not a head proof (32.4), so no link to edition 3 yet.
    expect(await b.error2('link.export', { projectId: bProject, publicationId: publication.publicationId, editionId: three.editionId, outputFormat: 'url' })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'head-unsigned' });
    const four = await publishB('Four');
    const read = await readable(four.url!);
    expect([read.entry.sequence, read.size, read.entry.edition.previous]).toEqual([4, 4, three.editionId]);
    // A's older link is now older than what B holds.
    expect((await adopt(three.url!)).publications[0]).toMatchObject({ outcome: 'older', stored: false });
  });

  test('rule 2: the fixed part only, cut from an honest value by a party with no key, is refused whole', async () => {
    // What the old test planted: the honest value with its carried entries, base and content removed, re-encoded behind the
    // honest envelope. The party has no key, so the tag fails and nothing is taken (DESIGN 32.19 part 1, `unvouched`).
    const { w, b, bProject, publishA } = await twoBrowsers();
    await publishA('One');
    await publishA('Two');
    const value = await identityValue(w);
    const publications = value.publications.map(({ publication: { editions: _, ...bare }, ...p }) => ({ ...p, base: null, publication: bare }));
    const cut = await provided(identityBlob(w)!, { ...value, publications, content: [] });
    expect(await merge(b, cut)).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0, passkey: 'ahead' });
    expect(await logOf(b, bProject)).toBeNull();
  });

  test('a value of the fixed part only, then the newest link of the same head: the edition records and its signature are stored', async () => {
    const { w, b, bProject, publication, publishA, adopt } = await twoBrowsers({ pointerBudget: FIXED_PART_ONLY });
    await publishA('One');
    const two = await publishA('Two');
    await merge(b, await pointerOnly(w));
    expect((await adopt(two.url!)).publications[0]).toMatchObject({ outcome: 'same', stored: true, held: 1 });
    expect((await b.data2('link.export', { projectId: bProject, publicationId: publication.publicationId, editionId: two.editionId, outputFormat: 'url' })).sequence).toBe(2);
  });

  test('a value one edition ahead extends the held head (4 to 5); two ahead cannot be shown to, and the copy is ahead (5 to 7)', async () => {
    const { w, b, bProject, publication, publishA } = await twoBrowsers({ pointerBudget: FIXED_PART_ONLY });
    for (const text of ['One', 'Two', 'Three', 'Four']) await publishA(text);
    expect(await merge(b, await pointerOnly(w))).toMatchObject({ outcome: 'merged' });
    await publishA('Five');
    expect(await merge(b, await pointerOnly(w))).toMatchObject({ outcome: 'merged', changed: 1 });
    expect((await logOf(b, bProject))!.log).toMatchObject({ size: 5 });
    await publishA('Six');
    await publishA('Seven');
    expect(await merge(b, await pointerOnly(w))).toMatchObject({ outcome: 'nothing-new', needs: [publication.publicationId], passkey: 'ahead' });
    expect((await logOf(b, bProject))!.log).toMatchObject({ size: 5 });
    // The value holds something this browser could not take: no ceremony writes over it.
    expect(await b.data2('identity.read', { projectId: bProject })).toMatchObject({ passkey: 'ahead', unread: 'unrelated' });
  });

  test('a damaged value is refused and the copy is ahead (MP2-202); another publisher’s value is refused and nothing is stored', async () => {
    const { w, b, bProject, publishA } = await twoBrowsers();
    await publishA('One');
    // Damaged on its way, by a party with no key: the tag fails before anything is inflated, so the refusal is `unvouched`
    // (DESIGN 32.19 part 1, step 4); before format 8 the inflate failed and it was `unreadable`.
    const bytes = Buffer.from(identityBlob(w)!, 'base64url');
    bytes[bytes.length - 2]! ^= 0xff;
    expect(await merge(b, bytes.toString('base64url'))).toMatchObject({ outcome: 'refused', reason: 'unvouched', passkey: 'ahead' });
    // A stream that does not inflate, sealed under the passkey's own key (a key holder, 32.19 part 6), is `unreadable`.
    const key = await deriveValueKey(await softwarePrfOutput(b.session.credentialId));
    const junk = crypto.getRandomValues(new Uint8Array(64));
    const previous = new Uint8Array(32);
    const sealed = encodeBase64Url(sealValue(key.keyCheck, previous, await key.tag(valueMacInput(key.keyCheck, previous, junk)), junk));
    expect(await merge(b, sealed)).toMatchObject({ outcome: 'refused', reason: 'unreadable', passkey: 'ahead' });
    const other = await v2World();
    const elsewhere = await other.publication('Elsewhere');
    await publishNext2(other, other.authenticator, elsewhere.publicationId, 'Theirs');
    // Another publisher's value read from this publisher's passkey (moved bytes) fails the tag: `unvouched`.
    expect(await merge(b, identityBlob(other)!)).toMatchObject({ outcome: 'refused', reason: 'unvouched', passkey: 'ahead' });
    // Read from its own passkey (a sign-in with the other publisher's passkey), its tag verifies, and it is another publisher's.
    const theirs = await b.session.read(encodeBase64Url(other.authenticator.credentialId), identityBlob(other));
    expect(theirs.ok && theirs.data).toMatchObject({ outcome: 'refused', reason: 'another-publisher', passkey: 'ahead' });
    // That passkey is not one this browser signs with, so its refusal leaves the copy state of this browser's own passkey as the read before left it (MP2-194).
    expect((await b.data2('identity.read', { projectId: bProject })).unread).toBe('unvouched');
    expect(await logOf(b, bProject)).toBeNull();
  });
});

describe('what version 2 refuses before any prompt', () => {
  test('a draft that links to another edition is blocked at prepare', async () => {
    const w = await v2World();
    const publication = await w.publication();
    const draft = await w.draft(publication.publicationId, `# Links\n\nSee [the first](manifest-edition:${'A'.repeat(43)}).`, 'Links');
    const { draft: current } = await w.data('draft.read', { projectId: w.projectId, draftId: draft.id });
    const prepared = await w.data2('edition.prepare', { projectId: w.projectId, draftId: draft.id, expectedRevision: current.revision, includeSource: false, outputFormat: 'url' });
    expect(prepared).toMatchObject({ state: 'blocked', diagnostics: [expect.objectContaining({ code: 'edition-link-unsupported' })] });
  });
});

