// SYNTHETIC keys: see ./support.ts. Entry expiry as a setting (DESIGN.md MP2-153,
// 24.8): a publication's `expiry` is local until signed into its record, one entry may override it,
// and an entry with `expiresAt` publishes, backs up, restores and exports like any other.
import { describe, expect, test } from 'bun:test';
import { EXPIRY_CHOICES } from '@manifest/protocol/v2';
import { IDBFactory } from 'fake-indexeddb';
import { backup, over, restoreNew } from '../custody-world';
import type { ParamsOf2 } from '../../src';
import { inspectLink } from '@manifest/protocol/v2';
import { inertLinkPolicy } from '../../src/v2/link';
import { PROFILE } from '../software-authenticator';
import { commitWith, openV2, over2, publishPrepared, v2World, type World2 } from './support';

/** The world's clock starts on 2026-11-21 at 10:00; a reader at noon that day sees each entry before it expires. */
const NOON = Date.parse('2026-11-21T12:00:00.000Z');
async function readable(url: string) {
  const inspection = await inspectLink({ form: 'url', url }, { profile: PROFILE, contentPolicy: inertLinkPolicy, now: NOON });
  if (inspection.status !== 'verified') throw new Error(`expected a verified link, got ${inspection.status}`);
  return inspection.verified;
}

type Expires = NonNullable<ParamsOf2<'edition.prepare'>['expires']>;

/** A request that leaves the schema on purpose goes through the service directly (harness.ts). */
async function refused(w: World2, operation: 'edition.prepare' | 'publication.update', params: unknown) {
  const response = await w.service.call2({ apiVersion: 1, operation, requestId: w.newRequestId(), params } as never);
  if (response.ok) throw new Error(`${operation} unexpectedly succeeded`);
  return response.error;
}

/** A new draft of `title`, prepared with the entry override `expires` and published. */
async function publishExpiring(w: World2, publicationId: string, title: string, expires?: Expires) {
  const revision = (await w.data2('publisher.read', { projectId: w.projectId })).projectRevision;
  const { draft } = await w.data2('draft.create', { projectId: w.projectId, publicationId, expectedRevision: revision, title, markdown: `# ${title}\n\n${title}.` });
  const prepared = await w.data2('edition.prepare', { projectId: w.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: true, outputFormat: 'url', ...(expires ? { expires } : {}) });
  if (prepared.state === 'blocked' || prepared.state === 'unsigned') throw new Error('not ready');
  return publishPrepared(w, w.authenticator, { preparationId: prepared.preparationId, ceremony: prepared.ceremony });
}

async function publicationWith(w: World2, expiry?: (typeof EXPIRY_CHOICES)[number] | null) {
  const revision = (await w.data2('publisher.read', { projectId: w.projectId })).projectRevision;
  const created = await w.data2('publication.create', { projectId: w.projectId, expectedRevision: revision, publisherId: w.publisherId, title: 'Field Notes', description: '', branding: null, ...(expiry === undefined ? {} : { expiry }) });
  return created.publication;
}

const at = (iso: string, seconds: number) => new Date(Date.parse(iso) + seconds * 1000).toISOString();

describe('the publication default', () => {
  test('is local until one Sign puts it in the record, and an entry made under it expires after that long', async () => {
    const w = await v2World();
    const publication = await publicationWith(w, 604_800);
    const one = await publishExpiring(w, publication.publicationId, 'One');
    const read = await readable(one.url!);
    expect(read.publication).toMatchObject({ expiry: 604_800 });
    expect(read.entry!.edition.expiresAt).toBe(at(read.entry!.edition.createdAt, 604_800));

    // Forever is the absence of the member, never null: changing it waits for one Sign, exactly like a rename.
    const local = (await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 50 })).items[0]!;
    expect(local.publication!.expiry).toBe(604_800);
    const updated = await w.data2('publication.update', { projectId: w.projectId, publicationId: publication.publicationId, expectedRevision: local.publication!.settingsRevision, title: local.publication!.title, description: local.publication!.description, branding: local.publication!.branding, expiry: null });
    expect(Object.hasOwn(updated.publication.publication!, 'expiry')).toBe(false);
    expect(updated.publication.log).toMatchObject({ needsSignature: true });
    const { ceremony } = await w.data2('publication.prepareSign', { projectId: w.projectId, publicationId: publication.publicationId });
    expect(await commitWith(w, w.authenticator, ceremony!)).toMatchObject({ kind: 'sign', publication: { log: { needsSignature: false } } });
    const two = await publishExpiring(w, publication.publicationId, 'Two');
    const forever = await readable(two.url!);
    expect(Object.hasOwn(forever.publication, 'expiry')).toBe(false);
    expect(Object.hasOwn(forever.entry!.edition, 'expiresAt')).toBe(false);
  });

  test('a rename that leaves expiry out keeps it, and a new publication starts at forever', async () => {
    const w = await v2World();
    const publication = await publicationWith(w, 86_400);
    const local = (await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 50 })).items[0]!.publication!;
    const renamed = await w.data2('publication.update', { projectId: w.projectId, publicationId: publication.publicationId, expectedRevision: local.settingsRevision, title: 'Renamed', description: '', branding: local.branding });
    expect(renamed.publication.publication!.expiry).toBe(86_400);
    // A new publication starts at forever: no expiry member in create's result, in list or in update.
    const fresh = await publicationWith(w);
    expect(Object.hasOwn(fresh, 'expiry')).toBe(false);
    expect(await refused(w, 'publication.update', { projectId: w.projectId, publicationId: publication.publicationId, expectedRevision: renamed.publication.publication!.settingsRevision, title: 'Renamed', description: '', branding: local.branding, expiry: 3600 })).toMatchObject({ code: 'INVALID_ARGUMENT', fieldPath: '/params/expiry' });
  });
});

describe('one entry', () => {
  test('overrides the default: never, after a choice, or at a time; the default is the publication’s', async () => {
    const w = await v2World();
    const publication = await publicationWith(w, 2_592_000);
    const { publicationId } = publication;
    const made = await readable((await publishExpiring(w, publicationId, 'Default')).url!);
    expect(made.entry!.edition.expiresAt).toBe(at(made.entry!.edition.createdAt, 2_592_000));
    const explicit = await readable((await publishExpiring(w, publicationId, 'Explicit default', { kind: 'default' })).url!);
    expect(explicit.entry!.edition.expiresAt).toBe(at(explicit.entry!.edition.createdAt, 2_592_000));
    const never = await readable((await publishExpiring(w, publicationId, 'Never', { kind: 'never' })).url!);
    expect(Object.hasOwn(never.entry!.edition, 'expiresAt')).toBe(false);
    const after = await readable((await publishExpiring(w, publicationId, 'Day', { kind: 'after', seconds: 86_400 })).url!);
    expect(after.entry!.edition.expiresAt).toBe(at(after.entry!.edition.createdAt, 86_400));
    const when = '2031-05-03T10:00:00.000Z';
    const exact = await readable((await publishExpiring(w, publicationId, 'At', { kind: 'at', at: when })).url!);
    expect(exact.entry!.edition.expiresAt).toBe(when);
  });

  test('a publication that never expires gives a default entry no expiresAt, and an override still sets one', async () => {
    const w = await v2World();
    const { publicationId } = await publicationWith(w);
    expect(Object.hasOwn((await readable((await publishExpiring(w, publicationId, 'Plain')).url!)).entry!.edition, 'expiresAt')).toBe(false);
    const week = await readable((await publishExpiring(w, publicationId, 'Week', { kind: 'after', seconds: 604_800 })).url!);
    expect(week.entry!.edition.expiresAt).toBe(at(week.entry!.edition.createdAt, 604_800));
  });

  test('a time that is not after the entry is created is refused, with nothing stored', async () => {
    const w = await v2World();
    const { publicationId } = await publicationWith(w);
    const revision = (await w.data2('publisher.read', { projectId: w.projectId })).projectRevision;
    const { draft } = await w.data2('draft.create', { projectId: w.projectId, publicationId, expectedRevision: revision, title: 'Late', markdown: '# Late\n\nLate.' });
    const error = await w.error2('edition.prepare', { projectId: w.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url', expires: { kind: 'at', at: '2020-01-01T00:00:00.000Z' } });
    expect(error).toMatchObject({ code: 'INVALID_ARGUMENT', fieldPath: '/params/expires/at', diagnosticCode: 'expires-not-after-created' });
    expect(await refused(w, 'edition.prepare', { projectId: w.projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url', expires: { kind: 'after', seconds: 5 } })).toMatchObject({ code: 'INVALID_ARGUMENT', fieldPath: '/params/expires/seconds' });
  });
});

describe('an entry with expiresAt is an ordinary entry to the store', () => {
  test('backs up, restores in another browser and exports its link there', async () => {
    const w = await v2World();
    const { publicationId } = await publicationWith(w, 604_800);
    const first = await publishExpiring(w, publicationId, 'Kept');
    const second = await publishExpiring(w, publicationId, 'Fades', { kind: 'after', seconds: 86_400 });
    const file = await backup(over(w.store, w.deps), w.projectId);
    const other = over2(await openV2(new IDBFactory(), w.deps.now), w.deps);
    const projectId = (await restoreNew(over(other.store, w.deps), file.bytes)).applied.projectId!;
    for (const edition of [first, second]) {
      const exported = await other.data2('link.export', { projectId, publicationId, editionId: edition.editionId, outputFormat: 'url' });
      const read = await readable(exported.url!);
      expect(read.entry!.hash).toBe(edition.editionId);
      expect(read.entry!.edition.expiresAt).toBeDefined();
    }
    // The original browser exports it too.
    expect((await w.data2('link.export', { projectId: w.projectId, publicationId, editionId: second.editionId, outputFormat: 'url' })).sequence).toBe(2);
  });
});
