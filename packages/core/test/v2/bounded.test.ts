// SYNTHETIC signer and synthetic PRF outputs: see ../software-authenticator.ts and ./session.ts. A publish writes a bounded amount whatever
// the history: one row, the new records and one state, and its link stays near 4,000 characters
// (DESIGN.md PC3). Also measures the Continuation's size.
import { describe, expect, test } from 'bun:test';
import type { StudioStore } from '@manifest/adapters-browser';
import { canonicalize, encodeBase64Url, keyIdOf, type JsonValue } from '@manifest/protocol';
import { ENVELOPE_BYTES } from '@manifest/protocol/v2';
import type { LogCommit } from '../../src';
import { reservedHeadProof } from '../../src/v2/link';
import { appendLeaf } from '../../src/v2/state';
import { deleteEntry, identityBlob, opened, publishText, readable, v2World, identityValue } from './support';

describe('bounded publishing', () => {
  test('the 301st edition writes one row, its records and one state, reads only the rows its passkey value can hold, lists an old deleted entry, and its link is under 4,000 characters', async () => {
    const commits: LogCommit[] = [];
    let rowReads = 0;
    const wrapStore = (store: StudioStore) =>
      new Proxy(store, {
        get(target, key, receiver) {
          if (key !== 'project') return Reflect.get(target, key, receiver);
          return (projectId: Parameters<StudioStore['project']>[0]) => {
            const project = target.project(projectId);
            const commit = project.commitLog.bind(project);
            const readRows = project.readRows.bind(project);
            project.commitLog = (input) => (commits.push(input as LogCommit), commit(input));
            project.readRows = async (...args) => {
              const read = await readRows(...args);
              if (read.kind === 'ok') rowReads += read.value.length;
              return read;
            };
            return project;
          };
        },
      });
    const w = await v2World({ wrapStore, host: { pointerBudget: 900 } });
    const { publicationId } = await w.publication('Field Notes');
    const key = w.authenticator;
    const draft = await w.draft(publicationId);
    const issues: string[] = [];
    for (let i = 1; i <= 300; i++) issues.push((await publishText(w, key, draft.id, `Issue ${i}`, `# Issue ${i}\n\nA walk of ${i} miles along the river.`)).editionId);
    // An entry far below the newest run is deleted: the value lists it without reading the history.
    await deleteEntry(w, key, publicationId, issues[4]!);
    commits.length = 0;
    rowReads = 0;

    const last = await publishText(w, key, draft.id, 'Issue 301', '# Issue 301\n\nThe last walk of the year, to the estuary and back.');
    expect(commits).toHaveLength(1);
    expect(commits[0]!.publications).toHaveLength(1);
    const [commit] = commits[0]!.publications;
    expect(commit!.rows).toEqual([{ sequence: 301, editionHash: last.editionId }]);
    expect(commit!.records.map(({ record }) => record.kind).sort()).toEqual(['document', 'edition']);
    expect(commit!.state.continuation.edge).toHaveLength(5); // 301 = 256 + 32 + 8 + 4 + 1
    // The identity row moves one serial: nothing else is written.
    expect(commits[0]!.identity.row).toMatchObject({ closed: [], passkey: 'current' });
    expect(commits[0]!.remove).toBeUndefined();
    // The value carries the newest editions: at the 900-byte capacity, the 81-byte envelope off, at most 819 / 32 of them are read, whatever the history.
    // budget: was Math.ceil(900 / 32) = 29, now Math.ceil((900 - ENVELOPE_BYTES) / 32) = 26 (DESIGN 32.19 part 1).
    expect(rowReads).toBeLessThanOrEqual(Math.ceil((900 - ENVELOPE_BYTES) / 32));
    expect((await identityValue(w)).publications[0]!.deleted).toEqual([issues[4]!]);
    expect(last.urlCharacters!).toBeLessThan(4000);
    const read = await readable(last.url!);
    expect([read.entry?.sequence, read.size]).toEqual([301, 301]);
    console.log(`edition 301 of 301: ${last.urlCharacters} URL characters, ${last.compressedByteLength} compressed bytes, continuation ${canonicalize(commit!.state.continuation as unknown as JsonValue).length} B`);
  }, 120_000);

  test('the Continuation stays small: measured with a real-size reserved proof at 1, 200 and 2,000 editions', async () => {
    const w = await v2World();
    const { publicationId } = await w.publication('Field Notes');
    const passkey = w.authenticator;
    const draft = await w.draft(publicationId);
    const { headHash } = await publishText(w, passkey, draft.id, 'One');
    const [state] = (await w.store.project(w.projectId).listLogs()).kind === 'ok' ? ((await w.store.project(w.projectId).listLogs()) as { value: import('../../src').PublicationLogState[] }).value : [];
    const key = { keyId: await keyIdOf(passkey.publicKey), credentialId: encodeBase64Url(passkey.credentialId), publicKey: passkey.publicKey };
    const sizes: Record<number, number> = {};
    for (const n of [1, 200, 2000]) {
      let edge: string[] = [];
      let root = '';
      for (let i = 0; i < n; i++) ({ edge, root } = await appendLeaf(i, edge, encodeBase64Url(new Uint8Array(32).fill(i % 251))));
      const head = { ...state!.continuation.head, size: n, root, revision: n };
      const authorization = await reservedHeadProof(headHash, key);
      const continuation = { ...state!.continuation, head, authorization, edge, newest: encodeBase64Url(new Uint8Array(32).fill(7)) };
      sizes[n] = canonicalize(continuation as unknown as JsonValue).length;
    }
    console.log(`Continuation canonical JSON bytes: ${JSON.stringify(sizes)}`);
    expect(sizes[2000]! - sizes[1]!).toBeLessThan(17 * 46);
    expect(sizes[2000]!).toBeLessThan(3400);
  });
});
