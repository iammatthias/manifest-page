import { env } from 'cloudflare:workers';
import { defineMiddleware } from 'astro:middleware';
import { representationFor, type Representation } from './docs/negotiate';
import { documentFor, markdownOf, NOT_FOUND, type Origins, type PublicDocument } from './docs/registry';
import { hostProfile, originFor, publicUrl, routeFor, STUDIO_PAGE_PREFIX, surfaceForUrl } from './surfaces';

const plain = (body: string, init: ResponseInit) =>
  new Response(body, { ...init, headers: { ...init.headers, 'Content-Type': 'text/plain; charset=utf-8' } });

function markdown(document: PublicDocument, origins: Origins, status: number, method: string): Response {
  return new Response(method === 'HEAD' ? null : markdownOf(document, origins), {
    status,
    headers: { 'Content-Type': 'text/markdown; charset=utf-8', Vary: 'Accept' },
  });
}

/** The HTML and Markdown representations share a URL, so a cache must key on Accept. */
function varyOnAccept(response: Response, status = response.status): Response {
  const varied = new Response(response.body, { status, statusText: response.statusText, headers: response.headers });
  varied.headers.set('Vary', 'Accept');
  return varied;
}

export const onRequest = defineMiddleware(async (context, next) => {
  const profile = hostProfile(env);
  const url = publicUrl(context.request, profile);
  const surface = surfaceForUrl(url, profile);
  const { pathname } = url;
  const { method } = context.request;
  if (!surface) return plain('Not found\n', { status: 404 });
  const verdict = routeFor(surface, pathname, profile);
  if (verdict === 'rejected') return plain('Not found\n', { status: 404 });

  context.locals.surface = surface;
  context.locals.path = pathname;
  context.locals.url = url;
  context.locals.profile = profile;

  const origins: Origins = { reader: originFor('reader', url, profile), studio: originFor('studio', url, profile) };
  const representation: Representation = representationFor(context.request.headers.get('Accept'));
  const notFound = async () =>
    representation === 'markdown' ? markdown(NOT_FOUND, origins, 404, method) : varyOnAccept(await next('/404'), 404);

  if (verdict === 'missing') return notFound();
  if (surface === 'studio') return next(STUDIO_PAGE_PREFIX + pathname);

  const document = documentFor(pathname);
  if (document && representation === 'markdown') return markdown(document, origins, 200, method);
  const response = await next();
  if (response.status === 404) {
    return representation === 'markdown' ? markdown(NOT_FOUND, origins, 404, method) : varyOnAccept(response);
  }
  return document ? varyOnAccept(response) : response;
});
