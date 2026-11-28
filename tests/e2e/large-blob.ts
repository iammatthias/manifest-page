// A synthetic large blob for Chromium's virtual authenticator, which holds only about 1 KB across
// every credential. Installed before any page script, it notes each credential made with the
// largeBlob extension, takes the extension out of each get(), passes the rest to the virtual
// device, and keeps the value in the Studio origin's localStorage under SYNTHETIC_BLOB + credential
// id. A write is `written: true` only for a credential made with the extension and at most `cap`
// bytes, else `written: false`; a read gives the stored `blob`. It stands in for a large synced
// provider (iCloud Keychain, Google Password Manager): synthetic evidence, never a real provider's
// behaviour.
import type { Tab } from './cdp';

export const SYNTHETIC_BLOB = '__synthetic_blob:';
/** Marks a credential as made with the extension: only such a credential takes a write. */
export const SUPPORTED = '__synthetic_blob_supported:';

const shim = (cap: number, refuseWholeOver: number | null) => `(() => {
  if (!globalThis.navigator?.credentials) return;
  const create = navigator.credentials.create.bind(navigator.credentials);
  navigator.credentials.create = async (options) => {
    const made = await create(options);
    if (made && options?.publicKey?.extensions?.largeBlob) localStorage.setItem(${JSON.stringify(SUPPORTED)} + made.id, '1');
    return made;
  };
  const real = navigator.credentials.get.bind(navigator.credentials);
  const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  navigator.credentials.get = async (options) => {
    const asked = options?.publicKey?.extensions?.largeBlob;
    if (!asked) return real(options);
    // Chromium's own check on the request (DESIGN 27.6): the whole get() fails over a write larger than it allows.
    const over = ${refuseWholeOver === null ? 'null' : refuseWholeOver};
    if (over !== null && asked.write && (asked.write.byteLength ?? 0) > over) throw new DOMException("The 'largeBlob' extension's 'write' parameter exceeds the maximum allowed size.", 'NotSupportedError');
    const extensions = { ...options.publicKey.extensions };
    delete extensions.largeBlob;
    const credential = await real({ ...options, publicKey: { ...options.publicKey, extensions } });
    const results = credential.getClientExtensionResults();
    let largeBlob = {};
    if (asked.write) {
      const w = asked.write;
      const bytes = w instanceof ArrayBuffer ? new Uint8Array(w) : new Uint8Array(w.buffer, w.byteOffset, w.byteLength);
      if (bytes.length <= ${cap} && localStorage.getItem(${JSON.stringify(SUPPORTED)} + credential.id)) {
        let text = '';
        for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
        localStorage.setItem(${JSON.stringify(SYNTHETIC_BLOB)} + credential.id, btoa(text));
        largeBlob = { written: true };
      } else largeBlob = { written: false };
    } else if (asked.read) {
      const stored = localStorage.getItem(${JSON.stringify(SYNTHETIC_BLOB)} + credential.id);
      largeBlob = stored ? { blob: unb64(stored).buffer } : {};
    }
    Object.defineProperty(credential, 'getClientExtensionResults', { value: () => ({ ...results, largeBlob }) });
    return credential;
  };
})();`;

/**
 * Installs the synthetic large blob, holding at most `cap` bytes per credential, in every document
 * `tab` opens from now on. With `refuseWholeOver`, a get() whose write is larger fails whole with
 * NotSupportedError, as Chromium's own 2 KB check does.
 */
export const syntheticLargeBlob = (tab: Tab, cap = 131_072, { refuseWholeOver = null }: { refuseWholeOver?: number | null } = {}) =>
  tab.send('Page.addScriptToEvaluateOnNewDocument', { source: shim(cap, refuseWholeOver) });

/** The synthetic values `tab`'s Studio origin holds, by credential id, in key order (localStorage lists its keys in no fixed order, and callers compare them as one string). */
export const syntheticValues = (tab: Tab) =>
  tab.evaluate<Record<string, string>>(`Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith(${JSON.stringify(SYNTHETIC_BLOB)}) || k.startsWith(${JSON.stringify(SUPPORTED)})).sort().map((k) => [k, localStorage.getItem(k)]))`);

/** Puts `values` (syntheticValues of another browser) in `tab`'s Studio origin: the provider's sync. Needs a Studio page open in `tab`. */
export const putSyntheticValues = (tab: Tab, values: Record<string, string>) =>
  tab.evaluate(`(() => { const v = ${JSON.stringify(values)}; for (const k in v) localStorage.setItem(k, v[k]); })()`);
