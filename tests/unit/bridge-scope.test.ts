// DESIGN 33.6 (M2), 33.8 (L1), N3, N4, N7, unit 5: Studio's bridge reaches only the account the tab is
// logged into. A real author service over the real browser store (fake-indexeddb) holds two accounts,
// A and B; the bridge's service runs over oneProjectStore as Studio's page sets it up. The requests are
// the recorded API fixtures (tests/api-fixtures), with their project id replaced. SOFTWARE KEYS: no
// approval in these key histories is a real assertion; nothing is a passkey, a provider or a device.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IDBFactory, IDBKeyRange } from '../../packages/adapters-browser/node_modules/fake-indexeddb';
import { openStudio, studioMigrationsV2, type StudioStore } from '../../packages/adapters-browser/src';
import { AuthorService, oneProjectStore } from '../../packages/core/src';
import { compileInProcess } from '../../packages/core/src/in-process';
import { encodeBase64Url, foundPublisher } from '../../packages/protocol/src';
import { NO_VALUE, deriveValueKey, valueDigest } from '../../packages/protocol/src/v2';
import { bridgeCall, type Envelope } from '../../apps/web/src/bridge/bridge';
import { studioDispatch, studioOperations } from '../../apps/web/src/bridge/studio';
import { softwareCredentials } from '../../packages/core/test/software-credentials';
import { publishNext2, restoredAccount, v2World } from '../../packages/core/test/v2/support';
import type { LocalId } from '../../packages/adapters-browser/src/storage/local-data';

// Browsers provide IDBKeyRange globally; Bun does not.
globalThis.IDBKeyRange ??= IDBKeyRange;

const ROOT = join(import.meta.dir, '..', '..');
const profile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };
const MISSING = '6a3c9b5e-1d2f-4a7b-8c9d-0e1f2a3b4c5d';

/** The first recorded request of every operation whose params name a project, format 2's where both formats recorded one. */
function recorded(): Map<string, Record<string, unknown>> {
  const found = new Map<string, Record<string, unknown>>();
  for (const dir of ['tests/api-fixtures/v2', 'tests/api-fixtures']) {
    for (const file of readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.json'))) {
      const { operation, cases } = JSON.parse(readFileSync(join(ROOT, dir, file), 'utf8')) as { operation: string; cases: { request: { params?: Record<string, unknown> } }[] };
      const params = cases.map((c) => c.request.params).find((p) => p && typeof p === 'object' && 'projectId' in p);
      if (params && !found.has(operation)) found.set(operation, params);
    }
  }
  return found;
}

async function account(store: StudioStore) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const { publisher, authority } = await foundPublisher({ alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! }, crypto.getRandomValues(new Uint8Array(16)), '2026-11-25T10:00:00.000Z');
  const committed = await store.commitFoundedPublisher({ publisher, certificate: { body: authority, approvals: [] }, userHandle: encodeBase64Url(new Uint8Array(32).fill(2)), displayLabel: '', credential: { label: '', transports: [] } }, { project: 'new', label: '' });
  if (committed.kind !== 'ok') throw new Error(JSON.stringify(committed));
  return { projectId: committed.value.projectId, key: publisher.foundingKey };
}

/** Studio's page as write.ts sets it up: the bridge's own service over the view of the account the tab shows, and the bridge's hooks recording what they were asked. */
async function page() {
  const opened = await openStudio({ factory: new IDBFactory(), channel: null, migrations: studioMigrationsV2 });
  if (opened.kind !== 'ok') throw new Error('no store');
  const store = opened.value;
  const [first, second] = [await account(store), await account(store)];
  const [a, b] = [first.projectId, second.projectId];
  const state = { open: a as string | null };
  // A session for A's passkey, as a read of it would leave (SYNTHETIC key check), so A's prepares carry a write and hand out a ceremony.
  const sealKey = await deriveValueKey(new Uint8Array(32).fill(4));
  const snapshot = { id: 'session-a', credentialId: first.key.credentialId, keyId: first.key.keyId, keyCheck: sealKey.keyCheck, digest: await valueDigest(NO_VALUE) };
  const session = { session: (projectId: string) => (projectId === a ? snapshot : null), verify: async () => false };
  const credentials = { create: async () => Promise.reject(new Error('no passkey here')), get: async () => Promise.reject(new Error('no passkey here')) };
  const deps = { store, signer: async () => Promise.reject(new Error('version 2 never asks')), compile: compileInProcess, profile, readerOrigin: 'https://manifest.page', now: () => new Date().toISOString(), random: (n: number) => crypto.getRandomValues(new Uint8Array(n)), credentials, session } as unknown as ConstructorParameters<typeof AuthorService>[0];
  const bridged = new AuthorService({ ...deps, store: oneProjectStore(store, () => state.open) });
  const asked: { approved: string[]; performed: string[]; dispatched: Record<string, unknown>[] } = { approved: [], performed: [], dispatched: [] };
  // What reaches the bridge's service, after Studio's own changes to it.
  const dispatch = studioDispatch({ call: (r: unknown) => (asked.dispatched.push(r as Record<string, unknown>), bridged.call(r)) } as unknown as AuthorService);
  const call = bridgeCall({
    surface: 'studio',
    operations: studioOperations(bridged),
    dispatch,
    approve: async ({ operation }) => (asked.approved.push(operation), 'approved'),
    perform: async ({ operation }) => (asked.performed.push(operation), { kind: 'declined' }),
    scope: async (projectId) => projectId === state.open && (await store.listProjects()).kind === 'ok' && (await store.project(projectId as LocalId).load()).kind === 'ok' && ((await store.project(projectId as LocalId).load()) as { value: unknown }).value !== null,
  });
  const request = (operation: string, params: Record<string, unknown>) => call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
  return { store, a, b, state, asked, request, offered: new Set(studioOperations(bridged).map((o) => o.name)) };
}

const answer = (envelope: Envelope) => ({ ...envelope, requestId: '' });

describe('33.8, L1: over the bridge another account is a project that does not exist', () => {
  test('every operation on the bridge that names a project answers another account’s id exactly as an id no project has, and changes nothing of it', async () => {
    const { store, b, asked, request, offered } = await page();
    const before = await store.readArchive(b);
    const compared: string[] = [];
    for (const [operation, params] of recorded()) {
      if (!offered.has(operation)) continue;
      const theirs = answer(await request(operation, { ...params, projectId: b }));
      const none = answer(await request(operation, { ...params, projectId: MISSING }));
      expect([operation, theirs]).toEqual([operation, none]);
      compared.push(operation);
    }
    // The comparison reached every operation on the bridge that takes a project, signer-policy ones included.
    expect(compared.length).toBeGreaterThanOrEqual(30);
    expect(compared).toEqual(expect.arrayContaining(['publisher.read', 'draft.list', 'project.export', 'publisher.addCredential', 'publisher.retireCredential', 'value.merge', 'edition.prepare']));
    // No approval dialog was shown and no prompt made for another account or a missing one (N4, M2).
    expect([asked.approved, asked.performed]).toEqual([[], []]);
    expect(await store.readArchive(b)).toEqual(before);
  });

  test('project.list lists the open account alone', async () => {
    const { a, request } = await page();
    const listed = (await request('project.list', { cursor: null, limit: 50 })) as Envelope & { data: { items: { projectId: string }[] } };
    expect(listed.data.items.map((p) => p.projectId)).toEqual([a]);
  });
});

describe('33.8, F1: over the bridge another account’s hashes are hashes nothing holds', () => {
  test('every operation that takes a hash answers each of another account’s, under the open account, exactly as a hash nothing holds', async () => {
    // Account A publishes here; account B, published elsewhere with an image, is restored here as a project of its own.
    const credentials = softwareCredentials();
    const w = await v2World({ host: { credentials: credentials.port } });
    await credentials.adopt(w.authenticator);
    const zine = await w.publication('Zine');
    const { published } = await publishNext2(w, w.authenticator, zine.publicationId, 'A1');
    const b = await restoredAccount(new AuthorService(w.deps));
    const own = await w.data('publisher.read', { projectId: w.projectId });
    const bridged = new AuthorService({ ...w.deps, store: oneProjectStore(w.store, () => w.projectId) });
    const performed: string[] = [];
    const call = bridgeCall({
      surface: 'studio',
      operations: studioOperations(bridged),
      dispatch: studioDispatch(bridged),
      approve: async () => 'approved',
      perform: async ({ operation }) => (performed.push(operation), { kind: 'declined' }),
      scope: async (projectId) => projectId === w.projectId,
    });
    const request = async (operation: string, params: Record<string, unknown>) => answer(await call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params }));
    // Each recorded request with A's own value in every field A has one for, so a hash is checked against A's own data.
    const mine: Record<string, unknown> = { projectId: w.projectId, expectedRevision: own.projectRevision, publicationId: zine.publicationId, editionId: published.editionId, publisherId: w.publisherId, expectedAuthorityHash: own.publisher!.selectedAuthorityHash, keyId: own.publisher!.credentials[0]!.keyId };
    const theirs = [...Object.values(b.records), b.authority, b.publicationId, b.publisherId];
    const none = encodeBase64Url(new Uint8Array(32).fill(7));
    const offered = new Set(studioOperations(bridged).map((o) => o.name));
    const compared: string[] = [];
    for (const [operation, params] of recorded()) {
      if (!offered.has(operation)) continue;
      const base = Object.fromEntries(Object.entries(params).map(([field, value]) => [field, field in mine ? mine[field] : value]));
      for (const field of Object.keys(params).filter((f) => f !== 'projectId' && /^[A-Za-z0-9_-]{43}$/.test(String(params[f])))) {
        const nothing = await request(operation, { ...base, [field]: none });
        for (const hash of theirs) expect([operation, field, await request(operation, { ...base, [field]: hash })]).toEqual([operation, field, nothing]);
        compared.push(`${operation} ${field}`);
      }
    }
    expect(compared).toEqual(expect.arrayContaining(['link.export editionId', 'asset.read assetHash', 'edition.prepareDelete editionId', 'edition.delete editionId', 'publisher.addCredential expectedAuthorityHash', 'publisher.retireCredential keyId']));
    expect(performed).toEqual([]);
  });
});

describe('N3 and N7: the bridge neither removes an account nor makes one', () => {
  test('project.delete is not offered, and the open account stays', async () => {
    const { store, a, request } = await page();
    const refused = (await request('project.delete', { projectId: a, expectedRevision: 1, scopeDigest: encodeBase64Url(new Uint8Array(32)) })) as Envelope & { error: { diagnosticCode: string } };
    expect(refused.error.diagnosticCode).toBe('not-on-this-surface');
    expect((await store.listProjects()).kind === 'ok' && (await store.listProjects() as { value: unknown[] }).value).toHaveLength(2);
  });

  test('project.import with strategy new adds no project, even of the open account’s own backup', async () => {
    const { store, a, request } = await page();
    const exported = (await request('project.export', { projectId: a, expectedRevision: 1 })) as Envelope & { data: { bytes: string } };
    const params = { bytes: exported.data.bytes, destinationProjectId: null, expectedRevision: 0, strategy: 'new' };
    const preview = (await request('project.import', { ...params, mode: 'preview', previewDigest: null })) as Envelope & { data?: { previewDigest: string } };
    const applied = await request('project.import', { ...params, mode: 'apply', previewDigest: preview.data?.previewDigest ?? encodeBase64Url(new Uint8Array(32)) });
    expect(applied.ok).toBe(false);
    expect(((await store.listProjects()) as { value: unknown[] }).value).toHaveLength(2);
  });
});

describe('N4 and M2: the account is checked before any dialog or prompt', () => {
  test('a passkey the bridge adds to the open account is approved and named by Studio, never by the script', async () => {
    const { a, asked, request } = await page();
    await request('publisher.addCredential', { projectId: a, publisherId: encodeBase64Url(new Uint8Array(32)), expectedRevision: 1, expectedAuthorityHash: encodeBase64Url(new Uint8Array(32)), label: 'Pick me in the sheet' });
    expect(asked.approved).toEqual(['publisher.addCredential']);
    const sent = asked.dispatched.find((r) => r['operation'] === 'publisher.addCredential');
    expect((sent?.['params'] as { label?: string } | undefined)?.label).toMatch(/^manifest\.page · .* · passkey 2$/);
  });

  test('F3: a commit naming a project other than its ceremony’s is refused before any prompt, the same for another account as for a missing id', async () => {
    const { a, b, asked, request } = await page();
    const prepared = (await request('value.prepareSave', { projectId: a })) as Envelope & { data: { ceremony: { ceremonyId: string } | null } };
    const ceremonyId = prepared.data.ceremony!.ceremonyId;
    const [theirs, none] = [answer(await request('ceremony.commit', { projectId: b, ceremonyId })), answer(await request('ceremony.commit', { projectId: MISSING, ceremonyId }))];
    expect(asked.performed).toEqual([]);
    expect(theirs).toEqual(none);
    expect(theirs).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT', diagnosticCode: 'project-not-found' } });
    // The ceremony still commits under its own project.
    await request('ceremony.commit', { projectId: a, ceremonyId });
    expect(asked.performed).toEqual(['ceremony.commit']);
  });

  test('a ceremony handed out for the open account prompts nothing once the tab is logged into another, or the account is gone', async () => {
    const { store, a, b, state, asked, request } = await page();
    const prepared = (await request('value.prepareSave', { projectId: a })) as Envelope & { data: { ceremony: { ceremonyId: string } | null } };
    const ceremonyId = prepared.data.ceremony!.ceremonyId;
    const commit = { projectId: a, ceremonyId };
    state.open = b;
    expect(((await request('ceremony.commit', commit)) as Envelope & { error: { diagnosticCode: string } }).error.diagnosticCode).toBe('project-not-found');
    state.open = null;
    expect(((await request('ceremony.commit', commit)) as Envelope & { error: { diagnosticCode: string } }).error.diagnosticCode).toBe('project-not-found');
    expect(asked.performed).toEqual([]);
    state.open = a;
    await request('ceremony.commit', commit);
    expect(asked.performed).toEqual(['ceremony.commit']);
    // Removed in another tab while this one still shows it: refused before the prompt.
    const again = (await request('value.prepareSave', { projectId: a })) as Envelope & { data: { ceremony: { ceremonyId: string } } };
    const { revision } = ((await store.listProjects()) as { value: { id: string; revision: number }[] }).value.find((p) => p.id === a)!;
    await store.deleteProject(a, revision);
    expect(((await request('ceremony.commit', { projectId: a, ceremonyId: again.data.ceremony.ceremonyId })) as Envelope & { error: { diagnosticCode: string } }).error.diagnosticCode).toBe('project-not-found');
    expect(asked.performed).toEqual(['ceremony.commit']);
  });
});
