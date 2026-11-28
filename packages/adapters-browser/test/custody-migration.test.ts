// Schema version 3 adds the custody stores. A database written by the version 2 build (main
// before this change, and the owner's live test data) opens with every value intact, and the
// new stores work at once.
import { describe, expect, test } from 'bun:test';
import { IDBFactory } from 'fake-indexeddb';
import { openStudio, studioMigrations } from '../src';
import { draftInput, founded, value } from './fixtures';

describe('opening a version 2 database at version 3', () => {
  test('keeps the project, publisher and drafts, and reads them through the custody methods', async () => {
    const factory = new IDBFactory();
    const v2 = value(await openStudio({ factory, channel: null, migrations: studioMigrations.slice(0, 2) }));
    const { projectId, publisher } = value(await v2.commitFoundedPublisher(await founded(), { project: 'new', label: 'Press' }));
    value(await v2.project(projectId).saveDraft(draftInput(null), null));
    const before = value(await v2.project(projectId).load());
    v2.close();

    const v3 = value(await openStudio({ factory, channel: null }));
    expect(value(await v3.project(projectId).load())).toEqual(before);
    const archive = value(await v3.readArchive(projectId))!;
    expect(archive.publisher).toEqual(publisher);
    expect(archive.drafts).toHaveLength(1);
    expect(archive.authorities.map((a) => a.hash)).toEqual([publisher.selectedAuthorityHash]);
    expect(value(await v3.loadPendingCredential(projectId))).toBeNull();
    v3.close();
  });
});
