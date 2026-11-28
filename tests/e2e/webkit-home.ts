// Studio's home in WebKit (Playwright's macOS WebKit build, not an iPhone), without a passkey:
// home.ts saves home as Chromium drew it, its markup and stylesheets without scripts, and the address
// Copy link copied. This page shows that markup at 320, 390, 768 and 1280 with no sideways
// overflow, opens the account menu and an edition's menu, and presses the edition's Open: the new
// tab must be the reader at exactly the copied address, and it must verify there.
//
//   SHOTS=<home.ts's SHOTS> bun tests/e2e/webkit-home.ts
// Needs `bunx playwright@1.56.1 install webkit` once, and the Worker home.ts ran against.
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { webkit } from 'playwright';

const SHOTS = process.env['SHOTS'] ?? join(tmpdir(), 'home-shots');
const PORT = Number(process.env['WEBKIT_PORT'] ?? 8933);
const snapshot = readFileSync(join(SHOTS, 'home-snapshot.html'), 'utf8');
const copied = readFileSync(join(SHOTS, 'home-copied.txt'), 'utf8');
const server = Bun.serve({ port: PORT, fetch: () => new Response(snapshot, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }) });

const check = (condition: boolean, label: string) => {
  if (!condition) throw new Error(`FAIL ${label}`);
  console.log(`ok   ${label}`);
};

const browser = await webkit.launch();
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1280, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForLoadState('load');
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `WebKit home at ${width}: no sideways overflow`);
    await page.screenshot({ path: join(SHOTS, `webkit-home-${width}.png`) });
    await page.evaluate(() => {
      const menu = document.getElementById('mp-account-menu')!;
      const button = document.querySelector<HTMLElement>('[data-part="account"]')!.getBoundingClientRect();
      menu.showPopover();
      menu.style.setProperty('top', `${button.bottom + 8}px`);
      menu.style.setProperty('left', `${Math.max(8, button.right - menu.offsetWidth)}px`);
    });
    await page.screenshot({ path: join(SHOTS, `webkit-home-menu-${width}.png`) });
  }

  // The first edition's menu, then its Open, pressed as a person does.
  await page.evaluate(() => {
    document.getElementById('mp-account-menu')!.hidePopover();
    const row = document.querySelector('[data-part="edition"]')!;
    const button = row.querySelector<HTMLElement>('[data-part="edition-more"]')!.getBoundingClientRect();
    const menu = row.querySelector<HTMLElement>('.mp-menu')!;
    menu.showPopover();
    menu.style.setProperty('top', `${button.bottom + 8}px`);
    menu.style.setProperty('left', `${Math.max(8, button.right - menu.offsetWidth)}px`);
  });
  const href = await page.getAttribute('[data-part="edition"] [data-part="open"]', 'href');
  check(href === copied, `Open's address is the copied one (${copied.length} characters)`);
  const opened = context.waitForEvent('page', { timeout: 10_000 });
  await page.click('[data-part="edition"] [data-part="open"]');
  const reader = await opened;
  await reader.waitForFunction(() => document.querySelector('.mr-reader')?.getAttribute('data-reader-state') !== 'verifying', null, { timeout: 30_000 });
  check(reader.url() === copied, 'the new tab is at exactly the copied address');
  await reader.waitForFunction(() => !!document.querySelector('.mr-status')?.textContent?.trim(), null, { timeout: 10_000 }).catch(() => {});
  const state = await reader.getAttribute('.mr-reader', 'data-reader-state');
  const status = ((await reader.textContent('.mr-status').catch(() => '')) ?? '').trim();
  check(state === 'verified' && status.startsWith('Signature valid'), `the reader in WebKit verifies it: ${state}, "${status}"`);
  console.log(`PASS webkit-home: home's markup in WebKit at four widths, and Open goes to exactly the copied address; screenshots in ${SHOTS}`);
} finally {
  await browser.close();
  server.stop();
}
