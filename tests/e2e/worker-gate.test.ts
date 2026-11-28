// Runs against a built Worker. Start `bun run preview` first, or set BASE_PORT.
import { describe, expect, test } from 'bun:test';

const PORT = process.env['BASE_PORT'] ?? '8787';
const reader = `http://manifest.localhost:${PORT}`;
const studio = `http://studio.manifest.localhost:${PORT}`;
const unsupported = `http://evil.localhost:${PORT}`;

async function assetPath(): Promise<string> {
  const html = await (await fetch(`${studio}/`)).text();
  const path = html.match(/\/_astro\/[^"]+\.js/)?.[0];
  if (!path) throw new Error('Studio page references no script');
  return path;
}

describe('host and route gate', () => {
  test('each supported host serves its own page at /', async () => {
    expect(await (await fetch(`${reader}/`)).text()).toContain('Publish a zine as a single link');
    expect(await (await fetch(`${studio}/`)).text()).toMatch(/data-studio[\s>]/);
  });

  test.each([
    ['an unsupported host', `${unsupported}/`],
    ['a Studio route on the reader', `${reader}/write`],
    ['the internal Studio prefix on the reader', `${reader}/studio/`],
    ['the internal Studio prefix on Studio', `${studio}/studio/`],
    ['a reader route on Studio', `${studio}/brand`],
    ['an unknown route', `${reader}/nope`],
  ])('%s gets 404', async (_label, url) => {
    expect((await fetch(url)).status).toBe(404);
  });

  test('an unsupported host cannot fetch a versioned asset', async () => {
    const path = await assetPath();
    expect((await fetch(studio + path)).status).toBe(200);
    expect((await fetch(unsupported + path)).status).toBe(404);
  });

  test('a forwarded host header does not switch the surface', async () => {
    const response = await fetch(`${reader}/`, { headers: { 'X-Forwarded-Host': 'studio.manifest.localhost' } });
    expect(await response.text()).not.toMatch(/data-studio[\s>]/);
  });

  test('a write method gets 405 with the allowed methods', async () => {
    const response = await fetch(`${studio}/`, { method: 'POST' });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD');
  });
});

// Refusals only: these run against the owner's preview, where an accepted report would add to its counters.
describe('usage counts', () => {
  const report = JSON.stringify({ counts: [{ kind: 'passkey_created', n: 1 }] });

  // DESIGN 30.2: every answer at /usage has an empty body, the early method and host refusals included.
  test('the reader refuses a report: 405 with the read methods, and 404 for GET, each with an empty body', async () => {
    const response = await fetch(`${reader}/usage`, { method: 'POST', headers: { Origin: reader }, body: report });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD');
    expect(await response.text()).toBe('');
    const get = await fetch(`${reader}/usage`);
    expect(get.status).toBe(404);
    expect(await get.text()).toBe('');
    expect(get.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
  });

  test.each(['GET', 'PUT'])('Studio takes only POST there: %s gets 405 with an empty body', async (method) => {
    const response = await fetch(`${studio}/usage`, { method });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('POST');
    expect(await response.text()).toBe('');
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
  });

  test.each([
    ['no Origin', { 'Content-Type': 'application/json' }],
    ['the reader as Origin', { 'Content-Type': 'application/json', Origin: reader }],
  ])('Studio refuses a report with %s: 403, an empty body, no cookie', async (_label, headers) => {
    const response = await fetch(`${studio}/usage`, { method: 'POST', headers, body: report });
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('');
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
  });

  test('an unsupported host refuses a report with an empty body', async () => {
    const response = await fetch(`${unsupported}/usage`, { method: 'POST', headers: { Origin: unsupported }, body: report });
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('');
  });
});

describe('security headers', () => {
  test.each([
    ['a page', `${studio}/`, 'GET'],
    ['a rejected route', `${reader}/studio`, 'GET'],
    ['a rejected method', `${studio}/`, 'POST'],
    ['a rejected host', `${unsupported}/`, 'GET'],
  ])('%s carries the security headers', async (_label, url, method) => {
    const { headers } = await fetch(url, { method });
    expect(headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Content-Security-Policy')).toContain("default-src 'none'");
  });

  test('a versioned asset carries nosniff and no-referrer', async () => {
    const { headers } = await fetch(studio + (await assetPath()));
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  test('only Studio may use passkeys', async () => {
    expect((await fetch(`${studio}/`)).headers.get('Permissions-Policy')).toContain('publickey-credentials-create=(self)');
    expect((await fetch(`${reader}/`)).headers.get('Permissions-Policy')).toContain('publickey-credentials-create=()');
  });
});

if (process.env['EXPECT_PRODUCTION_REFUSAL']) {
  test('production mode refuses the development hosts', async () => {
    expect((await fetch(`${studio}/`)).status).toBe(404);
    expect((await fetch(`${reader}/`)).status).toBe(404);
  });

}

describe('the head of Studio', () => {
  test('is generic, noindex, carries the icons, the manifest and share tags for its own address', async () => {
    const response = await fetch(`${studio}/`);
    const html = await response.text();
    const head = /<head>([\s\S]*?)<\/head>/.exec(html)![1]!;
    expect(head).toContain('<title>Studio · manifest.page</title>');
    expect(head).toContain('<meta name="robots" content="noindex">');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(head).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml">');
    expect(head).toContain('<link rel="manifest" href="/site.webmanifest">');
    expect(head).toContain('<meta name="color-scheme" content="light dark">');
    expect(head).toContain('interactive-widget=resizes-visual');
    expect(head).toContain(`<meta property="og:url" content="${studio}/">`);
    expect(head).toContain(`<meta property="og:image" content="${studio}/og.png">`);
    expect(head).toContain(`<link rel="canonical" href="${studio}/">`);
    // The shared header and footer are in the markup before the script draws the page.
    expect(html).toContain('class="mp-shell-header"');
    expect(html).toContain('class="mp-shell-footer"');
  });
});
