// A minimal Chrome DevTools Protocol client for the harness scripts, after tests/e2e/studio-enroll.ts.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const CHROME =
  process.env['CHROME_PATH'] ??
  `${process.env['HOME']}/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`;

export type CdpEvent = { method: string; params: any };

export type Browser = {
  send(method: string, params?: object): Promise<any>;
  evaluate<T>(expression: string): Promise<T>;
  events: CdpEvent[];
  close(): void;
};

export async function launch(port = 9334): Promise<Browser> {
  const process_ = Bun.spawn(
    [CHROME, `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'manifest-reader-'))}`, 'about:blank'],
    { stdout: 'ignore', stderr: 'ignore' },
  );
  let socketUrl = '';
  for (let attempt = 0; attempt < 50 && !socketUrl; attempt++) {
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
      socketUrl = targets.find((target) => target.type === 'page')?.webSocketDebuggerUrl ?? '';
    } catch {}
    if (!socketUrl) await Bun.sleep(100);
  }
  if (!socketUrl) throw new Error('Chromium did not start');
  const socket = new WebSocket(socketUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  let nextId = 0;
  const pending = new Map<number, (message: { result?: any; error?: { message: string } }) => void>();
  const events: CdpEvent[] = [];
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id === undefined) events.push(message);
    else pending.get(message.id)?.(message);
  });
  const send = (method: string, params: object = {}) => {
    const id = ++nextId;
    return new Promise<any>((resolve, reject) => {
      pending.set(id, ({ result, error }) => (error ? reject(new Error(`${method}: ${error.message}`)) : resolve(result)));
      socket.send(JSON.stringify({ id, method, params }));
    });
  };
  const evaluate = async <T>(expression: string): Promise<T> => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  return {
    send,
    evaluate,
    events,
    close() {
      socket.close();
      process_.kill();
    },
  };
}
