// Studio's page bridge (window.manifest) for journeys that build state faster than the screens do, or
// that act as an agent would. A signature is a ceremony core prepared. The caller never makes the
// passkey prompt: a commit (edition.publish, ceremony.commit) carries no proof, Studio draws its
// review of that ceremony, and the journey taps the review's button as a person would. That tap makes
// the page's own navigator.credentials.get() on whatever passkey device the tab has (Chromium's
// virtual authenticator in these journeys), and core verifies what the device signed.
import { debugPort, type Tab } from './cdp';

/** One bridge call; throws with the typed error, returns `data`. */
export async function call<T = any>(tab: Tab, operation: string, params: object): Promise<T> {
  const response = await tab.evaluate<any>(`window.manifest.call({ apiVersion: 1, operation: ${JSON.stringify(operation)}, requestId: crypto.randomUUID(), params: ${JSON.stringify(params)} })`);
  if (!response?.ok) throw new Error(`FAIL ${operation}: ${JSON.stringify(response?.error ?? response)}`);
  return response.data as T;
}

export const projectOf = async (tab: Tab) => (await call(tab, 'project.list', { cursor: null, limit: 10 })).items[0].projectId as string;

export type Ceremony = {
  ceremonyId: string;
  kind: string;
  publicationId: string | null;
  credentialId: string;
  challenge: string;
  input: { purpose: string; commitmentHash: string; keyId: string; nonce: string } | null;
  /** Null over the bridge: only Studio's own prompt writes the passkey. */
  write: string | null;
};

/**
 * A caller that makes its own get() for `ceremony`, as a hostile or careless script on the page
 * would (trust-S2.ts): the proof and whether the device wrote. The bridge refuses that proof; this
 * stays to show it.
 */
export function signCeremony(tab: Tab, ceremony: Ceremony): Promise<{ proof: object | null; written: boolean | null }> {
  return tab.evaluate(`(async () => {
    const c = ${JSON.stringify(ceremony)};
    const bytes = (b64url) => Uint8Array.from(atob(b64url.replace(/-/g, '+').replace(/_/g, '/')), (x) => x.charCodeAt(0));
    const b64url = (buffer) => { const u = new Uint8Array(buffer); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, ''); };
    const extensions = c.write ? { largeBlob: { write: bytes(c.write) } } : {};
    const got = await navigator.credentials.get({ publicKey: { rpId: location.hostname, challenge: bytes(c.challenge), allowCredentials: [{ type: 'public-key', id: bytes(c.credentialId) }], userVerification: 'required', extensions } });
    const r = got.response;
    const written = c.write ? (got.getClientExtensionResults().largeBlob?.written ?? null) : null;
    if (c.input === null) return { proof: null, written };
    return { proof: { profile: 'webauthn-es256-v1', ...c.input, credentialId: c.credentialId, clientDataJSON: b64url(r.clientDataJSON), authenticatorData: b64url(r.authenticatorData), signature: b64url(r.signature) }, written };
  })()`);
}

/** Studio's review of a script's commit (BridgeReview.svelte). */
export const REVIEW = 'dialog[data-part="bridge-review"]';

/**
 * A commit over the bridge with no proof: Studio's review opens, the journey taps its button (a
 * trusted pointer click, so the get() follows a tap), and the call answers. Returns the response and
 * what the review said. `decide` 'decline' presses Escape instead.
 */
export async function commitReviewed(tab: Tab, operation: string, params: object, decide: 'approve' | 'decline' = 'approve'): Promise<{ response: any; review: string }> {
  await tab.evaluate(`void (window.__commit = null, window.manifest.call({ apiVersion: 1, operation: ${JSON.stringify(operation)}, requestId: crypto.randomUUID(), params: ${JSON.stringify(params)} }).then((r) => (window.__commit = r)))`);
  const open = `document.querySelector(${JSON.stringify(REVIEW)})?.open`;
  await tab.until(`${open} || window.__commit`, `the review of ${operation}`, 20_000);
  let review = '';
  if (await tab.evaluate<boolean>(`!!(${open})`)) {
    review = await tab.evaluate<string>(`document.querySelector(${JSON.stringify(REVIEW)}).textContent.replace(/\\s+/g, ' ').trim()`);
    // With REVIEW_SHOTS set, each review at four widths before it is answered, failing on sideways overflow.
    const shots = process.env['REVIEW_SHOTS'];
    if (shots) {
      const name = review.replace(/[^A-Za-z]+/g, '-').slice(0, 24).toLowerCase();
      for (const width of [320, 390, 768, 1280]) {
        await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 768 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 768 });
        await Bun.sleep(300);
        const wide = await tab.evaluate<number>('document.documentElement.scrollWidth');
        if (wide > width) throw new Error(`FAIL the review "${review}" at ${width} is wider than the viewport (${wide})`);
        await tab.screenshot(`${shots}/review-${name}-${width}.png`);
      }
      await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await Bun.sleep(300);
    }
    if (decide === 'decline') await tab.press('Escape');
    else {
      const box = await tab.evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector(${JSON.stringify(`${REVIEW} [data-part="review-sign"]`)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    }
  }
  await tab.until('window.__commit', `${operation} to answer`, 30_000);
  return { response: await tab.evaluate<any>('window.__commit'), review };
}

/** A commit the journey approves in Studio's review; throws with the typed error, returns `data`. */
export async function commit<T = any>(tab: Tab, operation: string, params: object): Promise<T> {
  const { response } = await commitReviewed(tab, operation, params);
  if (!response?.ok) throw new Error(`FAIL ${operation}: ${JSON.stringify(response?.error ?? response)}`);
  return response.data as T;
}

/**
 * A new entry through the bridge: draft.create, edition.prepare, and edition.publish approved in
 * Studio's review. Returns the link, and whether the passkey's copy is current afterwards (the
 * device wrote the value).
 */
export async function publishEntry(tab: Tab, projectId: string, publicationId: string, title: string, markdown: string): Promise<{ url: string; editionId: string; written: boolean }> {
  const revision = (await call(tab, 'publisher.read', { projectId })).projectRevision;
  const { draft } = await call(tab, 'draft.create', { projectId, publicationId, expectedRevision: revision, title, markdown });
  const prepared = await call(tab, 'edition.prepare', { projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
  if (prepared.state === 'blocked') throw new Error(`FAIL blocked: ${JSON.stringify(prepared.diagnostics)}`);
  if (!prepared.ceremony) throw new Error('FAIL edition.prepare gave no ceremony');
  const result = await commit(tab, 'edition.publish', { projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId });
  const written = (await call(tab, 'identity.read', { projectId })).passkey === 'current';
  return { url: result.url, editionId: result.editionId, written };
}

/**
 * A second DevTools connection that accepts every JavaScript dialog the page opens. Close it only when
 * the tab is done: once it closes, Chromium's virtual authenticator leaves every later get() in the
 * tab unanswered (seen in headless Chromium 1243; the publish then waits on "Waiting for your passkey").
 */
export async function acceptDialogs(requested: number) {
  const targets = (await (await fetch(`http://127.0.0.1:${debugPort(requested)}/json`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
  const socket = new WebSocket(targets.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
  let id = 0;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method === 'Page.javascriptDialogOpening') socket.send(JSON.stringify({ id: ++id, method: 'Page.handleJavaScriptDialog', params: { accept: true } }));
  });
  socket.send(JSON.stringify({ id: ++id, method: 'Page.enable' }));
  return () => socket.close();
}
