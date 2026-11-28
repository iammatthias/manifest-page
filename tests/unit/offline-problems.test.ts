// Review 2 (2026-11-23), N7: the offline journey excuses only what being offline causes.
import { expect, test } from 'bun:test';
import { unexpected } from '../e2e/offline-problems';

const at = 'http://studio.manifest.localhost:8787/write';

test('a /usage request that could not connect is expected offline; an answer of 400, 401 or 500 from /usage is a problem', () => {
  const offline = [
    `${at} network: Failed to load resource: net::ERR_INTERNET_DISCONNECTED http://studio.manifest.localhost:8787/usage`,
    `${at} network: Failed to load resource: net::ERR_INTERNET_DISCONNECTED http://studio.manifest.localhost:8787/llms.txt`,
    `${at} console.error: TypeError: Failed to fetch /_astro/missing.js`,
  ];
  const answered = [400, 401, 500].map((status) => `${at} network: Failed to load resource: the server responded with a status of ${status} () http://studio.manifest.localhost:8787/usage`);
  const other = [`${at} exception: TypeError: x is not a function`];
  expect(unexpected(offline)).toEqual([]);
  expect(unexpected([...offline, ...answered, ...other])).toEqual([...answered, ...other]);
});
