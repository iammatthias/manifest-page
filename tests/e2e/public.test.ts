// The public documents of the reader host, their Markdown representations, the machine-readable
// files, and the error responses. Runs against a built Worker: start `bun run preview`, or set BASE_PORT.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { API_ERROR_CODES } from '../../packages/core/src/envelope';
import { AuthorService } from '../../packages/core/src';
import { ERROR_CODES, LIMITS } from '../../packages/protocol/src/index';
import { LIMITS2 } from '../../packages/protocol/src/v2/limits';
import { READER_OPERATIONS } from '../../apps/web/src/bridge/reader-operations';
import { OFF_STUDIO_BRIDGE } from '../../apps/web/src/bridge/studio-surface';
import { NOT_IN_RELEASE } from '../../packages/cli/src/surface';
import { DOCUMENT_PATHS } from '../../apps/web/src/docs/tree';

const PORT = process.env['BASE_PORT'] ?? '8787';
const reader = `http://manifest.localhost:${PORT}`;
const studio = `http://studio.manifest.localhost:${PORT}`;
const SPEC = join(import.meta.dir, '../../spec');

const DOCUMENTS = [...DOCUMENT_PATHS];
const MACHINE_FILES = ['/llms.txt', '/skill.md', '/sitemap.xml', '/robots.txt', '/docs/operations.json'];
const SCHEMA_FILES = readdirSync(join(SPEC, 'schemas')).filter((name) => name.endsWith('.json'));
const STUDIO_ROUTES = ['/write', '/publications', '/settings', '/import'];
const MARKDOWN = { Accept: 'text/markdown' };

const get = (url: string, headers: Record<string, string> = {}) => fetch(url, { headers, redirect: 'manual' });
const text = async (url: string, headers: Record<string, string> = {}) => (await get(url, headers)).text();

const decode = (html: string) =>
  html.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const h1s = (html: string) => [...html.matchAll(/<h1[^>]*>(.*?)<\/h1>/gs)].map((match) => decode(match[1]!.replace(/<[^>]+>/g, '')).trim());
const markdownTitle = (markdown: string) => /^# (.+)$/m.exec(markdown)?.[1];
const absoluteUrls = (body: string) => [...body.matchAll(/https?:\/\/[^\s"'<>()`]+/g)].map((match) => new URL(match[0]));

describe('public documents as HTML', () => {
  test.each(DOCUMENTS)('%s has one h1, a canonical link, a description and the app declaration', async (path) => {
    const response = await get(reader + path);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toStartWith('text/html');
    expect(response.headers.get('Vary')).toContain('Accept');
    const html = await response.text();
    expect(h1s(html)).toHaveLength(1);
    expect(html).toMatch(/<html lang="en"[ >]/);
    expect(html).toContain(`<link rel="canonical" href="${reader}${path}">`);
    expect(/<meta name="description" content="([^"]+)"/.exec(html)?.[1]?.length).toBeGreaterThan(20);
    expect(html.match(/name="is-agentic-site-type"/g)).toEqual(['name="is-agentic-site-type"']);
    expect(html).toContain('<meta name="is-agentic-site-type" content="app">');
  });

  test.each(DOCUMENTS)('%s has no script, so it reads the same with JavaScript off', async (path) => {
    expect(await text(reader + path)).not.toContain('<script');
  });

  test.each(DOCUMENTS)('%s has headings in order', async (path) => {
    const levels = [...(await text(reader + path)).matchAll(/<h([1-6])[\s>]/g)].map((match) => Number(match[1]));
    expect(levels[0]).toBe(1);
    for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(1);
  });

  test.each(DOCUMENTS)('%s links to the documentation, about, privacy and contact pages', async (path) => {
    const html = await text(reader + path);
    for (const target of ['/docs', '/about', '/privacy', '/contact']) expect(html).toMatch(new RegExp(`href="(${reader})?${target}"`));
  });

  test('every link between public pages reaches a page', async () => {
    const targets = new Set<string>();
    for (const path of DOCUMENTS) {
      for (const match of (await text(reader + path)).matchAll(/href="([^"]+)"/g)) {
        const url = new URL(decode(match[1]!), reader + path);
        if (url.origin === reader) targets.add(url.pathname);
      }
    }
    for (const target of targets) expect([target, (await get(reader + target)).status]).toEqual([target, 200]);
  });

  test('an address with a trailing slash names the address without it as canonical', async () => {
    const html = await text(`${reader}/docs/format/`);
    expect(html).toContain(`<link rel="canonical" href="${reader}/docs/format">`);
    expect(html).toMatch(/<a href="\/docs\/format" aria-current="page"/);
  });

  test('the home page offers Studio', async () => {
    const html = await text(`${reader}/`);
    expect(html).toContain(`href="${studio}/"`);
  });
});

describe('public documents as Markdown', () => {
  test.each(DOCUMENTS)('%s returns Markdown with the same title', async (path) => {
    const [html, response] = await Promise.all([text(reader + path), get(reader + path, MARKDOWN)]);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
    expect(response.headers.get('Vary')).toContain('Accept');
    const markdown = await response.text();
    expect(markdown.startsWith('# ')).toBe(true);
    expect(markdownTitle(markdown)).toBe(h1s(html)[0]);
  });

  test.each([
    ['no Accept header', undefined, 'text/html'],
    ['*/*', '*/*', 'text/html'],
    ['a browser', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'text/html'],
    ['Markdown before a wildcard', 'text/markdown, */*', 'text/markdown'],
    ['Markdown at a higher q-value', 'text/markdown, text/html;q=0.9', 'text/markdown'],
    ['Markdown at a lower q-value', 'text/markdown;q=0.5, text/html', 'text/html'],
    ['Markdown refused', 'text/markdown;q=0, */*', 'text/html'],
    ['text/* with HTML first', 'text/html, text/*', 'text/html'],
  ])('%s gets %s', async (_label, accept, expected) => {
    const response = await get(`${reader}/docs`, accept === undefined ? {} : { Accept: accept });
    expect(response.headers.get('Content-Type')).toStartWith(expected === 'text/html' ? 'text/html' : 'text/markdown');
  });

  test('a repeated request keeps each representation', async () => {
    for (let round = 0; round < 3; round++) {
      expect((await get(`${reader}/docs/format`, MARKDOWN)).headers.get('Content-Type')).toStartWith('text/markdown');
      expect((await get(`${reader}/docs/format`)).headers.get('Content-Type')).toStartWith('text/html');
    }
  });

  test('HEAD returns the headers without a body', async () => {
    const response = await fetch(`${reader}/docs`, { method: 'HEAD', headers: MARKDOWN });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toStartWith('text/markdown');
    expect(await response.text()).toBe('');
  });
});

describe('errors', () => {
  test.each(['/nope', '/docs/nope', '/schemas/v1/nope.json'])('%s gets the readable 404 page', async (path) => {
    const response = await get(reader + path);
    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toStartWith('text/html');
    expect(response.headers.get('Vary')).toContain('Accept');
    const html = await response.text();
    expect(h1s(html)).toEqual(['Page not found']);
    expect(html).not.toContain('rel="canonical"');
    expect(html).toContain('href="/docs"');
  });

  test.each(['/nope', '/docs/nope', '/schemas/v1/nope.json'])('%s gets the 404 page as Markdown', async (path) => {
    const response = await get(reader + path, MARKDOWN);
    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
    expect(response.headers.get('Vary')).toContain('Accept');
    expect(markdownTitle(await response.text())).toBe('Page not found');
  });

  test.each([
    ['POST', '/docs'],
    ['PUT', '/'],
    ['DELETE', '/llms.txt'],
    ['POST', '/schemas/v1/protocol.schema.json'],
  ])('%s %s gets 405 with the allowed methods', async (method, path) => {
    const response = await fetch(reader + path, { method });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD');
  });
});

describe('machine-readable files', () => {
  test.each(SCHEMA_FILES)('/schemas/v1/%s equals the specification file', async (name) => {
    const response = await get(`${reader}/schemas/v1/${name}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/schema+json');
    expect(Buffer.from(await response.arrayBuffer()).equals(readFileSync(join(SPEC, 'schemas', name)))).toBe(true);
  });

  test.each([
    ['api.schema.json', 'api.schema.json'],
    ['protocol.schema.json', 'protocol-v2.schema.json'],
  ])('/schemas/v2/%s equals the overlay file factory/protocol-v2/%s', async (name, file) => {
    const response = await get(`${reader}/schemas/v2/${name}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/schema+json');
    expect(Buffer.from(await response.arrayBuffer()).equals(readFileSync(join(SPEC, '../factory/protocol-v2', file)))).toBe(true);
  });

  test('llms.txt links every document and schema with full addresses', async () => {
    const response = await get(`${reader}/llms.txt`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    const body = await response.text();
    expect(body.startsWith('# manifest.page\n\n> ')).toBe(true);
    for (const path of DOCUMENTS.filter((p) => p !== '/')) expect(body).toContain(`](${reader}${path})`);
    for (const name of SCHEMA_FILES) expect(body).toContain(`](${reader}/schemas/v1/${name})`);
    expect(new Set(absoluteUrls(body).map((url) => url.origin))).toEqual(new Set([reader]));
  });

  test('/skill.md is the skill in the repository, and the docs and llms.txt lead to it', async () => {
    const response = await get(`${reader}/skill.md`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
    expect(await response.text()).toBe(readFileSync(join(SPEC, '../skills/manifest-page/SKILL.md'), 'utf8'));
    expect(await (await get(`${reader}/docs/agents`)).text()).toContain('Follow\nhttps://manifest.page/skill.md\nto set up my publisher');
    expect(await (await get(`${reader}/llms.txt`)).text()).toContain(`](${reader}/skill.md)`);
  });

  test('sitemap.xml lists every public page and no Studio address', async () => {
    const response = await get(`${reader}/sitemap.xml`);
    expect(response.headers.get('Content-Type')).toBe('application/xml; charset=utf-8');
    const locations = [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    expect(locations).toEqual([...DOCUMENTS, '/read'].map((path) => reader + path));
  });

  test('robots.txt allows crawling and names the sitemap', async () => {
    const response = await get(`${reader}/robots.txt`);
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    const body = await response.text();
    expect(body).toContain('User-agent: *\nAllow: /\n');
    expect(body).toContain(`Sitemap: ${reader}/sitemap.xml`);
  });
});

describe('surfaces', () => {
  const readerOnly = [...DOCUMENTS.filter((path) => path !== '/'), ...MACHINE_FILES, '/read', ...SCHEMA_FILES.map((name) => `/schemas/v1/${name}`)];

  test.each(readerOnly)('Studio returns a plain 404 for %s', async (path) => {
    const response = await get(studio + path, MARKDOWN);
    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
  });

  test.each(STUDIO_ROUTES)('the reader returns a plain 404 for the Studio route %s', async (path) => {
    const response = await get(reader + path);
    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
  });

  test('Studio serves its own page at / with no Markdown representation', async () => {
    const response = await get(`${studio}/`, MARKDOWN);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toStartWith('text/html');
  });
});

describe('security headers', () => {
  test.each([
    ['an HTML document', `${reader}/docs`, {}, 'GET'],
    ['a Markdown document', `${reader}/docs`, MARKDOWN, 'GET'],
    ['the HTML 404', `${reader}/nope`, {}, 'GET'],
    ['the Markdown 404', `${reader}/nope`, MARKDOWN, 'GET'],
    ['a 405', `${reader}/docs`, {}, 'POST'],
    ['a schema', `${reader}/schemas/v1/protocol.schema.json`, {}, 'GET'],
    ['llms.txt', `${reader}/llms.txt`, {}, 'GET'],
    ['sitemap.xml', `${reader}/sitemap.xml`, {}, 'GET'],
    ['robots.txt', `${reader}/robots.txt`, {}, 'GET'],
    ['operations.json', `${reader}/docs/operations.json`, {}, 'GET'],
  ])('%s carries the security headers', async (_label, url, headers, method) => {
    const response = await fetch(url, { method, headers });
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(response.headers.get('Permissions-Policy')).toContain('publickey-credentials-create=()');
    expect(response.headers.get('Set-Cookie')).toBeNull();
  });
});

describe('no third-party origin', () => {
  const allowed = new Set(['manifest.localhost', 'studio.manifest.localhost', 'manifest.page', 'studio.manifest.page']);
  /** The site's own source repository, which the command's install line and source build name. */
  const repository = ['https://github.com/iammatthias/manifest-page', 'https://raw.githubusercontent.com/iammatthias/manifest-page/main/install.sh'];
  const firstParty = (url: URL) => allowed.has(url.hostname) || repository.includes(url.href);

  test.each(DOCUMENTS)('%s references only manifest.page origins in both representations', async (path) => {
    for (const body of [await text(reader + path), await text(reader + path, MARKDOWN)]) {
      expect(absoluteUrls(body).filter((url) => !firstParty(url)).map((url) => url.href)).toEqual([]);
    }
  });
});

describe('the documents match the code and the specification', () => {
  const sdk = text(`${reader}/docs/sdk`, MARKDOWN);
  const errors = text(`${reader}/docs/errors`, MARKDOWN);
  const limits = text(`${reader}/docs/limits`, MARKDOWN);
  const schemas = text(`${reader}/docs/site`, MARKDOWN);

  const api = text(`${reader}/docs/api`, MARKDOWN);
  // The spec's catalog with the current format's overlay in place by name, then its added operations.
  type Listed = { name: string; surfaces: string[] };
  const spec = JSON.parse(readFileSync(join(SPEC, 'operations.json'), 'utf8')).operations as Listed[];
  const overlay = JSON.parse(readFileSync(join(SPEC, '../factory/protocol-v2/operations.json'), 'utf8')).operations as Listed[];
  const catalog = [...spec.map((o) => overlay.find((v) => v.name === o.name) ?? o), ...overlay.filter((v) => !spec.some((o) => o.name === v.name))].filter((o) => !NOT_IN_RELEASE.has(o.name));
  // An operation Studio's bridge does not offer (DESIGN 33.7, N3: project.delete, whose only surface is Studio's) runs nowhere in this build.
  const runnable = new Set<string>([...AuthorService.operations2, ...READER_OPERATIONS].filter((name) => !OFF_STUDIO_BRIDGE.has(name)));

  test('no document names the reading library operations', async () => {
    for (const body of [await sdk, await api, await text(`${reader}/llms.txt`)]) expect(body).not.toMatch(/library\.(list|remove|export|import)|bundle\.import/);
  });

  test('/docs/sdk lists every operation of this release once, grouped by domain, and marks exactly the ones this build runs', async () => {
    const rows = [...(await sdk).matchAll(/^- \[([a-zA-Z]+\.[a-zA-Z]+)\]\(\/docs\/api#\1\): offered in [^.]+\. (Runs in: [^.]+|Not built)\.$/gm)];
    expect(rows.map((row) => row[1]).sort()).toEqual(catalog.map((operation) => operation.name).sort());
    const built = rows.filter((row) => row[2] !== 'Not built').map((row) => row[1]);
    expect(built.sort()).toEqual([...runnable].sort());
  });

  test('/docs/api has a section with an anchor for every operation', async () => {
    const html = await text(`${reader}/docs/api`);
    for (const { name } of catalog) {
      expect(html).toContain(`<h3 id="${name}">${name}</h3>`);
      expect(await api).toContain(`### ${name}`);
    }
  });

  test('/docs/api lists every API error code', async () => {
    for (const code of API_ERROR_CODES) expect(await api).toContain(`- \`${code}\`: `);
  });

  test('/docs/operations.json is the catalog with where this build runs each operation', async () => {
    const response = await get(`${reader}/docs/operations.json`);
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    const index = (await response.json()) as { operations: { name: string; surfaces: string[]; built: Record<string, boolean> }[] };
    expect(index.operations.map((o) => o.name)).toEqual(catalog.map((o) => o.name));
    for (const operation of index.operations) {
      expect([operation.name, Object.values(operation.built).some(Boolean)]).toEqual([operation.name, runnable.has(operation.name)]);
    }
  });

  test('/docs/errors lists every protocol error code', async () => {
    for (const code of ERROR_CODES) expect(await errors).toContain(`- \`${code}\`: `);
  });

  test('/docs/limits gives each protocol limit', async () => {
    const shown = (n: number) => n.toLocaleString('en-US');
    // Not on the page: limits of the older format only (factory/protocol-v2/policy.json notInherited).
    const olderOnly = Object.keys(JSON.parse(readFileSync(join(import.meta.dir, '../../factory/protocol-v2/policy.json'), 'utf8')).notInherited);
    const notShown = new Set(['gzipHeaderBytes', 'authorityCertificates', 'authorityApprovals', ...olderOnly, 'consistencyHashes', 'linkRecordsMinimum']);
    for (const [name, value] of Object.entries({ ...LIMITS, ...LIMITS2 })) {
      if (notShown.has(name)) continue;
      expect([name, (await limits).includes(shown(value))]).toEqual([name, true]);
    }
  });

  test('/docs/site names every schema file', async () => {
    for (const name of SCHEMA_FILES) expect(await schemas).toContain(`(/schemas/v1/${name})`);
  });
});

// ---- The head of every page, the icons, the manifest and the footer ----

const metaOf = (html: string, attribute: 'name' | 'property', value: string) =>
  [...html.matchAll(new RegExp(`<meta ${attribute}="${value}" content="([^"]*)"`, 'g'))].map((match) => decode(match[1]!));
const linksOf = (html: string, rel: string) => [...html.matchAll(new RegExp(`<link rel="${rel}"([^>]*)>`, 'g'))].map((match) => match[1]!);
const pngSize = (bytes: Uint8Array) => ({ width: new DataView(bytes.buffer, bytes.byteOffset).getUint32(16), height: new DataView(bytes.buffer, bytes.byteOffset).getUint32(20) });
const profileIndexable = false; // The local preview is not the production reader: the Worker sends X-Robots-Tag: noindex.

/** The head's share tags, the same on every page: a preview card reads these and nothing else. */
function expectShareTags(html: string, { url, type = 'website' }: { url: string | null; type?: string }) {
  const head = /<head>([\s\S]*?)<\/head>/.exec(html)![1]!;
  const title = decode(/<title>([^<]*)<\/title>/.exec(head)![1]!);
  expect(metaOf(head, 'property', 'og:title')).toEqual([title]);
  expect(metaOf(head, 'name', 'twitter:title')).toEqual([title]);
  expect(metaOf(head, 'name', 'description')).toHaveLength(1);
  expect(metaOf(head, 'property', 'og:description')).toEqual(metaOf(head, 'name', 'description'));
  expect(metaOf(head, 'name', 'twitter:description')).toEqual(metaOf(head, 'name', 'description'));
  expect(metaOf(head, 'property', 'og:type')).toEqual([type]);
  expect(metaOf(head, 'property', 'og:site_name')).toEqual(['manifest.page']);
  expect(metaOf(head, 'property', 'og:url')).toEqual(url === null ? [] : [url]);
  if (url !== null) expect(head).toContain(`<link rel="canonical" href="${url}">`);
  const origin = new URL(url ?? reader).origin;
  expect(metaOf(head, 'property', 'og:image')).toEqual([`${origin}/og.png`]);
  expect(metaOf(head, 'name', 'twitter:image')).toEqual([`${origin}/og.png`]);
  expect(metaOf(head, 'property', 'og:image:width')).toEqual(['1200']);
  expect(metaOf(head, 'property', 'og:image:height')).toEqual(['630']);
  expect(metaOf(head, 'property', 'og:image:alt')).toEqual(['The manifest.page mark and name.']);
  expect(metaOf(head, 'name', 'twitter:card')).toEqual(['summary_large_image']);
  // No address in the head holds a fragment (the theme colours are the only hashes).
  expect([...head.matchAll(/(?:href|content)="([^"]*#[^"]*)"/g)].map((match) => match[1]).filter((value) => !/^#[0-9a-f]{6}$/.test(value!))).toEqual([]);
  return head;
}

describe('the head of a public page', () => {
  test.each(['/', '/docs', '/about', '/docs/format'])('%s carries the icons, manifest, theme colours and robots', async (path) => {
    const response = await get(reader + path);
    const html = await response.text();
    expect(linksOf(html, 'icon').map((attributes) => /href="([^"]+)"/.exec(attributes)![1])).toEqual(['/favicon.svg', '/favicon.ico']);
    expect(linksOf(html, 'apple-touch-icon')).toHaveLength(1);
    expect(linksOf(html, 'manifest')).toHaveLength(1);
    expect(metaOf(html, 'name', 'color-scheme')).toEqual(['light dark']);
    expect(html).toContain('<meta name="theme-color" content="#f5f6f7" media="(prefers-color-scheme: light)">');
    expect(html).toContain('<meta name="theme-color" content="#11141a" media="(prefers-color-scheme: dark)">');
    expect(html.match(/<link rel="canonical"/g)).toHaveLength(1);
    // The meta and the Worker's header agree: this host is not the production reader, so both say noindex.
    expect(metaOf(html, 'name', 'robots')).toEqual([profileIndexable ? 'index, follow' : 'noindex']);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
  });

  test.each(DOCUMENTS)('%s carries the share tags, with its own address and no fragment', async (path) => {
    expectShareTags(await text(reader + path), { url: `${reader}${path === '/' ? '/' : path}` });
  });

  test('the readable 404 is noindex and carries the share tags, with no canonical and no og:url', async () => {
    const html = await text(`${reader}/not-a-page`);
    expect(metaOf(html, 'name', 'robots')).toEqual(['noindex']);
    expect(html).not.toContain('rel="canonical"');
    expectShareTags(html, { url: null });
  });
});

describe('the head of /read, /print and Studio', () => {
  // An issue lives only in the URL fragment, which the server and a preview fetcher never see. These pages
  // carry a fixed title and description, and share tags whose addresses are the page's own, never a fragment.
  // /read and /print name no og:url or canonical: an app that opens og:url instead of the shared link would
  // drop the fragment and land on an empty page.
  test.each([
    [`${reader}/read`, 'An issue on manifest.page', 'article', null],
    [`${reader}/print`, 'Print · manifest.page', 'website', null],
    [`${studio}/`, 'Studio · manifest.page', 'website', `${studio}/`],
    [`${studio}/write`, 'Studio · manifest.page', 'website', `${studio}/`],
  ])('%s is generic, noindex and previews as itself', async (address, title, type, url) => {
    const html = await text(address);
    const head = expectShareTags(html, { url, type });
    expect(/<title>([^<]*)<\/title>/.exec(head)![1]).toBe(title);
    expect(metaOf(head, 'name', 'robots')).toEqual(['noindex']);
    expect(head).not.toMatch(/rel="(prefetch|preload|prerender|preconnect|dns-prefetch)"/);
    expect(linksOf(head, 'manifest')).toHaveLength(1);
    expect(html).toMatch(/<html lang="en"[ >]/);
  });

  test("/read's static head describes an issue, not the empty screen", async () => {
    const head = /<head>([\s\S]*?)<\/head>/.exec(await text(`${reader}/read`))![1]!;
    expect(head).not.toMatch(/open a file/i);
    expect(metaOf(head, 'name', 'description')).toEqual(["Your browser checks the publisher's signature, then shows the issue."]);
  });
});

describe('icons and the web manifest, on both origins', () => {
  const FILES: Array<[string, string]> = [
    ['/favicon.svg', 'image/svg+xml'],
    ['/favicon.ico', 'image/vnd.microsoft.icon'],
    ['/apple-touch-icon.png', 'image/png'],
    ['/icon-192.png', 'image/png'],
    ['/icon-512.png', 'image/png'],
    ['/icon-maskable-512.png', 'image/png'],
    ['/og.png', 'image/png'],
    ['/site.webmanifest', 'application/manifest+json'],
  ];
  test.each(FILES.flatMap(([path, type]) => [[reader, path, type] as const, [studio, path, type] as const]))('%s%s is served as %s', async (origin, path, type) => {
    const response = await get(origin + path);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toStartWith(type);
  });

  test('the share image is 1200 by 630 and the touch icon 180 by 180', async () => {
    expect(pngSize(new Uint8Array(await (await get(`${reader}/og.png`)).arrayBuffer()))).toEqual({ width: 1200, height: 630 });
    expect(pngSize(new Uint8Array(await (await get(`${reader}/apple-touch-icon.png`)).arrayBuffer()))).toEqual({ width: 180, height: 180 });
  });

  test('the manifest is valid JSON, names the site and lists a 192 and a 512 icon that are served at those sizes', async () => {
    const manifest = (await (await get(`${reader}/site.webmanifest`)).json()) as { name: string; short_name: string; theme_color: string; background_color: string; icons: Array<{ src: string; sizes: string; type: string }> };
    expect(manifest.name).toBe('manifest.page');
    expect(manifest.short_name.length).toBeGreaterThan(0);
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/);
    const sizes = manifest.icons.map((icon) => icon.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    for (const icon of manifest.icons) {
      const response = await get(reader + icon.src);
      expect(response.headers.get('Content-Type')).toStartWith(icon.type);
      const [width = NaN, height = NaN] = icon.sizes.split('x').map(Number);
      expect(pngSize(new Uint8Array(await response.arrayBuffer()))).toEqual({ width, height });
    }
  });

  test('the strict content policy allows each icon link: same origin images and a same origin manifest', async () => {
    const policy = (await get(`${reader}/`)).headers.get('Content-Security-Policy') ?? '';
    // A development server sends none; a built Worker sends it.
    if (policy) {
      expect(policy).toContain("img-src 'self'");
      expect(policy).toContain("manifest-src 'self'");
    }
  });
});

describe('the footer', () => {
  test('is the same four links on every public page, and each label is its page title', async () => {
    const expected = ['Docs', 'About', 'Privacy', 'Contact'];
    for (const path of ['/', '/docs/format', '/about', '/privacy', '/contact']) {
      const html = await text(reader + path);
      const footer = /<footer class="mp-shell-footer"[^>]*>([\s\S]*?)<\/footer>/.exec(html)![1]!;
      expect([...footer.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((match) => match[2])).toEqual(expected);
    }
    // "Docs" is the docs index's short name (its page is titled Documentation); the others are their pages' titles.
    for (const [label, target] of [['About', '/about'], ['Privacy', '/privacy'], ['Contact', '/contact']] as const) {
      expect(h1s(await text(reader + target))).toEqual([label]);
    }
  });

  test('the header is a link to the reader home, with Docs and Studio at the right', async () => {
    const html = await text(`${reader}/docs`);
    expect(html).toMatch(/<header class="mp-shell-header"[^>]*>/);
    expect(html).toContain(`<a class="mp-lockup" href="${reader}/"`);
    expect(html).toMatch(new RegExp(`href="${studio}/"[^>]*>Studio</a>`));
    expect(html).not.toContain('>Reader</a>');
  });
});
