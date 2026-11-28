// SYNTHETIC keys and synthetic PRF outputs: see ./support.ts and ./session.ts. Entry expiry in the store (DESIGN.md MP2-156, 24.8 "The store"
// and "Clock rule"): once a device's own clock reads expiresAt + 24 h it drops the entry's content
// from its stores and from the value it offers the identity passkey, keeps the row so later
// entries still verify, and never costs a prompt. Each device has its own clock; none sees another's.
//
// The identity passkey is simulated as one value (support.ts `blobs`) that every ceremony
// committed with `written: true` writes. Values are also kept by name, so a device can be handed the
// value a slower or faster device wrote. Every device signs with the same synced passkey.
import { describe, expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { isExpiredStub, recordHash2 } from '@manifest/protocol/v2';
import { IDBFactory } from 'fake-indexeddb';
import type { ParamsOf2 } from '../../src';
import { projectOf } from '../../src/author-state';
import { publisherOf, readIdentity } from '../../src/v2/identity';
import { writeFor } from '../../src/v2/value';
import { logOf } from '../../src/v2/state';
import { backup, over, restoreNew, revisionOf } from '../custody-world';
import { PROFILE } from '../software-authenticator';
import { accepting, commitWith, OFFER, perform, identityBlob, opened, openV2, over2, publishPrepared, v2World, type Browser2 } from './support';

const T0 = Date.parse('2026-11-21T10:00:00.000Z');
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const bytesOf = (value: string) => Uint8Array.from(Buffer.from(value, 'base64url'));

/** A device's clock: it ticks a second a reading, and a test sets what it reads. */
function clock(at: number) {
  let t = at;
  return { now: () => iso((t += 1000)), to: (ms: number) => void (t = ms) };
}

type Device = Browser2 & { projectId: string; clock: ReturnType<typeof clock> };

/** The entry that expires two days in: lapsed after T0 + 2 d, prunable on a device whose clock reads T0 + 3 d. */
const EXPIRES = { kind: 'at' as const, at: iso(T0 + 2 * DAY) };

/** `count` entries on A, the `expiring`th of which (1-based) expires on T0 + 2 d. */
async function scene({ count = 4, expiring = 3 }: { count?: number; expiring?: number } = {}) {
  const w = await v2World();
  const { publicationId } = await w.publication('Field Notes');
  const key = w.authenticator;
  const passkey = {
    get value() {
      return bytesOf(identityBlob(w)!);
    },
  };
  const clockA = clock(T0);
  // Studio's first offer (MP2-193 rule 4): at the 900-byte default, the proven base a head without its proof carries (29.3 item 3) leaves room for titles only.
  const deps = { profile: PROFILE, compile: w.deps.compile, readerOrigin: w.deps.readerOrigin, random: w.random, pointerBudget: OFFER };
  const credentialId = encodeBase64Url(key.credentialId);
  const a: Device = { ...over2(w.store, { ...deps, now: clockA.now }, w.projectId, credentialId), clock: clockA };
  // A's host reads the passkey before its first write (DESIGN 32.16, MP2-227): it holds nothing yet.
  await a.session.read(credentialId, null);
  /** Another browser of the author at `at`: the publisher only, until it reads a value. */
  const another = async (at: number): Promise<Device> => {
    const c = clock(at);
    const store = await openV2(new IDBFactory(), c.now);
    const founded = await store.commitFoundedPublisher(w.founded, { project: 'new', label: 'Press' });
    if (founded.kind !== 'ok') throw new Error('publisher');
    // Heads reach it without their proofs (27.1), vouched (32.4), so nothing is shown; it would accept anything shown before it signs (29.3 item 4).
    return { ...accepting(over2(store, { ...deps, now: c.now }, founded.value.projectId, credentialId)), clock: c };
  };
  const revision = async (d: Device) => (await d.data2('publisher.read', { projectId: d.projectId })).projectRevision;

  /** Writes and publishes the next entry from `d` with the identity passkey, which expires per `expires`. */
  async function publish(d: Device, title: string, expires?: ParamsOf2<'edition.prepare'>['expires']) {
    const { draft } = await d.data2('draft.create', { projectId: d.projectId, publicationId, expectedRevision: await revision(d), title, markdown: `# ${title}\n\n${title}.` });
    const prepared = await d.data2('edition.prepare', { projectId: d.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url', ...(expires ? { expires } : {}) });
    if (prepared.state === 'blocked' || prepared.state === 'unsigned') throw new Error('not ready');
    return publishPrepared(d, key, { preparationId: prepared.preparationId, ceremony: prepared.ceremony });
  }
  /** One prompt when something waits: a head to sign (a value's last head, a setting), else a stale copy to Save; false when nothing does. */
  async function sign(d: Device) {
    const { ceremony } = await d.data2('publication.prepareSign', { projectId: d.projectId, publicationId });
    const waiting = ceremony ?? ((await d.data2('identity.read', { projectId: d.projectId })).passkey === 'stale' ? (await d.data2('value.prepareSave', { projectId: d.projectId })).ceremony : null);
    if (!waiting) return false;
    await commitWith(d, key, waiting);
    return true;
  }
  /** The host's read of the identity passkey, which returned `bytes`, merged (DESIGN 32.16, MP2-227). */
  const unlock = async (d: Device, bytes: Uint8Array | null) => {
    const merged = await d.session.read(credentialId, bytes ? encodeBase64Url(bytes) : null);
    if (!merged.ok) throw new Error(`the read failed: ${JSON.stringify(merged.error)}`);
    return merged.data;
  };
  const copy = async (d: Device) => (await d.data2('identity.read', { projectId: d.projectId })).passkey;
  const list = async (d: Device) => (await d.data2('publication.list', { projectId: d.projectId, cursor: null, limit: 50 })).items[0]!;
  const rows = async (d: Device, size = 9) => {
    const read = await d.store.project(d.projectId as never).readRows(publicationId, 1, size);
    if (read.kind !== 'ok') throw new Error('rows');
    return read.value;
  };
  /** What a value carries of the publication's entries, as the protocol reads it. */
  async function carried(bytes: Uint8Array) {
    const value = await opened(encodeBase64Url(bytes), credentialId);
    return (value.publications[0]?.publication.editions?.records ?? []).map((r) => (isExpiredStub(r) ? 'expired' : r.title));
  }
  /** The value `d` would write now, packed under `capacity` (core's own packer) and sealed as the host seals at the tap; no ceremony, no write. */
  async function offered(d: Device, capacity = 16_384) {
    await list(d);
    const project = projectOf(d.store, d.projectId);
    const log = logOf(project);
    const context = await publisherOf({ store: d.store }, project);
    const identity = await readIdentity(log);
    const written = await writeFor({ store: d.store, pointerBudget: capacity, session: d.session.port }, log, context, identity, context.key.credentialId);
    const bytes = Uint8Array.from(Buffer.from(await d.session.seal(written.write!), 'base64url'));
    // The counts packValue reports, read back from the value: entries carried as records, with their text, and whole; and the live entries held.
    const value = await opened(encodeBase64Url(bytes), credentialId);
    const hashes = new Set(await Promise.all(value.content.map((c) => recordHash2(c))));
    const live = (value.publications[0]?.publication.editions?.records ?? []).filter((r) => !isExpiredStub(r));
    const text = live.filter((r) => 'documentHash' in r && hashes.has(r.documentHash));
    const whole = text.filter((r) => 'assetHashes' in r && r.assetHashes.every((h) => hashes.has(h)));
    const held = (await rows(d)).filter((r) => r.content === undefined).length;
    return { bytes, editions: { records: live.length, text: text.length, whole: whole.length, held } };
  }
  const exportOf = (d: Device, editionId: string) => d.data2('link.export', { projectId: d.projectId, publicationId, editionId, outputFormat: 'url' });
  const has = async (d: Device, hash: string) => {
    const read = await d.store.getRecord(hash);
    return read.kind === 'ok' && read.value !== null;
  };

  // The entries on A, then the value after the last one (before anyone is past the expiry).
  const entries = [] as Awaited<ReturnType<typeof publish>>[];
  for (const [i, title] of ['One', 'Two', 'Three', 'Four'].slice(0, count).entries()) entries.push(await publish(a, title, i === expiring - 1 ? EXPIRES : undefined));
  const valueBeforeExpiry = passkey.value;
  return { w, a, another, publicationId, key, publish, sign, unlock, list, copy, rows, carried, offered, exportOf, has, passkey, entries, valueBeforeExpiry, revision };
}

describe('a device whose clock is past expiresAt + 24 h', () => {
  test('drops the entry from publication.list and its next value has no title or content of it, while 1, 2, 4 and 5 stay', async () => {
    const s = await scene();
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    // The next write (the fifth entry's publish) prunes first, then packs.
    await s.publish(s.a, 'Five');
    const value = s.passkey.value;
    expect(await s.carried(value)).toEqual(['One', 'Two', 'expired', 'Four', 'Five']);
    const unpacked = await opened(encodeBase64Url(value), encodeBase64Url(s.key.credentialId));
    // Nothing of the entry is in the value: its document is not among the carried content.
    const three = s.entries[2]!;
    expect(unpacked.content.some((c) => c.kind === 'document' && c.html.includes('Three'))).toBe(false);
    expect((await s.list(s.a)).log!.expired).toEqual([3]);
    expect(await s.has(s.a, three.editionId)).toBe(false);
    // The value is a value: it unpacks, and the other entries are whole in it.
    expect((await s.offered(s.a)).editions).toMatchObject({ records: 4, whole: 4 });
  });

  test('refuses to export the pruned entry with a clear code, and an expired entry it still holds with EXPIRED', async () => {
    const s = await scene();
    const three = s.entries[2]!;
    s.a.clock.to(T0 + 2 * DAY + 3600_000);
    // Past expiresAt but not yet + 24 h: still held, but a link of it is not given out.
    expect(await s.a.error2('link.export', { projectId: s.a.projectId, publicationId: s.publicationId, editionId: three.editionId, outputFormat: 'url' })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'EXPIRED' });
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    await s.list(s.a);
    expect(await s.a.error2('link.export', { projectId: s.a.projectId, publicationId: s.publicationId, editionId: three.editionId, outputFormat: 'url' })).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'edition-expired' });
    // Its neighbours still export under the head that covers all of them.
    expect((await s.exportOf(s.a, s.entries[3]!.editionId)).sequence).toBe(4);
    expect((await s.exportOf(s.a, s.entries[0]!.editionId)).sequence).toBe(1);
  });

  test('pruning twice is pruning once', async () => {
    const s = await scene();
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    await s.list(s.a);
    const once = { rows: await s.rows(s.a), revision: await s.revision(s.a) };
    await s.list(s.a);
    await s.list(s.a);
    expect({ rows: await s.rows(s.a), revision: await s.revision(s.a) }).toEqual(once);
    expect(once.rows.map((r) => r.content)).toEqual([undefined, undefined, 'pruned', undefined]);
  });

  test('does not make a preparation stale, so the entry being published goes out on its one signature', async () => {
    const s = await scene();
    const revision = await s.revision(s.a);
    const { draft } = await s.a.data2('draft.create', { projectId: s.a.projectId, publicationId: s.publicationId, expectedRevision: revision, title: 'Five', markdown: '# Five\n\nFive.' });
    const prepared = await s.a.data2('edition.prepare', { projectId: s.a.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
    if (prepared.state === 'blocked' || prepared.state === 'unsigned' || !prepared.ceremony) throw new Error('not ready');
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    expect((await s.list(s.a)).log!.expired).toEqual([3]);
    expect(await s.a.data2('preparation.read', { projectId: s.a.projectId, preparationId: prepared.preparationId })).toMatchObject({ state: 'ready' });
    // The ceremony prepared before the prune still commits: one prompt, no second one.
    const published = await s.a.data2('edition.publish', { projectId: s.a.projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: await perform(s.key, prepared.ceremony), written: true });
    expect(published.sequence).toBe(5);
  });

  test('is never a prompt: nothing waits for a signature, the passkey copy is not made stale, and a slower device’s value is not "ahead"', async () => {
    const s = await scene();
    expect(await s.copy(s.a)).toBe('current');
    expect(await s.list(s.a)).toMatchObject({ log: { needsSignature: false } });
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    expect(await s.copy(s.a)).toBe('current');
    expect(await s.list(s.a)).toMatchObject({ log: { needsSignature: false, signed: true, expired: [3] } });
    // Nothing waits for a signature.
    expect(await s.a.data2('publication.prepareSign', { projectId: s.a.projectId, publicationId: s.publicationId })).toEqual({ ceremony: null });
    // The value a slower clock wrote still carries the entry live: reading it changes nothing and brings nothing back.
    expect(await s.unlock(s.a, s.valueBeforeExpiry)).toMatchObject({ outcome: 'nothing-new' });
    expect(await s.copy(s.a)).toBe('current');
    expect(await s.a.data2('publication.prepareSign', { projectId: s.a.projectId, publicationId: s.publicationId })).toEqual({ ceremony: null });
    expect(await s.has(s.a, s.entries[2]!.editionId)).toBe(false);
  });
});

describe('two devices with different clocks', () => {
  test('a device whose clock is fast prunes its copy and writes a stub; one with the right clock keeps its copy, and its next value carries the entry again', async () => {
    const s = await scene();
    // B holds all four entries, taken from the value before anyone expired anything.
    const b = await s.another(T0 + DAY);
    await s.unlock(b, s.valueBeforeExpiry);
    expect(await s.sign(b)).toBe(true);
    // A's clock runs fast: it prunes the third and writes a value that lists it as expired.
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    await s.publish(s.a, 'Five');
    const fast = s.passkey.value;
    expect(await s.carried(fast)).toEqual(['One', 'Two', 'expired', 'Four', 'Five']);
    // B's clock reads T0 + 1 d, earlier than expiresAt: reading the stub deletes nothing of B's.
    expect(await s.unlock(b, fast)).toMatchObject({ outcome: 'merged' });
    expect((await s.list(b)).log!.expired).toEqual([]);
    expect(await s.has(b, s.entries[2]!.editionId)).toBe(true);
    expect(await s.sign(b)).toBe(true);
    expect((await exportable(b, s)).sort()).toEqual([1, 2, 3, 4, 5]);
    // B's next value carries the content again, and removes it from the list.
    expect(await s.carried(s.passkey.value)).toEqual(['One', 'Two', 'Three', 'Four', 'Five']);
  });

  test('a device between expiresAt and + 24 h that reads a stub for an entry it holds prunes it', async () => {
    const s = await scene();
    const c = await s.another(T0 + 2 * DAY + 3600_000);
    await s.unlock(c, s.valueBeforeExpiry);
    // Held, and shown as lapsed but not pruned: its own clock has not reached + 24 h.
    expect((await s.list(c)).log!.expired).toEqual([]);
    expect(await s.has(c, s.entries[2]!.editionId)).toBe(true);
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    await s.publish(s.a, 'Five');
    expect(await s.unlock(c, s.passkey.value)).toMatchObject({ outcome: 'merged' });
    expect((await s.list(c)).log!.expired).toEqual([3]);
    expect(await s.has(c, s.entries[2]!.editionId)).toBe(false);
  });

  test('a device past + 24 h that is handed the value from before the expiry takes the entry as pruned and keeps none of it', async () => {
    const s = await scene();
    const d = await s.another(T0 + 3 * DAY + 2 * 3600_000);
    expect(await s.unlock(d, s.valueBeforeExpiry)).toMatchObject({ outcome: 'merged' });
    expect((await s.list(d)).log).toMatchObject({ size: 4, expired: [3] });
    expect(await s.has(d, s.entries[2]!.editionId)).toBe(false);
    for (const hash of [s.entries[0]!.editionId, s.entries[1]!.editionId, s.entries[3]!.editionId]) expect(await s.has(d, hash)).toBe(true);
    expect(await s.sign(d)).toBe(true);
    expect(await s.carried(s.passkey.value)).toEqual(['One', 'Two', 'expired', 'Four']);
    // The entries around it still open as links of this browser.
    expect((await exportable(d, s)).sort()).toEqual([1, 2, 4]);
  });
});

describe('the entries around a pruned one', () => {
  test('1, 2, 4 and 5 stay live and whole in the value, and a device that reads it holds and shares all four, with a pruned row for 3', async () => {
    const s = await scene();
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    await s.publish(s.a, 'Five');
    const value = s.passkey.value;
    // Stubs cost no content and are positions, not editions (section 23 applies after expiry).
    expect((await s.offered(s.a)).editions).toEqual({ records: 4, text: 4, whole: 4, held: 4 });
    const b = await s.another(T0 + DAY);
    expect(await s.unlock(b, value)).toMatchObject({ outcome: 'merged' });
    expect(await s.list(b)).toMatchObject({ log: { size: 5, heldFrom: 0, expired: [3] } });
    expect(await s.sign(b)).toBe(true);
    expect((await exportable(b, s)).sort()).toEqual([1, 2, 4, 5]);
    expect(await s.carried(s.passkey.value)).toEqual(['One', 'Two', 'expired', 'Four', 'Five']);
  });

  test('a device that pruned an entry does not take it back from a slower device’s newer value', async () => {
    const s = await scene();
    // S, a slow clock, holds all four and publishes a fifth: its value carries the third live.
    const slow = await s.another(T0 + DAY);
    await s.unlock(slow, s.valueBeforeExpiry);
    expect(await s.sign(slow)).toBe(true);
    await s.publish(slow, 'Five from S');
    const slowValue = s.passkey.value;
    expect(await s.carried(slowValue)).toEqual(['One', 'Two', 'Three', 'Four', 'Five from S']);
    // C holds the third too; its clock is between expiresAt and + 24 h, so it keeps it until a stub arrives from a device that pruned.
    const c = await s.another(T0 + 2 * DAY + 3600_000);
    await s.unlock(c, s.valueBeforeExpiry);
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    // A prunes (clock fast) and offers the value it would write: the third as a stub.
    const stubValue = (await s.offered(s.a)).bytes;
    expect(await s.carried(stubValue)).toEqual(['One', 'Two', 'expired', 'Four']);
    await s.unlock(c, stubValue);
    expect((await s.list(c)).log!.expired).toEqual([3]);
    // Then S's value, which adds a fifth entry and still carries the third live: C takes the fifth and not the third.
    expect(await s.unlock(c, slowValue)).toMatchObject({ outcome: 'merged' });
    expect(await s.list(c)).toMatchObject({ log: { size: 5, expired: [3] } });
    for (const hash of [s.entries[2]!.editionId, ...(await documentsOf(c, s.entries[2]!.editionId))]) expect(await s.has(c, hash)).toBe(false);
    expect(await s.copy(c)).not.toBe('ahead');
    expect(await s.sign(c)).toBe(true);
    expect(await s.carried(s.passkey.value)).toEqual(['One', 'Two', 'expired', 'Four', 'Five from S']);
  });

  test('a backup of a device that pruned restores in another browser with the entry still pruned, and the others still export', async () => {
    const s = await scene();
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    await s.list(s.a);
    const file = await backup(over(s.w.store, s.w.deps), s.a.projectId);
    const other = over2(await openV2(new IDBFactory(), s.w.deps.now), { ...s.w.deps, now: clock(T0 + 3 * DAY + 3600_000).now });
    const projectId = (await restoreNew(over(other.store, s.w.deps), file.bytes)).applied.projectId!;
    const items = (await other.data2('publication.list', { projectId, cursor: null, limit: 50 })).items;
    expect(items[0]!.log).toMatchObject({ size: 4, expired: [3] });
    expect((await other.data2('link.export', { projectId, publicationId: s.publicationId, editionId: s.entries[3]!.editionId, outputFormat: 'url' })).sequence).toBe(4);
    expect(await other.error2('link.export', { projectId, publicationId: s.publicationId, editionId: s.entries[2]!.editionId, outputFormat: 'url' })).toMatchObject({ diagnosticCode: 'edition-expired' });
  });
});

describe('the publication default', () => {
  test('is taken from the passkey value by another device, which then signs nothing back to forever and publishes entries that expire', async () => {
    const s = await scene();
    const local = (await s.list(s.a)).publication!;
    await s.a.data2('publication.update', { projectId: s.a.projectId, publicationId: s.publicationId, expectedRevision: local.settingsRevision, title: local.title, description: local.description, branding: local.branding, expiry: 604_800 });
    expect(await s.sign(s.a)).toBe(true);
    const b = await s.another(T0 + DAY);
    await s.unlock(b, s.passkey.value);
    expect((await s.list(b)).publication!.expiry).toBe(604_800);
    expect(await s.sign(b)).toBe(true);
    expect((await s.list(b)).log).toMatchObject({ needsSignature: false, signed: true });
    expect(await s.sign(b)).toBe(false);
    const five = await s.publish(b, 'Five');
    const read = await b.data2('link.export', { projectId: b.projectId, publicationId: s.publicationId, editionId: five.editionId, outputFormat: 'url' });
    expect(read.sequence).toBe(5);
    expect((await b.store.getRecord(five.editionId)).kind).toBe('ok');
    expect(await s.rows(b)).toMatchObject([{}, {}, {}, {}, { sequence: 5, expiresAt: expect.stringMatching(/Z$/) }]);
  });
});

describe('copies of an expired entry that other work left behind', () => {
  test('a second preparation of the same entry leaves nothing of it once the first one is published and expired', async () => {
    const s = await scene();
    const revision = await s.revision(s.a);
    const { draft } = await s.a.data2('draft.create', { projectId: s.a.projectId, publicationId: s.publicationId, expectedRevision: revision, title: 'Five', markdown: '# Five\n\nFive.' });
    const prepare = (expires?: ParamsOf2<'edition.prepare'>['expires']) =>
      s.a.data2('edition.prepare', { projectId: s.a.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: true, outputFormat: 'url', ...(expires ? { expires } : {}) });
    // Changing "Expires" in the publish dialog prepares the same text again; only the one published is consumed.
    const first = await prepare();
    const second = await prepare({ kind: 'at', at: iso(T0 + DAY) });
    if (first.state === 'blocked' || first.state === 'unsigned' || second.state === 'blocked' || second.state === 'unsigned' || !second.ceremony) throw new Error('not ready');
    const document = second.preview.records.find((r) => r.record.kind === 'document')!.hash;
    const published = await publishPrepared(s.a, s.key, { preparationId: second.preparationId, ceremony: second.ceremony });
    const log = s.a.store.project(s.a.projectId as never).log!();
    expect((await log.loadHeadPreparation(first.preparationId)).kind === 'ok').toBe(true);
    s.a.clock.to(T0 + 3 * DAY);
    await s.list(s.a);
    expect(await s.has(s.a, published.editionId)).toBe(false);
    expect(await s.has(s.a, document)).toBe(false);
    expect(await log.loadHeadPreparation(first.preparationId)).toEqual({ kind: 'ok', value: null });
    // The entries before it are untouched.
    expect(await s.has(s.a, s.entries[0]!.editionId)).toBe(true);
  });

  test('restoring a backup taken before the expiry into the same project does not bring the entry back', async () => {
    const s = await scene();
    const before = await backup(over(s.w.store, s.w.deps), s.a.projectId);
    const documentOfThree = (await documentsOf(s.a, s.entries[2]!.editionId))[0]!;
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    await s.list(s.a);
    expect(await s.has(s.a, s.entries[2]!.editionId)).toBe(false);
    const target = over(s.w.store, { ...s.w.deps, now: s.a.clock.now });
    const preview = await target.data('project.import', { bytes: before.bytes, mode: 'preview', destinationProjectId: s.a.projectId, expectedRevision: await revisionOf(target, s.a.projectId), previewDigest: null, strategy: 'merge' });
    if (preview.mode !== 'preview') throw new Error('expected a preview');
    const applied = await target.call('project.import', { bytes: before.bytes, mode: 'apply', destinationProjectId: s.a.projectId, expectedRevision: await revisionOf(target, s.a.projectId), previewDigest: preview.summary.previewDigest, strategy: 'merge' });
    expect(applied.ok).toBe(true);
    const documents = new Set((await s.rows(s.a)).map((r) => r.editionHash));
    expect(documents.has(s.entries[2]!.editionId)).toBe(true);
    expect(await s.has(s.a, s.entries[2]!.editionId)).toBe(false);
    expect((await s.list(s.a)).log!.expired).toEqual([3]);
    expect(await s.rows(s.a)).toMatchObject([{}, {}, { content: 'pruned' }, {}]);
    // Nor its text, wherever the import might have put it.
    expect(await s.has(s.a, documentOfThree)).toBe(false);
  });
});

describe.each([
  ['the oldest of four', 4, 1, ['Two', 'Three', 'Four']],
  ['the newest of four', 4, 4, ['One', 'Two', 'Three', 'expired']],
  ['the only one', 1, 1, []],
])('when %s expires', (_name, count, expiring, carriedAfter) => {
  test('the value still unpacks, the passkey stays current after a signature, the next entry verifies, and the backup round-trips', async () => {
    const s = await scene({ count, expiring });
    s.a.clock.to(T0 + 3 * DAY + 3600_000);
    expect((await s.list(s.a)).log!.expired).toEqual([expiring]);
    const value = await s.offered(s.a);
    expect(await s.carried(value.bytes)).toEqual(carriedAfter);
    // The next entry is signed over the same tree: its link verifies and the value it writes is a value the passkey holds.
    const next = await s.publish(s.a, 'Next');
    expect(next.sequence).toBe(count + 1);
    expect(await s.a.data2('link.inspect', { input: { kind: 'url', url: next.url! } })).toMatchObject({ valid: true, sequence: count + 1, size: count + 1 });
    expect(await s.copy(s.a)).toBe('current');
    expect(await s.list(s.a)).toMatchObject({ log: { signed: true, needsSignature: false } });
    expect(await s.carried(s.passkey.value)).toContain('Next');
    // A backup of this browser restores in another, with the entry still pruned and the others exportable.
    const file = await backup(over(s.w.store, s.w.deps), s.a.projectId);
    const other = over2(await openV2(new IDBFactory(), s.w.deps.now), { ...s.w.deps, now: clock(T0 + 3 * DAY + 3600_000).now });
    const projectId = (await restoreNew(over(other.store, s.w.deps), file.bytes)).applied.projectId!;
    expect((await other.data2('publication.list', { projectId, cursor: null, limit: 50 })).items[0]!.log).toMatchObject({ size: count + 1, expired: [expiring] });
    expect((await other.data2('link.export', { projectId, publicationId: s.publicationId, editionId: next.editionId, outputFormat: 'url' })).sequence).toBe(count + 1);
  });
});

describe('a fork', () => {
  test('republishes an entry with its own expiresAt, and leaves out one that has expired by then', async () => {
    const s = await scene();
    const soon = { kind: 'at' as const, at: iso(T0 + DAY) };
    const b = await s.another(T0 + 3600_000);
    await s.unlock(b, s.valueBeforeExpiry);
    await s.publish(s.a, 'Five from A', soon);
    const fromA = s.passkey.value;
    await s.publish(b, 'Five from B', soon);
    const fromB = s.passkey.value;
    // Both clocks pass the shared entry's expiresAt (but not + 24 h): whoever lost has nothing to republish.
    s.a.clock.to(T0 + DAY + 3600_000);
    b.clock.to(T0 + DAY + 3600_000);
    const forks = [(await s.unlock(s.a, fromB)).forks[0], (await s.unlock(b, fromA)).forks[0]];
    expect(forks.every((f) => f !== undefined)).toBe(true);
    for (const fork of forks) expect(fork!.republished).toEqual([]);
    for (const d of [s.a, b]) expect(await s.list(d)).toMatchObject({ log: { size: 5 } });
  });
});

/** The document hashes the edition `editionHash` named, as far as `d` can still tell (none once it is pruned). */
async function documentsOf(d: Device, editionHash: string) {
  const read = await d.store.getRecord(editionHash);
  const record = read.kind === 'ok' ? (read.value?.record as { documentHash?: string } | undefined) : undefined;
  return record?.documentHash ? [record.documentHash] : [];
}

/** The sequences whose link `d` can export. */
async function exportable(d: Device, s: Awaited<ReturnType<typeof scene>>) {
  const out: number[] = [];
  for (const row of await s.rows(d)) {
    if (row.content !== undefined) continue;
    out.push((await s.exportOf(d, row.editionHash)).sequence);
  }
  return out;
}
