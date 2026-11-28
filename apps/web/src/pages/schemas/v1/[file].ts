import type { APIRoute } from 'astro';
import { SCHEMAS } from '../../../docs/schemas';

export const GET: APIRoute = ({ params, rewrite }) => {
  const schema = params.file === undefined ? undefined : SCHEMAS.get(params.file);
  if (schema === undefined) return rewrite('/404');
  return new Response(schema, { headers: { 'Content-Type': 'application/schema+json' } });
};
