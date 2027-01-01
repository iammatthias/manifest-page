import { handle } from '@astrojs/cloudflare/handler';
import { ASSET_PREFIX, SURFACE_ASSETS_PATH } from './sw/policy';
import { collectShort, handleShortApi } from './short/server';
import { classifyShort, isShortPage, type ShortRoute } from './short/routes';
import { hostProfile, httpsUpgrade, indexable, originFor, publicUrl, rpIdFor, surfaceForUrl, type HostProfile, type Surface } from './surfaces';
import { USAGE_PATH } from './usage/shape';

const policy = (connect: string) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' blob:",
    `connect-src ${connect}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
  ].join('; ');
const CONTENT_SECURITY_POLICY = policy("'self'");
/**
 * DESIGN.md MP2-174: the reader's page may fetch the signed address of an external image, and
 * Studio the address a writer typed, once, to hash it. Studio is one page that moves between its
 * addresses without loading again, so all of Studio carries it. Both draw what they fetched only
 * from a verified blob: URL; img-src is unchanged. Every other reader page keeps connect-src 'self'.
 */
const EXTERNAL_IMAGES_POLICY = policy("'self' https:");
const fetchesExternalImages = (surface: Surface | undefined, pathname: string) =>
  surface === 'studio' || (surface === 'reader' && (pathname === '/read' || pathname === '/read/' || isShortPage('reader', pathname)));

const PASSKEYS_ALLOWED = 'publickey-credentials-get=(self), publickey-credentials-create=(self)';
const PASSKEYS_DENIED = 'publickey-credentials-get=(), publickey-credentials-create=()';

/**
 * One year, this host only. `includeSubDomains` at manifest.page would bind every other name in the
 * zone and `preload` cannot be taken back, so both are the owner's to add (factory/reference/deploy.md).
 */
const STRICT_TRANSPORT = 'max-age=31536000';

function withSecurityHeaders(response: Response, surface: Surface | undefined, pathname: string, profile: HostProfile): Response {
  const secured = new Response(response.body, response);
  secured.headers.set('Referrer-Policy', 'no-referrer');
  secured.headers.set('X-Content-Type-Options', 'nosniff');
  secured.headers.set('Permissions-Policy', surface === 'studio' ? PASSKEYS_ALLOWED : PASSKEYS_DENIED);
  if (profile.scheme === 'https:') secured.headers.set('Strict-Transport-Security', STRICT_TRANSPORT);
  // A page of another origin that opens Studio keeps no handle on it (review S5, W4). Studio opens
  // the reader with rel="noopener", so nothing of Studio's own relies on an opener.
  if (surface === 'studio') secured.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (!indexable(surface, profile, pathname)) secured.headers.set('X-Robots-Tag', 'noindex');
  if (import.meta.env.PROD) secured.headers.set('Content-Security-Policy', fetchesExternalImages(surface, pathname) ? EXTERNAL_IMAGES_POLICY : CONTENT_SECURITY_POLICY);
  return secured;
}

const SERVICE_WORKER_PATH = '/sw.js';

/**
 * The service worker script sits at a fixed address on both surfaces, outside the page routes. The
 * browser checks it for a new version on navigation, so no cache may keep an old copy.
 */
async function serviceWorkerScript(request: Request, env: Env): Promise<Response> {
  const asset = await env.ASSETS.fetch(new URL(SERVICE_WORKER_PATH, request.url));
  const response = new Response(request.method === 'HEAD' ? null : asset.body, asset);
  response.headers.set('Cache-Control', 'no-cache');
  return response;
}

const plain = (body: string, init: ResponseInit) => new Response(body, { ...init, headers: { ...init.headers, 'Content-Type': 'text/plain; charset=utf-8' } });

/**
 * The one method check, before every response. Nothing here takes a write but Studio's usage
 * counts (usage/record.ts), which take POST and nothing else.
 */
const READ_METHODS = ['GET', 'HEAD'];
const allowedMethods = (surface: Surface, pathname: string) => (surface === 'studio' && pathname === USAGE_PATH ? ['POST'] : READ_METHODS);
/** A refusal's words, except at the usage path, where every answer has an empty body (DESIGN 30.2). */
const refusal = (pathname: string, words: string, init: ResponseInit) => plain(pathname === USAGE_PATH ? '' : words, init);
const methodNotAllowed = (pathname: string, allowed: string[]) => refusal(pathname, 'Method not allowed\n', { status: 405, headers: { Allow: allowed.join(', ') } });

/**
 * The files only Studio's pages load (W2), listed by the build (sw/surface-assets.ts) in a file the
 * Worker reads from Static Assets once per isolate. The reader's origin answers 404 for them. A
 * build always writes the list, so a missing list is an error, never an open gate.
 */
let studioOnly: Promise<ReadonlySet<string>> | null = null;
function studioOnlyAssets(request: Request, env: Env): Promise<ReadonlySet<string>> {
  studioOnly ??= env.ASSETS.fetch(new URL(SURFACE_ASSETS_PATH, request.url)).then(async (response) => {
    if (!response.ok) throw new Error(`${SURFACE_ASSETS_PATH} answered ${response.status}`);
    return new Set((await response.json<{ studioOnly: string[] }>()).studioOnly);
  });
  return studioOnly.catch((error: unknown) => {
    studioOnly = null;
    throw error;
  });
}

/** Whether the reader's origin may serve this path: anything but a file only Studio loads. */
async function readerServes(pathname: string, request: Request, env: Env): Promise<boolean> {
  if (!pathname.startsWith(ASSET_PREFIX) || import.meta.env.DEV) return true;
  return !(await studioOnlyAssets(request, env)).has(pathname);
}

const noStore = { 'Cache-Control': 'no-store' };

/** A short-link route the classifier answers before the page routes: its API, or its own 404, 400 and 405. */
async function shortAnswer(route: Exclude<ShortRoute, { kind: 'page' | 'admin' }>, request: Request, env: Env, url: URL, profile: HostProfile): Promise<Response> {
  switch (route.kind) {
    case 'not-found':
      return plain('Not found\n', { status: 404, headers: noStore });
    case 'method':
      return plain('Method not allowed\n', { status: 405, headers: { ...noStore, Allow: route.allow.join(', ') } });
    case 'bad-request':
      return new Response(JSON.stringify({ error: 'bad-request' }), { status: 400, headers: { ...noStore, 'Content-Type': 'application/json; charset=utf-8' } });
    case 'api':
      return handleShortApi(request, route, { env, environment: profile.environment, studioOrigin: originFor('studio', url, profile), rpId: rpIdFor(url, profile), now: Date.now });
  }
}

/** Paths the Astro dev server serves for itself: Vite's client, source modules and hot reload. */
const isDevServerPath = (pathname: string) =>
  /^\/(@|node_modules\/|src\/|__)/.test(pathname) || pathname.startsWith('/Users/') || pathname.includes('/node_modules/');

export default {
  async fetch(request, env, context) {
    // In development every request reaches this Worker first, including the dev server's own modules.
    if (import.meta.env.DEV && isDevServerPath(new URL(request.url).pathname)) return env.ASSETS.fetch(request);
    const profile = hostProfile(env);
    const url = publicUrl(request, profile);
    const surface = surfaceForUrl(url, profile);
    const secure = httpsUpgrade(url, profile);
    const notFound = () => refusal(url.pathname, 'Not found\n', { status: 404 });
    const short = surface && !secure ? classifyShort(surface, url, request.method) : null;
    const response = secure
      ? new Response(null, { status: 308, headers: { Location: secure } })
      : !surface
        ? notFound()
        : short && short.kind !== 'page' && short.kind !== 'admin'
          ? await shortAnswer(short, request, env, url, profile)
          : !short && !allowedMethods(surface, url.pathname).includes(request.method)
          ? methodNotAllowed(url.pathname, allowedMethods(surface, url.pathname))
          : url.pathname === SURFACE_ASSETS_PATH || (surface === 'reader' && (url.pathname === USAGE_PATH || !(await readerServes(url.pathname, request, env))))
            ? notFound()
            : url.pathname === SERVICE_WORKER_PATH
              ? await serviceWorkerScript(request, env)
              : await handle(request, env, context);
    const secured = withSecurityHeaders(response as unknown as Response, surface, url.pathname, profile);
    if (short) secured.headers.set('Cache-Control', 'no-store');
    return secured;
  },
  /** The daily Cron Trigger: short-link rows past their expiry and expired nonces (DESIGN 34.7, 34.13). */
  async scheduled(_controller, env) {
    if (env.SHORT) await collectShort(env.SHORT, Date.now());
  },
} satisfies ExportedHandler<Env>;
