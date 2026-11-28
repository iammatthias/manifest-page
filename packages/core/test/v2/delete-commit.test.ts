// The delete commit is one store transaction (DESIGN 29.6, MP2-216; fix review 3, R3-5): the signed
// head that names the deletion, the row's mark, the entry's content and its place in `made` are
// stored together or not at all. SYNTHETIC: software keys and a store made to fail, never a real passkey.
import { expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { commitWith, deleteEntry, identityBlob, identityValue, perform, publishNext2, secondBrowser, v2World } from './support';
import { copyOf, itemOf, merge, sealedBy, started, type Browser } from './trust-support';

const made = async (b: Browser, publicationId: string) => {
  const list = await b.store.project(b.projectId as never).deletionsMade(publicationId);
  return list.kind === 'ok' ? list.value : 'unreadable';
};
const named = async (b: Browser, publicationId: string) => {
  const log = await b.store.project(b.projectId as never).loadLog(publicationId);
  return log.kind === 'ok' && log.value ? (log.value.continuation.deleted ?? []) : 'none';
};

/** Makes the log port's `method` throw while `fails(input)` says so, and counts its calls by cause. */
function failing(b: Browser, method: 'pruneEditions' | 'commitLog', fails: (input: { cause?: string; publications?: unknown[] }) => boolean) {
  const calls: (string | undefined)[] = [];
  const store = b.store as unknown as { project: (id: string) => unknown };
  const original = store.project.bind(store);
  store.project = (id: string) => {
    const project = original(id) as { log?: () => unknown };
    const logOf = project.log?.bind(project);
    return new Proxy(project as object, {
      get(target, prop, receiver) {
        if (prop === 'log' && logOf) {
          return () => {
            const port = logOf() as Record<string, unknown>;
            return new Proxy(port, {
              get(t, p, r) {
                if (p === method) {
                  return async (input: { cause?: string; publications?: unknown[] }) => {
                    calls.push(input.cause);
                    if (fails(input)) throw new Error('simulated: the store write failed');
                    return (t[method] as (i: unknown) => unknown).call(t, input);
                  };
                }
                const v = Reflect.get(t, p, r);
                return typeof v === 'function' ? v.bind(t) : v;
              },
            });
          };
        }
        const v = Reflect.get(target, prop, receiver);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
  };
  return calls;
}

async function twoEntries() {
  const a = await v2World();
  const key = a.authenticator;
  const { publicationId } = await started(a, key, 'Zine', 'Z1');
  const z2 = (await publishNext2(a, key, publicationId, 'Secret Z2')).published.editionId;
  await commitWith(a, key, (await a.data2('value.prepareSave', { projectId: a.projectId })).ceremony!);
  return { a: a as typeof a & Browser, key, publicationId, z2 };
}

const exported = (b: Browser, publicationId: string, editionId: string) => b.call2('link.export', { projectId: b.projectId, publicationId, editionId, outputFormat: 'url' });

test('R3-5: a separate prune that fails cannot leave a signed head naming an entry this browser still holds live', async () => {
  const { a, key, publicationId, z2 } = await twoEntries();
  // The second transaction the commit used to make: it fails whenever it is asked to drop a deletion made here.
  const prunes = failing(a, 'pruneEditions', (input) => input.cause === 'deleted-here');
  const { ceremony } = await a.data2('edition.prepareDelete', { projectId: a.projectId, publicationId, editionId: z2 });
  const answer = await a.call2('ceremony.commit', { projectId: a.projectId, ceremonyId: ceremony!.ceremonyId, proof: await perform(key, ceremony!), written: true });
  expect(answer.ok).toBe(true);
  expect(prunes).not.toContain('deleted-here');
  expect((await itemOf(a, publicationId))!.log).toMatchObject({ signed: true, deleted: [2], settingsWait: false });
  expect({ made: await made(a, publicationId), named: await named(a, publicationId), copy: await copyOf(a) }).toEqual({ made: [z2], named: [z2], copy: 'current' });
  expect((await exported(a, publicationId, z2)).ok).toBe(false);
  // The ceremony is released: it cannot be committed again.
  const again = await a.call2('ceremony.commit', { projectId: a.projectId, ceremonyId: ceremony!.ceremonyId, proof: await perform(key, ceremony!), written: true });
  expect(!again.ok && again.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'ceremony-not-found' });
});

test('R3-5: when the one transaction fails nothing is deleted or signed here, the answer says so, the ceremony is released, and a new prompt deletes', async () => {
  const { a, key, publicationId, z2 } = await twoEntries();
  const before = (await itemOf(a, publicationId))!.log!;
  let fail = true;
  // The commit that stores a head fails; the one that only marks the copy stale afterwards (S3) does not.
  failing(a, 'commitLog', (input) => fail && (input.publications ?? []).length > 0);
  const { ceremony } = await a.data2('edition.prepareDelete', { projectId: a.projectId, publicationId, editionId: z2 });
  const proof = await perform(key, ceremony!);
  const refused = await a.call2('ceremony.commit', { projectId: a.projectId, ceremonyId: ceremony!.ceremonyId, proof, written: true });
  expect(refused.ok).toBe(false);
  // The stored head is the one from before: it names no deletion, the row is live, nothing joined `made`, and the entry's link is still made.
  expect((await itemOf(a, publicationId))!.log).toMatchObject({ headHash: before.headHash, revision: before.revision, deleted: [], signed: true });
  expect({ made: await made(a, publicationId), named: await named(a, publicationId) }).toEqual({ made: [], named: [] });
  expect((await exported(a, publicationId, z2)).ok).toBe(true);
  // The prompt wrote the passkey and nothing was committed: the copy is stale, so the next write replaces that value (S3).
  expect(await copyOf(a)).toBe('stale');
  fail = false;
  const again = await a.call2('ceremony.commit', { projectId: a.projectId, ceremonyId: ceremony!.ceremonyId, proof, written: true });
  expect(!again.ok && again.error).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode: 'ceremony-not-found' });
  // Deleting again is one new prompt, and then everything agrees.
  await commitWith(a, key, (await a.data2('edition.prepareDelete', { projectId: a.projectId, publicationId, editionId: z2 })).ceremony!);
  expect((await itemOf(a, publicationId))!.log).toMatchObject({ deleted: [2], signed: true });
  expect({ made: await made(a, publicationId), named: await named(a, publicationId), copy: await copyOf(a) }).toEqual({ made: [z2], named: [z2], copy: 'current' });
  expect((await exported(a, publicationId, z2)).ok).toBe(false);
});

test('a deletion signed on another device arrives vouched: it is applied when the value arrives, nothing is shown, and it never joins the deletions made here', async () => {
  const { a, key, publicationId, z2 } = await twoEntries();
  const b = (await secondBrowser(a)) as Browser;
  await merge(b, identityBlob(a));
  await deleteEntry(a, key, publicationId, z2);
  // rule 1, DESIGN 32.4: the head naming the deletion arrives vouched, so it is signed state. B used to hold the deletion
  // unsigned and keep the entry; now it drops the entry when the value arrives (cause `signed-deletion`).
  const merged = await merge(b, identityBlob(a));
  expect(merged.ok && merged.data.deleted).toBe(1);
  expect((await itemOf(b, publicationId))!.log).toMatchObject({ standing: 'vouched', deleted: [2], unsigned: null });
  expect({ made: await made(b, publicationId), named: await named(b, publicationId) }).toEqual({ made: [], named: [z2] });
  expect((await exported(b, publicationId, z2)).ok).toBe(false);
  // Nothing waits to be shown before the next signature.
  expect(await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId })).not.toHaveProperty('accept');
});

test('rule 3, path: a key holder writes the head naming the deletion with no vouch (`sealedBy`, 32.19 part 6): the deletion accepted unsigned is dropped in the transaction that stores the head naming it, and never joins the deletions made here', async () => {
  const { a, key, publicationId, z2 } = await twoEntries();
  const b = (await secondBrowser(a)) as Browser;
  await merge(b, identityBlob(a));
  await deleteEntry(a, key, publicationId, z2);
  // The value A's delete wrote, with the vouch of its head removed: the head names the deletion and nothing stands behind it.
  // An honest path that brings an unsigned deletion over a held proven head was not reachable here: a backup merged into a
  // project that holds the head keeps its own signed head, and after a retirement this browser's own signing key is the retired one.
  const honest = await identityValue(a);
  const unvouched = await sealedBy(encodeBase64Url(key.credentialId), { ...honest, publications: honest.publications.map((p) => ({ ...p, vouchers: null })) });
  await merge(b, unvouched);
  // B holds the deletion unsigned and keeps the entry.
  expect((await itemOf(b, publicationId))!.log).toMatchObject({ deleted: [], unsigned: { deleted: [z2] } });
  expect((await exported(b, publicationId, z2)).ok).toBe(true);
  const { accept } = (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId })) as { accept: string };
  const { ceremony } = await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId, acceptUnsigned: accept });
  // Any separate prune fails from here on: the commit must not need one.
  const prunes = failing(b, 'pruneEditions', () => true);
  const answer = await b.call2('ceremony.commit', { projectId: b.projectId, ceremonyId: ceremony!.ceremonyId, proof: await perform(key, ceremony!), written: true });
  expect(answer.ok).toBe(true);
  expect(prunes).toEqual([]);
  expect((await itemOf(b, publicationId))!.log).toMatchObject({ signed: true, deleted: [2], unsigned: null });
  expect({ made: await made(b, publicationId), named: await named(b, publicationId) }).toEqual({ made: [], named: [z2] });
  expect((await exported(b, publicationId, z2)).ok).toBe(false);
});
