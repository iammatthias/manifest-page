// What a head ceremony says it covers against what its signature in fact covers (DESIGN 29.3 item 9;
// fix review 3, R3-1, R3-2, R3-7). SYNTHETIC: software keys and synthetic PRF outputs, never a real passkey.
//
// Format 8 (DESIGN 32.19, 32.4): what another device signs arrives vouched, so it is signed state and nothing is shown.
// Unsigned input still reaches a browser by other paths, and each test below names its path: a key holder's value whose
// head carries no vouch (`sealedBy`, 32.19 part 6), an entry republished after a lost fork, a restored backup file.
//
// The covered set is derived here without `covers`: the record and the deletions the committed head
// names are compared, member by member, with the proven record and list this browser held before the
// prepare. Everything that differs must be in what the ceremony said it covers.
import { expect, test } from 'bun:test';
import type { PublicationRecord2 } from '@manifest/protocol/v2';
import { actOf, coverLines, coveredKeys, type Covers, type HeadCeremony } from '../../src';
import { encodeBase64Url } from '@manifest/protocol';
import { backup, over, restoreNew } from '../custody-world';
import { freshV2 } from '../backup-support';
import { commitWith, deleteEntry, identityBlob, publishNext2, ready2, secondBrowser, v2World, type World2, identityValue } from './support';
import { copyOf, itemOf, linkStatus, merge, planted, provided, sealedBy, started, type Browser } from './trust-support';

const SETTINGS = ['title', 'description', 'expiry'] as const;
const LOOK = ['palette', 'typeface', 'layout', 'accent', 'publisherMark'] as const;
type Fields = { title?: string; description?: string; expiry?: number | null; branding?: Partial<PublicationRecord2['branding']> };

const logOf = async (b: Browser, publicationId: string) => {
  const read = await b.store.project(b.projectId as never).loadLog(publicationId);
  if (read.kind !== 'ok' || !read.value) throw new Error('no log');
  return read.value;
};

/** Saves settings in `b`, each field left out kept as it is. Nothing is signed. */
async function change(b: Browser, publicationId: string, fields: Fields) {
  const { publication } = (await itemOf(b, publicationId))!;
  await b.data2('publication.update', {
    projectId: b.projectId,
    publicationId,
    expectedRevision: publication!.settingsRevision,
    title: fields.title ?? publication!.title,
    description: fields.description ?? publication!.description,
    branding: { ...publication!.branding, ...fields.branding } as never,
    ...(fields.expiry === undefined ? {} : { expiry: fields.expiry as never }),
  });
}

const save = async (b: Browser, key: World2['authenticator']) => {
  const prepared = await b.data2('value.prepareSave', { projectId: b.projectId });
  if (prepared.ceremony) await commitWith(b, key, prepared.ceremony);
};

/** A, and B holding A's publication "Zine" (entries Z1, Z2) under a proven head. */
async function two() {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  // A world starts a publication with a look of its own choosing: fix it, so each fixture below changes what it names.
  await change(a, zine.publicationId, { branding: { palette: 'paper', typeface: 'serif', layout: 'column', accent: '#8C3B2E', publisherMark: true } });
  const z2 = (await publishNext2(a, a.authenticator, zine.publicationId, 'Z2')).published.editionId;
  await save(a, a.authenticator);
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ signed: true, provenSize: 2, unsigned: null });
  return { a, b, publicationId: zine.publicationId, z2 };
}

/** A changes `fields` and signs; B reads the value that signature wrote, which cannot hold its proof and vouches for its head (32.4). */
async function arrives(fields: Fields) {
  const world = await two();
  const { a, b, publicationId } = world;
  await change(a, publicationId, fields);
  await commitWith(a, a.authenticator, (await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId })).ceremony!);
  await merge(b, identityBlob(a));
  return world;
}

/**
 * The path for unsigned input over a held proven head: A changes `fields` (or `act` runs in A) and signs, and B reads
 * that value as a holder of the passkey's key writes it with no vouch on any head (`sealedBy`, DESIGN 32.19 part 6). Its
 * heads stand as its body says: a base that verifies, and above it a head no signature here covers. Two honest paths were
 * tried and did not bring this into a browser that holds the proven head: a backup merged into it keeps its own signed
 * head, and a restored file holds no proven base, then loses its head to the earlier copy's proven one.
 */
async function arrivesUnvouched(fields: Fields, act?: (w: Awaited<ReturnType<typeof two>>) => Promise<void>) {
  const world = await two();
  const { a, b, publicationId } = world;
  if (act) await act(world);
  else {
    await change(a, publicationId, fields);
    await commitWith(a, a.authenticator, (await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId })).ceremony!);
  }
  const honest = await identityValue(a);
  await merge(b, await sealedBy(encodeBase64Url(a.authenticator.credentialId), { ...honest, publications: honest.publications.map((p) => ({ ...p, vouchers: null })) }));
  return world;
}

/** The accepted ceremony of `operation` in `b`: prepared, and prepared again with what the first answer listed. */
async function accepted(b: Browser, operation: 'publication.prepareSign' | 'edition.prepareDelete' | 'value.prepareSave', params: Record<string, unknown>): Promise<HeadCeremony> {
  const first = (await b.data2(operation, { projectId: b.projectId, ...params } as never)) as { ceremony: HeadCeremony | null; accept?: string };
  const answer = first.accept === undefined ? first : ((await b.data2(operation, { projectId: b.projectId, ...params, acceptUnsigned: first.accept } as never)) as { ceremony: HeadCeremony | null });
  if (!answer.ceremony || answer.ceremony.kind === ('save' as string)) throw new Error(`${operation} prepared no head ceremony`);
  return answer.ceremony;
}

/** Commits `ceremony` in `b` and derives, from the stored logs alone, what its signature covers that the proven head held before did not. */
async function committed(b: Browser, key: World2['authenticator'], publicationId: string, ceremony: HeadCeremony) {
  const before = await logOf(b, publicationId);
  const proven = before.proven;
  await commitWith(b, key, ceremony);
  const after = await logOf(b, publicationId);
  const signed = after.continuation.publication;
  const member = (record: PublicationRecord2, m: (typeof SETTINGS)[number]) => JSON.stringify(record[m] ?? null);
  return {
    proven,
    title: signed.title,
    size: after.continuation.head.size,
    settings: proven ? SETTINGS.filter((m) => member(signed, m) !== member(proven.publication, m)) : [],
    look: proven ? LOOK.filter((m) => signed.branding[m] !== proven.publication.branding[m]) : [],
    entries: proven ? Array.from({ length: after.continuation.head.size - proven.head.size }, (_, i) => proven.head.size + 1 + i) : [],
    deleted: (after.continuation.deleted ?? []).filter((hash) => !(proven?.deleted ?? []).includes(hash)),
  };
}

/** What `covers` says, in the shape `committed` derives. */
const said = (covers: Covers) => ({
  settings: [...new Set([...(covers.unsigned?.settings ?? []), ...covers.changed])].filter((m) => m !== 'branding').sort(),
  look: [...new Set([...(covers.unsigned?.look ?? []), ...covers.changedLook])].sort(),
  entries: (covers.unsigned?.entries ?? []).map((e) => e.sequence),
  deleted: covers.unsigned?.deleted ?? [],
});

const ARRIVING: [string, Fields, { settings: string[]; look: string[] }][] = [
  ['the name', { title: 'Renamed' }, { settings: ['title'], look: [] }],
  ['the description', { description: 'From elsewhere' }, { settings: ['description'], look: [] }],
  ['the expiry', { expiry: 86400 }, { settings: ['expiry'], look: [] }],
  ['the ground', { branding: { palette: 'night' } }, { settings: [], look: ['palette'] }],
  ['the type', { branding: { typeface: 'sans' } }, { settings: [], look: ['typeface'] }],
  ['the layout', { branding: { layout: 'folio' } }, { settings: [], look: ['layout'] }],
  ['the accent', { branding: { accent: '#AA0000' } }, { settings: [], look: ['accent'] }],
  ['the mark', { branding: { publisherMark: false } }, { settings: [], look: ['publisherMark'] }],
];

for (const [name, fields, expected] of ARRIVING) {
  test(`${name} signed on another device arrives vouched: it is followed, nothing is listed, and "Sign" covers nothing unsigned`, async () => {
    // rule 1, DESIGN 32.4: this used to arrive unsigned and be listed; a vouched head is signed state.
    const { b, publicationId } = await arrives(fields);
    expect((await itemOf(b, publicationId))!.log).toMatchObject({ standing: 'vouched', unsigned: null });
    const first = (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId })) as { accept?: string };
    expect(first.accept).toBeUndefined();
  });

  test(`${name} that arrived with no signature here is in what "Sign" covers, and equals what the signature covers (rule 3, path: a key holder's value with no vouch)`, async () => {
    const { a, b, publicationId } = await arrivesUnvouched(fields);
    const listed = (await itemOf(b, publicationId))!.log!.unsigned!;
    expect({ settings: listed.settings.filter((m) => m !== 'branding'), look: listed.look }).toEqual(expected as never);
    expect(listed.settings.includes('branding')).toBe(expected.look.length > 0);
    const ceremony = await accepted(b, 'publication.prepareSign', { publicationId });
    expect(ceremony.covers.unsigned).toEqual(listed);
    const derived = await committed(b, a.authenticator, publicationId, ceremony);
    expect(said(ceremony.covers)).toEqual({ settings: derived.settings, look: derived.look, entries: [], deleted: [] });
    expect(ceremony.covers).toMatchObject({ publicationId, title: derived.title, size: derived.size });
  });
}

test('R3-2: a planted look whose typeface the writer then changes still lists every member that arrived, the mark included (rule 3, path: a key holder\'s value with no vouch)', async () => {
  const { a, b, publicationId } = await arrivesUnvouched({ branding: { palette: 'night', layout: 'folio', accent: '#AA0000', publisherMark: false } });
  // The look dialog's Save: the chooser was seeded from the look that arrived, and the writer changed the typeface alone.
  await change(b, publicationId, { branding: { typeface: 'sans' } });
  const listed = (await itemOf(b, publicationId))!.log!.unsigned!;
  expect(listed).toMatchObject({ settings: ['branding'], look: ['palette', 'layout', 'accent', 'publisherMark'] });
  const first = (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId })) as { ceremony: null; unsigned?: unknown };
  expect(first.ceremony).toBeNull();
  expect(first.unsigned).toEqual(listed);
  const ceremony = await accepted(b, 'publication.prepareSign', { publicationId });
  expect(ceremony.covers).toMatchObject({ changed: ['branding'], changedLook: ['typeface'] });
  const derived = await committed(b, a.authenticator, publicationId, ceremony);
  expect(derived.look).toEqual(['palette', 'typeface', 'layout', 'accent', 'publisherMark']);
  expect(said(ceremony.covers).look).toEqual([...derived.look].sort());
  expect(coverLines(ceremony, { named: 'Zine', marked: null }).also).toBe('Also signs: Look (ground, layout, accent, mark)');
  // A delete over the same state signs the typeface changed here too: one "Look" item names every member, and all five are "Look".
  expect(coverLines({ ...ceremony, deletes: 'x' }, { named: 'Zine', marked: null }).also).toBe('Also signs: Look');
});

test('R3-1, rule 2: an entry a provider with no key adds to the value is refused whole, and nothing is listed', async () => {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  // The value A's first publish wrote; a provider adds an entry nobody signed. It holds no key, so the tag fails.
  const { value } = await planted(await identityValue(a), zine.publicationId, 'Planted text');
  const b = await secondBrowser(a);
  const merged = await merge(b, await provided(identityBlob(a)!, value));
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0 });
  expect(await itemOf(b, zine.publicationId)).toBeUndefined();
  expect(await copyOf(b)).toBe('ahead');
});

test('R3-1: a publication with no signature here, accepted and signed after its look changed, says so by name (rule 3, path: a restored backup file)', async () => {
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  const { editionId } = (await publishNext2(a, a.authenticator, zine.publicationId, 'Z2')).published;
  // rule 3: the publication used to arrive through a planted value. Now: a browser that took A's value backs it up, and a
  // fresh browser restores the file. A file carries no vouch, so the whole publication is unsigned input there (32.4).
  const relay = await secondBrowser(a);
  await merge(relay, identityBlob(a));
  const file = await backup(over(relay.store, { ...a.deps, format: 2 }), relay.projectId);
  const fresh = await freshV2(a);
  const projectId = (await restoreNew(fresh.caller, file.bytes)).applied.projectId!;
  const b = fresh.side(projectId) as Browser;
  // The host's read before the sign. This device's copy of the passkey holds nothing yet: the provider has not synced it (29.1).
  await b.session.read(encodeBase64Url(a.authenticator.credentialId), null);
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ provenSize: null, unsigned: { whole: true } });
  // The look dialog's Save: the typeface alone, to one the publication does not have (a world picks its first look itself).
  const typeface = (await itemOf(b, zine.publicationId))!.publication!.branding.typeface === 'sans' ? 'serif' : 'sans';
  await change(b, zine.publicationId, { branding: { typeface } });
  const ceremony = await accepted(b, 'publication.prepareSign', { publicationId: zine.publicationId });
  expect(ceremony.covers).toMatchObject({ publicationId: zine.publicationId, title: 'Zine', size: 2, unsigned: { whole: true }, changedLook: ['typeface'] });
  expect(coveredKeys(ceremony)).toEqual(['publication', 'whole']);
  expect(coverLines(ceremony, { named: null, marked: null })).toMatchObject({ name: 'Signs “Zine”', also: 'Also signs: This publication, No. 1–2' });
  // A publish to it says the same of the entries that were there, and does not count the entry it adds.
  expect(coverLines({ ...ceremony, kind: 'publish', covers: { ...ceremony.covers, size: 3 } }, { named: 'Zine', marked: null }).also).toBe('Also signs: This publication, No. 1–2, Look (type)');
  // Core signs what the caller accepted, so the restored entry's link verifies: the showing is all that stands before it.
  await commitWith(b, a.authenticator, ceremony);
  expect((await linkStatus(b, zine.publicationId, editionId)).status).toBe('verified');
});

test('an entry published on another device arrives vouched: nothing is listed, and the next signature covers nothing unsigned', async () => {
  // rule 1, DESIGN 32.4: Z3 used to arrive unsigned and be covered by the next signature; it now arrives as signed state.
  const { a, b, publicationId } = await two();
  await publishNext2(a, a.authenticator, publicationId, 'Z3');
  await merge(b, identityBlob(a));
  expect((await itemOf(b, publicationId))!.log).toMatchObject({ size: 3, standing: 'vouched', unsigned: null });
  expect((await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId })) as { accept?: string }).not.toHaveProperty('accept');
});

test('an entry that arrived with no signature here is in what the next signature covers, unless the surface marks it on its own row (rule 3, path: an entry republished after a lost fork)', async () => {
  const { a, b, publicationId } = await two();
  // A publishes Z3 and signs a rename, so its head is at a higher revision, and Saves so the proof travels. B, without
  // reading, publishes B3 and loses the fork: B3 goes on top of A's head with no signature (32.4 item 5), at sequence 4.
  await publishNext2(a, a.authenticator, publicationId, 'Z3');
  await change(a, publicationId, { title: 'Zine A' });
  await commitWith(a, a.authenticator, (await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId })).ceremony!);
  await save(a, a.authenticator);
  await publishNext2(b, a.authenticator, publicationId, 'B3', false);
  const forked = await merge(b, identityBlob(a));
  expect(forked.ok && forked.data.forks.map((f) => f.kept)).toEqual(['other-browser']);
  const ceremony = await accepted(b, 'publication.prepareSign', { publicationId });
  expect(coverLines(ceremony, { named: 'Zine A', marked: null }).also).toBe('Also signs: “B3”');
  // A share tap on a surface that lists entry 4 with its own mark needs no line for it; a surface that lists other rows does.
  expect(coverLines(ceremony, { named: 'Zine A', marked: new Set([1, 4]) }).also).toBeNull();
  expect(coverLines(ceremony, { named: 'Zine A', marked: new Set([1, 2]) }).also).toBe('Also signs: “B3”');
  const derived = await committed(b, a.authenticator, publicationId, ceremony);
  expect(derived).toMatchObject({ entries: [4], deleted: [] });
  expect(said(ceremony.covers)).toEqual({ settings: [], look: [], entries: derived.entries, deleted: [] });
});

test('a deletion signed on another device arrives vouched: it is applied, and the next signature covers nothing unsigned', async () => {
  // rule 1, DESIGN 32.4: the deletion used to arrive unsigned and wait for the next signature; it is now applied on arrival.
  const { a, b, publicationId, z2 } = await two();
  await deleteEntry(a, a.authenticator, publicationId, z2);
  const merged = await merge(b, identityBlob(a));
  expect(merged.ok && merged.data.deleted).toBe(1);
  expect((await itemOf(b, publicationId))!.log).toMatchObject({ standing: 'vouched', deleted: [2], unsigned: null });
  expect((await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId })) as { accept?: string }).not.toHaveProperty('accept');
});

test('a deletion that arrived with no signature here is in what the next signature covers, and is never shown by marks (rule 3, path: a key holder\'s value with no vouch)', async () => {
  const { a, b, publicationId, z2 } = await arrivesUnvouched({}, async ({ a, publicationId, z2 }) => void (await deleteEntry(a, a.authenticator, publicationId, z2)));
  const ceremony = await accepted(b, 'publication.prepareSign', { publicationId });
  expect(ceremony.covers.deletedTitles).toEqual(['Z2']);
  expect(coverLines(ceremony, { named: 'Zine', marked: new Set([1, 2]) }).also).toBe('Also signs: Deleting “Z2”');
  const derived = await committed(b, a.authenticator, publicationId, ceremony);
  expect(derived).toMatchObject({ entries: [], deleted: [z2] });
  expect(said(ceremony.covers)).toEqual({ settings: [], look: [], entries: [], deleted: derived.deleted });
});

test('R3-7: a delete, a save and a publish that also sign a rename made here say so, with nothing unsigned', async () => {
  const { a, b, publicationId, z2 } = await two();
  await change(b, publicationId, { title: 'Renamed here', branding: { accent: '#00AA00' } });
  const removing = await accepted(b, 'edition.prepareDelete', { publicationId, editionId: z2 });
  expect(removing.covers).toMatchObject({ title: 'Renamed here', unsigned: null, changed: ['title', 'branding'], changedLook: ['accent'] });
  expect(actOf(removing)).toBe('delete');
  expect(coveredKeys(removing)).toEqual(['publication', 'changed:title', 'changed:look:accent']);
  expect(coverLines(removing, { named: 'Renamed here', marked: null })).toMatchObject({ name: null, also: 'Also signs: Name “Renamed here”, Look (accent)' });
  expect(coverLines(removing, { named: null, marked: null }).name).toBe('From “Renamed here”');
  // A plain "Sign" over the same rename (its own slot): the rename is its act, so only the publication is a key, named when the surface names none.
  const signing = await accepted(b, 'publication.prepareSign', { publicationId });
  expect(signing.covers).toMatchObject({ title: 'Renamed here', unsigned: null, changed: ['title', 'branding'] });
  expect(coveredKeys(signing)).toEqual(['publication']);
  expect(coverLines(signing, { named: null, marked: null })).toEqual({ name: 'Signs “Renamed here”', also: null, changed: 'Name “Renamed here”, Look (accent)', shown: ['publication'] });
  const derived = await committed(b, a.authenticator, publicationId, removing);
  expect(derived).toMatchObject({ settings: ['title'], look: ['accent'], deleted: [z2] });
});

test('a publish that also signs a rename made here says so; a publication’s second head with nothing changed covers only its name', async () => {
  const { a, b, publicationId } = await two();
  const draft = async (text: string) => (await b.data2('draft.create', { projectId: b.projectId, publicationId, expectedRevision: (await b.data2('publisher.read', { projectId: b.projectId })).projectRevision, title: text, markdown: `# ${text}\n\n${text}.` })).draft;
  const plain = await ready2(b, (await draft('B3')).id);
  expect(plain.ceremony.covers).toMatchObject({ title: 'Zine', size: 3, unsigned: null, changed: [], changedLook: [] });
  expect(coverLines(plain.ceremony, { named: '“Zine”', marked: null })).toMatchObject({ name: null, also: null });
  await change(b, publicationId, { expiry: 86400 });
  const renamed = await ready2(b, (await draft('B3 again')).id);
  expect(renamed.ceremony.covers).toMatchObject({ unsigned: null, changed: ['expiry'], expiry: 86400 });
  expect(coverLines(renamed.ceremony, { named: 'Zine', marked: null, expiryLabel: () => 'After 1 day' }).also).toBe('Also signs: Expires after 1 day');
  expect(coverLines(renamed.ceremony, { named: 'Zine', marked: null }).also).toBe('Also signs: Expiry');
  void a;
});
