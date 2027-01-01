/**
 * Serves this folder, and nothing else, on 127.0.0.1:8874 for the comparison page.
 * Run: bun factory/experiments/language-5/serve.ts
 */
import { join, normalize } from 'node:path';

const root = import.meta.dir;
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env['PORT'] ?? 8874),
  async fetch(request) {
    const path = normalize(decodeURIComponent(new URL(request.url).pathname));
    if (path.includes('..') || !/^\/(index\.html|(shots|montages)\/[\w.-]+\.png)?$/.test(path)) return new Response('Not found', { status: 404 });
    const file = Bun.file(join(root, path === '/' ? 'index.html' : path));
    return (await file.exists()) ? new Response(file, { headers: { 'cache-control': 'no-store' } }) : new Response('Not found', { status: 404 });
  },
});
console.log(`serving ${root} on http://${server.hostname}:${server.port}`);
