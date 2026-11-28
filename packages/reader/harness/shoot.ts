// Builds the harness, serves it under the production CSP, and drives headless Chromium over CDP:
// every view at 1280x900 and 390x800, light and dark, with CSP violations, console messages and
// exceptions collected. A positive control (?csp-probe) must register a violation, proving the
// check can see one. Run: bun harness/shoot.ts [outDir]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, type CdpEvent } from './cdp';

const here = import.meta.dir;
const out = process.argv[2] ?? join(here, '../screenshots');
mkdirSync(out, { recursive: true });

const build = Bun.spawnSync(['bunx', 'vite', 'build', '--config', join(here, 'vite.config.ts')], { cwd: join(here, '..'), stdout: 'ignore', stderr: 'inherit' });
if (build.exitCode !== 0) throw new Error('harness build failed');
const server = Bun.spawn(['bunx', 'vite', 'preview', '--config', join(here, 'vite.config.ts')], { cwd: join(here, '..'), stdout: 'ignore', stderr: 'ignore' });
const BASE = 'http://localhost:5181/';
for (let i = 0; i < 50; i++) {
  try {
    const response = await fetch(BASE);
    if (!response.headers.get('content-security-policy')) throw new Error('preview is not sending the CSP header');
    break;
  } catch (error) {
    if (i === 49) throw error;
    await Bun.sleep(100);
  }
}

const browser = await launch(9337);
await browser.send('Page.enable');
await browser.send('Runtime.enable');
await browser.send('Log.enable');

const SETTLED = ['empty', 'verified', 'rejected', 'content-rejected'];

async function visit(query: string, width: number, height: number, scheme: 'light' | 'dark') {
  await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 600 });
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  const from = browser.events.length;
  await browser.send('Page.navigate', { url: `${BASE}${query}` });
  let state = '';
  for (let i = 0; i < 100 && !SETTLED.includes(state); i++) {
    await Bun.sleep(50);
    state = await browser.evaluate<string>(`document.documentElement.dataset.readerState ?? ''`).catch(() => '');
  }
  await browser.evaluate('document.fonts.ready.then(() => true)');
  await Bun.sleep(150);
  const violations = Number(await browser.evaluate<string>(`document.documentElement.dataset.cspViolations ?? 'NaN'`));
  const messages = browser.events.slice(from).filter(isProblem).map(describe);
  return { state, violations, messages };
}

const isProblem = (event: CdpEvent) =>
  event.method === 'Runtime.exceptionThrown' ||
  event.method === 'Runtime.consoleAPICalled' ||
  (event.method === 'Log.entryAdded' && ['error', 'warning'].includes(event.params.entry.level));
const describe = (event: CdpEvent) =>
  event.method === 'Log.entryAdded'
    ? `${event.params.entry.source}: ${event.params.entry.text}`
    : event.method === 'Runtime.exceptionThrown'
      ? `exception: ${event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text}`
      : `console.${event.params.type}`;

let failed = false;

const probe = await visit('?fixture=empty&csp-probe', 1280, 900, 'light');
console.log(`positive control: ${probe.violations} violation(s), log: ${probe.messages.join(' | ') || 'none'}`);
if (!(probe.violations > 0) || !probe.messages.some((m) => m.includes('Content Security Policy'))) {
  console.log('FAIL: the CSP probe was not detected, so the check below proves nothing');
  failed = true;
}

const VIEWS: Array<[string, string, string]> = [
  ['verified', '', 'verified'],
  ['rejected', '?fixture=tampered', 'rejected'],
  ['empty', '?fixture=empty', 'empty'],
  ['demo', '?fixture=demo', 'verified'],
  ['older', '?fixture=older', 'rejected'],
  ['content-rejected', '?fixture=unsafe', 'content-rejected'],
  ['truncated', '?fixture=truncated', 'rejected'],
];
const SIZES: Array<[number, number]> = [
  [1280, 900],
  [390, 800],
];

for (const [name, query, expected] of VIEWS) {
  for (const [width, height] of SIZES) {
    for (const scheme of ['light', 'dark'] as const) {
      const result = await visit(query, width, height, scheme);
      const file = `${name}-${width}-${scheme}.png`;
      const { data } = await browser.send('Page.captureScreenshot', { format: 'png' });
      await Bun.write(join(out, file), Buffer.from(data, 'base64'));
      const ok = result.state === expected && result.violations === 0 && result.messages.length === 0;
      failed ||= !ok;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${file}: state=${result.state} csp=${result.violations} log=${result.messages.join(' | ') || 'none'}`);
    }
  }
}

browser.close();
server.kill();
process.exit(failed ? 1 : 0);
