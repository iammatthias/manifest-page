// The service worker script itself, bundled as the build bundles it and run against an in-memory
// cache store and server: which build's page answers a navigation when the network does not.
// A page of an older build must never answer, so a fix to a page's code (such as the private image
// rule, commit 569c3791) reaches every reader the service worker of the fixed build controls, online
// or not. Release review R3-6.
import { describe, expect, test } from 'bun:test';
import { SHELL_PATHS } from '../../apps/web/src/sw/policy';

const ORIGIN = 'https://manifest.page';
const SW = new URL('../../apps/web/src/sw/sw.ts', import.meta.url).pathname;

/** An in-memory CacheStorage: caches listed in the order they were made, entries keyed by address. */
class Store {
  readonly caches = new Map<string, Map<string, Response>>();
  constructor(private readonly fetcher: (request: Request) => Promise<Response>) {}
  private cache(name: string) {
    const entries = this.caches.get(name) ?? new Map<string, Response>();
    this.caches.set(name, entries);
    const key = (request: Request | string) => new URL(typeof request === 'string' ? request : request.url, ORIGIN).href;
    return {
      match: async (request: Request | string) => entries.get(key(request))?.clone(),
      put: async (request: Request | string, response: Response) => void entries.set(key(request), response.clone()),
      addAll: async (requests: Request[]) => {
        for (const request of requests) entries.set(key(request), await this.fetcher(request));
      },
      delete: async (request: Request | string) => entries.delete(key(request)),
      keys: async () => [...entries.keys()].map((address) => new Request(address)),
    };
  }
  readonly api = {
    open: async (name: string) => this.cache(name),
    has: async (name: string) => this.caches.has(name),
    delete: async (name: string) => this.caches.delete(name),
    keys: async () => [...this.caches.keys()],
    match: async (request: Request) => {
      for (const name of this.caches.keys()) {
        const found = await this.cache(name).match(request);
        if (found) return found;
      }
      return undefined;
    },
  };
}

/** A Request that resolves a path against the origin, as it does in a service worker. */
class OriginRequest extends Request {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === 'string' ? new URL(input, ORIGIN).href : input, init);
  }
}

type Listener = (event: Record<string, unknown>) => void;

/** One build's service worker, started on `store`, with the server answering through `server`. */
async function start(build: string, store: Store, server: { fetch: (request: Request) => Promise<Response> }) {
  const built = await Bun.build({ entrypoints: [SW], target: 'browser', format: 'iife', define: { __MANIFEST_BUILD__: JSON.stringify({ buildId: build, assets: [`/_astro/${build}.js`], studioOnly: [] }) } });
  if (!built.success) throw new Error(built.logs.join('\n'));
  const listeners = new Map<string, Listener>();
  const self = { location: new URL(ORIGIN), clients: { claim: async () => {} }, skipWaiting: async () => {}, addEventListener: (type: string, listener: Listener) => listeners.set(type, listener) };
  new Function('self', 'caches', 'fetch', 'Request', await built.outputs[0]!.text())(self, store.api, (request: Request) => server.fetch(request), OriginRequest);
  const lifecycle = async (type: 'install' | 'activate') => {
    let work: Promise<unknown> = Promise.resolve();
    listeners.get(type)!({ waitUntil: (promise: Promise<unknown>) => (work = promise) });
    await work;
  };
  return {
    install: () => lifecycle('install'),
    activate: () => lifecycle('activate'),
    navigate: async (path: string): Promise<string> => {
      let answer: Promise<Response> | undefined;
      // A Request cannot be made with mode 'navigate' outside a browser; the script reads only these members.
      const request = { url: new URL(path, ORIGIN).href, method: 'GET', mode: 'navigate', headers: new Headers({ Accept: 'text/html' }) };
      listeners.get('fetch')!({ request, respondWith: (response: Promise<Response>) => (answer = response) });
      if (!answer) return 'not answered';
      return answer.then((response) => response.text(), () => 'network error');
    },
  };
}

/** The server as it is during one deploy: every page names that build's one script. */
function serverOf(build: string, options: { pages?: readonly string[] } = {}) {
  const pages = options.pages ?? SHELL_PATHS;
  const state = { online: true };
  return {
    state,
    fetch: async (request: { url: string }): Promise<Response> => {
      if (!state.online) throw new TypeError('offline');
      const path = new URL(request.url).pathname;
      if (path === `/_astro/${build}.js`) return new Response(`/* ${build} */`, { headers: { 'Content-Type': 'text/javascript' } });
      if (pages.includes(path)) return new Response(`<script src="/_astro/${build}.js"></script>${build} ${path}`, { headers: { 'Content-Type': 'text/html' } });
      return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/html' } });
    },
  };
}

describe('the stored page after an update', () => {
  test('offline, a page comes from the active build, and an older build keeps no page', async () => {
    const server = { fetch: serverOf('old').fetch };
    const store = new Store((request) => server.fetch(request));
    const old = await start('old', store, server);
    await old.install();
    await old.activate();
    // A page the older build stored under a path the next build no longer lists.
    await store.api.open('manifest-app-old').then((cache) => cache.put('/retired', new Response('old /retired')));
    expect(await store.api.open('manifest-app-old').then((cache) => cache.match('/read')).then((response) => response?.text())).toContain('old /read');

    // A deploy: the server now runs the new build, and it does not serve /print.
    const next = serverOf('new', { pages: SHELL_PATHS.filter((path) => path !== '/print') });
    server.fetch = next.fetch;
    const fresh = await start('new', store, server);
    await fresh.install();
    await fresh.activate();
    expect(await store.api.keys()).toEqual(['manifest-app-old', 'manifest-app-new']);

    next.state.online = false;
    expect(await fresh.navigate('/read')).toBe('<script src="/_astro/new.js"></script>new /read');
    // The new build stored no /print; the old one did. The old page must not answer it.
    expect(await fresh.navigate('/print')).toBe('network error');
    // The older cache stays for its files, for tabs still running the old pages, and holds no page.
    const kept = store.caches.get('manifest-app-old')!;
    expect([...kept.keys()].map((address) => new URL(address).pathname)).toEqual(['/_astro/old.js']);
  });
});
