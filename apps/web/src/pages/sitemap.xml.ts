import type { APIRoute } from 'astro';
import { DOCUMENTS } from '../docs/registry';
import { originFor } from '../surfaces';

export const GET: APIRoute = ({ locals }) => {
  const origin = originFor('reader', locals.url, locals.profile);
  // The public documents and the page that opens a link. /draft has no page yet.
  const paths = [...DOCUMENTS.map((document) => document.path!), '/read'];
  const urls = paths.map((path) => `  <url><loc>${origin}${path}</loc></url>`).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
