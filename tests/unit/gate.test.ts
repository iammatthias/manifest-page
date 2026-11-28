// The passkey gate's own rules: which key a read asks for first, and that a login is bound to one
// account and lives only in this tab's session storage (DESIGN 33.1, R1).
import { afterEach, expect, test } from 'bun:test';
import { clearLogin, loginOf, markLogin } from '../../apps/web/src/studio/accounts';
import { tabSession, unlockKey, verifyUnlock } from '../../apps/web/src/studio/gate';
import { keyIdOf, type KeyDescriptor } from '../../packages/protocol/src/index';

const key = (keyId: string) => ({ keyId, credentialId: `cred-${keyId}` }) as unknown as KeyDescriptor;

test('unlocking offers the key Studio signs with first: the most recently used active credential, else the first active key', () => {
  expect(unlockKey([key('a'), key('b')], [{ keyId: 'b' }, { keyId: 'a' }])?.keyId).toBe('b');
  expect(unlockKey([key('a'), key('b')], [{ keyId: 'retired' }, { keyId: 'a' }])?.keyId).toBe('a');
  expect(unlockKey([key('a')], [])?.keyId).toBe('a');
  expect(unlockKey([], [{ keyId: 'a' }])).toBeNull();
});

const memory = new Map<string, string>();
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
});
afterEach(() => memory.clear());

test('a login is for one account, by project id, kept in session storage, and Lock forgets it', () => {
  expect(loginOf(tabSession())).toBeNull();
  markLogin(tabSession(), null, 'project-1', 0);
  expect(loginOf(tabSession())).toMatchObject({ projectId: 'project-1', locks: 0 });
  markLogin(tabSession(), null, 'project-2', 0);
  expect([loginOf(tabSession())?.projectId, [...memory.keys()]]).toEqual(['project-2', ['manifest.studio.login']]);
  clearLogin(tabSession());
  expect(loginOf(tabSession())).toBeNull();
});

// SYNTHETIC: WebCrypto P-256 keys stand in for passkeys. Their assertions test the unlock check only.
const PROFILE = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };
const sha = async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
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
async function passkey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicKey = { alg: 'ES256' as const, crv: 'P-256' as const, x: jwk.x!, y: jwk.y! };
  const credentialId = b64(crypto.getRandomValues(new Uint8Array(16)));
  const descriptor = { keyId: await keyIdOf(publicKey), credentialId, publicKey } satisfies KeyDescriptor;
  const assert = async (challenge: Uint8Array, as = credentialId) => {
    const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: b64(challenge), origin: PROFILE.origin, crossOrigin: false }));
    const authenticatorData = new Uint8Array([...(await sha(new TextEncoder().encode(PROFILE.rpId))), 0x05, 0, 0, 0, 1]);
    const signed = new Uint8Array([...authenticatorData, ...(await sha(clientDataJSON))]);
    const signature = der(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed)));
    return { credentialId: as, clientDataJSON, authenticatorData, signature };
  };
  return { descriptor, assert };
}

test('unlock accepts an assertion from any active passkey, checked against the key that answered', async () => {
  const [first, added] = [await passkey(), await passkey()];
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const active = [first.descriptor, added.descriptor];
  const byAdded = await verifyUnlock(await added.assert(challenge), challenge, active, PROFILE);
  expect(byAdded.ok && byAdded.key.keyId).toBe(added.descriptor.keyId);
  const byFirst = await verifyUnlock(await first.assert(challenge), challenge, active, PROFILE);
  expect(byFirst.ok && byFirst.key.keyId).toBe(first.descriptor.keyId);
});

test("unlock refuses another publisher's key, a passkey that is not active, and another challenge", async () => {
  const [mine, theirs] = [await passkey(), await passkey()];
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  // Another key answering under this publisher's credential id: the signature does not verify.
  expect(await verifyUnlock(await theirs.assert(challenge, mine.descriptor.credentialId), challenge, [mine.descriptor], PROFILE)).toEqual({ ok: false, failure: 'signature-invalid' });
  expect(await verifyUnlock(await theirs.assert(challenge), challenge, [mine.descriptor], PROFILE)).toEqual({ ok: false, failure: 'credential-mismatch' });
  const other = crypto.getRandomValues(new Uint8Array(32));
  expect((await verifyUnlock(await mine.assert(other), challenge, [mine.descriptor], PROFILE)).ok).toBe(false);
});
