// A second DevTools connection, to the browser itself, that attaches to every page, service worker
// and worker and records their requests. Page-level network emulation does not reach a service
// worker, so going offline here applies to every attached target.
import { debugPort } from './cdp';

export interface Observed {
  url: string;
  target: string;
  offline: boolean;
  fromServiceWorker: boolean;
}

export interface Page {
  /** A DevTools command on this tab. */
  send(method: string, params?: object): Promise<any>;
  evaluate<T>(expression: string): Promise<T>;
  type(text: string): Promise<void>;
  close(): Promise<void>;
}

export interface Targets {
  requests: Observed[];
  responses: Observed[];
  /** The type of every target attached so far, such as `page` or `service_worker`. */
  attachedTypes: Set<string>;
  /** Opens a second tab in the same browser profile. */
  openPage(url: string): Promise<Page>;
  setOffline(offline: boolean): Promise<void>;
  close(): void;
}

const ATTACH = new Set(['page', 'service_worker', 'worker', 'shared_worker']);

export async function watchTargets(requested: number): Promise<Targets> {
  const port = debugPort(requested);
  const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  let nextId = 0;
  const pending = new Map<number, (message: { result?: any; error?: { message: string } }) => void>();
  const sessions = new Map<string, string>();
  const sessionOfTarget = new Map<string, string>();
  const attachedTypes = new Set<string>();
  const attached = new Set<string>();
  const requests: Observed[] = [];
  const responses: Observed[] = [];
  let offline = false;

  const send = (method: string, params: object = {}, sessionId?: string) => {
    const id = ++nextId;
    return new Promise<any>((resolve) => {
      // A target can close while a command is in flight; its result no longer matters.
      pending.set(id, ({ result }) => resolve(result));
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  };
  const emulate = (sessionId: string) =>
    send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, sessionId);

  async function prepare(sessionId: string) {
    await send('Network.enable', {}, sessionId);
    await emulate(sessionId);
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
    await send('Runtime.runIfWaitingForDebugger', {}, sessionId);
  }

  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id) return pending.get(message.id)?.(message);
    const { method, params, sessionId } = message;
    if (method === 'Target.targetCreated' && ATTACH.has(params.targetInfo.type) && !attached.has(params.targetInfo.targetId)) {
      attached.add(params.targetInfo.targetId);
      void send('Target.attachToTarget', { targetId: params.targetInfo.targetId, flatten: true });
    }
    if (method === 'Target.attachedToTarget') {
      attached.add(params.targetInfo.targetId);
      sessions.set(params.sessionId, `${params.targetInfo.type} ${params.targetInfo.url}`);
      sessionOfTarget.set(params.targetInfo.targetId, params.sessionId);
      attachedTypes.add(params.targetInfo.type);
      void prepare(params.sessionId);
    }
    if (method === 'Target.detachedFromTarget') sessions.delete(params.sessionId);
    const target = sessions.get(sessionId) ?? 'browser';
    if (method === 'Network.requestWillBeSent') requests.push({ url: params.request.url, target, offline, fromServiceWorker: false });
    if (method === 'Network.responseReceived') {
      responses.push({ url: params.response.url, target, offline, fromServiceWorker: !!params.response.fromServiceWorker });
    }
  });
  await send('Target.setDiscoverTargets', { discover: true });

  async function openPage(url: string): Promise<Page> {
    const { targetId } = await send('Target.createTarget', { url });
    for (let i = 0; i < 100 && !sessionOfTarget.has(targetId); i++) await Bun.sleep(50);
    const sessionId = sessionOfTarget.get(targetId);
    if (!sessionId) throw new Error('the second tab did not attach');
    // A tab in the background keeps keyboard focus, so typing reaches it.
    await send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
    return {
      send: (method: string, params: object = {}) => send(method, params, sessionId),
      async evaluate<T>(expression: string) {
        const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value as T;
      },
      type: (text) => send('Input.insertText', { text }, sessionId),
      close: () => send('Target.closeTarget', { targetId }),
    };
  }

  return {
    requests,
    responses,
    attachedTypes,
    openPage,
    async setOffline(value) {
      offline = value;
      await Promise.all([...sessions.keys()].map(emulate));
    },
    close: () => socket.close(),
  };
}
