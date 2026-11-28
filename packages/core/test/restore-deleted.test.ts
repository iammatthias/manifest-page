// SYNTHETIC passkeys: software keys stand in for the passkey (see v2/support.ts).
// DESIGN 29.6 and 29.8: a file's deleted list and its rows' deleted marks are unsigned input. A held
// entry is dropped only when a proven head names its deletion, so a file that marks one deleted,
// under an unproven head or under a proven head that does not name it, leaves it here.
import { describe, expect, test } from 'bun:test';
import { backup, restoreNew } from './custody-world';
import { freshV2, mergeFile, resealed } from './backup-support';
import { publishNext2, v2World } from './v2/support';

type Fresh = Awaited<ReturnType<typeof freshV2>>;
const shelfOf = async (b: Fresh, projectId: string) => (await b.side(projectId).data2('publication.list', { projectId, cursor: null, limit: 9 })).items;

async function scene() {
  const w = await v2World();
  const { publicationId } = await w.publication('Notes');
  await publishNext2(w, w.authenticator, publicationId, 'one');
  await publishNext2(w, w.authenticator, publicationId, 'two');
  const early = await backup(w, w.projectId);
  await publishNext2(w, w.authenticator, publicationId, 'three');
  const late = await backup(w, w.projectId);
  const victim = await freshV2(w);
  const projectId = (await restoreNew(victim.caller, early.bytes)).applied.projectId!;
  return { early, late, victim, projectId, publicationId };
}

/** Marks entry 1 deleted everywhere a file can say so: its row, and the deleted list of its log. */
const markFirstDeleted = (body: any, publicationId: string) => {
  const log = body.logs.find((l: any) => l.continuation.head.publicationId === publicationId);
  const rows = body.logRows.find((r: any) => r.publicationId === publicationId);
  const first = rows.rows.find((r: any) => r.sequence === 1);
  first.content = 'deleted';
  log.continuation.deleted = [first.editionHash];
  if (log.proven) log.proven.deleted = [first.editionHash];
  return first.editionHash as string;
};

describe('a file that marks a held entry deleted', () => {
  test('under a proven head that does not name the deletion: the entry stays here', async () => {
    const { late, victim, projectId, publicationId } = await scene();
    const file = await resealed(late, (body) => void markFirstDeleted(body, publicationId));
    const { apply } = await mergeFile(victim.caller, file, projectId);
    const notes = (await shelfOf(victim, projectId)).find((p) => p.publicationId === publicationId)!.log!;
    expect({ applied: apply?.ok, size: notes.size, provenSize: notes.provenSize, deleted: notes.deleted }).toEqual({ applied: true, size: 3, provenSize: 3, deleted: [] });
  });

  test('under an unproven head: the entry stays here', async () => {
    const { late, victim, projectId, publicationId } = await scene();
    const file = await resealed(late, (body: any) => {
      markFirstDeleted(body, publicationId);
      const log = body.logs.find((l: any) => l.continuation.head.publicationId === publicationId);
      log.continuation.authorization = null;
      log.proven = null;
    });
    const { apply } = await mergeFile(victim.caller, file, projectId);
    const notes = (await shelfOf(victim, projectId)).find((p) => p.publicationId === publicationId)!.log!;
    expect({ applied: apply?.ok, size: notes.size, provenSize: notes.provenSize, deleted: notes.deleted }).toEqual({ applied: true, size: 2, provenSize: 2, deleted: [] });
  });
});
