// What the service worker does with each request and each cache, as pure functions. The service
// worker script and the unit tests share them.

import { DOCUMENT_PATHS } from '../docs/tree';

/**
 * The page addresses whose HTML the service worker stores at install. It fetches every one from
 * its own origin and keeps only the pages that origin serves, so the reader stores reader pages,
 * Studio stores Studio pages, and a route the host gate rejects is never stored.
 */
export const SHELL_PATHS: readonly string[] = ['/', '/read', '/print', '/write', '/settings', ...DOCUMENT_PATHS.filter((path) => path !== '/')];

export const ASSET_PREFIX = '/_astro/';
/** Where the build lists the files only Studio loads; the Worker reads it from Static Assets and serves it to no one. */
export const SURFACE_ASSETS_PATH = '/surface-assets.json';
export const CACHE_PREFIX = 'manifest-app-';

export const cacheNameFor = (buildId: string) => CACHE_PREFIX + buildId;

/**
 * Whether install stores a versioned file. The print fonts (TrueType and OpenType, about 6 MB) are
 * left out: only /print loads them, and storing them would download them on the first visit to
 * either origin, Studio included.
 */
export const precached = (assetPath: string) => !/\.(ttf|otf)$/.test(assetPath);

/**
 * Whether a built file is a face a page would fetch. The site sets its type in the system's faces
 * (owner, 2026-12-31), so the build refuses one; the Noto files are what /print embeds in a PDF.
 */
export const webFont = (assetPath: string) => /\.(woff2?|ttf|otf|eot)$/.test(assetPath) && !/\/Noto[^/]*$/.test(assetPath);

/** The path a shell is stored under: no query, no trailing slash. */
export const shellKey = (pathname: string) => (pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname);

export interface RequestFacts {
  url: string;
  method: string;
  mode: string;
}

/** How long a page navigation waits for the network before the stored copy answers. */
export const PAGE_TIMEOUT_MS = 3000;

/**
 * `page` answers a page navigation from the network, and from the stored HTML only when the network
 * fails or takes longer than PAGE_TIMEOUT_MS. `asset` answers a versioned file from any stored
 * version. `network` leaves the request to the browser: other origins, other methods, every fetch a
 * page makes for data, and every address the service worker did not store.
 */
export type Route = { kind: 'page'; key: string } | { kind: 'asset' } | { kind: 'network' };

export function routeRequest(request: RequestFacts, origin: string): Route {
  if (request.method !== 'GET') return { kind: 'network' };
  const url = new URL(request.url);
  if (url.origin !== origin) return { kind: 'network' };
  if (request.mode === 'navigate') {
    const key = shellKey(url.pathname);
    return SHELL_PATHS.includes(key) ? { kind: 'page', key } : { kind: 'network' };
  }
  return url.pathname.startsWith(ASSET_PREFIX) && url.search === '' ? { kind: 'asset' } : { kind: 'network' };
}

/**
 * The caches to delete once `current` is active. The newest older version stays, so a tab still
 * running it can load its remaining files after a deploy has removed them from the server.
 */
export function cachesToDelete(names: readonly string[], current: string): string[] {
  const older = names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== current);
  return older.slice(0, -1);
}

/** The `/_astro/` files a page references, to check that a stored shell and its files match. */
export function assetReferences(html: string): string[] {
  return [...new Set([...html.matchAll(/\/_astro\/[^"'\s)?#]+/g)].map((match) => match[0]))];
}

/**
 * Whether a page belongs to a build: every versioned file it loaded is one of the build's files.
 * File names carry content hashes, so a page of another build references at least one other name.
 */
export const belongsTo = (references: readonly string[], assets: readonly string[]) => {
  const known = new Set(assets);
  return references.every((reference) => known.has(reference));
};

/** A page asks the service worker that controls it whether the page is of that worker's build. */
export type ToWorker = { type: 'check'; references: string[] };
/** The answer: the worker's build, and whether the page belongs to it. */
export type FromWorker = { type: 'build'; buildId: string; current: boolean };

export function parseToWorker(data: unknown): ToWorker | null {
  if (typeof data !== 'object' || data === null) return null;
  const message = data as Record<string, unknown>;
  const references = message['references'];
  if (message['type'] !== 'check' || !Array.isArray(references) || !references.every((r) => typeof r === 'string')) return null;
  return { type: 'check', references: references as string[] };
}
