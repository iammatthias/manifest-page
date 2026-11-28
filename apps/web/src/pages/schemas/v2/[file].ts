import type { APIRoute } from 'astro';
import { SCHEMAS2 } from '../../../docs/schemas';

export const GET: APIRoute = ({ params, rewrite }) => {
  const schema = params.file === undefined ? undefined : SCHEMAS2.get(params.file);
  if (schema === undefined) return rewrite('/404');
  return new Response(schema, { headers: { 'Content-Type': 'application/schema+json' } });
};
