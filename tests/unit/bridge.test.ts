// The browser bridge's rules, checked with a recording dispatch in place of the author service.
import { describe, expect, test } from 'bun:test';
import { bridgeCall, type Envelope, type Performed } from '../../apps/web/src/bridge/bridge';

const meta = (overrides: object = {}) => ({ surfaces: ['studio' as const], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' as const, ...overrides });
const requestId = '7f3c1e2a-4b5d-4e6f-8a9b-0c1d2e3f4a5b';

/** What the service's edition.prepare hands out: a ceremony with the whole value to write. */
const CEREMONY = { ceremonyId: 'c1', kind: 'publish', publicationId: 'p1', credentialId: 'k1', challenge: 'AA', input: { purpose: 'publication-head', commitmentHash: 'h', keyId: 'k', nonce: 'n' }, write: 'BgAB' };

function bridge(options: { approve?: () => Promise<'approved' | 'declined'>; perform?: (request: { ceremony: unknown }) => Promise<Performed>; readFirst?: () => Promise<Performed> } = {}, firstPrepare: 'read-needed' | 'ceremony' = 'ceremony') {
  const seen: unknown[] = [];
  let prepares = 0;
  const mutations: string[] = [];
  const call = bridgeCall({
    surface: 'studio',
    operations: [
      { name: 'draft.read', meta: meta() },
      { name: 'draft.write', meta: meta({ persistentMutation: true }) },
      { name: 'edition.prepare', meta: meta() },
      { name: 'edition.publish', meta: meta({ persistentMutation: true, requiresPasskey: true, interactionRequirement: 'signer-policy' }) },
      { name: 'ceremony.commit', meta: meta({ persistentMutation: true, requiresPasskey: true, interactionRequirement: 'signer-policy' }) },
    ],
    dispatch: async (request) => {
      seen.push(request);
      const { operation } = request as { operation: string };
      // After a page load core prepares no write until the passkey is read (MP2-227).
      if (operation === 'edition.prepare' && prepares++ === 0 && firstPrepare === 'read-needed') {
        return { apiVersion: 1, operation, requestId, ok: false, error: { code: 'STALE_PREPARATION', message: 'read first', retryable: true, fieldPath: null, diagnosticCode: 'read-needed', resolution: null, limitDetails: null } } satisfies Envelope;
      }
      const data = operation === 'edition.prepare' ? { preparationId: 'prep1', ceremony: CEREMONY } : {};
      return { apiVersion: 1, operation, requestId, ok: true, data } satisfies Envelope;
    },
    onMutation: (operation) => mutations.push(operation),
    ...options,
  });
  return { call, seen, mutations };
}

describe('browser bridge', () => {
  test('an operation this surface does not offer fails at /operation without reaching the service', async () => {
    const { call, seen } = bridge();
    const response = (await call({ apiVersion: 1, operation: 'library.remove', requestId, params: {} })) as Envelope & { ok: false; error: { code: string; fieldPath: string } };
    expect(response.error).toMatchObject({ code: 'INVALID_ARGUMENT', fieldPath: '/operation' });
    expect(seen).toHaveLength(0);
  });

  test('a signer-policy operation without an approval path answers INTERACTION_REQUIRED and signs nothing', async () => {
    const { call, seen } = bridge();
    const response = (await call({ apiVersion: 1, operation: 'edition.publish', requestId, params: {} })) as Envelope & { ok: false; error: { code: string; resolution: string } };
    expect(response.error).toMatchObject({ code: 'INTERACTION_REQUIRED', resolution: 'approve-in-studio' });
    expect(seen).toHaveLength(0);
  });

  test('a declined review signs nothing; an approved one reaches the service', async () => {
    const declined = bridge({ approve: async () => 'declined' });
    expect(((await declined.call({ apiVersion: 1, operation: 'edition.publish', requestId, params: {} })) as Envelope & { error: { code: string } }).error.code).toBe('PASSKEY_CANCELLED');
    expect(declined.seen).toHaveLength(0);
    const approved = bridge({ approve: async () => 'approved' });
    expect((await approved.call({ apiVersion: 1, operation: 'edition.publish', requestId, params: {} })).ok).toBe(true);
    expect(approved.seen).toHaveLength(1);
  });

  test('a script cannot accept unsigned input for the person: acceptUnsigned is refused before the service (DESIGN 29.3 item 4)', async () => {
    const { call, seen } = bridge();
    const response = (await call({ apiVersion: 1, operation: 'edition.prepare', requestId, params: { projectId: 'p', acceptUnsigned: 'h' } })) as Envelope & { ok: false; error: { code: string; fieldPath: string; diagnosticCode: string } };
    expect(response.error).toMatchObject({ code: 'INVALID_ARGUMENT', fieldPath: '/params/acceptUnsigned', diagnosticCode: 'caller-accept' });
    expect(seen).toHaveLength(0);
  });

  test('a ceremony handed out over the bridge carries no value to write', async () => {
    const { call } = bridge();
    const prepared = (await call({ apiVersion: 1, operation: 'edition.prepare', requestId, params: {} })) as Envelope & { data: { ceremony: Omit<typeof CEREMONY, 'write'> & { write: string | null } } };
    expect(prepared.data.ceremony).toEqual({ ...CEREMONY, write: null });
  });

  test('a prepare that needs the passkey read first gets the review, whose tap reads it; then the prepare runs again, and its ceremony carries no write (B1)', async () => {
    let reads = 0;
    const { call, seen } = bridge({ readFirst: async () => (reads++, { kind: 'performed', proof: null, written: null }) }, 'read-needed');
    const response = (await call({ apiVersion: 1, operation: 'edition.prepare', requestId, params: { draftId: 'd' } })) as Envelope & { ok: true; data: { ceremony: { write: unknown } } };
    expect(reads).toBe(1);
    expect(seen).toHaveLength(2);
    expect(response.ok).toBe(true);
    expect(response.data.ceremony.write).toBeNull();
  });

  test('a declined read review answers PASSKEY_CANCELLED and prepares nothing more; with no review the answer is read-needed as it is', async () => {
    const declined = bridge({ readFirst: async () => ({ kind: 'declined' }) }, 'read-needed');
    const answer = (await declined.call({ apiVersion: 1, operation: 'edition.prepare', requestId, params: { draftId: 'd' } })) as Envelope & { error: { code: string } };
    expect(answer.error.code).toBe('PASSKEY_CANCELLED');
    expect(declined.seen).toHaveLength(1);
    const none = bridge({}, 'read-needed');
    expect(((await none.call({ apiVersion: 1, operation: 'edition.prepare', requestId, params: { draftId: 'd' } })) as Envelope & { error: { diagnosticCode: string } }).error.diagnosticCode).toBe('read-needed');
  });

  test("a caller's own proof or written flag is refused before any review", async () => {
    let asked = 0;
    const { call, seen } = bridge({ perform: async () => (asked++, { kind: 'declined' }), approve: async () => (asked++, 'approved') });
    await call({ apiVersion: 1, operation: 'edition.prepare', requestId, params: {} });
    for (const [operation, params] of [
      ['edition.publish', { preparationId: 'prep1', ceremonyId: 'c1', proof: {} }],
      ['ceremony.commit', { ceremonyId: 'c1', written: true }],
    ] as const) {
      const refused = (await call({ apiVersion: 1, operation, requestId, params })) as Envelope & { error: { code: string; diagnosticCode: string } };
      expect(refused.error).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'caller-proof' });
    }
    expect(asked).toBe(0);
    expect(seen).toHaveLength(1);
  });

  test('a commit is reviewed with the ceremony the service made, and the page’s own prompt supplies the proof', async () => {
    const reviewed: unknown[] = [];
    const { call, seen } = bridge({ perform: async ({ ceremony }) => (reviewed.push(ceremony), { kind: 'performed', proof: { signed: 'here' }, written: true }) });
    await call({ apiVersion: 1, operation: 'edition.prepare', requestId, params: {} });
    expect((await call({ apiVersion: 1, operation: 'edition.publish', requestId, params: { preparationId: 'prep1', ceremonyId: 'c1' } })).ok).toBe(true);
    expect(reviewed).toEqual([CEREMONY]);
    expect(seen[1]).toMatchObject({ operation: 'edition.publish', params: { preparationId: 'prep1', ceremonyId: 'c1', proof: { signed: 'here' }, written: true } });
  });

  test('a declined review reaches neither the passkey nor the service', async () => {
    const { call, seen } = bridge({ perform: async () => ({ kind: 'declined' }) });
    await call({ apiVersion: 1, operation: 'edition.prepare', requestId, params: {} });
    const declined = (await call({ apiVersion: 1, operation: 'edition.publish', requestId, params: { preparationId: 'prep1', ceremonyId: 'c1' } })) as Envelope & { error: { code: string; message: string } };
    expect(declined.error).toMatchObject({ code: 'PASSKEY_CANCELLED', message: 'The review was declined. Nothing was signed or written.' });
    expect(seen).toHaveLength(1);
  });

  test('a ceremony this bridge did not hand out, or one of another preparation or operation, is refused before any review', async () => {
    let asked = 0;
    const { call, seen } = bridge({ perform: async () => (asked++, { kind: 'declined' }) });
    const unknown = (await call({ apiVersion: 1, operation: 'edition.publish', requestId, params: { preparationId: 'prep1', ceremonyId: 'c1' } })) as Envelope & { error: { code: string } };
    expect(unknown.error.code).toBe('STALE_PREPARATION');
    await call({ apiVersion: 1, operation: 'edition.prepare', requestId, params: {} });
    for (const [operation, params] of [
      ['edition.publish', { preparationId: 'prep2', ceremonyId: 'c1' }],
      ['ceremony.commit', { ceremonyId: 'c1' }],
    ] as const) {
      expect(((await call({ apiVersion: 1, operation, requestId, params })) as Envelope & { error: { code: string } }).error.code).toBe('STALE_PREPARATION');
    }
    expect(asked).toBe(0);
    expect(seen).toHaveLength(1);
  });

  test('the request reaches the service as plain JSON: functions are gone', async () => {
    const { call, seen } = bridge();
    await call({ apiVersion: 1, operation: 'draft.read', requestId, params: { projectId: 'x', run: () => 1 } });
    expect(seen[0]).toEqual({ apiVersion: 1, operation: 'draft.read', requestId, params: { projectId: 'x' } });
  });

  test('a request that is not JSON data fails INVALID_ARGUMENT', async () => {
    const { call } = bridge();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(((await call(cyclic)) as Envelope & { error: { code: string } }).error.code).toBe('INVALID_ARGUMENT');
  });

  test('a successful mutation tells the page, a read does not', async () => {
    const { call, mutations } = bridge();
    await call({ apiVersion: 1, operation: 'draft.read', requestId, params: {} });
    await call({ apiVersion: 1, operation: 'draft.write', requestId, params: {} });
    expect(mutations).toEqual(['draft.write']);
  });
});
