// SYNTHETIC passkeys: packages/core/test/software-credentials.ts.
//
// Studio's backup and restore client (apps/web/src/studio/backup.ts) over a real author service
// and IndexedDB store: the states and sentences a screen shows.
import { describe, expect, test } from 'bun:test';
import { applyRestore, BACKUP_COPY, backupFile, blockedMessage, downloadBackup, previewRestore } from '../../apps/web/src/studio/backup';
import { waitingOf } from '../../apps/web/src/studio/signin';
import { browser, contents, custodyWorld, publishNext } from '../../packages/core/test/custody-world';
import { decodeBase64Url, encodeBase64Url, foundPublisher } from '../../packages/protocol/src';
import { PROFILE, softwareAuthenticator } from '../../packages/core/test/software-authenticator';
import type { StudioStore } from '../../packages/adapters-browser/src';

async function writer() {
  const { w } = await custodyWorld();
  const { publicationId } = await w.publication();
  await publishNext(w, w.projectId, publicationId, 'River');
  return w;
}

const fileOf = async (w: Awaited<ReturnType<typeof writer>>) => {
  const file = await backupFile(w.service, w.projectId);
  if ('error' in file) throw new Error(file.error.message);
  return file;
};

describe('downloadBackup', () => {
  test('makes the file, hands it to the save step and says where it went', async () => {
    const w = await writer();
    const saved: string[] = [];
    const state = await downloadBackup(w.service, w.projectId, (bytes, filename) => void saved.push(`${filename}:${bytes.length}`));
    expect(state.kind).toBe('saved');
    if (state.kind !== 'saved') return;
    expect(saved).toEqual([`${state.filename}:${state.byteLength}`]);
    expect(state.message).toBe(`Saved ${state.filename}.`);
  });

  test('an unknown project fails with a sentence, and nothing is saved', async () => {
    const w = await writer();
    const state = await downloadBackup(w.service, '00000000-0000-4000-8000-000000000000', () => {
      throw new Error('must not save');
    });
    expect(state).toMatchObject({ kind: 'failed', message: 'The backup could not be made. Try again.' });
  });
});

describe('previewRestore and applyRestore', () => {
  test('in a new browser: a new project, what the file holds, then the restore', async () => {
    const w = await writer();
    const file = await fileOf(w);
    const other = await browser(w);
    const preview = await previewRestore(other.service, new Blob([file.bytes as Uint8Array<ArrayBuffer>]), PROFILE);
    if (preview.kind !== 'ready') throw new Error(preview.message);
    expect(preview).toMatchObject({ canRestore: true, strategy: 'new', destinationProjectId: null, blocking: [], notes: [] });
    expect(preview.lines).toEqual(['1 draft', '1 publication', BACKUP_COPY.asNew]);
    expect(await other.store.listProjects()).toEqual({ kind: 'ok', value: [] });
    const restored = await applyRestore(other.service, preview);
    if (restored.kind !== 'restored') throw new Error(restored.message);
    expect(restored.publisherId).toBe(w.publisherId);
    expect(await contents(other, restored.projectId)).toEqual(await contents(w, w.projectId));
  });

  test('where the publisher already is, it restores into that project', async () => {
    const w = await writer();
    const file = await fileOf(w);
    const preview = await previewRestore(w.service, new Blob([file.bytes as Uint8Array<ArrayBuffer>]), PROFILE);
    if (preview.kind !== 'ready') throw new Error(preview.message);
    expect(preview).toMatchObject({ strategy: 'merge', destinationProjectId: w.projectId, canRestore: true });
    expect(preview.lines.at(-1)).toBe(BACKUP_COPY.intoExisting);
    expect((await applyRestore(w.service, preview)).kind).toBe('restored');
  });

  test('a damaged or oversized file is refused with a sentence and nothing changes', async () => {
    const w = await writer();
    const file = await fileOf(w);
    const other = await browser(w);
    const damaged = await previewRestore(other.service, new Blob([file.bytes.subarray(0, 300) as Uint8Array<ArrayBuffer>]), PROFILE);
    expect(damaged).toMatchObject({ kind: 'refused', message: 'This file is not a Studio backup, or it is damaged. Nothing was changed.' });
    const huge = await previewRestore(other.service, new Blob([new Uint8Array(41 * 1024 * 1024)]), PROFILE);
    expect(huge).toMatchObject({ kind: 'refused', error: null, message: 'This file is larger than a backup can be (40 MB). Nothing was changed.' });
    expect(await other.store.listProjects()).toEqual({ kind: 'ok', value: [] });
  });

  test('a restore whose project changed after the preview is refused and asks for the file again', async () => {
    const w = await writer();
    const file = await fileOf(w);
    const preview = await previewRestore(w.service, new Blob([file.bytes as Uint8Array<ArrayBuffer>]), PROFILE);
    if (preview.kind !== 'ready') throw new Error(preview.message);
    const { revision } = await w.data('project.open', { projectId: w.projectId });
    await w.data('draft.create', { projectId: w.projectId, publicationId: null, expectedRevision: revision, title: '', markdown: '' });
    expect(await applyRestore(w.service, preview)).toMatchObject({ kind: 'failed', message: 'Studio changed in another tab. Choose the file again.' });
  });
});

describe('DESIGN 33.9, S1: a backup whose key history names a passkey another publisher here holds (Codex accounts F3)', () => {
  /** Founds another publisher in `store` on a fresh key that carries `credentialId`, as a file or L5's double membership would. */
  async function anotherAccount(store: StudioStore, credentialId: string) {
    const key = await softwareAuthenticator();
    const { publisher, authority } = await foundPublisher(key.publicKey, decodeBase64Url(credentialId), '2026-11-26T10:00:00.000Z');
    const committed = await store.commitFoundedPublisher({ publisher, certificate: { body: authority, approvals: [] }, userHandle: encodeBase64Url(new Uint8Array(32).fill(3)), displayLabel: '', credential: { label: '', transports: [] } }, { project: 'new', label: '' });
    if (committed.kind !== 'ok') throw new Error(JSON.stringify(committed));
  }
  /** C holds A at epoch 0; another browser adds X to A, and A's backup from there names X. */
  async function world() {
    const w = await writer();
    const early = await fileOf(w);
    const read = await w.data('publisher.read', { projectId: w.projectId });
    const held = new Set(read.selectedAuthorityChain.flatMap((c) => c.body.activeKeys.map((k) => k.credentialId)));
    const added = await w.data('publisher.addCredential', { projectId: w.projectId, publisherId: w.publisherId, expectedRevision: read.projectRevision, expectedAuthorityHash: read.publisher!.selectedAuthorityHash, label: 'Phone' });
    const x = added.authorityChain.at(-1)!.body.activeKeys.find((k) => !held.has(k.credentialId))!.credentialId;
    const late = new Blob([(await fileOf(w)).bytes as Uint8Array<ArrayBuffer>]);
    const c = await browser(w);
    const restored = await previewRestore(c.service, new Blob([early.bytes as Uint8Array<ArrayBuffer>]), PROFILE);
    if (restored.kind !== 'ready' || (await applyRestore(c.service, restored)).kind !== 'restored') throw new Error('A was not restored in C');
    return { c, x, late };
  }
  const SHARED = 'Another publisher here uses this passkey. Use another browser profile for it.';

  test('the preview says so before Restore, and nothing changes', async () => {
    const { c, x, late } = await world();
    await anotherAccount(c.store, x);
    expect(await previewRestore(c.service, late, PROFILE)).toMatchObject({ kind: 'refused', message: SHARED });
    expect((await c.store.listProjects()).kind === 'ok' && (await c.store.listProjects() as { value: unknown[] }).value.length).toBe(2);
  });

  test('a restore the commit refuses for it says the same, not "changed in another tab"', async () => {
    const { c, x, late } = await world();
    const preview = await previewRestore(c.service, late, PROFILE);
    if (preview.kind !== 'ready') throw new Error(preview.message);
    await anotherAccount(c.store, x);
    expect(await applyRestore(c.service, preview)).toMatchObject({ kind: 'failed', message: SHARED });
  });
});

test('a key list that drops this browser\'s passkey and two key lists that differ are told apart (core\'s two authority conflicts)', () => {
  const conflict = (message: string) => ({ kind: 'authority' as const, localId: null, identity: null, message });
  expect(blockedMessage(conflict('This backup removes the passkey this browser signs with. Nothing was changed.'))).toBe('This backup does not list the passkey this browser uses. Nothing was changed.');
  expect(blockedMessage(conflict('The backup and this browser changed the passkeys in different ways. Choose which history to keep before restoring.'))).toBe('The passkeys changed both here and in this backup. Nothing was changed.');
});

describe('DESIGN 33.4: a backup chosen on a gate that holds no account waits, and names its publisher and history', () => {
  test('the claim a waiting backup hands the login is the publisher and selected key history core restores', async () => {
    const w = await writer();
    const file = await fileOf(w);
    const other = await browser(w);
    const preview = await previewRestore(other.service, new Blob([file.bytes as Uint8Array<ArrayBuffer>]), PROFILE);
    if (preview.kind !== 'ready') throw new Error(preview.message);
    const waiting = await waitingOf(preview, { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' });
    const { publisher, selectedAuthorityChain } = await w.data('publisher.read', { projectId: w.projectId });
    expect(waiting.publisherId).toBe(publisher!.publisherId);
    expect(waiting.claim?.publisher.publisherId).toBe(publisher!.publisherId);
    expect(waiting.claim?.chain).toEqual(selectedAuthorityChain);
    // Nothing was written in the browser that chose it.
    expect(await other.store.listProjects()).toEqual({ kind: 'ok', value: [] });
  });
});
