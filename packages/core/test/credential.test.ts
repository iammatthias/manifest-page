// SYNTHETIC passkeys: software keys on simulated devices (software-credentials.ts).
//
// publisher.addCredential and publisher.retireCredential: the prompts each asks for and in which
// order, every cancel point and its retry, the refusals made before any prompt, and that the
// editions signed after a change carry the new history while earlier ones still verify.
import { describe, expect, test } from 'bun:test';
import { keyIdOf } from '@manifest/protocol';
import { keyHistory } from '../src/key-history';
import { defaultSelection, inspect, verified, world, type World } from './harness';
import { softwareCredentials, type SoftwareCredentials } from './software-credentials';

async function setup() {
  const credentials = softwareCredentials();
  const w = await world({ host: { credentials: credentials.port } });
  await credentials.adopt(w.authenticator);
  w.signer.respond = credentials.signer;
  return { w, credentials, foundingKeyId: await keyIdOf(w.authenticator.publicKey) };
}

async function guard(w: World) {
  const read = await w.data('publisher.read', { projectId: w.projectId });
  return { projectId: w.projectId, publisherId: w.publisherId, expectedRevision: read.projectRevision, expectedAuthorityHash: read.publisher!.selectedAuthorityHash };
}

const add = async (w: World, label = 'Security key') => w.call('publisher.addCredential', { ...(await guard(w)), label });
const retire = async (w: World, keyId: string) => w.call('publisher.retireCredential', { ...(await guard(w)), keyId });

async function read(w: World) {
  const { publisher, selectedAuthorityChain, projectRevision } = await w.data('publisher.read', { projectId: w.projectId });
  return { publisher: publisher!, chain: selectedAuthorityChain, projectRevision, keys: keyHistory(publisher, selectedAuthorityChain) };
}

/** Publishes a new edition after the last one and returns its share link. */
async function publishNext(w: World, publicationId: string, text: string) {
  const draft = await w.draft(publicationId, `# ${text}\n\n${text}.`, text);
  const hasHead = (await w.data('publication.list', { projectId: w.projectId, cursor: null, limit: 50 })).items.some((p) => p.head !== null);
  const selection = hasHead ? await w.service.continuingSelection(w.projectId, { includeContent: true }) : defaultSelection();
  const prepared = await w.ready(draft.id, { selection });
  const published = await w.publish(prepared.preparationId);
  if (!published.ok) throw new Error(`publish failed: ${JSON.stringify(published.error)}`);
  return published.data;
}

const proves = (c: SoftwareCredentials) => c.calls.map((call) => (call.kind === 'create' ? 'create' : `${call.purpose}`));

describe('publisher.addCredential', () => {
  test('creates the passkey, has it accept, has the active key authorize, and commits epoch one', async () => {
    const { w, credentials, foundingKeyId } = await setup();
    const before = await read(w);
    const added = await add(w, 'Phone');
    if (!added.ok) throw new Error(JSON.stringify(added.error));
    expect(proves(credentials)).toEqual(['create', 'key-accept', 'authority']);
    const after = await read(w);
    expect(added.data.epoch).toBe(1);
    expect(added.data.authorityChain).toEqual(after.chain);
    expect(after.chain).toHaveLength(2);
    expect(after.projectRevision).toBe(before.projectRevision + 1);
    expect(after.keys.map((k) => [k.active, k.founding, k.usedLast, k.label])).toEqual([
      [true, true, true, 'Synthetic key'],
      [true, false, false, 'Phone'],
    ]);
    expect(after.keys[0]!.keyId).toBe(foundingKeyId);
    expect(after.keys[1]!.addedAt).toBe(after.chain[1]!.body.createdAt);
  });

  test('the next edition carries the new history and verifies; the earlier one still verifies', async () => {
    const { w } = await setup();
    const { publicationId } = await w.publication();
    const first = await publishNext(w, publicationId, 'Before');
    expect((await add(w)).ok).toBe(true);
    const second = await publishNext(w, publicationId, 'After');
    const inspected = verified(await inspect({ form: 'url', url: second.url! }));
    expect(inspected.verified.bundle.authorityChain).toHaveLength(2);
    expect(verified(await inspect({ form: 'url', url: first.url! })).verified.bundle.authorityChain).toHaveLength(1);
  });

  test('a cancelled creation adds nothing and leaves no pending passkey', async () => {
    const { w, credentials } = await setup();
    const before = await read(w);
    credentials.queue('cancel');
    const failed = await add(w);
    expect(failed.ok ? null : [failed.error.code, failed.error.diagnosticCode, failed.error.retryable]).toEqual(['PASSKEY_CANCELLED', 'creation-cancelled', true]);
    expect(await read(w)).toEqual(before);
    expect(await w.store.loadPendingCredential(w.projectId)).toEqual({ kind: 'ok', value: null });
  });

  for (const [point, outcomes, diagnostic] of [
    ['the new passkey', ['ok', 'cancel'], 'new-passkey-cancelled'],
    ['the approving passkey', ['ok', 'ok', 'cancel'], 'approval-cancelled'],
  ] as const) {
    test(`a cancel at ${point} keeps the created passkey, and the retry finishes with it without creating another`, async () => {
      const { w, credentials } = await setup();
      const before = await read(w);
      credentials.queue(...outcomes);
      const failed = await add(w);
      expect(failed.ok ? null : [failed.error.code, failed.error.diagnosticCode]).toEqual(['PASSKEY_CANCELLED', diagnostic]);
      expect(await read(w)).toEqual(before);
      const pending = await w.store.loadPendingCredential(w.projectId);
      if (pending.kind !== 'ok' || !pending.value) throw new Error('expected a pending passkey');

      credentials.calls.length = 0;
      const retried = await add(w);
      if (!retried.ok) throw new Error(JSON.stringify(retried.error));
      expect(proves(credentials)).toEqual(['key-accept', 'authority']);
      expect((await read(w)).keys.map((k) => k.keyId)).toContain(pending.value.key.keyId);
      expect(await w.store.loadPendingCredential(w.projectId)).toEqual({ kind: 'ok', value: null });
    });
  }

  test('when the pending passkey does not confirm on the retry, it is set aside and the next attempt makes a new one', async () => {
    const { w, credentials } = await setup();
    credentials.queue('ok', 'cancel');
    await add(w);
    credentials.queue('unavailable');
    const dropped = await add(w);
    expect(dropped.ok ? null : [dropped.error.code, dropped.error.diagnosticCode]).toEqual(['PASSKEY_UNAVAILABLE', 'pending-credential-dropped']);
    expect(await w.store.loadPendingCredential(w.projectId)).toEqual({ kind: 'ok', value: null });
    credentials.calls.length = 0;
    expect((await add(w)).ok).toBe(true);
    expect(proves(credentials)).toEqual(['create', 'key-accept', 'authority']);
    expect((await read(w)).keys.filter((k) => k.active)).toHaveLength(2);
  });

  test('stale guards fail before any prompt', async () => {
    const { w, credentials } = await setup();
    const expected = await guard(w);
    const staleRevision = await w.error('publisher.addCredential', { ...expected, expectedRevision: expected.expectedRevision + 1, label: '' });
    expect([staleRevision.code, staleRevision.fieldPath]).toEqual(['STALE_REVISION', '/params/expectedRevision']);
    const staleAuthority = await w.error('publisher.addCredential', { ...expected, expectedAuthorityHash: 'A'.repeat(43), label: '' });
    expect([staleAuthority.code, staleAuthority.fieldPath]).toEqual(['STALE_REVISION', '/params/expectedAuthorityHash']);
    expect(credentials.calls).toEqual([]);
  });

  test('a ninth active passkey is refused before any prompt', async () => {
    const { w, credentials } = await setup();
    for (let i = 0; i < 7; i++) expect((await add(w, `Key ${i}`)).ok).toBe(true);
    credentials.calls.length = 0;
    const refused = await add(w);
    expect(refused.ok ? null : [refused.error.code, refused.error.diagnosticCode, refused.error.limitDetails?.allowed]).toEqual(['SIZE_LIMIT', 'active-key-limit', 8]);
    expect(credentials.calls).toEqual([]);
  });

  test('after 32 changes, a further change is refused with the policy limit and the publisher still signs', async () => {
    const { w, credentials, foundingKeyId } = await setup();
    let extra: string | null = null;
    for (let change = 0; change < 32; change++) {
      if (extra === null) {
        const added = await add(w);
        if (!added.ok) throw new Error(JSON.stringify(added.error));
        extra = added.data.authorityChain.at(-1)!.body.activeKeys.find((k) => k.keyId !== foundingKeyId)!.keyId;
      } else {
        expect((await retire(w, extra)).ok).toBe(true);
        extra = null;
      }
    }
    expect((await read(w)).chain).toHaveLength(33);
    credentials.calls.length = 0;
    const refused = await add(w);
    expect(refused.ok ? null : [refused.error.code, refused.error.diagnosticCode]).toEqual(['SIZE_LIMIT', 'authority-transition-limit']);
    expect(credentials.calls).toEqual([]);
    const { publicationId } = await w.publication();
    const published = await publishNext(w, publicationId, 'Still signing');
    expect(verified(await inspect({ form: 'url', url: published.url! })).verified.bundle.authorityChain).toHaveLength(33);
  });

  test('a host without a credential provider reports the operations unavailable', async () => {
    const w = await world();
    expect(w.service.describe().filter((d) => d.name.startsWith('publisher.') && !d.available).map((d) => d.name)).toEqual(['publisher.addCredential', 'publisher.retireCredential']);
    const failed = await w.error('publisher.addCredential', { ...(await guard(w)), label: '' });
    expect(failed.code).toBe('PASSKEY_UNAVAILABLE');
  });

  test('a preparation made before the change is stale after it', async () => {
    const { w } = await setup();
    const { publicationId } = await w.publication();
    const draft = await w.draft(publicationId);
    const prepared = await w.ready(draft.id);
    expect((await add(w)).ok).toBe(true);
    const stale = await w.publish(prepared.preparationId);
    expect(stale.ok ? null : stale.error.code).toBe('STALE_PREPARATION');
  });
});

describe('publisher.retireCredential', () => {
  test('another active key authorizes, the next edition is signed by the remaining key, and earlier editions stay valid', async () => {
    const { w, credentials, foundingKeyId } = await setup();
    const { publicationId } = await w.publication();
    const first = await publishNext(w, publicationId, 'One');
    const added = await add(w);
    if (!added.ok) throw new Error(JSON.stringify(added.error));
    const second = added.data.authorityChain[1]!.body.activeKeys.find((k) => k.keyId !== foundingKeyId)!.keyId;

    // The founding device is lost; the remaining passkey retires it.
    await credentials.lose(w.authenticator);
    credentials.calls.length = 0;
    const retired = await retire(w, foundingKeyId);
    if (!retired.ok) throw new Error(JSON.stringify(retired.error));
    expect(credentials.calls).toEqual([{ kind: 'prove', purpose: 'authority', keyId: second }]);
    const after = await read(w);
    expect(after.keys.map((k) => [k.shortId.length, k.active, k.usedLast, k.retiredAt !== null])).toEqual([
      [14, true, true, false],
      [14, false, false, true],
    ]);

    const third = await publishNext(w, publicationId, 'Three');
    const inspected = verified(await inspect({ form: 'url', url: third.url! }));
    expect(inspected.verified.bundle.authorization.keyId).toBe(second);
    expect(inspected.verified.bundle.authorityChain).toHaveLength(3);
    expect(verified(await inspect({ form: 'url', url: first.url! })).verified.bundle.authorization.keyId).toBe(foundingKeyId);
  });

  test('the only active passkey cannot be retired, and an unknown key is refused, both before any prompt', async () => {
    const { w, credentials, foundingKeyId } = await setup();
    const last = await w.error('publisher.retireCredential', { ...(await guard(w)), keyId: foundingKeyId });
    expect([last.code, last.diagnosticCode]).toEqual(['INVALID_ARGUMENT', 'last-active-key']);
    const unknown = await w.error('publisher.retireCredential', { ...(await guard(w)), keyId: 'A'.repeat(43) });
    expect([unknown.code, unknown.diagnosticCode]).toEqual(['INVALID_ARGUMENT', 'key-not-active']);
    expect(credentials.calls).toEqual([]);
  });

  test('a cancelled authorization removes nothing, and the retry succeeds', async () => {
    const { w, credentials, foundingKeyId } = await setup();
    expect((await add(w)).ok).toBe(true);
    const before = await read(w);
    credentials.queue('cancel');
    const failed = await retire(w, foundingKeyId);
    expect(failed.ok ? null : [failed.error.code, failed.error.diagnosticCode]).toEqual(['PASSKEY_CANCELLED', 'authorization-cancelled']);
    expect(await read(w)).toEqual(before);
    expect((await retire(w, foundingKeyId)).ok).toBe(true);
    expect((await read(w)).keys.filter((k) => k.active)).toHaveLength(1);
  });
});
