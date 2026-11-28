import type { APIRoute } from 'astro';
import { originFor } from '../surfaces';

export const GET: APIRoute = ({ locals }) => {
  const origin = originFor('reader', locals.url, locals.profile);
  const text = `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
