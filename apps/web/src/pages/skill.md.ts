import type { APIRoute } from 'astro';
import skill from '../../../../skills/manifest-page/SKILL.md?raw';

/** The skill an agent reads to set up a publisher and a publication, as the repository holds it. */
export const GET: APIRoute = () => new Response(skill, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
