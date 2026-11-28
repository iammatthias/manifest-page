// Counts passkey prompts and measures tap to prompt. Installed before any page script and after any
// other credential shim (so it wraps the page's own call), it records every
// navigator.credentials.create() and get(): which kind, how many credentials it allows, whether it
// reads or writes a value, and the milliseconds from the last trusted tap (the click or pointerup
// event's own timeStamp) to the call, and the bytes of any value it asks to write. The list survives reloads in the tab's sessionStorage.
// VIRTUAL AUTHENTICATOR EVIDENCE when used with Chromium's virtual device: it counts the calls a page
// makes, not what a real passkey sheet shows.
import type { Tab } from './cdp';

export const PROMPTS = '__prompts';

export type Prompt = {
  kind: 'create' | 'get';
  /** allowCredentials length; 0 for a discoverable get or a create. */
  allowed: number;
  write: boolean;
  read: boolean;
  /** Milliseconds from the last trusted tap to the call, or null when no tap came first. */
  sinceTap: number | null;
  /** The user.name a create() asked for. */
  name: string | null;
  /** The bytes of the value a get() asked to write, or null when it wrote none. */
  writeBytes: number | null;
  /** Whether the call asked the PRF (`prf.eval`): a create() and a read only (DESIGN 32.19 part 3). */
  prf: boolean;
};

const shim = `(() => {
  if (!globalThis.navigator?.credentials) return;
  const KEY = ${JSON.stringify(PROMPTS)};
  let lastTap = null;
  const tap = (event) => { if (event.isTrusted) lastTap = event.timeStamp; };
  addEventListener('pointerup', tap, true);
  addEventListener('click', tap, true);
  addEventListener('keydown', (event) => { if (event.isTrusted && (event.key === 'Enter' || event.key === ' ')) lastTap = event.timeStamp; }, true);
  const note = (entry) => {
    try {
      const list = JSON.parse(sessionStorage.getItem(KEY) || '[]');
      list.push(entry);
      sessionStorage.setItem(KEY, JSON.stringify(list));
    } catch {}
  };
  const since = () => (lastTap === null ? null : Math.round((performance.now() - lastTap) * 10) / 10);
  const create = navigator.credentials.create.bind(navigator.credentials);
  navigator.credentials.create = (options) => {
    note({ kind: 'create', allowed: 0, write: false, read: false, sinceTap: since(), name: options?.publicKey?.user?.name ?? null, writeBytes: null, prf: !!options?.publicKey?.extensions?.prf });
    lastTap = null;
    return create(options);
  };
  const get = navigator.credentials.get.bind(navigator.credentials);
  navigator.credentials.get = (options) => {
    const blob = options?.publicKey?.extensions?.largeBlob ?? {};
    note({ kind: 'get', allowed: options?.publicKey?.allowCredentials?.length ?? 0, write: 'write' in blob, read: blob.read === true, sinceTap: since(), name: null, writeBytes: 'write' in blob ? (blob.write?.byteLength ?? null) : null, prf: !!options?.publicKey?.extensions?.prf });
    lastTap = null;
    return get(options);
  };
})();`;

/** Installs the prompt counter in every document `tab` opens from now on. Install it after syntheticLargeBlob. */
export const countPrompts = (tab: Tab) => tab.send('Page.addScriptToEvaluateOnNewDocument', { source: shim });

/** Every prompt this tab's Studio origin made since `clearPrompts`. */
export const prompts = (tab: Tab) => tab.evaluate<Prompt[]>(`JSON.parse(sessionStorage.getItem(${JSON.stringify(PROMPTS)}) || '[]')`);

export const clearPrompts = (tab: Tab) => tab.evaluate(`sessionStorage.removeItem(${JSON.stringify(PROMPTS)})`);

/** Fails unless every prompt followed a tap, within `budget` milliseconds. */
export function assertTapped(list: readonly Prompt[], budget = 50): void {
  const late = list.filter((p) => p.sinceTap === null || p.sinceTap > budget);
  if (late.length > 0) throw new Error(`prompts without a tap or slower than ${budget} ms: ${JSON.stringify(late)}`);
}
