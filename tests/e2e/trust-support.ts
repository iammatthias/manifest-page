// Shared steps for the trust-<id>.ts proofs of the release review (factory/reviews/release-review-2026-11-23.md):
// a tab opened by window.open, an answer to every JavaScript dialog, the titles in the synthetic
// passkey value, and the exit contract listed in tests/e2e/trust-proofs.md. Chromium's virtual
// authenticator with the synthetic large blob: test-only evidence.
import { debugPort, type Tab } from './cdp';
import { SYNTHETIC_BLOB, syntheticValues } from './large-blob';
import { openedValue, valueKeyOf } from './provider';

/**
 * Runs a proof. `body` returns whether the behaviour the fix requires holds and what it saw. Exit
 * 0 prints `ok`, exit 1 prints `FINDING <id> reproduces: <saw>`, and a broken setup prints
 * `SETUP <id> failed` with exit 2, so a setup failure never reads as the finding.
 */
export async function prove(id: string, body: () => Promise<{ holds: boolean; saw: string }>): Promise<never> {
  try {
    const { holds, saw } = await body();
    console.log(holds ? `ok   ${id}: ${saw}` : `FINDING ${id} reproduces: ${saw}`);
    process.exit(holds ? 0 : 1);
  } catch (error) {
    console.log(`SETUP ${id} failed: ${(error as Error).message}`);
    process.exit(2);
  }
}

/** Throws a setup failure unless `condition` holds. */
export function setup(condition: boolean, what: string) {
  if (!condition) throw new Error(what);
}

/**
 * Answers every JavaScript dialog of the browser's first page: accepted unless `decline()` says
 * otherwise. Keep it open until the tab is done (see acceptDialogs in bridge.ts).
 */
export async function answerDialogs(requested: number, decline: () => boolean = () => false) {
  const targets = (await (await fetch(`http://127.0.0.1:${debugPort(requested)}/json`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
  const socket = new WebSocket(targets.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  const seen: string[] = [];
  let id = 0;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method !== 'Page.javascriptDialogOpening') return;
    const accept = !decline();
    seen.push(`${accept ? 'accepted' : 'declined'} ${message.params.type}: ${message.params.message}`);
    socket.send(JSON.stringify({ id: ++id, method: 'Page.handleJavaScriptDialog', params: { accept } }));
  });
  socket.send(JSON.stringify({ id: ++id, method: 'Page.enable' }));
  return { seen, close: () => socket.close() };
}

export type Opened = { evaluate<T>(expression: string): Promise<T>; close(): void };

/** Opens `url` with window.open from `tab`, so the new tab shares its session, attaches to it, and waits for `ready`. */
export async function openFrom(requested: number, tab: Tab, url: string, ready = 'true'): Promise<Opened> {
  const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${debugPort(requested)}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  let id = 0;
  const pending = new Map<number, (message: any) => void>();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id) pending.get(message.id)?.(message);
  });
  const send = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<any>((resolve, reject) => {
      const i = ++id;
      pending.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      socket.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  await tab.evaluate(`void window.open(${JSON.stringify(url)}, '_blank')`);
  let target: { targetId: string } | undefined;
  for (let i = 0; i < 100 && !target; i++) {
    target = (await send('Target.getTargets')).targetInfos.find((t: any) => t.type === 'page' && t.openerId && t.url.startsWith(new URL(url).origin));
    if (!target) await Bun.sleep(100);
  }
  if (!target) throw new Error(`the tab opened at ${url} did not appear`);
  const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  const evaluate = async <T>(expression: string): Promise<T> => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value as T;
  };
  for (let i = 0; i < 300 && !(await evaluate<boolean>(`document.readyState === 'complete' && !!(${ready})`).catch(() => false)); i++) await Bun.sleep(50);
  return { evaluate, close: () => socket.close() };
}

/** The synthetic passkey value `tab`'s Studio origin holds, as bytes (the first credential's), or null. */
export async function passkeyValue(tab: Tab): Promise<Uint8Array | null> {
  const values = await syntheticValues(tab);
  const key = Object.keys(values).find((k) => k.startsWith(SYNTHETIC_BLOB));
  return key ? new Uint8Array(Buffer.from(values[key]!, 'base64')) : null;
}

/**
 * The title of every entry the passkey value carries, across its publications. The value is opened as
 * Studio opens it (DESIGN 32.19): the key from one get() with PRF in `tab`'s Studio page, then
 * `openValue`. That get() is a prompt the page's counter sees.
 */
export async function passkeyTitles(tab: Tab): Promise<string[]> {
  const values = await syntheticValues(tab);
  const key = Object.keys(values).find((k) => k.startsWith(SYNTHETIC_BLOB));
  if (!key) return [];
  const credentialId = key.slice(SYNTHETIC_BLOB.length);
  const value: any = await openedValue(new Uint8Array(Buffer.from(values[key]!, 'base64')), await valueKeyOf(tab, credentialId), credentialId);
  return value.publications.flatMap((p: any) => p.publication.editions.records.map((r: any) => r.title ?? r.kind));
}
