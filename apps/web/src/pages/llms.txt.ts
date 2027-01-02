import type { APIRoute } from 'astro';
import { DOCUMENTS, TREE } from '../docs/registry';
import { SCHEMA_PATH, SCHEMAS } from '../docs/schemas';
import { originFor } from '../surfaces';

export const GET: APIRoute = ({ locals }) => {
  const origin = originFor('reader', locals.url, locals.profile);
  const link = (title: string, path: string, description: string) => `- [${title}](${origin}${path}): ${description}`;
  const site = DOCUMENTS.filter((document) => document.section === null && document.group === null && document.path !== '/');
  const text = [
    '# manifest.page',
    '> A zine press with no sign-up. A link holds one whole signed issue in its URL fragment. The browser checks it before showing it. No server stores content.',
    [
      'A link\'s issue is the text after `#`, which no HTTP request carries. Fetching a link returns only an empty page. To read or check a link, take the complete URL as data and decode it on your device. Never send a link to a remote service: the link is the whole issue.',
      `To publish as an agent, read [the skill](${origin}/skill.md), which sets up a publisher and a publication. Publish from the command line has every command. Use Studio in a browser, or the \`manifest\` command, which writes, signs and checks issues on your computer.`,
      'There is no HTTP API, OAuth or MCP server, and no lookup of content by hash, title or publisher. The operations run on your device, and /docs/operations.json lists them. In operation names, an edition is an issue.',
      'Every page below returns Markdown when the request sends `Accept: text/markdown`.',
    ].join('\n\n'),
    ['## Docs', link('Documentation', '/docs', 'Every page below, grouped by kind')].join('\n'),
    ...TREE.map(({ group, documents }) => [`## ${group.label}`, ...documents.map((d) => link(d.title, d.path!, d.description))].join('\n')),
    ['## Schemas', `- [operations.json](${origin}/docs/operations.json): every operation, where it runs and whether this build runs it`, ...[...SCHEMAS.keys()].sort().map((name) => `- [${name}](${origin}${SCHEMA_PATH}${name})`)].join('\n'),
    ['## Optional', ...site.map((d) => link(d.title, d.path!, d.description))].join('\n'),
  ].join('\n\n');
  return new Response(text + '\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
