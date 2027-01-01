// Checks release-review findings W2 and W3 against a built Worker. Start `bun run preview` first, or set BASE_PORT. Plain HTTP requests; no browser.
import { beforeAll, expect, test } from 'bun:test';

const PORT = process.env['BASE_PORT'] ?? '8787';
const reader = `http://manifest.localhost:${PORT}`;
const studio = `http://studio.manifest.localhost:${PORT}`;

const READER_PAGES = ['/', '/read', '/print', '/draft', '/brand', '/s/apple-brick-cloud'];
const STUDIO_PAGES = ['/', '/write', '/probe'];

/** Every /_astro/ script and stylesheet the pages at `origin` load, following each script's imports. */
async function assetsOf(origin: string, pages: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  const queue: string[] = [];
  const note = (path: string) => {
    if (!found.has(path)) found.add(path), queue.push(path);
  };
  for (const page of pages) {
    const response = await fetch(origin + page);
    if (response.status !== 200) continue;
    for (const [path] of (await response.text()).matchAll(/\/_astro\/[\w.@-]+\.(?:js|css)/g)) note(path);
  }
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (!path.endsWith('.js')) continue;
    const code = await (await fetch(origin + path)).text();
    for (const [, name] of code.matchAll(/["'`](?:\.\/|\/?_astro\/)([\w.@-]+\.(?:js|css))["'`]/g)) note(`/_astro/${name}`);
  }
  return found;
}

let docs: string[] = [];
let studioOnly: string[] = [];
let servedOnReader: string[] = [];
let postStatus = 0;

beforeAll(async () => {
  const sitemap = await (await fetch(`${reader}/sitemap.xml`)).text();
  docs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, loc]) => new URL(loc!).pathname);
  const onReader = await assetsOf(reader, [...READER_PAGES, ...docs]);
  const onStudio = await assetsOf(studio, STUDIO_PAGES);
  studioOnly = [...onStudio].filter((path) => !onReader.has(path)).sort();
  for (const path of studioOnly) if ((await fetch(reader + path)).status !== 404) servedOnReader.push(path);
  postStatus = (await fetch(studio + studioOnly[0], { method: 'POST' })).status;
}, 60_000);

test("W2: Studio's pages load scripts that no reader page loads, among them the Studio page's own", () => {
  expect(docs.length).toBeGreaterThan(0);
  expect(studioOnly.some((path) => /^\/_astro\/StudioPage\.astro_astro_type_script.*\.js$/.test(path))).toBe(true);
});

test('W2: the reader host answers 404 for every asset only Studio pages load', () => {
  expect(servedOnReader).toEqual([]);
});

test('W3: a POST to a versioned asset gets 405, as a POST to a page does', () => {
  expect(postStatus).toBe(405);
});
