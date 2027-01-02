import { DOCUMENT_PATHS } from './docs/tree';
import { isShortPage } from './short/routes';
import { USAGE_PATH } from './usage/shape';

export type Surface = 'reader' | 'studio';

export interface HostProfile {
  environment: 'local' | 'staging' | 'production';
  scheme: 'http:' | 'https:';
  reader: string;
  studio: string;
  /** Extra exact origins for a local preview behind an HTTPS proxy, such as `tailscale serve`. */
  preview?: { reader: string; studio: string };
}

const PRODUCTION: HostProfile = {
  environment: 'production',
  scheme: 'https:',
  reader: 'manifest.page',
  studio: 'studio.manifest.page',
};

type ProfileEnv = Pick<Env, 'MANIFEST_ENV' | 'READER_HOST' | 'STUDIO_HOST'> &
  Partial<Pick<Env, 'PREVIEW_READER_ORIGIN' | 'PREVIEW_STUDIO_ORIGIN'>>;

export function hostProfile(env: ProfileEnv): HostProfile {
  if (env.MANIFEST_ENV === 'local') {
    const local: HostProfile = { environment: 'local', scheme: 'http:', reader: env.READER_HOST, studio: env.STUDIO_HOST };
    if (env.PREVIEW_READER_ORIGIN && env.PREVIEW_STUDIO_ORIGIN) {
      local.preview = { reader: env.PREVIEW_READER_ORIGIN, studio: env.PREVIEW_STUDIO_ORIGIN };
    }
    return local;
  }
  if (env.MANIFEST_ENV === 'staging') {
    return { environment: 'staging', scheme: 'https:', reader: env.READER_HOST, studio: env.STUDIO_HOST };
  }
  return PRODUCTION;
}

const READER_ROUTES = [
  '/',
  '/read',
  '/print',
  '/draft',
  ...DOCUMENT_PATHS.filter((path) => path !== '/'),
  '/docs/operations.json',
  '/llms.txt',
  '/skill.md',
  '/sitemap.xml',
  '/robots.txt',
];

const STUDIO_ROUTES = ['/', '/write', '/publications', '/settings', '/import', USAGE_PATH];

/** Test tools that never exist on production: the passkey storage probe. */
const NON_PRODUCTION_STUDIO_ROUTES = ['/probe'];

const LOCAL_ONLY_READER_ROUTES = ['/brand'];

export const STUDIO_PAGE_PREFIX = '/studio';

/**
 * The address the browser used. A local preview behind an HTTPS proxy reaches the Worker over
 * plain HTTP, so the local profile reads the forwarded scheme. Other profiles ignore it.
 */
export function publicUrl(request: Request, profile: HostProfile): URL {
  const url = new URL(request.url);
  if (profile.preview && request.headers.get('x-forwarded-proto') === 'https') url.protocol = 'https:';
  return url;
}

export function surfaceForUrl(url: URL, profile: HostProfile): Surface | undefined {
  if (profile.preview?.reader === url.origin) return 'reader';
  if (profile.preview?.studio === url.origin) return 'studio';
  if (url.protocol !== profile.scheme) return undefined;
  if (profile.environment !== 'local' && url.port !== '') return undefined;
  if (url.hostname === profile.reader) return 'reader';
  if (url.hostname === profile.studio) return 'studio';
  return undefined;
}

/**
 * Where a plain-HTTP request for a host of an HTTPS profile goes: the same address over HTTPS. A
 * typed `manifest.page` or an old `http://` link reaches the page instead of a 404. Local has none.
 */
export function httpsUpgrade(url: URL, profile: HostProfile): string | undefined {
  if (profile.scheme !== 'https:' || url.protocol !== 'http:' || url.port !== '') return undefined;
  if (url.hostname !== profile.reader && url.hostname !== profile.studio) return undefined;
  const secure = new URL(url);
  secure.protocol = 'https:';
  return secure.href;
}

/** The reader's pages that are tools rather than documents; their pages say noindex in the meta too. */
const UNLISTED_READER_PATHS = ['/read', '/print', '/brand'];

/**
 * Search engines list only the production reader's documents. Studio is an application with
 * nothing to find, /read and /print show only what a fragment brings, and a staging or local copy
 * of a public page must never rank beside the real one.
 */
export const indexable = (surface: Surface | undefined, profile: HostProfile, pathname: string): boolean =>
  profile.environment === 'production' &&
  surface === 'reader' &&
  !pathname.startsWith('/s/') &&
  !UNLISTED_READER_PATHS.includes(pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname);

/**
 * What the gate does with a request on a supported host. `serve` passes it to the page routes.
 * `missing` is an unknown reader path, which gets the readable 404 document. `rejected` is a
 * route of the other surface or the internal Studio prefix, which gets a plain 404.
 */
export type RouteVerdict = 'serve' | 'missing' | 'rejected';

export function routeFor(surface: Surface, pathname: string, profile: HostProfile): RouteVerdict {
  if (isShortPage(surface, pathname)) return 'serve';
  const path = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname;
  if (surface === 'studio') {
    if (profile.environment !== 'production' && NON_PRODUCTION_STUDIO_ROUTES.includes(path)) return 'serve';
    return STUDIO_ROUTES.includes(path) ? 'serve' : 'rejected';
  }
  if (pathname.startsWith('/schemas/v1/') || pathname.startsWith('/schemas/v2/')) return 'serve';
  if (profile.environment === 'local' && LOCAL_ONLY_READER_ROUTES.includes(path)) return 'serve';
  if (READER_ROUTES.includes(path)) return 'serve';
  const studioPrefixed = path === STUDIO_PAGE_PREFIX || path.startsWith(STUDIO_PAGE_PREFIX + '/');
  return studioPrefixed || STUDIO_ROUTES.includes(path) ? 'rejected' : 'missing';
}

const usesPreview = (current: URL, profile: HostProfile) =>
  profile.preview !== undefined && Object.values(profile.preview).includes(current.origin);

/** The WebAuthn relying party ID for the Studio that pairs with the current address. */
export function rpIdFor(current: URL, profile: HostProfile): string {
  return usesPreview(current, profile) ? new URL(profile.preview!.studio).hostname : profile.studio;
}

export function originFor(surface: Surface, current: URL, profile: HostProfile): string {
  if (usesPreview(current, profile)) return profile.preview![surface];
  const origin = new URL(current.origin);
  origin.hostname = profile[surface];
  return origin.origin;
}
