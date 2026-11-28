// Build review 32 L1: a read whose merge throws took nothing of what the passkey holds, so nothing may
// be written over it. The read reports a refusal (the act stops) and the session ends (no later tap
// writes without a read). SYNTHETIC: a WebCrypto P-256 key stands in for the passkey, 32 fixed bytes
// for its PRF result, storage is in memory and core is a stub whose merge fails. Nothing here is a
// passkey or a browser.
import { expect, test } from 'bun:test';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  };
}
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: memoryStorage() });
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, writable: true, value: memoryStorage() });
// The session module posts to other tabs; this stand-in drops every message.
Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: class { postMessage() {} addEventListener() {} removeEventListener() {} } });

const { readOwn, stops } = await import('../../apps/web/src/studio/read');
const { sessions } = await import('../../apps/web/src/studio/session');
const { loadPrfInput } = await import('../../apps/web/src/studio/passkey-value');
const { encodeBase64Url, sha256 } = await import('../../packages/protocol/src');
await loadPrfInput();

const profile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' } as Parameters<typeof readOwn>[0];

function der(raw: Uint8Array): Uint8Array {
  const integer = (bytes: Uint8Array) => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    const magnitude = bytes.subarray(start);
    const padded = magnitude[0]! >= 0x80 ? [0, ...magnitude] : [...magnitude];
    return [0x02, padded.length, ...padded];
  };
  const body = [...integer(raw.subarray(0, 32)), ...integer(raw.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

test('L1: a merge that throws ends the session and reports a refusal, so neither this tap nor the next writes', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const key = { keyId: 'k', credentialId: 'AQ', publicKey: { alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! } };
  const answer = (data: unknown) => Promise.resolve({ ok: true, data });
  const merges: string[] = [];
  const service = {
    call: ({ operation }: { operation: string }) => (operation === 'publisher.read' ? answer({ publisher: { credentials: [] }, selectedAuthorityChain: [{ body: { activeKeys: [key] } }], projectRevision: 1 }) : Promise.reject(new Error(operation))),
    call2: ({ operation }: { operation: string }) => {
      if (operation === 'identity.read') return answer({ passkey: 'current', unread: null, publications: 1, unsigned: [] });
      // A transient store failure inside the merge, such as a commit conflict from another tab.
      if (operation === 'value.merge') return merges.push(operation), Promise.reject(new Error('commit conflict'));
      return Promise.reject(new Error(operation));
    },
  };
  const author = { service, projectId: 'p', call: (op: string) => service.call({ operation: op }).then((r) => r.data), call2: (op: string) => service.call2({ operation: op }).then((r) => r.data) };

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: encodeBase64Url(challenge), origin: profile.origin, crossOrigin: false }));
  const authenticatorData = new Uint8Array([...(await sha256(new TextEncoder().encode(profile.rpId))), 0x05, 0, 0, 0, 1]);
  const signed = new Uint8Array([...authenticatorData, ...(await sha256(clientDataJSON))]);
  const signature = der(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed)));
  const assertion = { credentialId: 'AQ', rawId: new Uint8Array([1]), clientDataJSON, authenticatorData, signature, userHandle: null, value: null, challenge, prf: new Uint8Array(32).fill(7), attachment: 'platform' };

  const got = await readOwn(profile, author as unknown as Parameters<typeof readOwn>[1], null, assertion);
  expect(merges).toEqual(['value.merge']);
  expect({ outcome: got.outcome, stops: stops(got) }).toEqual({ outcome: 'refused', stops: true });
  expect(sessions().snapshot('p')).toBeNull();
});
