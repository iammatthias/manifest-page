// The screens DESIGN 33 adds or changes, drawn for a person to look at (not a test; not in test:e2e):
// the gate that holds nothing and the gate that holds accounts, the publisher's name before a passkey,
// a backup waiting on the gate, the account menu with "Switch account", the removal of one account of
// several, and the Passkeys dialog's publisher name (Rename, and the name an add asks for). Chromium
// draws each live at 320, 390, 768 and 1280, light and dark; each is then saved without its scripts and
// drawn again in Playwright's WebKit (macOS WebKit, not an iPhone), and the gates in Ladybird at 390.
// Every shot and one montage per screen go to tests/e2e/out/accounts/ (not committed).
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-look.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { webkit } from 'playwright';
import { decodeBase64Url, encodeBase64Url, encodeUserHandle, foundPublisher } from '../../packages/protocol/src';
import { backup } from '../../packages/core/test/custody-world';
import { world } from '../../packages/core/test/harness';
import type { Tab } from './cdp';
import { closeAll } from './key-support';
import { GATE, createAccount, home, lock, person, q, type Person } from './accounts-support';
import * as S from './studio';

const OUT = join(import.meta.dir, 'out', 'accounts');
mkdirSync(OUT, { recursive: true });
const WIDTHS = [320, 390, 768, 1280] as const;
const SCHEMES = ['light', 'dark'] as const;
const PORT = Number(process.env['LOOK_PORT'] ?? 8959);
const snapshots = new Map<string, string>();
const shots: Record<string, string[]> = {};
const note = (screen: string, file: string) => (shots[screen] ??= []).push(file);

/** The page as drawn, without its scripts, with its open dialogs and menus named so WebKit can open them again. */
const snapshot = (tab: Tab) =>
  tab.evaluate<string>(`(() => {
    document.querySelectorAll('dialog[open]').forEach((d) => d.setAttribute('data-look-open', 'modal'));
    document.querySelectorAll(':popover-open').forEach((p) => p.setAttribute('data-look-open', 'popover'));
    document.querySelectorAll('input').forEach((i) => i.setAttribute('value', i.value));
    const page = document.documentElement.cloneNode(true);
    page.querySelectorAll('script, link[rel="modulepreload"]').forEach((e) => e.remove());
    page.querySelectorAll('[href], [src]').forEach((e) => { for (const name of ['href', 'src']) if (e.hasAttribute(name)) e.setAttribute(name, new URL(e.getAttribute(name), location.href).href); });
    page.querySelectorAll('dialog[open]').forEach((d) => d.removeAttribute('open'));
    document.querySelectorAll('[data-look-open]').forEach((e) => e.removeAttribute('data-look-open'));
    return '<!doctype html>' + page.outerHTML;
  })()`);

/** Draws `screen` as it stands in Chromium at every width and scheme, then keeps its snapshot. `again` puts it back after a resize closed it. */
async function look(tab: Tab, screen: string, again: () => Promise<void> = async () => {}) {
  for (const width of WIDTHS) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 2, mobile: width < 600 });
    for (const scheme of SCHEMES) {
      await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await again();
      await Bun.sleep(400);
      const wide = await tab.evaluate<boolean>('document.documentElement.scrollWidth > innerWidth');
      if (wide) console.log(`WARN ${screen} at ${width}: wider than the viewport`);
      const file = join(OUT, `${screen}-chromium-${width}-${scheme}.png`);
      await tab.screenshot(file);
      note(screen, file);
    }
  }
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await again();
  snapshots.set(screen, await snapshot(tab));
  console.log(`ok   ${screen}: Chromium at ${WIDTHS.join(', ')}, light and dark`);
}

const opened: Person[] = [];
try {
  const p = await person('P', 9565);
  opened.push(p);
  await S.openGate(p.tab, '/');
  await look(p.tab, 'gate-empty');

  // A backup waiting on the gate that holds nothing: a publisher founded on a key made here, with an epoch 0 that needs no approval, exported by core.
  const w = await world({ format: 2 });
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const { publisher, authority } = await foundPublisher({ alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! } as never, crypto.getRandomValues(new Uint8Array(16)), new Date().toISOString());
  const stored = await w.store.commitFoundedPublisher({ publisher, certificate: { body: authority, approvals: [] }, userHandle: encodeBase64Url(encodeUserHandle(Date.now(), crypto.getRandomValues(new Uint8Array(24)))), displayLabel: '', credential: { label: '', transports: [] } }, { project: 'new', label: '' });
  if (stored.kind !== 'ok') throw new Error('the backup was not made');
  const file = await backup(w, stored.value.projectId);
  const path = join(OUT, 'waiting.manifest-project');
  writeFileSync(path, decodeBase64Url(file.bytes));
  await S.pointerClick(p.tab, q(`${GATE} [data-part="gate-restore"]`));
  const { root } = await p.tab.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await p.tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-part="restore-file"]' });
  await p.tab.send('DOM.setFileInputFiles', { nodeId, files: [path] });
  await p.tab.until(`${q('dialog[aria-labelledby="mp-restore-title"]')}?.open`, 'the restore dialog');
  await S.pointerClick(p.tab, q('dialog[aria-labelledby="mp-restore-title"] [data-part="restore"]'));
  await p.tab.until(q('[data-part="backup-waiting"]'), 'the waiting backup');
  await look(p.tab, 'gate-waiting');
  await S.pointerClick(p.tab, q('[data-part="backup-cancel"]'));

  await S.pointerClick(p.tab, q(`${GATE} [data-part="create"]`));
  await p.tab.until(q(`${GATE} [data-part="publisher-name"]`), 'the name step');
  await p.tab.evaluate(`${q(`${GATE} [data-part="publisher-name"]`)}.focus()`);
  await p.tab.type('Ana Field');
  await look(p.tab, 'gate-publisher-name');
  await S.pointerClick(p.tab, q(`${GATE} [data-part="name-cancel"]`));

  await createAccount(p, 'A', 'Ana Field', 'Field Notes');
  await S.writeDraft(p.tab, { title: 'A1', body: 'First of A.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  await lock(p.tab);
  await look(p.tab, 'gate-held');
  await createAccount(p, 'B', 'Bo Reyes', 'Harbour Log');
  await home(p.tab);

  const menuOpen = async () => {
    await p.tab.evaluate(`${q(S.ACCOUNT)}.matches(':popover-open') && ${q(S.ACCOUNT)}.hidePopover()`);
    await Bun.sleep(300);
    await S.pointerClick(p.tab, q('[data-part="account"]'));
    await p.tab.until(`${q(S.ACCOUNT)}.matches(':popover-open')`, 'the account menu');
  };
  await menuOpen();
  await look(p.tab, 'menu', menuOpen);
  await p.tab.press('Escape');

  await S.pointerClick(p.tab, q(`${S.ACCOUNT} [data-part="remove-from-browser"]`));
  await p.tab.until(`${q('dialog[aria-labelledby="mp-remove-title"]')}?.open && ${q('[data-part="remove-line"]')}?.hasAttribute('data-one')`, 'the removal of one account');
  await look(p.tab, 'remove-one');
  await S.pointerClick(p.tab, q('[data-part="cancel-remove"]'));

  await S.pointerClick(p.tab, q(`${S.ACCOUNT} [data-part="passkeys"]`));
  await p.tab.until(q('dialog[data-part="passkeys"] [data-part="publisher-rename"]'), 'Passkeys with Rename');
  await look(p.tab, 'passkeys-rename');
  await S.pointerClick(p.tab, q('dialog[data-part="passkeys"] .mp-dialog-close'));

  // An account whose publisher's name this browser does not know: the add asks it first.
  await p.tab.evaluate(`(() => { const key = Object.keys(localStorage).find((k) => k.startsWith('manifest.studio.account.') && JSON.parse(localStorage.getItem(k)).name === 'Bo Reyes'); const n = JSON.parse(localStorage.getItem(key)); delete n.name; localStorage.setItem(key, JSON.stringify(n)); })()`);
  await S.pointerClick(p.tab, q(`${S.ACCOUNT} [data-part="passkeys"]`));
  await p.tab.until(`${q('dialog[data-part="passkeys"] [data-part="add-passkey"]')} && !${q('dialog[data-part="passkeys"] [data-part="add-passkey"]')}.disabled`, 'Add a passkey');
  await S.pointerClick(p.tab, q('dialog[data-part="passkeys"] [data-part="add-passkey"]'));
  await p.tab.until(q('dialog[data-part="passkeys"] [data-part="publisher-naming"]'), 'the name an add asks');
  await look(p.tab, 'passkeys-add-name');
} finally {
  closeAll(opened);
}

// ---- WebKit, from the snapshots ----
const server = Bun.serve({ port: PORT, fetch: (request) => new Response(snapshots.get(new URL(request.url).pathname.slice(1)) ?? 'missing', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }) });
const browser = await webkit.launch();
try {
  for (const screen of snapshots.keys()) {
    for (const width of WIDTHS) {
      for (const scheme of SCHEMES) {
        const page = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: scheme });
        await page.goto(`http://127.0.0.1:${PORT}/${screen}`);
        await page.waitForLoadState('load');
        await page.evaluate(() => {
          document.querySelectorAll<HTMLDialogElement>('dialog[data-look-open="modal"]').forEach((d) => d.showModal());
          document.querySelectorAll<HTMLElement>('[data-look-open="popover"]').forEach((m) => {
            m.showPopover();
            const button = document.querySelector<HTMLElement>('[data-part="account"]')?.getBoundingClientRect();
            if (button) {
              m.style.setProperty('top', `${button.bottom + 8}px`);
              m.style.setProperty('left', `${Math.max(8, button.right - m.offsetWidth)}px`);
            }
          });
          (document.activeElement as HTMLElement | null)?.blur();
        });
        await Bun.sleep(300);
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) console.log(`WARN WebKit ${screen} at ${width}: wider than the viewport`);
        const file = join(OUT, `${screen}-webkit-${width}-${scheme}.png`);
        await page.screenshot({ path: file });
        note(screen, file);
        await page.close();
      }
    }
    console.log(`ok   ${screen}: WebKit at ${WIDTHS.join(', ')}, light and dark`);
  }
} finally {
  await browser.close();
}

// ---- Ladybird at 390, the gates ----
for (const screen of ['gate-empty', 'gate-held', 'gate-publisher-name', 'gate-waiting']) {
  const file = join(OUT, `${screen}-ladybird-390.png`);
  const run = Bun.spawn(['ladybird', '--headless=screenshot', '--temporary-profile', '--window-width', '390', '--window-height', '844', '--screenshot-delay', '4', '--screenshot-path', file, `http://127.0.0.1:${PORT}/${screen}`], { stdout: 'ignore', stderr: 'ignore' });
  await run.exited;
  note(screen, file);
  console.log(`ok   ${screen}: Ladybird at 390`);
}
server.stop();

// ---- One montage per screen: Chromium and WebKit rows, light then dark ----
for (const [screen, files] of Object.entries(shots)) {
  const montage = Bun.spawn(['montage', ...files, '-tile', `${WIDTHS.length * SCHEMES.length}x`, '-geometry', '360x+8+8', '-background', '#888', join(OUT, `montage-${screen}.png`)], { stdout: 'ignore', stderr: 'pipe' });
  await montage.exited;
}
console.log(`shots and montages in ${OUT}`);
