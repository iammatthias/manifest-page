import { describe, expect, test } from 'bun:test';
import { hostProfile, httpsUpgrade, indexable, originFor, publicUrl, routeFor, rpIdFor, surfaceForUrl } from '../../apps/web/src/surfaces';

const production = hostProfile({ MANIFEST_ENV: 'production', READER_HOST: 'manifest.localhost', STUDIO_HOST: 'studio.manifest.localhost' });
const local = hostProfile({ MANIFEST_ENV: 'local', READER_HOST: 'manifest.localhost', STUDIO_HOST: 'studio.manifest.localhost' });

describe('production host profile', () => {
  test('serves exactly the two production origins', () => {
    expect(surfaceForUrl(new URL('https://manifest.page/'), production)).toBe('reader');
    expect(surfaceForUrl(new URL('https://studio.manifest.page/write'), production)).toBe('studio');
  });

  test.each([
    'https://studio.manifest.page:8443/',
    'https://manifest.page:4336/',
    'http://studio.manifest.page/',
    'https://studio.manifest.localhost/',
    'https://manifest.localhost/',
    'https://evil.example/',
  ])('refuses %s', (url) => {
    expect(surfaceForUrl(new URL(url), production)).toBeUndefined();
  });
});

describe('local host profile', () => {
  test('serves the development hosts on any port', () => {
    expect(surfaceForUrl(new URL('http://manifest.localhost:8787/'), local)).toBe('reader');
    expect(surfaceForUrl(new URL('http://studio.manifest.localhost:4321/'), local)).toBe('studio');
  });

  test('refuses the production hosts', () => {
    expect(surfaceForUrl(new URL('http://studio.manifest.page:8787/'), local)).toBeUndefined();
  });
});

describe('local preview origins behind an HTTPS proxy', () => {
  const preview = hostProfile({
    MANIFEST_ENV: 'local',
    READER_HOST: 'manifest.localhost',
    STUDIO_HOST: 'studio.manifest.localhost',
    PREVIEW_READER_ORIGIN: 'https://mac.example.ts.net',
    PREVIEW_STUDIO_ORIGIN: 'https://mac.example.ts.net:8443',
  });
  const proxied = (url: string) => new Request(url, { headers: { 'x-forwarded-proto': 'https' } });

  test('the two ports of one hostname are the two surfaces', () => {
    const reader = publicUrl(proxied('http://mac.example.ts.net/read'), preview);
    const studio = publicUrl(proxied('http://mac.example.ts.net:8443/'), preview);
    expect(surfaceForUrl(reader, preview)).toBe('reader');
    expect(surfaceForUrl(studio, preview)).toBe('studio');
    expect(originFor('studio', reader, preview)).toBe('https://mac.example.ts.net:8443');
    expect(originFor('reader', studio, preview)).toBe('https://mac.example.ts.net');
    expect(rpIdFor(studio, preview)).toBe('mac.example.ts.net');
  });

  test('the localhost hosts keep working beside the preview origins', () => {
    const url = publicUrl(new Request('http://studio.manifest.localhost:8787/'), preview);
    expect(surfaceForUrl(url, preview)).toBe('studio');
    expect(originFor('reader', url, preview)).toBe('http://manifest.localhost:8787');
    expect(rpIdFor(url, preview)).toBe('studio.manifest.localhost');
  });

  test('the preview hostname without the forwarded HTTPS scheme is refused', () => {
    const url = publicUrl(new Request('http://mac.example.ts.net:8443/'), preview);
    expect(surfaceForUrl(url, preview)).toBeUndefined();
  });

  test('production ignores preview origins and forwarded headers', () => {
    const profile = hostProfile({
      MANIFEST_ENV: 'production',
      READER_HOST: 'x',
      STUDIO_HOST: 'y',
      PREVIEW_READER_ORIGIN: 'https://mac.example.ts.net',
      PREVIEW_STUDIO_ORIGIN: 'https://mac.example.ts.net:8443',
    });
    expect(surfaceForUrl(publicUrl(proxied('http://mac.example.ts.net/'), profile), profile)).toBeUndefined();
  });
});

describe('the passkey probe', () => {
  const staging = hostProfile({ MANIFEST_ENV: 'staging', READER_HOST: 'staging.manifest.page', STUDIO_HOST: 'studio.staging.manifest.page' });

  test('Studio serves /probe on local and staging builds', () => {
    expect(routeFor('studio', '/probe', local)).toBe('serve');
    expect(routeFor('studio', '/probe/', staging)).toBe('serve');
  });

  test('production has no /probe on either surface', () => {
    expect(routeFor('studio', '/probe', production)).toBe('rejected');
    expect(routeFor('reader', '/studio/probe', production)).toBe('rejected');
    expect(routeFor('reader', '/probe', production)).toBe('missing');
  });
});

describe('plain HTTP and search engines on a deployed profile', () => {
  const staging = hostProfile({ MANIFEST_ENV: 'staging', READER_HOST: 'staging.manifest.page', STUDIO_HOST: 'studio.staging.manifest.page' });
  const local = hostProfile({ MANIFEST_ENV: 'local', READER_HOST: 'manifest.localhost', STUDIO_HOST: 'studio.manifest.localhost' });

  test('a plain-HTTP request for a served host goes to the same address over HTTPS', () => {
    expect(httpsUpgrade(new URL('http://manifest.page/docs?x=1'), production)).toBe('https://manifest.page/docs?x=1');
    expect(httpsUpgrade(new URL('http://studio.manifest.page/write'), production)).toBe('https://studio.manifest.page/write');
    expect(httpsUpgrade(new URL('http://studio.staging.manifest.page/'), staging)).toBe('https://studio.staging.manifest.page/');
  });

  test.each([
    ['another host', 'http://evil.example/', production],
    ['a staging host on production', 'http://staging.manifest.page/', production],
    ['a port', 'http://manifest.page:8080/', production],
    ['a request already on HTTPS', 'https://manifest.page/', production],
    ['the local profile', 'http://manifest.localhost/', local],
  ] as const)('%s is not redirected', (_label, url, profile) => {
    expect(httpsUpgrade(new URL(url), profile)).toBeUndefined();
  });

  test('only the production reader is open to search engines', () => {
    expect(indexable('reader', production, '/')).toBe(true);
    expect(indexable('reader', production, '/docs/protocol')).toBe(true);
    expect(indexable('studio', production, '/')).toBe(false);
    expect(indexable(undefined, production, '/')).toBe(false);
    expect(indexable('reader', staging, '/')).toBe(false);
    expect(indexable('reader', local, '/')).toBe(false);
  });

  test.each(['/read', '/read/', '/print', '/print/', '/brand'])('production %s gets X-Robots-Tag: noindex, as its meta says', (path) => {
    expect(indexable('reader', production, path)).toBe(false);
  });
});
