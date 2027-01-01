// A get() whose write Chromium refuses for its size (the owner's post of 2026-11-29: "NotSupportedError:
// The 'largeBlob' extension's 'write' parameter exceeds the maximum allowed size (2kb)"). A signature
// (publish, rename, delete) still completes, and a Save learns the limit with no sheet, whatever the
// timing and focus of the refusal. The browser's credentials are a recording stub that throws that
// error for any write over 2,048 bytes; storage is in memory; the session's key comes from 32 fixed
// bytes standing in for a PRF result. Nothing here is a passkey or a browser.
import { describe, expect, test } from 'bun:test';
import type { ChallengeInput } from '../../packages/protocol/src';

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
let focused = true;
Object.defineProperty(globalThis, 'document', { configurable: true, value: { hasFocus: () => focused } });
Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, value: class { postMessage() {} addEventListener() {} removeEventListener() {} } });

/** Each get() the page makes and the size of its write (0: none). */
const calls: number[] = [];
/** How long the browser takes to refuse: Chromium's check is quick, but nothing promises it. */
let refusalDelayMs = 0;
const bytes = (n: number) => new Uint8Array(n).buffer;
const credential = {
  id: 'AQ',
  type: 'public-key',
  rawId: new Uint8Array([1]).buffer,
  response: { clientDataJSON: bytes(8), authenticatorData: bytes(37), signature: bytes(70), userHandle: null },
  getClientExtensionResults: () => ({}),
};
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    credentials: {
      get: async (options: CredentialRequestOptions) => {
        const write = (options.publicKey?.extensions as { largeBlob?: { write?: Uint8Array } } | undefined)?.largeBlob?.write;
        calls.push(write?.byteLength ?? 0);
        if (write && write.byteLength > 2048) {
          await Bun.sleep(refusalDelayMs);
          throw new DOMException("The 'largeBlob' extension's 'write' parameter exceeds the maximum allowed size (2kb)", 'NotSupportedError');
        }
        return credential;
      },
    },
  },
});

const { PasskeyError, armRead, sign, writeOnly } = await import('../../apps/web/src/studio/passkey');
const { capacityOf, saveCapacity } = await import('../../apps/web/src/studio/capacity');
const { BLOB_WRITE_LIMIT } = await import('../../apps/web/src/studio/local-keys');
const { sessions } = await import('../../apps/web/src/studio/session');
const { deriveValueKey } = await import('../../packages/protocol/src/v2');
const { encodeBase64Url } = await import('../../packages/protocol/src');
const { loadPrfInput } = await import('../../apps/web/src/studio/passkey-value');
await loadPrfInput();

const profile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' } as Parameters<typeof armRead>[0];

/** A write of `size` bytes armed under a session this tab holds the key of: the stream is sealed at the tap, adding the envelope. */
async function prepared(size = 4096) {
  const session = await sessions().completeRead('p', { credentialId: 'AQ', keyId: 'k', key: await deriveValueKey(new Uint8Array(32).fill(7)) }, new Uint8Array(32));
  const write = { session: session.id, previous: encodeBase64Url(new Uint8Array(32)), stream: encodeBase64Url(new Uint8Array(size).fill(1)), name: encodeBase64Url(new Uint8Array(32)) };
  const options: CredentialRequestOptions = { publicKey: { rpId: profile.rpId, challenge: new Uint8Array(32), allowCredentials: [{ type: 'public-key', id: new Uint8Array([1]) }], userVerification: 'required', extensions: {} } };
  return { options, credentialId: 'AQ', write };
}

/** A fresh browser: nothing learned of the passkey or its limit. */
function fresh(at: { focused?: boolean; delayMs?: number } = {}) {
  localStorage.clear();
  calls.length = 0;
  focused = at.focused ?? true;
  refusalDelayMs = at.delayMs ?? 0;
}

const INPUT: ChallengeInput = { purpose: 'snapshot', commitmentHash: 'synthetic', keyId: 'k', nonce: 'n' };
const signed = async (size = 4096) => sign({ ...(await prepared(size)), input: INPUT });

describe('a signature whose write is refused for its size', () => {
  for (const [name, at] of [
    ['quick, with focus', {}],
    ['without focus (the second prompt of a pair)', { focused: false }],
    ['slow (after 400 ms)', { delayMs: 450 }],
  ] as const) {
    test(`${name}: signed without the write, and the limit learned`, async () => {
      fresh(at);
      const outcome = await signed();
      expect(outcome.proof.signature).toBeString();
      expect(outcome.asked).toBe(false);
      expect(calls.length).toBe(2);
      expect(calls[0]).toBeGreaterThan(2048);
      expect(calls[1]).toBe(0);
      expect(capacityOf('AQ').browser).toBeLessThanOrEqual(2049);
      expect(localStorage.getItem(BLOB_WRITE_LIMIT)).not.toBeNull();
    });
  }

  test('no larger than a value this browser saw the passkey hold: still signed', async () => {
    fresh();
    saveCapacity('AQ', { proven: 64 * 1024, refused: null, last: null });
    const outcome = await signed();
    expect(outcome.proof.signature).toBeString();
    expect(calls.map((n) => n > 0)).toEqual([true, false]);
  });

  test('once learned, the next write is offered under the limit: one call', async () => {
    fresh();
    await signed();
    calls.length = 0;
    await signed(1024);
    expect(calls.length).toBe(1);
  });
});

describe('a Save whose write is refused for its size', () => {
  test('one call and no sheet: the limit is learned and the tap ends "too-large"', async () => {
    fresh({ focused: false, delayMs: 450 });
    const error = await writeOnly(await prepared()).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(PasskeyError);
    expect((error as InstanceType<typeof PasskeyError>).reason).toBe('too-large');
    expect(calls.length).toBe(1);
    expect(capacityOf('AQ').browser).toBeLessThanOrEqual(2049);
  });
});
