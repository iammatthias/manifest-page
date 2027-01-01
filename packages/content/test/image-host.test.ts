// imageHostScope against its table, in Bun and (with CHROME_PATH set) in Chromium, whose URL parser
// is the one a reader's page uses.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { launch, type Tab } from '../../../tests/e2e/cdp';
import { ANY_IMAGE_HOST, imageHostScope, mayRequestImage } from '../src/image-host';
import { CASES, type Expected } from './image-host-cases';

const answer = (address: string): Expected => {
  const result = imageHostScope(address);
  return result.scope === 'private' ? result.kind : result.scope;
};

describe('imageHostScope', () => {
  for (const [address, expected] of CASES) test(`${JSON.stringify(address)} is ${expected}`, () => expect(answer(address)).toBe(expected));
});

describe('mayRequestImage', () => {
  test('a public host is requested under every marker', () => {
    for (const marker of [ANY_IMAGE_HOST, null, undefined, '', 'none']) expect(mayRequestImage('https://images.example.com/a.jpg', marker)).toBe(true);
  });

  test('a private host is requested only under the local marker, exactly', () => {
    for (const [address, expected] of CASES) {
      if (expected === 'public' || expected === 'unreadable') continue;
      expect(mayRequestImage(address, ANY_IMAGE_HOST)).toBe(true);
      for (const marker of [null, undefined, '', 'ANY', 'any ', 'local', 'true']) expect(mayRequestImage(address, marker)).toBe(false);
    }
  });

  test('an unreadable address is never requested', () => {
    for (const marker of [ANY_IMAGE_HOST, null]) expect(mayRequestImage('https://256.0.0.1/', marker)).toBe(false);
  });
});

const CDP_PORT = 9393;

if (!process.env['CHROME_PATH']) console.warn('SKIPPED: image-host against Chromium (set CHROME_PATH)');
describe.skipIf(!process.env['CHROME_PATH'])('imageHostScope in Chromium', () => {
  let tab: Tab;

  beforeAll(async () => {
    tab = await launch(CDP_PORT);
    const built = await Bun.build({ entrypoints: [new URL('./image-host-browser-entry.ts', import.meta.url).pathname], target: 'browser', format: 'iife' });
    await tab.evaluate(`${await built.outputs[0]!.text()}; true`);
  });
  afterAll(() => tab?.close());

  test(`Chromium gives the table's answer for all ${CASES.length} addresses`, async () => {
    expect(await tab.evaluate<string>('navigator.userAgent')).toContain('Chrome');
    const browser = await tab.evaluate<string[]>(`${JSON.stringify(CASES.map(([address]) => address))}.map((a) => { const r = imageHost.imageHostScope(a); return r.scope === 'private' ? r.kind : r.scope; })`);
    expect(CASES.flatMap(([address, expected], i) => (browser[i] === expected ? [] : [`${JSON.stringify(address)}: Chromium ${browser[i]}, expected ${expected}`]))).toEqual([]);
  });
});
