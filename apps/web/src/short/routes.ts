// The one classifier for short-link routes (DESIGN 34.5 and 34.13), shared by the Worker, the host
// gate and the middleware. The Worker runs it after the host is validated and before its generic
// method check, slash normalization and document negotiation, so an API answer is never replaced by a
// negotiated document and a slug is matched exactly as sent.
import type { Surface } from '../surfaces';
import { isSlug } from '@manifest/short/shape';

export type ApiEndpoint =
  | { endpoint: 'read'; slug: string }
  | { endpoint: 'items'; slug: string; after: string | null }
  | { endpoint: 'list-state' }
  | { endpoint: 'invited' }
  | { endpoint: 'nonce' }
  | { endpoint: 'write' };

export type ShortRoute =
  /** The reader's /s/<slug> page. */
  | { kind: 'page' }
  /** Studio's /admin shell. */
  | { kind: 'admin' }
  | ({ kind: 'api' } & ApiEndpoint)
  /** A plain-text 404: any other /s/ path, a trailing slash, an encoded or uppercase slug. */
  | { kind: 'not-found' }
  /** A query the route does not take. */
  | { kind: 'bad-request' }
  | { kind: 'method'; allow: string[] };

const READ = ['GET', 'HEAD'];
const WRITE = ['POST'];
const PAGE_PATH = /^\/s\/([^/]*)$/;
const READ_API = /^\/s\/api\/([^/]*)$/;
const ITEMS_API = /^\/s\/api\/([^/]*)\/items$/;

const withMethod = (method: string, allow: string[], route: ShortRoute): ShortRoute => (allow.includes(method) ? route : { kind: 'method', allow });

/** Whether a path is one of the pages the classifier serves: the host gate lets these through. */
export const isShortPage = (surface: Surface, pathname: string) =>
  surface === 'reader' ? isSlug(PAGE_PATH.exec(pathname)?.[1]) : pathname === '/admin';

/** The route of a request on a validated host, or null when the path is none of this feature's. */
export function classifyShort(surface: Surface, url: URL, method: string): ShortRoute | null {
  const { pathname, search } = url;
  if (pathname === '/admin' || pathname === '/admin/') {
    if (surface !== 'studio') return null;
    return pathname === '/admin' ? withMethod(method, READ, { kind: 'admin' }) : { kind: 'not-found' };
  }
  if (pathname !== '/s' && !pathname.startsWith('/s/')) return null;
  const query = search === '' ? null : new URLSearchParams(search);
  const noQuery = (route: ShortRoute): ShortRoute => (query && route.kind === 'api' ? { kind: 'bad-request' } : route);

  for (const endpoint of ['list-state', 'nonce', 'write'] as const) {
    if (pathname !== `/s/api/${endpoint}`) continue;
    if (endpoint !== 'list-state' && surface !== 'studio') return { kind: 'not-found' };
    return withMethod(method, WRITE, noQuery({ kind: 'api', endpoint }));
  }
  if (pathname === '/s/api/invited') return surface === 'studio' ? withMethod(method, ['GET'], noQuery({ kind: 'api', endpoint: 'invited' })) : { kind: 'not-found' };
  // Studio reads a list to know which issues are in it, and a row to know whether it was made (34.19 items 5 and 7).
  const items = ITEMS_API.exec(pathname);
  if (items) {
    if (!isSlug(items[1])) return { kind: 'not-found' };
    const keys = query ? [...query.keys()] : [];
    const after = query?.get('after') ?? null;
    if (query && (keys.length !== 1 || keys[0] !== 'after' || !isSlug(after) || search !== `?after=${after}`)) return withMethod(method, ['GET'], { kind: 'bad-request' });
    return withMethod(method, ['GET'], { kind: 'api', endpoint: 'items', slug: items[1]!, after });
  }
  const read = READ_API.exec(pathname);
  if (read) return isSlug(read[1]) ? withMethod(method, ['GET'], noQuery({ kind: 'api', endpoint: 'read', slug: read[1]! })) : { kind: 'not-found' };
  return isShortPage(surface, pathname) ? withMethod(method, READ, { kind: 'page' }) : { kind: 'not-found' };
}
