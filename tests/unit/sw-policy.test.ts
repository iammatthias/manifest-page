import { describe, expect, test } from 'bun:test';
import {
  assetReferences,
  belongsTo,
  cachesToDelete,
  parseToWorker,
  precached,
  webFont,
  routeRequest,
  SHELL_PATHS,
} from '../../apps/web/src/sw/policy';
import { signingFailureMessage, OFFLINE_SIGNING_MESSAGE } from '../../apps/web/src/sw/offline';
import { hostProfile, routeFor } from '../../apps/web/src/surfaces';

const ORIGIN = 'https://studio.manifest.page';
const navigate = (path: string) => routeRequest({ url: ORIGIN + path, method: 'GET', mode: 'navigate' }, ORIGIN);

describe('service worker routing', () => {
  test('a navigation to a stored page goes to the network first, with the stored copy keyed without query or fragment', () => {
    expect(navigate('/write?draft=abc')).toEqual({ kind: 'page', key: '/write' });
    expect(navigate('/read#p=payload')).toEqual({ kind: 'page', key: '/read' });
    expect(navigate('/docs/')).toEqual({ kind: 'page', key: '/docs' });
  });

  test('versioned files are served from any stored version', () => {
    expect(routeRequest({ url: `${ORIGIN}/_astro/a.js`, method: 'GET', mode: 'cors' }, ORIGIN)).toEqual({ kind: 'asset' });
  });

  test.each([
    ['another origin', { url: 'https://manifest.page/_astro/a.js', method: 'GET', mode: 'cors' }],
    ['a navigation to another origin', { url: 'https://manifest.page/read', method: 'GET', mode: 'navigate' }],
    ['a POST', { url: `${ORIGIN}/write`, method: 'POST', mode: 'navigate' }],
    ['a data fetch of a page', { url: `${ORIGIN}/docs`, method: 'GET', mode: 'cors' }],
    ['an address that is not stored', { url: `${ORIGIN}/sitemap.xml`, method: 'GET', mode: 'navigate' }],
    ['the service worker script', { url: `${ORIGIN}/sw.js`, method: 'GET', mode: 'same-origin' }],
    ['a versioned file with a query', { url: `${ORIGIN}/_astro/a.js?x=1`, method: 'GET', mode: 'cors' }],
  ])('%s goes to the network', (_label, request) => {
    expect(routeRequest(request, ORIGIN)).toEqual({ kind: 'network' });
  });

  test.each(['/read', '/print'])('the page %s can open from storage', (path) => {
    expect(routeRequest({ url: `${ORIGIN}${path}`, method: 'GET', mode: 'navigate' }, ORIGIN)).toEqual({ kind: 'page', key: path });
  });

  test('every stored page is a page one of the surfaces serves', () => {
    const profile = hostProfile({ MANIFEST_ENV: 'production', READER_HOST: '', STUDIO_HOST: '' });
    for (const path of SHELL_PATHS) {
      expect([routeFor('reader', path, profile), routeFor('studio', path, profile)]).toContain('serve');
    }
  });

  test('shell references list each versioned file once', () => {
    const html = '<link href="/_astro/a.css"><script src="/_astro/b.js"></script><script src="/_astro/b.js"></script>';
    expect(assetReferences(html)).toEqual(['/_astro/a.css', '/_astro/b.js']);
  });
});

describe('cache versions', () => {
  test('activation keeps the current version and the newest older one', () => {
    const names = ['manifest-app-1', 'manifest-app-2', 'other', 'manifest-app-3', 'manifest-app-4'];
    expect(cachesToDelete(names, 'manifest-app-4')).toEqual(['manifest-app-1', 'manifest-app-2']);
    expect(cachesToDelete(['manifest-app-4'], 'manifest-app-4')).toEqual([]);
  });

  test('a page belongs to a build only when every versioned file it loaded is one of the build\'s', () => {
    const assets = ['/_astro/a.js', '/_astro/b.css'];
    expect(belongsTo(['/_astro/a.js', '/_astro/b.css'], assets)).toBe(true);
    expect(belongsTo(['/_astro/a.js', '/_astro/c.js'], assets)).toBe(false);
  });

  test('only well-formed page messages reach the service worker', () => {
    expect(parseToWorker({ type: 'check', references: ['/_astro/a.js'] })).toEqual({ type: 'check', references: ['/_astro/a.js'] });
    expect(parseToWorker({ type: 'check', references: [1] })).toBeNull();
    expect(parseToWorker({ type: 'activate' })).toBeNull();
    expect(parseToWorker('check')).toBeNull();
    expect(parseToWorker(null)).toBeNull();
  });
});

describe('offline signing', () => {
  test('a failed passkey offline says the device is offline and the draft is unchanged', () => {
    expect(signingFailureMessage('The passkey request was cancelled.', false)).toBe(OFFLINE_SIGNING_MESSAGE);
    expect(OFFLINE_SIGNING_MESSAGE).toContain('Nothing was published');
    expect(signingFailureMessage('The passkey request was cancelled.', true)).toBe('The passkey request was cancelled.');
  });
});

describe('what a build may carry', () => {
  test('no face but the ones print embeds', () => {
    expect(['/_astro/a.js', '/_astro/fraunces-latin.woff2', '/_astro/figtree.woff', '/_astro/Other-Regular.ttf', '/_astro/NotoSerif-Regular-x.ttf', '/_astro/NotoSansCJKsc-Regular-subset-y.otf'].filter(webFont)).toEqual([
      '/_astro/fraunces-latin.woff2',
      '/_astro/figtree.woff',
      '/_astro/Other-Regular.ttf',
    ]);
  });
});

describe('what install stores', () => {
  test('every versioned file except the print fonts', () => {
    expect(['/_astro/a.js', '/_astro/b.css', '/_astro/c.svg', '/_astro/NotoSerif-Regular-x.ttf', '/_astro/NotoSansCJKsc-Regular-subset-y.otf'].filter(precached)).toEqual([
      '/_astro/a.js',
      '/_astro/b.css',
      '/_astro/c.svg',
    ]);
  });
});
