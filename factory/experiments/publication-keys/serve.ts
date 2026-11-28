// Serves the publication keys test page with a strict content security policy.
// Run: bun factory/experiments/publication-keys/serve.ts   (PORT defaults to 8871)
// The relying party is the page's own hostname, so passkeys made here are separate from Studio's.
const dir = new URL('.', import.meta.url).pathname;
const files: Record<string, string> = { '/': 'index.html', '/keys.js': 'keys.js', '/keys.css': 'keys.css', '/capacity': 'capacity.html', '/capacity.js': 'capacity.js', '/length': 'length.html', '/length.js': 'length.js', '/ceiling': 'ceiling.html', '/ceiling.js': 'ceiling.js', '/sync': 'sync.html', '/session-key': 'session-key.html', '/session-key.js': 'session-key.js', '/prompts': 'prompts.html', '/prompts.js': 'prompts.js' };
const types: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css' };
const port = Number(process.env['PORT'] ?? 8871);

Bun.serve({
  port,
  hostname: process.env['HOST'] ?? '127.0.0.1',
  fetch(request) {
    // The surface study is a page with no script and its screenshots, each a file beside it.
    const path = new URL(request.url).pathname;
    if (path === '/surfaces') return Response.redirect(new URL('/surfaces/', request.url).href, 301);
    if (path === '/surfaces/')
      return new Response(Bun.file(dir + '../surfaces/index.html'), {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
          'cache-control': 'no-store',
        },
      });
    const picture = path.match(/^\/surfaces\/((?:shots|montages)\/[a-z0-9-]+\.png)$/);
    if (picture) {
      const file = Bun.file(dir + '../surfaces/' + picture[1]);
      return file.exists().then((found) => (found ? new Response(file, { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } }) : new Response('Not found', { status: 404 })));
    }
    // The lockup study: the same shape, its pictures WebP and its two montages PNG.
    if (path === '/lockup') return Response.redirect(new URL('/lockup/', request.url).href, 301);
    if (path === '/lockup/')
      return new Response(Bun.file(dir + '../lockup/index.html'), {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
          'cache-control': 'no-store',
        },
      });
    const lockupPicture = path.match(/^\/lockup\/((?:shots|montages)\/[a-z0-9-]+\.(webp|png))$/);
    if (lockupPicture) {
      const file = Bun.file(dir + '../lockup/' + lockupPicture[1]);
      return file.exists().then((found) => (found ? new Response(file, { headers: { 'content-type': `image/${lockupPicture[2]}`, 'cache-control': 'no-store' } }) : new Response('Not found', { status: 404 })));
    }
    // The theme, feel and language studies are each one self-contained page (inline script, style, font and images), so they get their own policy.
    const study = ({ '/themes': '../themes/page.html', '/feel': '../feel/page.html', '/language': '../language/page.html', '/language/guide': '../language/brand-guide-draft.html' } as Record<string, string>)[new URL(request.url).pathname];
    if (study)
      return new Response(Bun.file(dir + study), {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
          'cache-control': 'no-store',
        },
      });
    const name = files[new URL(request.url).pathname];
    if (!name) return new Response('Not found', { status: 404 });
    return new Response(Bun.file(dir + name), {
      headers: {
        'content-type': types[name.split('.').pop()!]!,
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
        'cache-control': 'no-store',
      },
    });
  },
});
console.log(`publication keys test on http://localhost:${port}/`);
