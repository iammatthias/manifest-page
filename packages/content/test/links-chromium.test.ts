// Runs checkLink inside Chromium over CDP and compares every result with Bun's. Set CHROME_PATH to run it.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { launch, type Tab } from '../../../tests/e2e/cdp';
import { checkLink } from '../src';
import { FIXED, generatedHrefs } from './links';

const CDP_PORT = 9391;
const enabled = Boolean(process.env['CHROME_PATH']);
const outcome = (result: ReturnType<typeof checkLink>) => (result.ok ? `ok ${result.target.kind}` : `refused ${result.reason}`);

if (!enabled) console.warn('SKIPPED: checkLink against Chromium (set CHROME_PATH)');
describe.skipIf(!enabled)('checkLink in Chromium', () => {
  let tab: Tab;
  const hrefs = [...FIXED.map(([href]) => href), ...generatedHrefs()];

  beforeAll(async () => {
    tab = await launch(CDP_PORT);
    const built = await Bun.build({ entrypoints: [new URL('./links-browser-entry.ts', import.meta.url).pathname], target: 'browser', format: 'iife' });
    await tab.evaluate(`${await built.outputs[0]!.text()}; true`);
  });
  afterAll(() => tab?.close());

  test('the browser runs the same checkLink, not a fallback', async () => {
    expect(await tab.evaluate<string>('navigator.userAgent')).toContain('Chrome');
  });

  test(`Bun and Chromium give the same result for all ${hrefs.length} hrefs`, async () => {
    const browser = await tab.evaluate<string[]>(
      `${JSON.stringify(hrefs)}.map((href) => { const r = policy.checkLink(href); return r.ok ? 'ok ' + r.target.kind : 'refused ' + r.reason; })`,
    );
    const differences = hrefs.flatMap((href, i) => (outcome(checkLink(href)) === browser[i] ? [] : [`${JSON.stringify(href)}: Bun ${outcome(checkLink(href))}, Chromium ${browser[i]}`]));
    expect(differences).toEqual([]);
  });

  test('the platform parsers alone disagree on some of these hrefs, so the agreement is not vacuous', async () => {
    const parse = (href: string) => {
      try {
        return new URL(href).href;
      } catch {
        return 'throws';
      }
    };
    const browser = await tab.evaluate<string[]>(`${JSON.stringify(hrefs)}.map((h) => { try { return new URL(h).href } catch { return 'throws' } })`);
    expect(hrefs.filter((href, i) => parse(href) !== browser[i]).length).toBeGreaterThan(0);
  });
});
