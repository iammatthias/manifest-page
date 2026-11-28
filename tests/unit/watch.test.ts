// DESIGN 33.6, N2 (build review 33b F4): what a tab whose account locked elsewhere waits for before it
// leaves. A ceremony in flight (a passkey prompt, or the commit after it) ends first and its outcome stays
// four seconds; a listing or an autosave in flight holds nothing. The page's document, window, location
// and storages are in-memory stand-ins, and every promise here is made up: nothing is a browser or a passkey.
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { markLogin, raiseLock } from '../../apps/web/src/studio/accounts';
import { holdCeremony } from '../../apps/web/src/studio/passkey';
import { holdUpdates } from '../../apps/web/src/studio/update';
import { watchAccount } from '../../apps/web/src/studio/watch';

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

const left: string[] = [];
const page = { document: Object.assign(new EventTarget(), { visibilityState: 'visible' }), window: new EventTarget(), location: { replace: (to: string) => void left.push(to) }, localStorage: memoryStorage(), sessionStorage: memoryStorage() };
// The test files share one process: the stand-ins go once this file is done.
const before = Object.keys(page).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
for (const [name, value] of Object.entries(page)) Object.defineProperty(globalThis, name, { configurable: true, value });
afterAll(() => {
  for (const [name, descriptor] of before) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete (globalThis as Record<string, unknown>)[name];
  }
});

/** A tab logged into `projectId`, watched, whose account another tab then locks. */
function lockedElsewhere(projectId: string) {
  markLogin(page.sessionStorage, page.localStorage, projectId, Date.now());
  const watch = watchAccount(projectId, async () => {});
  raiseLock(page.localStorage, projectId);
  stops.push(watch.stop);
  return watch;
}
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  left.length = 0;
});

const pending = () => {
  let end!: () => void;
  return { work: new Promise<void>((resolve) => (end = resolve)), end: () => end() };
};

describe('33.6, N2: what holds a tab whose account locked elsewhere', () => {
  test('a service call in flight, a listing or an autosave, holds nothing: the tab leaves at once', async () => {
    void holdUpdates(new Promise(() => {}));
    expect(lockedElsewhere('A').check()).toBe(false);
    await Bun.sleep(50);
    expect(left).toEqual(['/']);
  });

  test('a ceremony in flight ends first, and its outcome stays four seconds before the tab leaves', async () => {
    const prompt = pending();
    void holdCeremony(prompt.work);
    expect(lockedElsewhere('B').check()).toBe(false);
    await Bun.sleep(300);
    expect(left).toEqual([]);
    prompt.end();
    await Bun.sleep(3700);
    expect(left).toEqual([]);
    await Bun.sleep(500);
    expect(left).toEqual(['/']);
  });

  test('a commit that starts after its prompt ended holds the tab until it answers', async () => {
    const [prompt, commit] = [pending(), pending()];
    void holdCeremony(prompt.work);
    lockedElsewhere('C').check();
    prompt.end();
    await Bun.sleep(500);
    void holdCeremony(commit.work);
    await Bun.sleep(4000);
    expect(left).toEqual([]);
    commit.end();
    await Bun.sleep(50);
    expect(left).toEqual(['/']);
  });
});
