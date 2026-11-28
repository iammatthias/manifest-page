// SYNTHETIC passkeys: packages/core/test/software-credentials.ts and software-authenticator.ts.
//
// DESIGN 33.7: removing one account of several (apps/web/src/studio/remove-account.ts `forgetAccount`)
// over a real author service and IndexedDB store, with this page's localStorage in memory.
import { describe, expect, test } from 'bun:test';
import type { StudioStore } from '../../packages/adapters-browser/src';
import { encodeBase64Url, foundPublisher } from '../../packages/protocol/src';
import { forgetAccount } from '../../apps/web/src/studio/remove-account';
import { PIN_PREFIX } from '../../apps/web/src/studio/local-keys';
import { mayAsk, notePasskey, passkeyNote } from '../../apps/web/src/studio/passkey-note';
import { custodyWorld } from '../../packages/core/test/custody-world';
import { softwareAuthenticator } from '../../packages/core/test/software-authenticator';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  };
}

/** `store`, with its next `deleteProject` held until `release` is called. `reached` resolves when it is asked. */
function pausedDelete(store: StudioStore) {
  let reach!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const held = new Promise<void>((resolve) => (release = resolve));
  const paused = new Proxy(store, {
    get(target, key) {
      if (key === 'deleteProject') return async (...args: Parameters<StudioStore['deleteProject']>) => (reach(), await held, target.deleteProject(...args));
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { paused, reached, release };
}

describe('33.7: removing one account of several', () => {
  test('a passkey another account added while the removal ran keeps its records, pin and made-here (Codex accounts F1)', async () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage() });
    // B is the world's account; A is founded beside it in the same store, on a passkey of its own.
    const { w } = await custodyWorld();
    const a = await softwareAuthenticator();
    const founded = await foundPublisher(a.publicKey, a.credentialId, '2026-11-26T10:00:00.000Z');
    const committed = await w.store.commitFoundedPublisher({ publisher: founded.publisher, certificate: { body: founded.authority, approvals: [] }, userHandle: encodeBase64Url(new Uint8Array(32).fill(3)), displayLabel: '', credential: { label: '', transports: [] } }, { project: 'new', label: '' });
    if (committed.kind !== 'ok') throw new Error(JSON.stringify(committed));
    const aProject = committed.value.projectId;
    const aCredential = encodeBase64Url(a.credentialId);
    notePasskey(aCredential, { made: aProject });
    localStorage.setItem(PIN_PREFIX + aCredential, 'pin a');

    // A's removal is paused at its deletion; meanwhile B's add of X commits and records X here, as the Passkeys dialog does.
    const { paused, reached, release } = pausedDelete(w.store);
    const removal = forgetAccount(paused, w.service, aProject);
    await reached;
    const read = await w.data('publisher.read', { projectId: w.projectId });
    const added = await w.data('publisher.addCredential', { projectId: w.projectId, publisherId: w.publisherId, expectedRevision: read.projectRevision, expectedAuthorityHash: read.publisher!.selectedAuthorityHash, label: 'Phone' });
    const held = new Set(read.selectedAuthorityChain.flatMap((c) => c.body.activeKeys.map((k) => k.credentialId)));
    expect(held.size).toBe(1);
    const x = added.authorityChain.at(-1)!.body.activeKeys.find((k) => !held.has(k.credentialId))!.credentialId;
    notePasskey(x, { made: w.projectId, name: 'Field Notes', handle: 'hx' });
    localStorage.setItem(PIN_PREFIX + x, 'pin x');
    expect(mayAsk(x, w.projectId)).toBe(true);
    release();

    expect(await removal).toEqual({ kind: 'removed' });
    expect(passkeyNote(x)).toEqual({ made: w.projectId, name: 'Field Notes', handle: 'hx' });
    expect(localStorage.getItem(PIN_PREFIX + x)).toBe('pin x');
    expect(mayAsk(x, w.projectId)).toBe(true);
    // A's own passkey records went with it.
    expect([passkeyNote(aCredential), localStorage.getItem(PIN_PREFIX + aCredential)]).toEqual([{}, null]);
  });
});
