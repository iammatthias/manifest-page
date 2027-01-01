// The short-link route classifier on both hosts (DESIGN 34.5, 34.13), and what the host gate and
// search indexing do with its pages. The running Worker's answers, Markdown negotiation included,
// are checked in tests/e2e/short-worker.ts.
import { expect, test } from 'bun:test';
import { classifyShort, isShortPage } from '../../apps/web/src/short/routes';
import { hostProfile, indexable, routeFor } from '../../apps/web/src/surfaces';

const S = 'apple-brick-cloud';
const profile = hostProfile({ MANIFEST_ENV: 'production', READER_HOST: 'manifest.page', STUDIO_HOST: 'studio.manifest.page' });
const classify = (surface: 'reader' | 'studio', path: string, method = 'GET') => classifyShort(surface, new URL(path, surface === 'reader' ? 'https://manifest.page' : 'https://studio.manifest.page'), method);

const cases: [string, 'reader' | 'studio', string, string, unknown][] = [
  ['the page', 'reader', `/s/${S}`, 'GET', { kind: 'page' }],
  ['the page by HEAD', 'reader', `/s/${S}`, 'HEAD', { kind: 'page' }],
  ['the page by POST', 'reader', `/s/${S}`, 'POST', { kind: 'method', allow: ['GET', 'HEAD'] }],
  ['a trailing slash', 'reader', `/s/${S}/`, 'GET', { kind: 'not-found' }],
  ['an uppercase slug', 'reader', '/s/Apple-brick-cloud', 'GET', { kind: 'not-found' }],
  ['an encoded slug', 'reader', '/s/%61pple-brick-cloud', 'GET', { kind: 'not-found' }],
  ['two words', 'reader', '/s/apple-brick', 'GET', { kind: 'not-found' }],
  ['bare /s', 'reader', '/s', 'GET', { kind: 'not-found' }],
  ['bare /s/', 'reader', '/s/', 'GET', { kind: 'not-found' }],
  ['the row', 'reader', `/s/api/${S}`, 'GET', { kind: 'api', endpoint: 'read', slug: S }],
  ['the row by HEAD', 'reader', `/s/api/${S}`, 'HEAD', { kind: 'method', allow: ['GET'] }],
  ['the row with a query', 'reader', `/s/api/${S}?x=1`, 'GET', { kind: 'bad-request' }],
  ['the first items page', 'reader', `/s/api/${S}/items`, 'GET', { kind: 'api', endpoint: 'items', slug: S, after: null }],
  ['a later items page', 'reader', `/s/api/${S}/items?after=dust-echo-fable`, 'GET', { kind: 'api', endpoint: 'items', slug: S, after: 'dust-echo-fable' }],
  ['items after a non-slug', 'reader', `/s/api/${S}/items?after=DUST`, 'GET', { kind: 'bad-request' }],
  ['items with another query', 'reader', `/s/api/${S}/items?limit=5`, 'GET', { kind: 'bad-request' }],
  ['items with two afters', 'reader', `/s/api/${S}/items?after=dust-echo-fable&after=dust-echo-fable`, 'GET', { kind: 'bad-request' }],
  ['items by POST', 'reader', `/s/api/${S}/items`, 'POST', { kind: 'method', allow: ['GET'] }],
  ['items on Studio', 'studio', `/s/api/${S}/items?after=dust-echo-fable`, 'GET', { kind: 'api', endpoint: 'items', slug: S, after: 'dust-echo-fable' }],
  ['items on Studio by POST', 'studio', `/s/api/${S}/items`, 'POST', { kind: 'method', allow: ['GET'] }],
  ['list-state on the reader', 'reader', '/s/api/list-state', 'POST', { kind: 'api', endpoint: 'list-state' }],
  ['list-state on Studio', 'studio', '/s/api/list-state', 'POST', { kind: 'api', endpoint: 'list-state' }],
  ['list-state by GET', 'reader', '/s/api/list-state', 'GET', { kind: 'method', allow: ['POST'] }],
  ['the nonce on Studio', 'studio', '/s/api/nonce', 'POST', { kind: 'api', endpoint: 'nonce' }],
  ['a write on Studio', 'studio', '/s/api/write', 'POST', { kind: 'api', endpoint: 'write' }],
  ['a write by GET', 'studio', '/s/api/write', 'GET', { kind: 'method', allow: ['POST'] }],
  ['the nonce on the reader', 'reader', '/s/api/nonce', 'POST', { kind: 'not-found' }],
  ['a write on the reader', 'reader', '/s/api/write', 'POST', { kind: 'not-found' }],
  ['a page on Studio', 'studio', `/s/${S}`, 'GET', { kind: 'not-found' }],
  ['a row on Studio', 'studio', `/s/api/${S}`, 'GET', { kind: 'api', endpoint: 'read', slug: S }],
  ['/admin on Studio', 'studio', '/admin', 'GET', { kind: 'admin' }],
  ['/admin by POST', 'studio', '/admin', 'POST', { kind: 'method', allow: ['GET', 'HEAD'] }],
  ['/admin/ on Studio', 'studio', '/admin/', 'GET', { kind: 'not-found' }],
  ['/admin on the reader', 'reader', '/admin', 'GET', null],
  ['another reader path', 'reader', '/read', 'GET', null],
  ['a path that only starts with s', 'reader', '/sitemap.xml', 'GET', null],
];

test.each(cases)('%s', (_, surface, path, method, want) => {
  expect(classify(surface, path, method)).toEqual(want as never);
});

test('the host gate serves the two pages and nothing else of /s/', () => {
  expect(routeFor('reader', `/s/${S}`, profile)).toBe('serve');
  expect(routeFor('studio', '/admin', profile)).toBe('serve');
  expect(routeFor('studio', `/s/${S}`, profile)).toBe('rejected');
  expect(routeFor('reader', '/admin', profile)).toBe('missing');
  expect(isShortPage('reader', `/s/${S}/`)).toBe(false);
});

test('search engines never list a short-link page', () => {
  expect(indexable('reader', profile, `/s/${S}`)).toBe(false);
  expect(indexable('reader', profile, '/docs')).toBe(true);
});
