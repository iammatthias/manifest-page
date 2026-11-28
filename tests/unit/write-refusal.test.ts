// A save whose get() the browser refuses whole for its write's size (DESIGN 27.6, 32.18 N9): the save
// learns the limit only once the same call without the write is answered, as `sign` does, so a quick
// cancel is never taken for a refusal. The browser's credentials are a recording stub, storage is in
// memory, and the session's key comes from 32 fixed bytes standing in for a PRF result. Nothing here
// is a passkey or a browser.
import { describe, expect, test } from 'bun:test';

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
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage() });
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: memoryStorage() });
Object.defineProperty(globalThis, 'document', { configurable: true, value: { hasFocus: () => true } });
// The session module posts to other tabs; this stand-in drops every message.
Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, value: class { postMessage() {} addEventListener() {} removeEventListener() {} } });

/** Each get() the page makes, and whether it carried a write; `answers` decides each in turn. */
const calls: { write: boolean }[] = [];
let answers: Array<'refuse' | 'answer' | 'cancel'> = [];
const credential = { id: 'AQ', type: 'public-key', rawId: new Uint8Array([1]).buffer, response: {}, getClientExtensionResults: () => ({ largeBlob: {} }) };
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    credentials: {
      get: async (options: CredentialRequestOptions) => {
        calls.push({ write: (options.publicKey?.extensions as { largeBlob?: { write?: unknown } } | undefined)?.largeBlob?.write !== undefined });
        const next = answers.shift();
        if (next === 'answer') return credential;
        // A refusal before any sheet, or a person's cancel: the same error, told apart only by what follows.
        throw new DOMException('refused', 'NotAllowedError');
      },
    },
  },
});

const { PasskeyError, armRead, writeOnly } = await import('../../apps/web/src/studio/passkey');
const { capacityOf } = await import('../../apps/web/src/studio/capacity');
const { sessions } = await import('../../apps/web/src/studio/session');
const { deriveValueKey } = await import('../../packages/protocol/src/v2');
const { encodeBase64Url } = await import('../../packages/protocol/src');
const { loadPrfInput } = await import('../../apps/web/src/studio/passkey-value');
await loadPrfInput();

const profile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' } as Parameters<typeof armRead>[0];

/** A save armed under a session this tab holds the key of, with a write larger than any the browser takes whole. */
async function armedSave() {
  const session = await sessions().completeRead('p', { credentialId: 'AQ', keyId: 'k', key: await deriveValueKey(new Uint8Array(32).fill(7)) }, new Uint8Array(32));
  const write = { session: session.id, previous: encodeBase64Url(new Uint8Array(32)), stream: encodeBase64Url(new Uint8Array(4096).fill(1)), name: encodeBase64Url(new Uint8Array(32)) };
  // As armWrite builds it: one credential and no extension until the tap adds the write.
  const options: CredentialRequestOptions = { publicKey: { rpId: profile.rpId, challenge: new Uint8Array(32), allowCredentials: [{ type: 'public-key', id: new Uint8Array([1]) }], userVerification: 'required', extensions: {} } };
  return { options, credentialId: 'AQ', write };
}

const outcomeOf = (run: Promise<unknown>) => run.then(() => null, (error: unknown) => error);

describe('a save the browser refuses whole', () => {
  test('a quick cancel of the write, then a cancel of the call without it: a cancel, and nothing is learned', async () => {
    calls.length = 0;
    answers = ['refuse', 'cancel'];
    const error = await outcomeOf(writeOnly(await armedSave()));
    expect(error).toBeInstanceOf(PasskeyError);
    expect((error as InstanceType<typeof PasskeyError>).reason).toBe('cancelled');
    expect(calls).toEqual([{ write: true }, { write: false }]);
    expect(capacityOf('AQ').browser ?? null).toBeNull();
  });

  test('the call without the write is answered: the limit is learned, and the tap ends "too-large"', async () => {
    calls.length = 0;
    answers = ['refuse', 'answer'];
    const error = await outcomeOf(writeOnly(await armedSave()));
    expect((error as InstanceType<typeof PasskeyError>).reason).toBe('too-large');
    expect(calls).toEqual([{ write: true }, { write: false }]);
    expect(capacityOf('AQ').browser).toBeLessThanOrEqual(2049);
  });
});
