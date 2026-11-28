// Loads a URL in headless Chromium and prints console messages, exceptions and CSP violations.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, screenshot] = process.argv.slice(2);
const CHROME = process.env['CHROME_PATH'];
if (!url || !CHROME) throw new Error('usage: CHROME_PATH=... bun tests/e2e/page-errors.ts <url> [screenshot.png]');
const PORT = 9334;
const browser = Bun.spawn([CHROME, `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'manifest-e2e-'))}`, '--window-size=1200,900', 'about:blank'], { stdout: 'ignore', stderr: 'ignore' });
let ws = '';
for (let i = 0; i < 50 && !ws; i++) {
  try {
    const targets = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
    ws = targets.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? '';
  } catch {}
  if (!ws) await Bun.sleep(100);
}
const socket = new WebSocket(ws);
await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
let id = 0;
const pending = new Map<number, (m: any) => void>();
socket.addEventListener('message', (event) => {
  const m = JSON.parse(String(event.data));
  if (m.id) pending.get(m.id)?.(m);
  else if (m.method === 'Runtime.consoleAPICalled') console.log('console', m.params.type, m.params.args.map((a: any) => a.value ?? a.description).join(' '));
  else if (m.method === 'Runtime.exceptionThrown') console.log('exception', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  else if (m.method === 'Log.entryAdded') console.log('log', m.params.entry.level, m.params.entry.text, m.params.entry.url ?? '');
});
const send = (method: string, params: object = {}) => new Promise<any>((resolve) => { pending.set(++id, (m) => resolve(m.result)); socket.send(JSON.stringify({ id, method, params })); });
try {
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Page.navigate', { url });
  await Bun.sleep(Number(process.env['WAIT_MS'] ?? 3000));
  const { result } = await send('Runtime.evaluate', { expression: `document.body.innerText.slice(0, 600)`, returnByValue: true });
  console.log('text:', JSON.stringify(result.value));
  if (screenshot) await Bun.write(screenshot, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
} finally {
  socket.close();
  browser.kill();
}
