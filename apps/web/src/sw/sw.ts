// The service worker. One script serves both origins; each origin registers its own copy, so the
// reader and Studio keep separate scopes and caches (MP-ARC-007).
//
// What it stores: the HTML of the pages its origin serves (SHELL_PATHS) and every versioned file
// under /_astro/ its origin serves except the print fonts (see `precached`), in one cache named
// after the build. The reader's origin does not serve the files only Studio loads (`studioOnly`). Nothing else. Publication content travels in
// the URL fragment, which no request carries, and lives in IndexedDB, which this script never
// opens. Requests to other origins, non-GET requests and data fetches go to the network untouched.
//
// Pages come from the network whenever it answers within PAGE_TIMEOUT_MS, so a navigation after a
// deploy gets the deployed page; the stored copy answers only offline or on a timeout. Versioned
// files are answered from storage first: their names carry content hashes, so a page and the files
// and Worker scripts it names are always of one build.
//
// A new version takes over as soon as it is installed and claims the open tabs. That reloads nothing:
// each tab keeps the pages it runs, asks (register.ts) whether they belong to the new build, and
// reloads itself once at a safe moment if not. A draft is never reloaded with unsaved input.
//
// Version skew: install fetches each page and checks that every /_astro/ file it references is in
// this build's file list. A mismatch means the server already runs another build, so install fails
// and the current version stays. After a new version activates, the newest older cache is kept, so
// a tab still running the old pages can load the files they reference after a deploy removed them
// from the server; everything in it but those files is deleted, so a navigation only ever gets
// this build's page. Rolling back to an older build installs it like any update. Local records are
// untouched: IndexedDB opens with its own schema version, and an older build that meets a newer
// database reports it and keeps the data.
import {
  ASSET_PREFIX,
  assetReferences,
  belongsTo,
  CACHE_PREFIX,
  cacheNameFor,
  cachesToDelete,
  PAGE_TIMEOUT_MS,
  parseToWorker,
  precached,
  routeRequest,
  SHELL_PATHS,
  type FromWorker,
} from './policy';

declare const __MANIFEST_BUILD__: { buildId: string; assets: string[]; studioOnly: string[] };

// DOM types cover the page; these are the few service-worker globals this script uses.
interface ExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface FetchEvent extends ExtendableEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}
interface ClientLike {
  postMessage(message: FromWorker): void;
}
interface ExtendableMessageEvent extends ExtendableEvent {
  readonly data: unknown;
  readonly source: ClientLike | null;
}
interface WorkerScope {
  readonly location: Location;
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void;
  addEventListener(type: 'message', listener: (event: ExtendableMessageEvent) => void): void;
}

const scope = self as unknown as WorkerScope;
const { buildId, assets, studioOnly } = __MANIFEST_BUILD__;
const CACHE = cacheNameFor(buildId);
const origin = scope.location.origin;

async function precache(): Promise<void> {
  const cache = await caches.open(CACHE);
  const known = new Set(assets);
  for (const path of SHELL_PATHS) {
    const response = await fetch(new Request(path, { headers: { Accept: 'text/html' }, cache: 'no-store' }));
    // A page this origin does not serve answers 404 and is not stored.
    if (!response.ok || response.redirected || !response.headers.get('Content-Type')?.startsWith('text/html')) continue;
    const html = await response.clone().text();
    const unknown = assetReferences(html).filter((asset) => !known.has(asset));
    if (unknown.length > 0) throw new Error(`The server runs another build: ${path} references ${unknown[0]}`);
    await cache.put(new Request(new URL(path, origin).href), response);
  }
  const studio = new Set(studioOnly);
  const stored = assets.filter(precached);
  await cache.addAll(stored.filter((asset) => !studio.has(asset)).map((asset) => new Request(asset, { cache: 'no-store' })));
  // The reader's origin answers 404 for files only Studio loads; any other failure fails the install.
  for (const asset of stored.filter((asset) => studio.has(asset))) {
    const response = await fetch(new Request(asset, { cache: 'no-store' }));
    if (response.status === 404) continue;
    if (!response.ok) throw new Error(`${asset} answered ${response.status}`);
    await cache.put(new Request(new URL(asset, origin).href), response);
  }
}

scope.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      // A rollback can reuse the cache an older tab still runs on; a failed install leaves it alone.
      const existed = await caches.has(CACHE);
      await precache().catch(async (error: unknown) => {
        if (!existed) await caches.delete(CACHE);
        throw error;
      });
      await scope.skipWaiting();
    })(),
  );
});

scope.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      const deleted = cachesToDelete(names, CACHE);
      for (const name of deleted) await caches.delete(name);
      // The older version is kept for its files only. Its pages go, so no page of an older build
      // can answer a navigation, whatever reads the caches later.
      for (const name of names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE && !deleted.includes(name))) {
        const older = await caches.open(name);
        for (const request of await older.keys()) if (!new URL(request.url).pathname.startsWith(ASSET_PREFIX)) await older.delete(request);
      }
      await scope.clients.claim();
    })(),
  );
});

async function page(key: string, request: Request): Promise<Response> {
  const network = fetch(request);
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), PAGE_TIMEOUT_MS));
  // An answer of any status is the server's answer: a 404 from the host gate stays a 404.
  const answered = await Promise.race([network.catch(() => null), late]);
  if (answered) return answered;
  const stored = await (await caches.open(CACHE)).match(new URL(key, origin).href, { ignoreVary: true });
  return stored ?? network;
}

async function asset(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  return (await cache.match(request)) ?? (await caches.match(request)) ?? fetch(request);
}

scope.addEventListener('fetch', (event) => {
  const route = routeRequest(event.request, origin);
  if (route.kind === 'page') event.respondWith(page(route.key, event.request));
  else if (route.kind === 'asset') event.respondWith(asset(event.request));
});

scope.addEventListener('message', (event) => {
  const message = parseToWorker(event.data);
  if (message && event.source) event.source.postMessage({ type: 'build', buildId, current: belongsTo(message.references, assets) });
});
