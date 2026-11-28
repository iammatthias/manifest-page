import type { APIRoute } from 'astro';
import { operationIndex } from '../../docs/operations';
import { originFor } from '../../surfaces';

/** The machine-readable operation index that system.describe names as its operationCatalog. */
export const GET: APIRoute = ({ locals }) =>
  new Response(JSON.stringify(operationIndex(originFor('reader', locals.url, locals.profile)), null, 2) + '\n', {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
