// SYNTHETIC keys and synthetic PRF outputs: see ./support.ts and ./session.ts. One identity passkey signs every head and its one value holds
// every publication (DESIGN.md 27). The blob map in support.ts stands in for the passkey's storage
// and for the provider's sync: a browser "reads" when its host reads the passkey (DESIGN 32.16, MP2-227) and merges the
// blob as it is at that moment. Format 8 (32.19, 32.4): a head another browser signed arrives vouched, as signed state.
// Covers the orders of 27.7, the proofs of 27.4, the prompt counts of 27.5, the cap, MP2-193 rule
// 6, and deleting an entry, a publication and a draft.
import { describe, expect, test } from 'bun:test';
import type { StudioStore } from '@manifest/adapters-browser';
import { compareDigests, encodeBase64Url } from '@manifest/protocol';
import { encodeValueBody, ENVELOPE_BYTES, epochZeroHash, headCommitment, headHash, recordHash2, valueHead, type Value } from '@manifest/protocol/v2';
import type { Ceremony } from '../../src';
import { accepting, closeCommitmentOf, commitmentOf, commitWith, deleteEntry, identityBlob, opened, OFFER, preparedValue, publishNext2, publishPrepared, readable, ready2, secondBrowser, v2World, type Browser2, type World2, identityValue } from './support';
import { bareMerge, provided, sealedBy } from './trust-support';

type Browser = (World2 | Browser2) & { store: StudioStore };

const list = async (b: Browser) => (await b.data2('publication.list', { projectId: b.projectId, cursor: null, limit: 50 })).items;
const itemOf = async (b: Browser, publicationId: string) => (await list(b)).find((i) => i.publicationId === publicationId);
const copyOf = async (b: Browser) => (await b.data2('identity.read', { projectId: b.projectId })).passkey;

/** The titles of the entries a browser lists for a publication, oldest first: held ones and those a value listed by title and date. Deleted and expired ones are not listed. */
async function titles(b: Browser, publicationId: string): Promise<string[]> {
  const project = b.store.project(b.projectId as never);
  const state = await project.loadLog(publicationId);
  if (state.kind !== 'ok' || !state.value) return [];
  const rows = await project.readRows(publicationId, 1, state.value.continuation.head.size);
  if (rows.kind !== 'ok') throw new Error('rows unreadable');
  const out: string[] = [];
  for (const row of rows.value) {
    if (row.content !== undefined) continue;
    const record = await b.store.getRecord(row.editionHash);
    if (record.kind === 'ok' && record.value) out.push((record.value.record as unknown as { title: string }).title);
  }
  return out;
}

/** Every publication's titles, by publication title. */
async function shelf(b: Browser) {
  const out: Record<string, string[]> = {};
  for (const item of await list(b)) out[item.title] = await titles(b, item.publicationId);
  return out;
}

/** The host's read of the identity passkey: one get() whose value (`blob`, as the passkey holds it now unless given) is merged (MP2-227). */
let passkeyOf: () => string | null = () => null;
let credential = '';
async function read(b: Browser & { session: Browser2['session'] }, blob = passkeyOf()) {
  const merged = await b.session.read(credential, blob);
  if (!merged.ok) throw new Error(`the read failed: ${JSON.stringify(merged.error)}`);
  return merged.data;
}

/** A world whose identity passkey the reads below read. */
async function author(options: Parameters<typeof v2World>[0] = {}) {
  const w = await v2World(options);
  passkeyOf = () => identityBlob(w);
  credential = encodeBase64Url(w.authenticator.credentialId);
  return w;
}

/** Writes and publishes an entry titled `title` with `body`, with a new draft. */
async function publishBody(b: Browser, key: World2['authenticator'], publicationId: string, title: string, body: string) {
  const revision = (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision;
  const { draft } = await b.data2('draft.create', { projectId: b.projectId, publicationId, expectedRevision: revision, title, markdown: `# ${title}\n\n${body}` });
  const prepared = await ready2(b, draft.id);
  return { prepared, published: await publishPrepared(b, key, prepared) };
}

/** Save: one get() that writes, and nothing to sign unless a rename waits. */
async function save(b: Browser, key: World2['authenticator']) {
  const { ceremony } = await b.data2('value.prepareSave', { projectId: b.projectId });
  if (!ceremony) throw new Error('no write offered');
  return commitWith(b, key, ceremony);
}

/** Deletes a published publication: one ceremony that signs its close and writes the value (MP2-196). */
async function close(b: Browser, key: World2['authenticator'], publicationId: string, written: boolean | null = true) {
  const { ceremony } = await b.data2('publication.prepareClose', { projectId: b.projectId, publicationId });
  if (!ceremony) throw new Error('nothing to close');
  return { ceremony, committed: await commitWith(b, key, ceremony, written) };
}

const closedIn = async (blob: string | null) => (await opened(blob, credential)).closed.map((c) => c.publicationId);
const rename = async (b: Browser, publicationId: string, title: string) => {
  const item = (await itemOf(b, publicationId))!;
  await b.data2('publication.update', { projectId: b.projectId, publicationId, expectedRevision: item.publication!.settingsRevision, title, description: '', branding: item.publication!.branding });
};
const sign = async (b: Browser, key: World2['authenticator'], publicationId: string) => {
  const { ceremony } = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId });
  if (!ceremony) throw new Error('nothing to sign');
  return commitWith(b, key, ceremony);
};

/** A publication with one published entry. */
async function started(b: Browser, key: World2['authenticator'], title: string, entry: string) {
  const revision = (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision;
  const { publication } = await b.data2('publication.create', { projectId: b.projectId, expectedRevision: revision, publisherId: (await b.data2('publisher.read', { projectId: b.projectId })).publisher!.publisherId, title, description: '', branding: null });
  const { published } = await publishNext2(b, key, publication.publicationId, entry);
  return { publicationId: publication.publicationId, published };
}

describe('two browsers and one value (27.7)', () => {
  test('one browser publishes three entries without reading while the other publishes one: no entry is lost, and both converge in rounds of read and Save (29.3 item 2)', async () => {
    const a0 = await author();
    const key = a0.authenticator;
    const zine = await started(a0, key, 'Zine', 'Z1');
    // Both browsers accept the entries they are shown as unsigned, as Studio does for entries (29.3 item 4).
    const a = accepting(a0);
    const b = accepting(await secondBrowser(a0));
    await read(b);
    await publishNext2(a, key, zine.publicationId, 'A2');
    for (const t of ['B2', 'B3', 'B4']) await publishNext2(b, key, zine.publicationId, t);
    // Each round, each browser reads the passkey, signs a head it holds without its proof, and saves what it holds more.
    let rounds = 0;
    const settled = async () => {
      const [ta, tb] = [await titles(a, zine.publicationId), await titles(b, zine.publicationId)];
      const copies = [await copyOf(a), await copyOf(b)];
      // Signed state in both: a head proven here or vouched (rule 1, DESIGN 32.4: a vouched head is signed state and never
      // sets `signed`, which means a head proof is held; this used to read `signed`).
      const signed = [(await itemOf(a, zine.publicationId))!.log!.standing, (await itemOf(b, zine.publicationId))!.log!.standing].map((s) => s !== 'unsigned');
      return ta.join() === tb.join() && copies.every((c) => c === 'current') && signed.every(Boolean);
    };
    while (!(await settled()) && rounds < 6) {
      rounds++;
      for (const x of [a, b]) {
        await read(x);
        if ((await itemOf(x, zine.publicationId))!.log!.needsSignature) await sign(x, key, zine.publicationId);
        else if ((await copyOf(x)) === 'stale') await save(x, key);
      }
    }
    expect(await settled()).toBe(true);
    expect(rounds).toBeLessThanOrEqual(3);
    const held = await titles(a, zine.publicationId);
    expect([...held].sort()).toEqual(['A2', 'B2', 'B3', 'B4', 'Z1']);
    expect(await titles(b, zine.publicationId)).toEqual(held);
    console.log(`27.7, three entries without reading: settled in ${rounds} rounds, order ${held.join(', ')}`);
  });

  test('writing to different publications without reading each other loses no entry, and a third browser that read in between converges', async () => {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'A1');
    const notes = await started(a, key, 'Notes', 'A2');

    // 1. B signs in: one read lists both publications and their entries.
    const b = accepting(await secondBrowser(a));
    expect(await read(b)).toMatchObject({ outcome: 'merged', added: 2, passkey: 'current' });
    expect(await shelf(b)).toEqual({ Zine: ['A1'], Notes: ['A2'] });

    // 2. A publishes A3 to Zine. 3. B, without reading, publishes B1 to Notes: its write replaces A's, so the passkey lacks A3.
    await publishNext2(a, key, zine.publicationId, 'A3');
    await publishNext2(b, key, notes.publicationId, 'B1');
    const c = accepting(await secondBrowser(a));
    expect(await read(c)).toMatchObject({ outcome: 'merged', passkey: 'current' });
    expect(await shelf(c)).toEqual({ Zine: ['A1'], Notes: ['A2', 'B1'] });

    // 4. A reads: it lists every entry and holds a newer Zine head than the passkey, so the copy is stale ("Save").
    expect(await read(a)).toMatchObject({ outcome: 'merged', forks: [], passkey: 'stale' });
    expect(await shelf(a)).toEqual({ Zine: ['A1', 'A3'], Notes: ['A2', 'B1'] });
    // A publishes A4: one prompt, which writes everything.
    await publishNext2(a, key, zine.publicationId, 'A4');
    expect(await copyOf(a)).toBe('current');

    // 5. B and C read: all five entries, in the same publications, and no fork.
    for (const other of [b, c]) {
      const merged = await read(other);
      expect(merged).toMatchObject({ forks: [], passkey: 'current' });
      expect(await shelf(other)).toEqual({ Zine: ['A1', 'A3', 'A4'], Notes: ['A2', 'B1'] });
    }
  });

  /**
   * A and B each publish one entry over A1 without reading each other. Both heads are at revision 2, so the fork rule keeps
   * the lower head hash; the scene is built until A's head is the lower one (`aKeeps`) or the higher one, so each case runs
   * every time.
   */
  async function oneFork(aKeeps: boolean) {
    for (let tries = 0; tries < 16; tries++) {
      const a = await author();
      const key = a.authenticator;
      const zine = await started(a, key, 'Zine', 'A1');
      const b = accepting(await secondBrowser(a));
      await read(b);
      await publishNext2(a, key, zine.publicationId, 'A2');
      const aValue = identityBlob(a);
      await publishNext2(b, key, zine.publicationId, 'B1');
      const bValue = identityBlob(a);
      const [aHead, bHead] = [(await itemOf(a, zine.publicationId))!.log!.headHash, (await itemOf(b, zine.publicationId))!.log!.headHash];
      if (compareDigests(aHead, bHead) < 0 === aKeeps) return { a, b, key, zine, aValue, bValue };
    }
    throw new Error('no scene with that order of head hashes');
  }

  for (const aKeeps of [true, false]) {
    test(`writing to one publication without reading each other: the fork rule keeps one order, and both entries survive in both browsers (${aKeeps ? "A's" : "B's"} head is the lower hash)`, async () => {
      const { a, b, key, zine, aValue, bValue } = await oneFork(aKeeps);
      // A reads B's value: a fork. B's head arrives without its proof (its own publish could not carry it) and vouched, so it
      // is forked as a proven head is: one revision each, the lower head hash is kept (27.16, 32.4), and the loser republishes
      // its entry on top. rule 1: this used to keep A's own head, since a head with no proof never won (29.3).
      // Then each browser in turn saves and the other reads, until both hold one order.
      const merged = await read(a, bValue);
      expect(merged.forks).toEqual([expect.objectContaining({ kept: aKeeps ? 'this-browser' : 'other-browser', republished: aKeeps ? [] : [expect.objectContaining({ from: 2, to: 3 })] })]);
      expect(merged.passkey).toBe('stale');
      let rounds = 0;
      const turns: Array<[typeof a | typeof b, typeof a | typeof b]> = [[a, b], [b, a], [a, b]];
      for (const [writer, reader] of turns) {
        rounds++;
        await save(writer, key);
        const r = await read(reader);
        if (r.forks.length === 0 && r.passkey === 'current') break;
      }
      const expected = await titles(a, zine.publicationId);
      expect([['A1', 'A2', 'B1'], ['A1', 'B1', 'A2']]).toContainEqual(expected);
      expect(await titles(b, zine.publicationId)).toEqual(expected);
      expect(rounds).toBeLessThanOrEqual(3);
      // The older value A wrote before the fork changes nothing: A keeps its head (as the fork rule says, or as older), republishes nothing and loses nothing.
      const stale = await read(a, aValue);
      // OPEN: when A lost the first fork its head is rebuilt and unsigned, so its own put-back value (`rolled-back`, vouched) is ordered against the proven head held, none here, and wins (A2 is then listed twice): does MP2-215 ("proven or vouched", 32.4) or MP2-228's rolled-back row ("Nothing in it is newer than what is held") decide?
      expect(stale.forks.every((f) => f.kept === 'this-browser' && f.republished.length === 0)).toBe(true);
      expect(await titles(a, zine.publicationId)).toEqual(expected);
    });
  }

  test('after losing a fork, the value this browser wrote before it, put back on the passkey, changes nothing (MP2-228 rolled-back)', async () => {
    // The case of the fork test above with a proven base held: B's head is at the higher revision, so A loses the first fork and rebuilds its
    // entry on top of B's head, unsigned (32.4 item 5); A then holds B1's head as its proven base. A's own earlier value is
    // then put back on the passkey. Its head (A2) and that base are both at revision 2, so the order between them is by head
    // hash: the scene is built until A2's hash is the lower one, the case in which the put-back head wins.
    const scene = async () => {
      const a = await author();
      const key = a.authenticator;
      const zine = await started(a, key, 'Zine', 'A1');
      const b = accepting(await secondBrowser(a));
      await read(b);
      await publishNext2(a, key, zine.publicationId, 'A2');
      const aValue = identityBlob(a);
      const a2 = (await itemOf(a, zine.publicationId))!.log!.headHash;
      await publishNext2(b, key, zine.publicationId, 'B1');
      const b1 = (await itemOf(b, zine.publicationId))!.log!.headHash;
      await publishNext2(b, key, zine.publicationId, 'B2');
      return { a, zine, aValue, lower: compareDigests(a2, b1) < 0 };
    };
    let built = await scene();
    for (let tries = 0; !built.lower && tries < 16; tries++) built = await scene();
    const { a, zine, aValue } = built;
    expect(built.lower).toBe(true);
    expect((await read(a)).forks).toEqual([expect.objectContaining({ kept: 'other-browser', republished: [expect.objectContaining({ from: 2, to: 4 })] })]);
    const held = await titles(a, zine.publicationId);
    expect(held).toEqual(['A1', 'B1', 'B2', 'A2']);
    const stale = await read(a, aValue);
    expect(stale.lineage).toBe('rolled-back');
    // OPEN: merge.ts orders the put-back vouched head against the proven base held (B1's head, MP2-215 as 32.4 reads it: "proven or vouched"), not A's rebuilt head, so the lower hash wins and A republishes again (A2 listed twice). MP2-228's rolled-back row ("Nothing in it is newer than what is held") and merge.ts's comment ("a stale value from before the fork always loses to it") say it changes nothing. Which rule holds for a value this browser saw replaced?
    expect(stale.forks.every((f) => f.kept === 'this-browser' && f.republished.length === 0)).toBe(true);
    expect(await titles(a, zine.publicationId)).toEqual(held);
  });

  test('a fork between unequal revisions keeps the higher one whatever the hashes, and a value from before the fork changes nothing after it', async () => {
    // Each value written by a publish lacks its own head's proof and vouches for it, so it is forked as a proven head is
    // (32.4): the higher revision wins at the first read. rule 1: this used to wait for a Save, since a head with no proof
    // never won a fork (29.3).
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const b = accepting(await secondBrowser(a));
    await read(b);
    await publishNext2(a, key, zine.publicationId, 'A2');
    await publishNext2(a, key, zine.publicationId, 'A3');
    const aValue = identityBlob(a);
    await publishNext2(b, key, zine.publicationId, 'B1');
    const bValue = identityBlob(a);

    expect(await read(a, bValue)).toMatchObject({ forks: [{ kept: 'this-browser', republished: [] }], passkey: 'stale' });
    // rule 1, DESIGN 32.4: B loses to A's vouched head here, at the first read (it used to keep its own until A saved).
    expect(await read(b, aValue)).toMatchObject({ forks: [{ kept: 'other-browser', republished: [{ from: 2, to: 4 }] }], passkey: 'stale' });
    await save(a, key);
    // The proof of the head B already took arrives: no fork is left, and B still holds more than the passkey (B1).
    expect(await read(b)).toMatchObject({ forks: [], passkey: 'stale' });
    await save(b, key);
    expect(await read(a)).toMatchObject({ forks: [], passkey: 'current' });
    for (const x of [a, b]) expect(await titles(x, zine.publicationId)).toEqual(['Z1', 'A2', 'A3', 'B1']);
    // Either browser reading either value from before the fork: no republish, nothing lost, no reorder.
    for (const x of [a, b]) {
      for (const value of [aValue, bValue]) {
        const merged = await read(x, value);
        expect(merged.forks.every((f) => f.kept === 'this-browser' && f.republished.length === 0)).toBe(true);
        expect(await titles(x, zine.publicationId)).toEqual(['Z1', 'A2', 'A3', 'B1']);
      }
    }
  });

  test('a head no signature here covers never wins a fork, whatever its revision (29.3; rule 3, path: a writer that holds the passkey\'s key, 32.19 part 6)', async () => {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const b = accepting(await secondBrowser(a));
    await read(b);
    // B publishes two entries over Z1 (revision 3); A, without reading, publishes one (revision 2).
    await publishNext2(b, key, zine.publicationId, 'B1');
    await publishNext2(b, key, zine.publicationId, 'B2');
    const honest = await identityValue(a);
    await publishNext2(a, key, zine.publicationId, 'A2', false);
    // A reads B's value written with no vouch: its head is unsigned input at the higher revision, and A keeps its own.
    const unvouched = await sealedBy(credential, { ...honest, publications: honest.publications.map((p) => ({ ...p, vouchers: null })) });
    const merged = await read(a, unvouched);
    expect(merged.forks).toEqual([expect.objectContaining({ kept: 'this-browser', republished: [] })]);
    expect(await titles(a, zine.publicationId)).toEqual(['Z1', 'A2']);
  });

  /**
   * A writes Zine then Notes, so the value lacks Notes' proof (27.4). B and C each sign in from it and,
   * without reading each other, sign Notes on demand: the same tree at revision + 1, two heads.
   * `before` runs in each of B and C before its sign (a rename, or nothing).
   */
  async function twoSignsOverOneTree(before: (b: Browser, label: string, publicationId: string) => Promise<void>) {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const notes = await started(a, key, 'Notes', 'N1');
    const b = accepting(await secondBrowser(a));
    const c = accepting(await secondBrowser(a));
    await read(b);
    await read(c);
    const signs = async (x: Browser, label: string) => {
      await before(x, label, notes.publicationId);
      const { ceremony } = await x.data2('publication.prepareSign', { projectId: x.projectId, publicationId: notes.publicationId });
      await commitWith(x, key, ceremony!);
      return identityBlob(a);
    };
    const bValue = await signs(b, 'B');
    const cValue = await signs(c, 'C');
    const heads = await Promise.all([b, c].map(async (x) => (await itemOf(x, notes.publicationId))!.log!));
    expect(heads.map((h) => h.revision)).toEqual([2, 2]);
    expect(heads[0]!.headHash).not.toBe(heads[1]!.headHash);

    // C reads B's value, then B reads C's.
    for (const [x, value] of [[c, bValue], [b, cValue]] as const) {
      const merged = await read(x, value);
      expect(merged).toMatchObject({ forks: [], needs: [] });
      expect(merged.passkey).not.toBe('ahead');
    }
    // Then the browsers take turns at the passkey as it is: read, and Save when stale. After the first
    // round every read is current, so no write makes another browser stale again.
    const browsers = [b, c, a];
    for (const x of browsers) {
      const merged = await read(x);
      expect(merged).toMatchObject({ forks: [], needs: [] });
      expect(merged.passkey).not.toBe('ahead');
      if (merged.passkey === 'stale') await save(x, key);
    }
    for (let round = 0; round < 2; round++) {
      for (const x of browsers) {
        expect(await read(x)).toMatchObject({ forks: [], needs: [], passkey: 'current' });
        await save(x, key);
        expect(await copyOf(x)).toBe('current');
      }
    }
    const settled = await Promise.all(browsers.map(async (x) => (await itemOf(x, notes.publicationId))!));
    expect(new Set(settled.map((s) => s.log!.headHash)).size).toBe(1);
    expect(heads.map((h) => h.headHash)).toContain(settled[0]!.log!.headHash);
    for (const x of browsers) {
      expect(await shelf(x)).toMatchObject({ Zine: ['Z1'] });
      expect(await titles(x, notes.publicationId)).toEqual(['N1']);
      for (const p of [zine, notes]) {
        const link = await x.data2('link.export', { projectId: x.projectId, publicationId: p.publicationId, editionId: p.published.editionId, outputFormat: 'url' });
        expect((await readable(link.url!)).entry.hash).toBe(p.published.editionId);
      }
    }
    const kept = heads[0]!.headHash === settled[0]!.log!.headHash ? 'B' : 'C';
    return { settled, kept, lower: compareDigests(heads[0]!.headHash, heads[1]!.headHash) < 0 ? 'B' : 'C' };
  }

  test('two browsers sign the same tree at one revision without reading each other: all three settle on one head and stay current', async () => {
    const { settled, kept, lower } = await twoSignsOverOneTree(async () => {});
    expect(kept).toBe(lower);
    expect(settled.map((s) => s.title)).toEqual(['Notes', 'Notes', 'Notes']);
  });

  test('a rename beats a signature that changed nothing at the same revision, whatever the hashes (27.16)', async () => {
    const { settled, kept } = await twoSignsOverOneTree(async (x, label, publicationId) => {
      if (label === 'C') await rename(x, publicationId, 'Notes C');
    });
    expect(kept).toBe('C');
    expect(settled.map((s) => s.title)).toEqual(Array(3).fill('Notes C'));
    expect(settled.map((s) => s.log!.settingsWait)).toEqual([false, false, false]);
  });

  test('two renames at one revision: the loser keeps its name unsigned, is told, and signing it again settles every browser on it (27.16)', async () => {
    const a = await author();
    const key = a.authenticator;
    const notes = await started(a, key, 'Notes', 'N1');
    const [b, c] = [accepting(await secondBrowser(a)), accepting(await secondBrowser(a))];
    await read(b);
    await read(c);
    await rename(b, notes.publicationId, 'Notes B');
    await sign(b, key, notes.publicationId);
    const bValue = identityBlob(a);
    await rename(c, notes.publicationId, 'Notes C');
    await sign(c, key, notes.publicationId);
    const cValue = identityBlob(a);
    const heads = await Promise.all([b, c].map(async (x) => (await itemOf(x, notes.publicationId))!.log!.headHash));
    const [winner, loser, winnerValue, loserValue] = compareDigests(heads[0]!, heads[1]!) < 0 ? [b, c, bValue, cValue] : [c, b, cValue, bValue];
    const [won, lost] = winner === b ? ['Notes B', 'Notes C'] : ['Notes C', 'Notes B'];

    // The winner reads the loser's value: nothing changes there.
    expect(await read(winner, loserValue)).toMatchObject({ resign: [], changed: 0 });
    expect((await itemOf(winner, notes.publicationId))!.title).toBe(won);
    // The loser reads the winner's: it takes that head, keeps its own name, and is told which publication.
    expect(await read(loser, winnerValue)).toMatchObject({ resign: [notes.publicationId], changed: 1 });
    expect(await itemOf(loser, notes.publicationId)).toMatchObject({ title: lost, log: { settingsWait: true, revision: 2 } });
    // Reading the same value again says nothing new and drops nothing.
    expect(await read(loser, winnerValue)).toMatchObject({ resign: [], outcome: 'nothing-new' });
    expect((await itemOf(loser, notes.publicationId))!.title).toBe(lost);

    // One signature applies the loser's name at the next revision, and the others follow it.
    await sign(loser, key, notes.publicationId);
    expect(await itemOf(loser, notes.publicationId)).toMatchObject({ title: lost, log: { settingsWait: false, signed: true, revision: 3 } });
    for (const x of [winner, a]) {
      expect(await read(x)).toMatchObject({ resign: [], passkey: 'current' });
      expect(await itemOf(x, notes.publicationId)).toMatchObject({ title: lost, log: { settingsWait: false } });
    }
  });

  test('a rename here and a publish elsewhere that never read it: the entry is taken, the name is kept, and one signature applies it again (27.16)', async () => {
    const a = await author();
    const key = a.authenticator;
    const notes = await started(a, key, 'Notes', 'N1');
    const b = accepting(await secondBrowser(a));
    await read(b);
    await rename(a, notes.publicationId, 'Field notes');
    await sign(a, key, notes.publicationId);
    // B never read the rename and publishes: its value names the old record.
    await publishNext2(b, key, notes.publicationId, 'N2');
    expect((await identityValue(a)).publications[0]!.publication.publication.title).toBe('Notes');

    expect(await read(a)).toMatchObject({ resign: [notes.publicationId], forks: [] });
    expect(await titles(a, notes.publicationId)).toEqual(['N1', 'N2']);
    expect(await itemOf(a, notes.publicationId)).toMatchObject({ title: 'Field notes', log: { settingsWait: true } });
    // N2 came without its proof and vouched: signed state, so nothing is shown (rule 1, DESIGN 32.4; it used to be shown as
    // unsigned and accepted). The kept name is A's own, not unsigned (29.3 item 4).
    const signer = accepting(a);
    await sign(signer, key, notes.publicationId);
    expect(signer.shown).toEqual([]);
    expect(await read(b)).toMatchObject({ resign: [], passkey: 'current' });
    expect(await itemOf(b, notes.publicationId)).toMatchObject({ title: 'Field notes', log: { settingsWait: false } });
    expect(await titles(b, notes.publicationId)).toEqual(['N1', 'N2']);
  });

  test('a rename here and a publish elsewhere that never read it: the entry arrives unsigned and is shown, the kept name is not (27.16, 29.3 item 4; rule 3, path: a writer that holds the passkey\'s key, 32.19 part 6)', async () => {
    const a = await author();
    const key = a.authenticator;
    const notes = await started(a, key, 'Notes', 'N1');
    const b = accepting(await secondBrowser(a));
    await read(b);
    await rename(a, notes.publicationId, 'Field notes');
    await sign(a, key, notes.publicationId);
    // B never read the rename and publishes; A reads B's value as a key holder writes it with no vouch on its heads.
    await publishNext2(b, key, notes.publicationId, 'N2');
    const honest = await identityValue(a);
    expect(await read(a, await sealedBy(credential, { ...honest, publications: honest.publications.map((p) => ({ ...p, vouchers: null })) }))).toMatchObject({ resign: [notes.publicationId], forks: [] });
    expect(await titles(a, notes.publicationId)).toEqual(['N1', 'N2']);
    expect(await itemOf(a, notes.publicationId)).toMatchObject({ title: 'Field notes', log: { settingsWait: true } });
    // N2 is after A's proven head with no signature: shown as unsigned and accepted. The kept name is A's own, not unsigned (29.3 item 4).
    const signer = accepting(a);
    await sign(signer, key, notes.publicationId);
    expect(signer.shown).toEqual([{ whole: false, entries: [expect.objectContaining({ sequence: 2, title: 'N2' })], settings: [], look: [], deleted: [] }]);
  });

  test('a rename at a lower head revision still beats two signatures that changed nothing (27.16)', async () => {
    const a = await author();
    const key = a.authenticator;
    const notes = await started(a, key, 'Notes', 'N1');
    const b = accepting(await secondBrowser(a));
    await read(b);
    // B signs the same tree twice with nothing changed (a head without its proof, then a retry): revision 3.
    await sign(b, key, notes.publicationId);
    await rename(b, notes.publicationId, 'Tmp');
    await rename(b, notes.publicationId, 'Notes');
    const bValue = identityBlob(a);
    await rename(a, notes.publicationId, 'Field notes');
    await sign(a, key, notes.publicationId);
    expect((await itemOf(a, notes.publicationId))!.log!.revision).toBe(2);
    // B's head has the higher revision and the older record: A keeps its own, and B takes A's.
    expect(await read(a, bValue)).toMatchObject({ resign: [], changed: 0 });
    expect((await itemOf(a, notes.publicationId))!.title).toBe('Field notes');
    expect(await read(b)).toMatchObject({ resign: [], changed: 1 });
    expect(await itemOf(b, notes.publicationId)).toMatchObject({ title: 'Field notes', log: { settingsWait: false } });
  });

  test('a close against a stale value: the publication stays deleted, and the next write closes it everywhere (MP2-196)', async () => {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'A1');
    const notes = await started(a, key, 'Notes', 'A2');
    const b = accepting(await secondBrowser(a));
    await read(b);

    // A published publication is not deleted without a signature.
    expect(await a.error2('publication.delete', { projectId: a.projectId, publicationId: notes.publicationId })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'close-needs-signature' });
    // A deletes Notes: one ceremony signs the close and writes the value, which still lists Notes; the copy is stale.
    const { ceremony, committed } = await close(a, key, notes.publicationId);
    expect(ceremony).toMatchObject({ kind: 'close', publicationId: notes.publicationId, input: { purpose: 'publication-close', commitmentHash: await closeCommitmentOf(a, notes.publicationId) } });
    expect(committed).toMatchObject({ kind: 'close', publicationId: notes.publicationId, passkey: 'stale', publication: null });
    const wrote = await preparedValue(a, ceremony);
    expect(wrote.publications).toHaveLength(2);
    expect(wrote.closed.map((c) => c.publicationId)).toEqual([]);
    expect((await list(a)).map((i) => i.title)).toEqual(['Zine']);
    // Save writes the signed close.
    await save(a, key);
    expect(await closedIn(identityBlob(a))).toEqual([notes.publicationId]);
    expect(await copyOf(a)).toBe('current');

    // B never read that, publishes to Notes and writes a value that lists it again.
    await publishNext2(b, key, notes.publicationId, 'B1');
    expect(await closedIn(identityBlob(a))).toEqual([]);
    const merged = await read(a);
    expect(merged.passkey).toBe('stale');
    expect((await list(a)).map((i) => i.title)).toEqual(['Zine']);
    expect(await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId: notes.publicationId })).toEqual({ ceremony: null });

    // A's next write closes it again; B reads it and Notes leaves B for good.
    await publishNext2(a, key, zine.publicationId, 'A3');
    expect(await read(b)).toMatchObject({ closed: 1, passkey: 'current' });
    expect((await list(b)).map((i) => i.title)).toEqual(['Zine']);
    expect(await b.error2('link.export', { projectId: b.projectId, publicationId: notes.publicationId, editionId: notes.published.editionId, outputFormat: 'url' })).toMatchObject({ diagnosticCode: 'nothing-published' });
    // B's own next write carries the close it took.
    await publishNext2(b, key, zine.publicationId, 'B2');
    expect(await closedIn(identityBlob(a))).toEqual([notes.publicationId]);
  });

  /** A and B holding Zine and Notes, A's signed close of Notes saved, and three values with a close whose proof fails. */
  async function forgedCloses() {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'A1');
    const notes = await started(a, key, 'Notes', 'A2');
    const b = accepting(await secondBrowser(a));
    await read(b);
    await close(a, key, notes.publicationId);
    await save(a, key);
    const good = await identityValue(a);
    const [signed] = good.closed;
    const stranger = (await v2World()).authenticator;
    const bySomeoneElse = (await stranger.prove({ purpose: 'publication-close', commitmentHash: await closeCommitmentOf(a, notes.publicationId), keyId: signed!.proof.keyId, nonce: signed!.proof.nonce } as never)) as unknown as NonNullable<typeof signed>['proof'];
    const signature = Uint8Array.from(Buffer.from(signed!.proof.signature, 'base64url'));
    signature[signature.length - 1]! ^= 1;
    const forged: Array<[string, Value]> = [
      // Notes' close moved onto Zine, with Zine left out of the list: a real signature over another publication.
      ['another publication', { ...good, publications: [], content: [], closed: [{ publicationId: zine.publicationId, proof: { ...signed!.proof, commitmentHash: await closeCommitmentOf(a, zine.publicationId) } }] }],
      ['another key', { ...good, closed: [{ publicationId: notes.publicationId, proof: { ...bySomeoneElse, keyId: signed!.proof.keyId, credentialId: signed!.proof.credentialId } }] }],
      ['a tampered signature', { ...good, closed: [{ publicationId: notes.publicationId, proof: { ...signed!.proof, signature: encodeBase64Url(signature) } }] }],
    ];
    return { a, b, forged };
  }

  test('rule 2: a value with a close whose proof fails, written by a party with no key, is refused whole and deletes nothing (MP2-196)', async () => {
    // rule 2: each forgery used to be read and its close dropped; a party with no key now fails the tag, so nothing is read.
    const { a, b, forged } = await forgedCloses();
    for (const [why, value] of forged) {
      const merged = await read(b, await provided(identityBlob(a)!, value));
      expect([why, merged.outcome, merged.reason, merged.closed, merged.passkey]).toEqual([why, 'refused', 'unvouched', 0, 'ahead']);
      expect((await list(b)).map((i) => i.title).sort()).toEqual(['Notes', 'Zine']);
    }
    // The real value still closes it.
    expect(await read(b)).toMatchObject({ closed: 1 });
    expect((await list(b)).map((i) => i.title)).toEqual(['Zine']);
  });

  test('a close whose proof fails deletes nothing: another publication’s, another key’s, a tampered one; a value with a bare closed id is not read (MP2-196) (rule 3, path: a writer that holds the passkey\'s key, 32.19 part 6)', async () => {
    const { b, forged } = await forgedCloses();
    for (const [why, value] of forged) {
      const merged = await read(b, await sealedBy(credential, value));
      expect([why, merged.closed, merged.outcome]).toEqual([why, 0, 'nothing-new']);
      // B holds a publication the value lacks, so its copy is stale and its next write puts it back.
      expect([why, merged.passkey]).toEqual([why, 'stale']);
      expect((await list(b)).map((i) => i.title).sort()).toEqual(['Notes', 'Zine']);
    }
    // The real value still closes it.
    expect(await read(b)).toMatchObject({ closed: 1 });
    expect((await list(b)).map((i) => i.title)).toEqual(['Zine']);
  });

  test('a close with no write offered, or one the passkey did not store, still deletes here and stays stale or unsupported (MP2-196)', async () => {
    const a = await author();
    const key = a.authenticator;
    await started(a, key, 'Zine', 'A1');
    const notes = await started(a, key, 'Notes', 'A2');
    const more = await started(a, key, 'More', 'A3');
    expect((await close(a, key, notes.publicationId, false)).committed).toMatchObject({ kind: 'close', passkey: 'stale' });
    // A write the passkey did not store ends the session (MP2-227), so the next write reads first: "Refresh" (other: a read is now needed here).
    await read(a);
    expect((await close(a, key, more.publicationId, null)).committed).toMatchObject({ kind: 'close', passkey: 'unsupported' });
    expect((await list(a)).map((i) => i.title)).toEqual(['Zine']);
  });
});

describe('head proofs carried in the value (27.4, MP2-192)', () => {
  test('with one browser writing, a new browser gets every head signed but the last-published one, which signs on demand with one ceremony', async () => {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const notes = await started(a, key, 'Notes', 'N1');
    const recipes = await started(a, key, 'Recipes', 'R1');
    const value = await identityValue(a);
    expect(value.publications.filter((p) => p.proof === null).map((p) => p.publication.publication.title)).toEqual(['Recipes']);

    const n = accepting(await secondBrowser(a));
    await read(n);
    expect((await n.data2('identity.read', { projectId: n.projectId })).unsigned).toEqual([recipes.publicationId]);
    // The heads with their proofs share at once, with no prompt.
    for (const p of [zine, notes]) {
      expect(await itemOf(n, p.publicationId)).toMatchObject({ log: { signed: true, needsSignature: false } });
      const link = await n.data2('link.export', { projectId: n.projectId, publicationId: p.publicationId, editionId: p.published.editionId, outputFormat: 'url' });
      expect((await readable(link.url!)).entry.hash).toBe(p.published.editionId);
    }
    // The last one is listed with its entry and refuses a link until it is signed.
    expect(await itemOf(n, recipes.publicationId)).toMatchObject({ log: { signed: false, size: 1 } });
    expect(await titles(n, recipes.publicationId)).toEqual(['R1']);
    expect(await n.error2('link.export', { projectId: n.projectId, publicationId: recipes.publicationId, editionId: recipes.published.editionId, outputFormat: 'url' })).toMatchObject({ diagnosticCode: 'head-unsigned' });
    // A missing proof is not a reason for Save.
    expect(await copyOf(n)).toBe('current');
    const { ceremony } = await n.data2('publication.prepareSign', { projectId: n.projectId, publicationId: recipes.publicationId });
    expect(ceremony).toMatchObject({ kind: 'sign', credentialId: encodeBase64Url(key.credentialId), input: { purpose: 'publication-head' } });
    expect(ceremony!.write).not.toBeNull();
    await commitWith(n, key, ceremony!);
    const link = await n.data2('link.export', { projectId: n.projectId, publicationId: recipes.publicationId, editionId: recipes.published.editionId, outputFormat: 'url' });
    expect((await readable(link.url!)).head.revision).toBe(2);
    // That write carries the other two proofs on.
    expect((await identityValue(a)).publications.filter((p) => p.proof === null).map((p) => p.publication.publication.title)).toEqual(['Recipes']);
  });

  test('two writers leave two heads without proofs, and one once the other browser writes again', async () => {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const notes = await started(a, key, 'Notes', 'N1');
    await publishNext2(a, key, zine.publicationId, 'Z2');
    const b = accepting(await secondBrowser(a));
    await read(b);

    // B signs Notes and writes; A reads that, signs Zine and writes. A never held B's Notes proof.
    await publishNext2(b, key, notes.publicationId, 'N2');
    await read(a);
    await publishNext2(a, key, zine.publicationId, 'Z3');
    const c = accepting(await secondBrowser(a));
    await read(c);
    expect((await c.data2('identity.read', { projectId: c.projectId })).unsigned.sort()).toEqual([notes.publicationId, zine.publicationId].sort());

    // B reads A's value and writes once more (a Save): its value carries the Notes proof it holds.
    await read(b);
    await save(b, key);
    // C takes that proof: the head was the same, only its proof is new.
    expect(await read(c)).toMatchObject({ outcome: 'merged', changed: 1, forks: [], passkey: 'current' });
    expect((await c.data2('identity.read', { projectId: c.projectId })).unsigned).toEqual([zine.publicationId]);
  });

  /** A's value with Zine's head proof replaced by one whose signature fails, over the commitment of that head. */
  async function forgedProof() {
    const a = await author();
    const key = a.authenticator;
    await started(a, key, 'Zine', 'Z1');
    await started(a, key, 'Notes', 'N1');
    const value = await identityValue(a);
    const zine = value.publications.find((p) => p.proof !== null)!;
    // The proof of another head, with the commitment of this one: the reader checks the signature.
    const forged = { ...zine.proof!, signature: encodeBase64Url(new Uint8Array(64).fill(1)) };
    expect(forged.commitmentHash).toBe(await headCommitment(await epochZeroHash(value.authorityChain), await valueHead(zine)));
    const edited: Value = { ...value, publications: value.publications.map((p) => (p === zine ? { ...p, proof: forged } : p)) };
    return { a, key, value, zine, edited };
  }

  test('rule 2: a proof that does not verify, written into the value by a party with no key, is refused whole', async () => {
    // rule 2: the forged proof used to be read and dropped; a party with no key now fails the tag, so nothing is taken.
    const { a, edited } = await forgedProof();
    const b = accepting(await secondBrowser(a));
    expect(await read(b, await provided(identityBlob(a)!, edited))).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0 });
    expect(await list(b)).toEqual([]);
    expect(await copyOf(b)).toBe('ahead');
  });

  test('a proof that does not verify for its head is dropped: the publication is taken without it, and signs on its first share (rule 3, path: a writer that holds the passkey\'s key, 32.19 part 6)', async () => {
    const { a, key, edited, zine } = await forgedProof();
    const b = accepting(await secondBrowser(a));
    const merged = await read(b, await sealedBy(credential, edited));
    expect(merged).toMatchObject({ passkey: 'current', needs: [], added: 2 });
    const id = zine.publication.publication.publicationId;
    expect((await b.data2('identity.read', { projectId: b.projectId })).unsigned.sort()).toEqual(edited.publications.map((p) => p.publication.publication.publicationId).sort());
    const { ceremony } = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: id });
    await commitWith(b, key, ceremony!);
    expect(await itemOf(b, id)).toMatchObject({ log: { signed: true } });
  });

  /** `value` with only the fixed part of each publication: no carried entries, no base, no content. */
  const fixedOnly = (value: Value): Value => ({ ...value, publications: value.publications.map(({ publication: { editions: _, ...p }, ...rest }) => ({ ...rest, base: null, publication: p })), content: [] });

  test('rule 2: a value cut to its fixed part by a party with no key is refused whole, and the copy is ahead, so the write is blocked and the signature is not', async () => {
    // rule 2: the hand-cut value used to be read (`needs`); a party with no key now fails the tag, and the copy is ahead the same way.
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const b = accepting(await secondBrowser(a));
    await read(b);
    await publishNext2(a, key, zine.publicationId, 'Z2');
    await publishNext2(a, key, zine.publicationId, 'Z3');
    expect(await read(b, await provided(identityBlob(a)!, fixedOnly(await identityValue(a))))).toMatchObject({ outcome: 'refused', reason: 'unvouched', passkey: 'ahead' });
    const { prepared } = await publishBody(b, key, zine.publicationId, 'B1', 'Text.');
    expect(prepared.ceremony.write).toBeNull();
    expect(await copyOf(b)).toBe('ahead');
    expect(await b.data2('value.prepareSave', { projectId: b.projectId })).toEqual({ ceremony: null });
  });

  test('ahead blocks the write, not the signature: a value with a head this browser cannot relate to (rule 3, path: an honest writer whose passkey holds only the fixed part)', async () => {
    let offer = OFFER;
    const a = await author({ host: { pointerBudget: () => offer } });
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const b = accepting(await secondBrowser(a));
    await read(b);
    // A publishes two more and saves, so Zine's head travels with its proof.
    await publishNext2(a, key, zine.publicationId, 'Z2');
    await publishNext2(a, key, zine.publicationId, 'Z3');
    await save(a, key);
    // A's passkey then offers room for the envelope and the fixed part only, and A saves again: the value it writes carries
    // no entry of Zine, so B cannot relate that head to its own. (The hand-cut value this test used to read is refused, above.)
    offer = ENVELOPE_BYTES + (await encodeValueBody(fixedOnly(await identityValue(a)))).length + 16;
    await save(a, key);
    expect((await identityValue(a)).publications[0]!.publication.editions?.records ?? []).toEqual([]);
    expect(await read(b)).toMatchObject({ passkey: 'ahead', needs: [zine.publicationId] });
    const { prepared } = await publishBody(b, key, zine.publicationId, 'B1', 'Text.');
    expect(prepared.ceremony.write).toBeNull();
    expect(await copyOf(b)).toBe('ahead');
    expect(await b.data2('value.prepareSave', { projectId: b.projectId })).toEqual({ ceremony: null });
  });

  test('a merge that changes nothing leaves prepared ceremonies valid; a host read in between is a new session, and the ceremony is prepared again (32.18 N1)', async () => {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const revision = (await a.data2('publisher.read', { projectId: a.projectId })).projectRevision;
    const { draft } = await a.data2('draft.create', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: revision, title: 'Z2', markdown: '# Z2\n\nText.' });
    const prepared = await ready2(a, draft.id);
    // The merge of what the passkey holds, under the session the ceremony was prepared in (the bridge's bare `value.merge`):
    // nothing new, so the ceremony still commits.
    const merged = await bareMerge(a, passkeyOf());
    expect(merged.ok && merged.data).toMatchObject({ outcome: 'nothing-new', passkey: 'current' });
    expect((await publishPrepared(a, key, prepared)).sequence).toBe(2);
    // other, DESIGN 32.18 N1: a host read draws a new session, so a ceremony prepared before it is session-changed even when
    // the read brings nothing (this test used to read through the host's read here). The prepare made again commits.
    const { draft: next } = await a.data2('draft.create', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: (await a.data2('publisher.read', { projectId: a.projectId })).projectRevision, title: 'Z3', markdown: '# Z3\n\nText.' });
    const stale = await ready2(a, next.id);
    expect(await read(a)).toMatchObject({ outcome: 'nothing-new', passkey: 'current' });
    const refused = await a.call2('edition.publish', { projectId: a.projectId, preparationId: stale.preparationId, ceremonyId: stale.ceremony.ceremonyId, proof: await key.prove(stale.ceremony.input as never) as never, written: true });
    expect(!refused.ok && refused.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'session-changed' });
    expect((await publishPrepared(a, key, await ready2(a, next.id))).sequence).toBe(3);
  });
});

describe('prompts (27.5)', () => {
  test('first visit to the first published entry is one ceremony after the founding, and a second publication through its first entry is one more', async () => {
    const w = await author();
    const ceremonies: Ceremony[] = [];
    for (const title of ['Zine', 'Notes']) {
      const publication = await w.publication(title);
      const draft = await w.draft(publication.publicationId, `# ${title} one\n\nText.`, `${title} one`);
      // Nothing comes before the publish: the preparation already holds the ceremony on the identity key.
      const prepared = await ready2(w, draft.id);
      expect(prepared.ceremony).toMatchObject({ kind: 'publish', publicationId: publication.publicationId, credentialId: encodeBase64Url(w.authenticator.credentialId), input: { purpose: 'publication-head', commitmentHash: await commitmentOf(w, prepared.preview.head) } });
      expect(prepared.ceremony.write).not.toBeNull();
      ceremonies.push(prepared.ceremony);
      const published = await publishPrepared(w, w.authenticator, prepared);
      const link = await readable(published.url!);
      expect([link.entry.hash, link.size, link.link.authorityChain[0]!.approvals]).toEqual([published.editionId, 1, []]);
      expect(await itemOf(w, publication.publicationId)).toMatchObject({ log: { size: 1, signed: true, needsSignature: false } });
    }
    expect(ceremonies).toHaveLength(2);
    expect(await copyOf(w)).toBe('current');
    // The value holds both; the second publish carried the first one's proof.
    const value = await identityValue(w);
    expect(value.publications.map((p) => [p.publication.publication.title, p.proof === null])).toEqual(
      [...value.publications].map((p) => [p.publication.publication.title, p.publication.publication.title === 'Notes']),
    );
    expect(value.publications.flatMap((p) => p.publication.editions!.records.map((r) => ('title' in r ? r.title : r.kind))).sort()).toEqual(['Notes one', 'Zine one']);
  });
});

describe('capacity (27.6, MP2-193)', () => {
  test('at the cap a browser with a full value publishes a larger entry that evicts several old ones: it writes, and nothing reports stale or unsupported', async () => {
    const budget = 3072;
    /** Text that does not compress: so many bytes of it fill the value. */
    const noise = (bytes: number) => encodeBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
    const a = await author({ host: { pointerBudget: budget } });
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Issue 1');
    for (let i = 2; i <= 12; i++) await publishBody(a, key, zine.publicationId, `Entry ${i}`, noise(240));
    /** The entries a value carries whole (their documents too), by title. */
    const whole = async () => {
      const value = await identityValue(a);
      const documents = new Set(await Promise.all(value.content.filter((r) => r.kind === 'document').map((r) => recordHash2(r))));
      return value.publications[0]!.publication.editions!.records.flatMap((r) => ('documentHash' in r && documents.has(r.documentHash) ? [r.title] : []));
    };
    const before = await whole();
    // Full: the oldest entries travel by title and date only.
    expect(before.length).toBeGreaterThan(3);
    expect(before.length).toBeLessThan(12);
    expect(await copyOf(a)).toBe('current');
    // A second browser holding more than the value carries.
    const b = await secondBrowser(a, { pointerBudget: 1 << 16 });
    const c = await secondBrowser(a, { pointerBudget: budget });
    await read(b);
    await read(c);

    const long = 'Long';
    const { prepared } = await publishBody(a, key, zine.publicationId, long, noise(900));
    expect(prepared.ceremony.write).not.toBeNull();
    // The sealed value the passkey took, the 81-byte envelope included, is within the budget (DESIGN 32.19 part 1).
    expect(Buffer.from(identityBlob(a)!, 'base64url').length).toBeLessThanOrEqual(budget);
    const after = await whole();
    // The new entry is carried whole, and several older ones no longer are.
    expect(after.at(-1)).toBe(long);
    expect(after.length).toBeLessThan(before.length - 1);
    expect(await copyOf(a)).toBe('current');
    // Reading back the value just written is current, in the writer, in a browser that holds more than it carries, and in one that holds as much.
    expect((await read(a)).passkey).toBe('current');
    for (const other of [b, c]) {
      expect((await read(other)).passkey).toBe('current');
      expect((await titles(other, zine.publicationId)).at(-1)).toBe(long);
    }
    expect((await titles(b, zine.publicationId)).length).toBe(13);
  });

  test('rule 6: an offer of 0 signs without writing, the copy is unsupported, and a read keeps it so', async () => {
    let offer = OFFER;
    const a = await author({ host: { pointerBudget: () => offer } });
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    offer = 0;
    const { prepared, published } = await publishNext2(a, key, zine.publicationId, 'Z2', null);
    expect(prepared.ceremony.write).toBeNull();
    expect((await readable(published.url!)).size).toBe(2);
    expect(await copyOf(a)).toBe('unsupported');
    expect(await a.data2('value.prepareSave', { projectId: a.projectId })).toEqual({ ceremony: null });
    expect((await read(a)).passkey).toBe('unsupported');
    // Once the host offers a write again, the next one makes the copy current.
    offer = OFFER;
    await save(a, key);
    expect(await copyOf(a)).toBe('current');
  });
});

describe('deleting (27.5)', () => {
  test('an entry: one prompt signs the head that names it and writes the value, and the other browser drops it when that vouched value arrives (MP2-216, 32.4)', async () => {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const z2 = await publishNext2(a, key, zine.publicationId, 'Z2');
    const b = accepting(await secondBrowser(a));
    await read(b);
    // One ceremony, one prompt: it signs the head naming the deletion, and its value carries the entry as a stub with no body.
    expect(await deleteEntry(a, key, zine.publicationId, z2.published.editionId)).toMatchObject({ kind: 'sign', publicationId: zine.publicationId, passkey: 'current' });
    expect(await itemOf(a, zine.publicationId)).toMatchObject({ log: { deleted: [2], settingsWait: false, signed: true } });
    const written = (await identityValue(a)).publications[0]!;
    expect(written.deleted).toEqual([z2.published.editionId]);
    expect(written.publication.editions!.records.map((r) => ('title' in r ? r.title : r.kind))).toEqual(['Z1', 'deleted']);
    // Nothing waits: a Save now would sign nothing.
    expect((await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony).toMatchObject({ kind: 'save' });
    // rule 1, DESIGN 32.4: the head that names it has no proof in the value and is vouched, so the other browser drops Z2
    // when the value arrives (it used to keep Z2 until A's next write carried the proof).
    expect(await read(b)).toMatchObject({ deleted: 1 });
    expect(await titles(b, zine.publicationId)).toEqual(['Z1']);
    // A's next write carries the proof of the head that names the deletion: nothing is left to drop.
    expect(await save(a, key)).toMatchObject({ kind: 'save' });
    expect(await read(b)).toMatchObject({ deleted: 0, passkey: 'current' });
    expect(await titles(b, zine.publicationId)).toEqual(['Z1']);
    expect(await b.error2('link.export', { projectId: b.projectId, publicationId: zine.publicationId, editionId: z2.published.editionId, outputFormat: 'url' })).toMatchObject({ diagnosticCode: 'edition-deleted' });
  });

  test('an entry named deleted only by a head no signature here covers stays, and is dropped once that head has its proof (MP2-216; rule 3, path: a writer that holds the passkey\'s key, 32.19 part 6)', async () => {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const z2 = await publishNext2(a, key, zine.publicationId, 'Z2');
    const b = accepting(await secondBrowser(a));
    await read(b);
    await deleteEntry(a, key, zine.publicationId, z2.published.editionId);
    // The value A's delete wrote, with no vouch on its heads: only a head with no proof and no vouch names the deletion, so B keeps Z2.
    const honest = await identityValue(a);
    expect(await read(b, await sealedBy(credential, { ...honest, publications: honest.publications.map((p) => ({ ...p, vouchers: null })) }))).toMatchObject({ deleted: 0 });
    expect(await titles(b, zine.publicationId)).toEqual(['Z1', 'Z2']);
    // A's next write carries the proof of the head that names the deletion, and the other browser drops the entry.
    expect(await save(a, key)).toMatchObject({ kind: 'save' });
    expect(await read(b)).toMatchObject({ deleted: 1, passkey: 'current' });
    expect(await titles(b, zine.publicationId)).toEqual(['Z1']);
  });

  test('a publication never published closes nothing, and a draft is deleted with no prompt', async () => {
    const a = await author();
    const key = a.authenticator;
    await started(a, key, 'Zine', 'Z1');
    const blank = await a.publication('Blank');
    // Nothing holds it, so there is nothing to sign.
    expect(await a.data2('publication.prepareClose', { projectId: a.projectId, publicationId: blank.publicationId })).toEqual({ ceremony: null });
    await a.data2('publication.delete', { projectId: a.projectId, publicationId: blank.publicationId });
    expect(await copyOf(a)).toBe('current');
    expect((await list(a)).map((i) => i.title)).toEqual(['Zine']);
    const zine = (await list(a))[0]!;
    const draft = await a.draft(zine.publicationId, '# Later\n\nText.', 'Later');
    await a.data2('draft.delete', { projectId: a.projectId, draftId: draft.id, expectedRevision: draft.revision });
    expect((await a.data2('draft.list', { projectId: a.projectId, publicationId: zine.publicationId, cursor: null, limit: 50 })).items.map((d: { id: string }) => d.id)).not.toContain(draft.id);
    expect(await copyOf(a)).toBe('current');
  });

  test('a rename waits for one prompt, which Save signs and writes', async () => {
    const a = await author();
    const key = a.authenticator;
    const zine = await started(a, key, 'Zine', 'Z1');
    const item = (await itemOf(a, zine.publicationId))!;
    await a.data2('publication.update', { projectId: a.projectId, publicationId: zine.publicationId, expectedRevision: item.publication!.settingsRevision, title: 'Zine Two', description: '', branding: item.publication!.branding });
    expect(await itemOf(a, zine.publicationId)).toMatchObject({ log: { signed: true, needsSignature: true } });
    const { ceremony } = await a.data2('value.prepareSave', { projectId: a.projectId });
    expect(ceremony).toMatchObject({ kind: 'sign', publicationId: zine.publicationId });
    await commitWith(a, key, ceremony!);
    expect(await itemOf(a, zine.publicationId)).toMatchObject({ log: { revision: 2, needsSignature: false } });
    expect((await identityValue(a)).publications[0]!.publication.publication.title).toBe('Zine Two');
  });
});
