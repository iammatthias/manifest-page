// A small Chrome DevTools Protocol client for the end-to-end journeys. It records every console
// error, uncaught exception and Content Security Policy violation on every page the tab visits.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Tab {
  send(method: string, params?: object): Promise<any>;
  evaluate<T>(expression: string): Promise<T>;
  /** Waits until `condition` evaluates truthy in the page. */
  until(condition: string, what: string, timeout?: number): Promise<void>;
  press(key: 'Enter' | 'Escape' | 'Tab'): Promise<void>;
  type(text: string): Promise<void>;
  screenshot(path: string): Promise<void>;
  /** Console errors, uncaught exceptions and CSP violations, with the page URL they came from. */
  problems: string[];
  close(): void;
}

const KEYS = { Enter: 13, Escape: 27, Tab: 9 } as const;

/** Each run adds CDP_PORT_OFFSET to its debug ports, so two checkouts can run the journeys at once. */
export const debugPort = (port: number) => port + Number(process.env['CDP_PORT_OFFSET'] ?? 0);

/**
 * CHROME_ARGS adds browser switches, one per line. The deploy rehearsal uses it to reach a local
 * Worker under the production host names (factory/reference/deploy.md).
 */
const extraArguments = () => (process.env['CHROME_ARGS'] ?? '').split('\n').map((argument) => argument.trim()).filter(Boolean);

export async function launch(requested: number): Promise<Tab> {
  const port = debugPort(requested);
  if (await fetch(`http://127.0.0.1:${port}/json`).then(() => true, () => false))
    throw new Error(`Debug port ${port} already has a browser from another run. Set CDP_PORT_OFFSET to a number nobody else uses.`);
  const chrome = process.env['CHROME_PATH'];
  if (!chrome) throw new Error('Set CHROME_PATH to a Chromium or chrome-headless-shell binary');
  const browser = Bun.spawn(
    [chrome, `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'manifest-e2e-'))}`, ...extraArguments(), 'about:blank'],
    { stdout: 'ignore', stderr: 'ignore' },
  );
  let url = '';
  for (let attempt = 0; attempt < 50 && !url; attempt++) {
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
      url = targets.find((target) => target.type === 'page')?.webSocketDebuggerUrl ?? '';
    } catch {}
    if (!url) await Bun.sleep(100);
  }
  if (!url) throw new Error('Chromium did not start');
  return connect(url, () => browser.kill());
}

/**
 * Another tab in the browser on debug port `requested` (as a person opens a second tab: the same
 * profile, so the same localStorage and IndexedDB, and its own sessionStorage). Closing it closes the tab only.
 */
export async function openTab(requested: number): Promise<Tab> {
  const port = debugPort(requested);
  const target = (await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json()) as { id: string; webSocketDebuggerUrl: string };
  return connect(target.webSocketDebuggerUrl, () => void fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {}));
}

async function connect(url: string, quit: () => void): Promise<Tab> {
  const socket = new WebSocket(url);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  let nextId = 0;
  const pending = new Map<number, (message: { result?: any; error?: { message: string } }) => void>();
  const problems: string[] = [];
  let location = 'about:blank';
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id) return pending.get(message.id)?.(message);
    const { method, params } = message;
    if (method === 'Page.frameNavigated' && !params.frame.parentId) location = params.frame.url;
    if (method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(params.type)) {
      problems.push(`${location} console.${params.type}: ${params.args.map((arg: any) => arg.value ?? arg.description).join(' ')}`);
    }
    // The usage endpoint limits requests by address (DESIGN 30.2), and every journey on one machine shares an
    // address. Studio keeps a limited report and sends it again, so the browser's line about that 429 is no problem.
    const limited = method === 'Log.entryAdded' && params.entry.source === 'network' && /\/usage$/.test(params.entry.url ?? '') && /\b429\b/.test(params.entry.text);
    // Home asks once whether this account may make short links (DESIGN 34.6). For most accounts the answer is a
    // refusal (403), journeys on one machine share the limit (429), and a Worker run without SHORT_NONCE_KEY
    // cannot answer (503): Studio then shows nothing of short links.
    const notGranted = method === 'Log.entryAdded' && params.entry.source === 'network' && /\/s\/api\/nonce$/.test(params.entry.url ?? '') && /\b(403|429|503)\b/.test(params.entry.text);
    // Behind Access the service worker's script fetch cannot carry the token's headers, so Access redirects it to
    // its login. A person with Access's cookie is not redirected; only this one line is excused, and only with a token.
    const accessRedirect = Boolean(process.env.CF_ACCESS_CLIENT_ID) && params.entry?.text === 'The script resource is behind a redirect, which is disallowed.';
    if (method === 'Log.entryAdded' && params.entry.level === 'error' && !limited && !notGranted && !accessRedirect) problems.push(`${location} ${params.entry.source}: ${params.entry.text} ${params.entry.url ?? ''}`);
    if (method === 'Runtime.exceptionThrown') {
      problems.push(`${location} exception: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`);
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
  // Staging sits behind Cloudflare Access; a service token in the environment lets a journey through.
  const { CF_ACCESS_CLIENT_ID: accessId, CF_ACCESS_CLIENT_SECRET: accessSecret } = process.env;
  if (accessId && accessSecret) {
    await send('Network.enable');
    await send('Network.setExtraHTTPHeaders', { headers: { 'CF-Access-Client-Id': accessId, 'CF-Access-Client-Secret': accessSecret } });
  }
  await send('Log.enable');
  await send('Page.enable');
  // Protocol-injected scripts are exempt from the page's CSP, so the listener cannot cause a violation.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `document.addEventListener('securitypolicyviolation', (e) => console.error('CSP violation', e.violatedDirective, e.blockedURI, e.sourceFile + ':' + e.lineNumber));`,
  });

  const evaluate = async <T>(expression: string): Promise<T> => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value as T;
  };

  return {
    send,
    evaluate,
    problems,
    async until(condition, what, timeout = 10_000) {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (await evaluate<boolean>(`!!(${condition})`).catch(() => false)) return;
        await Bun.sleep(50);
      }
      throw new Error(`timed out waiting for ${what}`);
    },
    async press(key) {
      const base = { key, code: key, windowsVirtualKeyCode: KEYS[key] };
      await send('Input.dispatchKeyEvent', key === 'Enter' ? { type: 'keyDown', text: '\r', ...base } : { type: 'rawKeyDown', ...base });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },
    async type(text) {
      await send('Input.insertText', { text });
    },
    async screenshot(path) {
      await Bun.write(path, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    },
    close() {
      socket.close();
      quit();
    },
  };
}
