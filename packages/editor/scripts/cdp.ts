// A minimal Chrome DevTools Protocol client for driving the harness in headless Chromium.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Page {
  send(method: string, params?: object): Promise<any>;
  evaluate<T>(expression: string): Promise<T>;
  /** Console errors, warnings and CSP violations seen since launch. */
  problems: string[];
  /** console.info messages, which the harness uses to report host callbacks. */
  infos: string[];
  close(): void;
}

const DEFAULT_CHROME = join(
  process.env['HOME'] ?? '',
  'Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell',
);

/** Each run adds CDP_PORT_OFFSET to its debug port, so two checkouts can run the journeys at once. */
export const debugPort = (port: number) => port + Number(process.env['CDP_PORT_OFFSET'] ?? 0);

export async function launch(requested = 9344): Promise<Page> {
  const port = debugPort(requested);
  const chrome = process.env['CHROME_PATH'] ?? DEFAULT_CHROME;
  const browser = Bun.spawn(
    [chrome, `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'editor-drive-'))}`, 'about:blank'],
    { stdout: 'ignore', stderr: 'ignore' },
  );
  let wsUrl = '';
  for (let attempt = 0; attempt < 50 && !wsUrl; attempt++) {
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
      wsUrl = targets.find((target) => target.type === 'page')?.webSocketDebuggerUrl ?? '';
    } catch {}
    if (!wsUrl) await Bun.sleep(100);
  }
  if (!wsUrl) throw new Error('Chromium did not start');

  const socket = new WebSocket(wsUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  let nextId = 0;
  const pending = new Map<number, (message: { result?: any; error?: { message: string } }) => void>();
  const problems: string[] = [];
  const infos: string[] = [];
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id) return pending.get(message.id)?.(message);
    if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) {
      problems.push(`console.${message.params.type}: ${message.params.args.map((arg: any) => arg.value ?? arg.description).join(' ')}`);
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'info') {
      infos.push(message.params.args.map((arg: any) => arg.value ?? arg.description).join(' '));
    }
    if (message.method === 'Log.entryAdded' && ['error', 'warning'].includes(message.params.entry.level)) {
      problems.push(`log ${message.params.entry.source}: ${message.params.entry.text}`);
    }
    if (message.method === 'Runtime.exceptionThrown') {
      problems.push(`exception: ${message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text}`);
    }
  });
  const send = (method: string, params: object = {}) => {
    const id = ++nextId;
    return new Promise<any>((resolve, reject) => {
      pending.set(id, ({ result, error }) => (error ? reject(new Error(`${method}: ${error.message}`)) : resolve(result)));
      socket.send(JSON.stringify({ id, method, params }));
    });
  };
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  // Scripts added through the protocol are exempt from the page's CSP, so this listener cannot cause violations itself.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation', e.violatedDirective, e.blockedURI, e.sourceFile + ':' + e.lineNumber, e.sample));`,
  });
  return {
    send,
    problems,
    infos,
    async evaluate<T>(expression: string): Promise<T> {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value as T;
    },
    close() {
      socket.close();
      browser.kill();
    },
  };
}

export async function waitFor(page: Page, condition: string, timeout = 5000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await page.evaluate<boolean>(condition).catch(() => false)) return;
    await Bun.sleep(50);
  }
  throw new Error(`timed out waiting for ${condition}`);
}

const KEYS: Record<string, [code: string, keyCode: number]> = {
  Tab: ['Tab', 9],
  Enter: ['Enter', 13],
  Escape: ['Escape', 27],
  ArrowLeft: ['ArrowLeft', 37],
  ArrowRight: ['ArrowRight', 39],
  ArrowUp: ['ArrowUp', 38],
  ArrowDown: ['ArrowDown', 40],
  Home: ['Home', 36],
  End: ['End', 35],
};

/** Presses a key. Modifiers: 1 Alt, 2 Control, 4 Meta, 8 Shift. */
export async function press(page: Page, key: string, modifiers = 0): Promise<void> {
  const [code, keyCode] = KEYS[key] ?? [`Key${key.toUpperCase()}`, key.toUpperCase().charCodeAt(0)];
  const base = { key, code, windowsVirtualKeyCode: keyCode, modifiers };
  // Enter needs its text so forms submit implicitly; other keys go down without inserting text.
  if (key === 'Enter') await page.send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...base });
  else await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

export async function openHarness(page: Page, base: string, query: string, width: number, height: number, scheme: 'light' | 'dark' = 'light') {
  // Phone widths get a mobile viewport and touch input, as an iPhone would.
  const phone = width < 720;
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: phone });
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: phone, maxTouchPoints: 5 });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await page.send('Page.navigate', { url: `${base}?${query}` });
  await waitFor(page, `!!document.querySelector('.sheet, .grid-view, .mp-page .mp-title-field')`);
  await Bun.sleep(300);
}

/**
 * Simulates an on-screen keyboard of `keyboard` CSS px the way iOS Safari shows one: the layout viewport
 * keeps its size and only `visualViewport.height` shrinks. `offsetTop` is how far iOS has panned the visual
 * viewport down the layout viewport. Pass 0 to close it. Chromium does not pan or scroll as iOS does: this
 * shows where the page puts its parts for a given viewport, not what an iPhone does.
 */
export async function simulateKeyboard(page: Page, keyboard: number, offsetTop = 0): Promise<void> {
  await page.evaluate(`(() => {
    const height = innerHeight - ${keyboard} - ${offsetTop};
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => height });
    Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, get: () => ${offsetTop} });
    visualViewport.dispatchEvent(new Event('resize'));
  })()`);
  // The page places its floating parts once the viewport has held still (SETTLE_MS in @manifest/brand).
  await waitFor(page, `!document.documentElement.hasAttribute('data-settling')`);
}
