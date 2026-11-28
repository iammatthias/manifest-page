// SYNTHETIC keys and synthetic PRF outputs: see ./support.ts and ./session.ts. A second browser of the same author finds the editions the
// identity passkey's value carries (DESIGN.md sections 23, 27.3): stored only after they check
// against the head the value names, listed by title and date when only their records fit, and
// shareable once an identity key signs the head. Browser B holds the publisher only and reads the
// value once. The passkey syncs, so B signs with the same key.
import { describe, expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { deriveValueKey, ENVELOPE_BYTES, packValue, recordHash2, sealValue, valueMacInput, type EditionRecord2, type PointerContent, type Value } from '@manifest/protocol/v2';
import { IDBFactory } from 'fake-indexeddb';
import { backup, over, restoreNew } from '../custody-world';
import { appendLeaf } from '../../src/v2/state';
import { softwarePrfOutput } from './session';
import { accepting, commitWith, identityBlob, identityValue, openV2, over2, publishNext2, readable, secondBrowser, v2World, type Browser2 } from './support';
import { merge } from './trust-support';

async function twoBrowsers() {
  const w = await v2World();
  const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
  // Heads reach B without their proofs (27.1); B accepts each as shown before it signs (29.3 item 4).
  const b = accepting(await secondBrowser(w));
  const publishA = async (text: string) => (await publishNext2(w, key, publicationId, text)).published;
  return { w, b, publicationId, key, publishA };
}

const logOf = async (b: Browser2) => (await b.data2('publication.list', { projectId: b.projectId, cursor: null, limit: 50 })).items.find((item) => item.log !== null)!.log!;

/** The stream the protocol's own packer makes of the full value in `capacity` stream bytes. */
async function packStream(value: Value, capacity: number) {
  const content = new Map(await Promise.all(value.content.map(async (c) => [await recordHash2(c), c] as const)));
  return packValue({ ...value, content }, capacity);
}

/** `stream` sealed under the synthetic key of the passkey `credentialId`, as a writer that holds that key seals it at the tap. */
async function sealed(credentialId: string, stream: Uint8Array) {
  const key = await deriveValueKey(await softwarePrfOutput(credentialId));
  const previous = new Uint8Array(32);
  return sealValue(key.keyCheck, previous, await key.tag(valueMacInput(key.keyCheck, previous, stream)), stream);
}

/**
 * What a passkey of `capacity` bytes would hold: the protocol's own packer over the full value, as an honest writer with a
 * smaller passkey packs it, sealed under that passkey's key. The 81-byte envelope comes off the passkey's bytes, so the
 * stream gets `capacity - ENVELOPE_BYTES` (DESIGN 32.19 part 1).
 */
async function repack(value: Value, capacity: number, credentialId: string) {
  const stream = await packStream(value, capacity - ENVELOPE_BYTES);
  return { ...stream, bytes: await sealed(credentialId, stream.bytes) };
}

/** The largest capacity that carries every record but not every text. */
async function titlesOnly(value: Value, count: number, credentialId: string) {
  for (let capacity = 4_000; capacity > 600; capacity -= 20) {
    const packed = await repack(value, capacity, credentialId);
    if (packed.editions.records === count && packed.editions.whole < count) return packed;
  }
  throw new Error('no capacity carries the records without the texts');
}

/** B signs in: the host's one read of the identity passkey, whose value it merges (DESIGN 32.16, MP2-227). */
async function signIn(b: Browser2, value: string) {
  const merged = await merge(b, value);
  if (!merged.ok) throw new Error(`the read failed: ${JSON.stringify(merged.error)}`);
  return merged.data;
}
const credentialOf = (w: { authenticator: { credentialId: Uint8Array } }) => encodeBase64Url(w.authenticator.credentialId);

describe('editions carried by the publication value', () => {
  test('B signs in and holds the three editions A published; after one signature each opens as a link that verifies, and B publishes the fourth', async () => {
    const { w, b, publicationId, key, publishA } = await twoBrowsers();
    const editions = [await publishA('One'), await publishA('Two'), await publishA('Three')];
    const value = await identityValue(w);
    expect(value.publications[0]!.publication.editions?.records).toHaveLength(3);
    expect(await signIn(b, identityBlob(w)!)).toMatchObject({ outcome: 'merged', changed: 1 });
    // The ceremony that wrote the value could not carry its own proof; the value carries the head before it as its base (29.3 item 3).
    // rule 1, DESIGN 32.4: the head arrives vouched, so it is signed state: nothing is listed as unsigned and nothing waits
    // (it used to arrive unsigned, `needsSignature: true`). A vouched head is not a head proof, so `signed` stays false.
    expect(await logOf(b)).toMatchObject({ size: 3, heldFrom: 0, signed: false, needsSignature: false, standing: 'vouched', unsigned: null, provenSize: 2 });
    // One and Two are inside the proven base and are shared under it with no prompt; Three needs a head proof for its link (29.3 item 5, 32.4).
    expect((await readable((await b.data2('link.export', { projectId: b.projectId, publicationId, editionId: editions[0]!.editionId, outputFormat: 'url' })).url!)).size).toBe(2);
    expect(await b.error2('link.export', { projectId: b.projectId, publicationId, editionId: editions[2]!.editionId, outputFormat: 'url' })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'head-unsigned' });
    const { ceremony } = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId });
    expect(ceremony).not.toBeNull();
    // rule 1, DESIGN 32.4: MP2-192's share prompt signs the vouched head with nothing shown (it used to show Three).
    expect(b.shown).toEqual([]);
    await commitWith(b, key, ceremony!);
    for (const [i, e] of editions.entries()) {
      const link = await b.data2('link.export', { projectId: b.projectId, publicationId, editionId: e.editionId, outputFormat: 'url' });
      const read = await readable(link.url!);
      // The same edition A shared: its number and its text.
      expect([read.entry.sequence, read.entry.document.html]).toEqual([i + 1, (await readable(e.url!)).entry.document.html]);
    }
    const four = await publishNext2(b, key, publicationId, 'Four');
    expect((await readable(four.published.url!)).entry.edition.previous).toBe(editions[2]!.editionId);
  });

  test('where only titles fit, B lists the editions by their records, makes no link of them, and keeps the newest whole', async () => {
    const { w, b, publicationId, key, publishA } = await twoBrowsers();
    const editions = [];
    for (const text of ['One', 'Two', 'Three', 'Four', 'Five']) editions.push(await publishA(text));
    const packed = await titlesOnly(await identityValue(w), 5, credentialOf(w));
    const whole = packed.editions.whole;
    await signIn(b, encodeBase64Url(packed.bytes));
    expect(await logOf(b)).toMatchObject({ size: 5, heldFrom: 5 - whole });
    const rows = await b.store.project(b.projectId as never).readRows(publicationId, 1, 5);
    expect(rows.kind === 'ok' && rows.value.map((r) => r.editionHash)).toEqual(editions.map((e) => e.editionId));
    await commitWith(b, key, (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId })).ceremony!);
    expect(await b.error2('link.export', { projectId: b.projectId, publicationId, editionId: editions[0]!.editionId, outputFormat: 'url' })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'edition-not-held' });
    if (whole > 0) expect((await b.data2('link.export', { projectId: b.projectId, publicationId, editionId: editions[4]!.editionId, outputFormat: 'url' })).sequence).toBe(5);
  });

  test('B passes on what it took: after its signature its own value carries every record it read, and a backup of B restores them', async () => {
    const { w, b, publicationId, key, publishA } = await twoBrowsers();
    for (const text of ['One', 'Two', 'Three', 'Four', 'Five']) await publishA(text);
    const packed = await titlesOnly(await identityValue(w), 5, credentialOf(w));
    await signIn(b, encodeBase64Url(packed.bytes));
    const { ceremony } = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId });
    await commitWith(b, key, ceremony!);
    // What B's write put on the passkey, opened under its key.
    const passed = await identityValue(w);
    expect(passed.publications[0]!.publication.editions?.records).toHaveLength(5);
    const wholeAgain = (await packStream(passed, 1 << 20)).editions.whole;
    expect(wholeAgain).toBe(packed.editions.whole);
    // A backup of B restores in a fresh browser, which then holds the same editions.
    const file = await backup(over(b.store, w.deps), b.projectId);
    const c = over2(await openV2(new IDBFactory(), w.deps.now), w.deps);
    const cProject = (await restoreNew(over(c.store, w.deps), file.bytes)).applied.projectId!;
    expect(await logOf({ ...c, projectId: cProject })).toMatchObject({ size: 5 });
  });

  /** A value of A's whose first carried title is changed, re-packed by the protocol's own packer as a forger with Studio's code would: the right edge no longer matches. */
  async function changedTitle() {
    const { w, b, publishA } = await twoBrowsers();
    await publishA('One');
    await publishA('Two');
    const value = await identityValue(w);
    const p = value.publications[0]!.publication;
    const records = p.editions!.records.map((r, i) => (i === 0 ? { ...r, title: 'Not what was published' } : r));
    const content = new Map(await Promise.all(value.content.map(async (c) => [await recordHash2(c), c] as const)));
    const forged = await packValue({ ...value, publications: [{ ...value.publications[0]!, base: null, publication: { ...p, editions: { ...p.editions!, records } } }], content }, 16_384);
    return { w, b, forged };
  }

  test('rule 2: a changed title written by a party with no key is refused whole, and nothing is stored', async () => {
    // rule 2: this forger can write the passkey and holds no key, so the tag fails before the body is read (32.19 part 1).
    const { w, b, forged } = await changedTitle();
    expect(await signIn(b, keyless(identityBlob(w)!, forged.bytes))).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, passkey: 'ahead' });
    expect((await b.data2('publication.list', { projectId: b.projectId, cursor: null, limit: 50 })).items).toEqual([]);
  });

  test('a changed title is refused and nothing is stored (rule 3, path: a writer that holds the passkey\'s key, 32.19 part 6)', async () => {
    const { w, b, forged } = await changedTitle();
    // MP2-202: bytes this build cannot read are refused, and the copy is ahead so nothing writes over them.
    expect(await signIn(b, encodeBase64Url(await sealed(credentialOf(w), forged.bytes)))).toMatchObject({ outcome: 'refused', reason: 'unreadable', passkey: 'ahead' });
    expect((await b.data2('publication.list', { projectId: b.projectId, cursor: null, limit: 50 })).items).toEqual([]);
  });

  /** A value of A's whose only edition names a document with a script: every hash checks, the policy does not. */
  async function scripted() {
    const { w, b, publicationId, publishA } = await twoBrowsers();
    await publishA('One');
    const value = await identityValue(w);
    const p = value.publications[0]!.publication;
    const document: PointerContent = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: '<p>Hi</p><script>alert(1)</script>' };
    const record = { ...(p.editions!.records[0]! as EditionRecord2), documentHash: await recordHash2(document) };
    const hash = await recordHash2(record);
    const next = await appendLeaf(0, [], hash);
    const changed = { ...p, last: hash, peaks: next.edge, editions: { ...p.editions!, records: [record] } };
    const packed = await packValue({ ...value, publications: [{ ...value.publications[0]!, publication: changed }], content: new Map([[record.documentHash, document]]) }, 16_384);
    expect(packed.editions.whole).toBe(1);
    return { w, b, publicationId, packed, record, hash };
  }

  test('rule 2: a carried document that fails the content policy, written by a party with no key, is refused whole', async () => {
    // rule 2: no key, so the tag fails and nothing of the value is read or stored.
    const { w, b, packed, record } = await scripted();
    expect(await signIn(b, keyless(identityBlob(w)!, packed.bytes))).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, passkey: 'ahead' });
    expect((await b.data2('publication.list', { projectId: b.projectId, cursor: null, limit: 50 })).items).toEqual([]);
    expect(await b.store.getRecord(record.documentHash)).toEqual({ kind: 'ok', value: null });
  });

  test('a carried document that fails the content policy is stored as a title, never as an edition to share (rule 3, path: a writer that holds the passkey\'s key, 32.19 part 6)', async () => {
    const { w, b, publicationId, packed, record, hash } = await scripted();
    expect(await signIn(b, encodeBase64Url(await sealed(credentialOf(w), packed.bytes)))).toMatchObject({ outcome: 'merged' });
    expect(await logOf(b)).toMatchObject({ size: 1, heldFrom: 1 });
    expect(await b.store.getRecord(record.documentHash)).toEqual({ kind: 'ok', value: null });
    expect(await b.error2('link.export', { projectId: b.projectId, publicationId, editionId: hash, outputFormat: 'url' })).toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

/** `stream` behind the 81 envelope bytes of the honest value `honest`: what a party that can write the passkey and holds no key makes. The tag fails. */
const keyless = (honest: string, stream: Uint8Array) => Buffer.concat([Buffer.from(honest, 'base64url').subarray(0, ENVELOPE_BYTES), stream]).toString('base64url');
