// Runs against a built Worker. Start `bun run preview` first, or set BASE_PORT.
import { describe, expect, test } from 'bun:test';

const PORT = process.env['BASE_PORT'] ?? '8787';
const reader = `http://manifest.localhost:${PORT}`;
const studio = `http://studio.manifest.localhost:${PORT}`;
const unsupported = `http://evil.localhost:${PORT}`;

/** MP-SEC-004, one directive per clause. */
const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
];

describe('service worker script', () => {
  test.each([reader, studio])('%s/sw.js is served fresh, as JavaScript, with the security headers', async (origin) => {
    const response = await fetch(`${origin}/sw.js`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toStartWith('text/javascript');
    expect(response.headers.get('Cache-Control')).toBe('no-cache');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    const expected = origin === studio ? POLICY.map((d) => (d === "connect-src 'self'" ? "connect-src 'self' https:" : d)) : POLICY;
    expect(response.headers.get('Content-Security-Policy')?.split('; ')).toEqual(expected);
    expect(await response.text()).toContain('manifest-app-');
  });

  test('an unsupported host cannot fetch the service worker', async () => {
    expect((await fetch(`${unsupported}/sw.js`)).status).toBe(404);
  });

  test('a write method on the service worker gets 405', async () => {
    const response = await fetch(`${studio}/sw.js`, { method: 'POST' });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD');
  });
});

describe('content security policy', () => {
  test.each([
    ['the reader home', `${reader}/`],
    ['the print page', `${reader}/print`],
    ['the docs', `${reader}/docs`],
  ])('%s sends every MP-SEC-004 directive and nothing looser', async (_label, url) => {
    const policy = (await fetch(url)).headers.get('Content-Security-Policy') ?? '';
    expect(policy.split('; ')).toEqual(POLICY);
    expect(policy).not.toMatch(/unsafe-(inline|eval)|\*/);
  });

  // DESIGN.md MP2-174: only the reader's page and Studio may fetch an external image's address; images still come only from blob: URLs.
  test.each([
    ['the reader', `${reader}/read`],
    ['Studio', `${studio}/`],
    ['the writing page', `${studio}/write`],
  ])('%s adds https: to connect-src and nothing else', async (_label, url) => {
    const policy = (await fetch(url)).headers.get('Content-Security-Policy') ?? '';
    expect(policy.split('; ')).toEqual(POLICY.map((d) => (d === "connect-src 'self'" ? "connect-src 'self' https:" : d)));
    expect(policy).not.toMatch(/unsafe-(inline|eval)|\*/);
  });
});
