// An image at a private network address, under each profile, in headless Chromium.
//
// An entry names two external images: one at a public name and one at https://localhost. Under the
// local profile Studio fetches both and the reader loads both. Under staging the entry holds the
// same two signed image records, and the page loads the public image and never requests the private
// one: its placeholder stays and one line says so, in Studio's Preview, on /read and on /print.
// Staging Studio also refuses to fetch the private address when a draft names it, so its record
// comes from the local run and is attached through the SDK. Each profile signs its own entry: a
// link opens only on the site whose Studio signed it.
//
// "Requested" is read twice: from the browser's own request log (Network.requestWillBeSent on a
// second DevTools connection to the tab) and from the image server's count, which also sees
// anything a service worker sent.
//
// Run it once per profile, local first; the local run writes the image record the staging run attaches.
//
//   PROFILE=local   STATE=/tmp/pi.json CDP_PORT_OFFSET=731 CHROME_PATH=... bun tests/e2e/private-images.ts
//   factory/deploy-rehearse.sh 8931 &     (in a clean clone, after factory/deploy-preflight.sh staging)
//   PROFILE=staging REHEARSAL=127.0.0.1:8931 STATE=/tmp/pi.json STUDIO_URL=https://studio.staging.manifest.page \
//     READER_URL=https://staging.manifest.page CDP_PORT_OFFSET=731 CHROME_PATH=... bun tests/e2e/private-images.ts
//   SCREENSHOTS=dir saves the reader at 320, 390, 768 and 1280.
//
// Test-only evidence. The "public" name is images.example.org, pointed at this script's own server
// by a browser switch, and the staging hosts are pointed at the local rehearsal the same way. So
// the staging page is itself served from loopback: nothing here shows what a browser's own local
// network checks do for a page of a public address. A CDP virtual authenticator stands in for the
// passkey, and the certificates are throwaway and unchecked.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { debugPort, launch } from './cdp';
import { makePicture } from './pictures';
import { openLink } from './reader';
import { check, chooseMode, closePublish, openStudio, publish, q, READER, waitSaved, withPasskey, writeDraft } from './studio';

const PROFILE = process.env['PROFILE'] === 'staging' ? 'staging' : 'local';
const STATE = process.env['STATE'] ?? join(tmpdir(), 'private-images-state.json');
const SHOTS = process.env['SCREENSHOTS'];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const WIDTHS = [320, 390, 768, 1280] as const;
const REFUSED = 'Not loaded · private address';
const STUDIO_REFUSAL = 'This address is private. Use a public address.';

// ---- The image host: one https server, reached by a public name and by localhost ----
const certs = mkdtempSync(join(tmpdir(), 'private-images-tls-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', join(certs, 'key.pem'), '-out', join(certs, 'cert.pem')], { stdio: 'ignore' });
type Saved = { link: string; hostPort: number; picture: string; privateAsset: unknown; privateHash: string };
const saved: Saved | null = PROFILE === 'staging' ? (JSON.parse(readFileSync(STATE, 'utf8')) as Saved) : null;
// Two addresses with the same bytes would be one asset, so the private file is the picture and one more byte.
let picture = saved ? new Uint8Array(Buffer.from(saved.picture, 'base64')) : new Uint8Array();
/** Every request the server received, as `host path`. */
const arrived: string[] = [];
const host = Bun.serve({
  // The signed address holds the port, so the staging run serves on the port the local run used.
  port: saved?.hostPort ?? 0,
  tls: { cert: readFileSync(join(certs, 'cert.pem'), 'utf8'), key: readFileSync(join(certs, 'key.pem'), 'utf8') },
  fetch(request) {
    const path = new URL(request.url).pathname;
    arrived.push(`${request.headers.get('host')} ${path}`);
    // A request for the private file would succeed, were one made.
    return new Response(path === '/private.jpg' ? new Uint8Array([...picture, 0]) : picture, { headers: { 'Content-Type': 'image/jpeg', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
  },
});
const PUBLIC_HOST = 'images.example.org';
const PRIVATE_HOST = `localhost:${host.port}`;
const PUBLIC = `https://${PUBLIC_HOST}/public.jpg`;
const PRIVATE = `https://${PRIVATE_HOST}/private.jpg`;

// Release review R3-3 and R3-4: names under private-use and special-use suffixes, which a home
// router or local resolver answers, and a block IANA marks not globally reachable. The names point
// at this script's server, so a request would be counted there too; the address is counted from the
// browser's log only, since the resolver rules do not apply to an address.
const LOCAL_NAMES = ['router.lan', 'x.test'];
const NEWLY_REFUSED = [...LOCAL_NAMES, '198.18.0.1'].map((name) => `https://${name}:${host.port}/private.jpg`);

const maps = [`MAP ${PUBLIC_HOST}:443 127.0.0.1:${host.port}`];
if (PROFILE === 'staging') {
  const rehearsal = process.env['REHEARSAL'] ?? '127.0.0.1:8931';
  maps.push(`MAP staging.manifest.page:443 ${rehearsal}`, `MAP studio.staging.manifest.page:443 ${rehearsal}`, ...LOCAL_NAMES.map((name) => `MAP ${name} 127.0.0.1`));
}
process.env['CHROME_ARGS'] = [`--host-resolver-rules=${maps.join(', ')}`, '--ignore-certificate-errors', process.env['CHROME_ARGS'] ?? ''].join('\n');

const CDP = 9397;
const tab = await launch(CDP);
const js = <T>(expression: string) => tab.evaluate<T>(expression);

// ---- The browser's request log, on a second connection to the same tab ----
const asked: string[] = [];
const targets = (await (await fetch(`http://127.0.0.1:${debugPort(CDP)}/json`)).json()) as Array<{ type: string; webSocketDebuggerUrl: string }>;
const log = new WebSocket(targets.find((target) => target.type === 'page')!.webSocketDebuggerUrl);
await new Promise((resolve) => log.addEventListener('open', resolve, { once: true }));
log.addEventListener('message', (event) => {
  const message = JSON.parse(String(event.data));
  if (message.method === 'Network.requestWillBeSent') asked.push(message.params.request.url);
});
log.send(JSON.stringify({ id: 1, method: 'Network.enable' }));

const toPrivate = () => ({ log: asked.filter((url) => url.startsWith(`https://${PRIVATE_HOST}/`)).length, server: arrived.filter((line) => line.startsWith(PRIVATE_HOST)).length });
const toPublic = () => ({ log: asked.filter((url) => url.startsWith(`https://${PUBLIC_HOST}/`)).length, server: arrived.filter((line) => line.startsWith(PUBLIC_HOST)).length });
const toRefused = () => ({ log: asked.filter((url) => NEWLY_REFUSED.some((address) => url.startsWith(new URL(address).origin))).length, server: arrived.filter((line) => LOCAL_NAMES.some((name) => line.startsWith(`${name}:`))).length });
const none = (count: { log: number; server: number }) => count.log === 0 && count.server === 0;
const forget = () => {
  asked.length = 0;
  arrived.length = 0;
};

const frames = (scope: string) =>
  js<Array<{ state: string; button: string; disabled: boolean; canvas: boolean; image: boolean }>>(
    `[...document.querySelectorAll(${JSON.stringify(`${scope} .mp-external`)})].map((f) => ({ state: f.dataset.state, button: f.querySelector('button')?.textContent ?? '', disabled: !!f.querySelector('button')?.disabled, canvas: !!f.querySelector('canvas'), image: !!f.querySelector('img') }))`,
  );
const settledFrames = (scope: string, count = 2) => tab.until(`document.querySelectorAll(${JSON.stringify(`${scope} .mp-external button`)}).length === ${count}`, 'the external images', 20_000);
const size = (width: number) => tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 2, mobile: width < 600 });
const marker = () => js<string | null>(`document.querySelector('meta[name="manifest-image-hosts"]')?.content ?? null`);

async function typeImage(alt: string, address: string) {
  await chooseMode(tab, 'Markdown');
  await js(`(() => { const s = ${q('#mp-source')}; s.focus(); s.setSelectionRange(s.value.length, s.value.length); })()`);
  await tab.type(`\n\n![${alt}](${address})\n`);
  await chooseMode(tab, 'Writing');
}

const failures: string[] = [];
try {
  await tab.send('Security.setIgnoreCertificateErrors', { ignore: true });
  await size(1280);
  await withPasskey(tab);

  if (PROFILE === 'local') {
    // ---- Local: Studio fetches both addresses, and the reader loads both ----
    await openStudio(tab, '/write', { publication: 'Ridge notes' });
    await writeDraft(tab, { title: 'Two addresses', body: 'One image is on the public internet and one is on this machine.' });
    check((await marker()) === 'any', 'a local Studio page carries the marker that allows any image host');
    picture = new Uint8Array(readFileSync(await makePicture(tab, { name: 'far.jpg', width: 1600, height: 1000, grain: 10, seed: 44 })));
    await typeImage('The public ridge', PUBLIC);
    await tab.until(`document.querySelectorAll('.ProseMirror .mp-image > canvas').length === 1`, 'the public image as its placeholder', 30_000);
    await waitSaved(tab);
    await typeImage('The private ridge', PRIVATE);
    await tab.until(`document.querySelectorAll('.ProseMirror .mp-image > canvas').length === 2`, 'the private image as its placeholder', 30_000);
    await waitSaved(tab);
    check(toPublic().server >= 1 && toPrivate().server >= 1, `local Studio fetched both addresses (${arrived.join(', ')})`);
    const assets = await js<Array<{ hash: string; asset: { external: { url: string } | null } }>>(`(async () => {
      const call = (operation, params) => window.manifest.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
      const projectId = (await call('project.list', { cursor: null, limit: 10 })).data.items[0].projectId;
      const { draft } = (await call('draft.read', { projectId, draftId: new URL(location.href).searchParams.get('draft') })).data;
      return Promise.all(draft.assetHashes.map(async (hash) => ({ hash, asset: (await call('asset.read', { projectId, assetHash: hash })).data.asset })));
    })()`);
    const privateAsset = assets.find((entry) => entry.asset.external?.url === PRIVATE);
    check(!!privateAsset && assets.some((entry) => entry.asset.external?.url === PUBLIC), 'the draft holds both signed addresses');

    const link = await publish(tab);
    check(link.startsWith(`${READER}/read#`), `the entry fits a link (${link.length} characters)`);
    await closePublish(tab);

    forget();
    const opened = await openLink(tab, link);
    check(opened.status.startsWith('Signature valid'), `the link verifies: ${opened.status}`);
    check((await marker()) === 'any', 'a local /read carries the marker');
    await settledFrames('.mp-pub-body');
    const before = await frames('.mp-pub-body');
    check(before.map((f) => f.button).sort().join(' | ') === [`Load · ${PRIVATE_HOST}`, `Load · ${PUBLIC_HOST}`].sort().join(' | ') && before.every((f) => !f.disabled), `both placeholders offer a load (${before.map((f) => f.button).join(' | ')})`);
    check(none(toPublic()) && none(toPrivate()), 'nothing is requested before a load is selected');
    await js(`document.querySelectorAll('.mp-pub-body .mp-external button').forEach((b) => b.click())`);
    await tab.until(`[...document.querySelectorAll('.mp-pub-body .mp-external')].every((f) => f.dataset.state === 'verified')`, 'both images verified', 20_000);
    check(toPublic().log === 1 && toPrivate().log === 1 && toPublic().server === 1 && toPrivate().server === 1, `local /read requested each address once (log ${JSON.stringify([toPublic().log, toPrivate().log])}, server ${arrived.join(', ')})`);
    writeFileSync(STATE, JSON.stringify({ link, hostPort: host.port!, picture: Buffer.from(picture).toString('base64'), privateAsset: privateAsset!.asset, privateHash: privateAsset!.hash } satisfies Saved));
    console.log(`state written to ${STATE}`);
  } else {
    // ---- Staging Studio: the editor refuses the address, and Preview refuses an attached one ----
    check(READER === 'https://staging.manifest.page', `the pages are staging's (${READER})`);
    forget();
    await openStudio(tab, '/write', { publication: 'Ridge notes' });
    await writeDraft(tab, { title: 'From staging', body: 'A draft on staging.' });
    check((await marker()) === null, 'a staging Studio page carries no marker');
    await typeImage('The private ridge', PRIVATE);
    await tab.until(`${q('[data-part="image-note"]')}?.textContent.includes(${JSON.stringify(STUDIO_REFUSAL)})`, 'the refusal in the image note', 30_000);
    check(none(toPrivate()), `Studio says "${STUDIO_REFUSAL}" and requests nothing (log ${toPrivate().log}, server ${toPrivate().server})`);
    const removeImages = (alt: string) =>
      js(`(() => { const s = ${q('#mp-source')}; s.value = s.value.replace(/\\n*!\\[${alt}\\]\\([^)]*\\)\\n*/g, '\\n'); s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await chooseMode(tab, 'Markdown');
    await removeImages('The private ridge');
    await chooseMode(tab, 'Writing');
    // One address at a time, each line removed after its refusal, so each note is that address's.
    for (const address of NEWLY_REFUSED) {
      await tab.until(`!${q('[data-part="image-note"]')}`, 'the last image note gone', 15_000);
      await typeImage('Refused', address);
      await tab.until(`${q('[data-part="image-note"]')}?.textContent.includes(${JSON.stringify(STUDIO_REFUSAL)})`, `the refusal of ${address}`, 30_000);
      await chooseMode(tab, 'Markdown');
      await removeImages('Refused');
      await chooseMode(tab, 'Writing');
    }
    await Bun.sleep(500);
    check(none(toRefused()), `Studio refuses ${NEWLY_REFUSED.join(', ')} and requests none of them (log ${toRefused().log}, server ${toRefused().server})`);
    await chooseMode(tab, 'Writing');
    await waitSaved(tab);
    await typeImage('The public ridge', PUBLIC);
    await tab.until(`document.querySelectorAll('.ProseMirror .mp-image > canvas').length === 1`, 'the public image as its placeholder', 30_000);
    await waitSaved(tab);
    check(toPublic().server >= 1, `staging Studio fetched the public address (${arrived.join(', ')})`);
    // The record that names the private address was made by the local run, where Studio may fetch it.
    // A caller of the SDK can attach a signed record that names any address, with no fetch by Studio.
    const attached = await js<{ ok: boolean; error?: unknown }>(`(async () => {
      const call = (operation, params) => window.manifest.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params });
      const projectId = (await call('project.list', { cursor: null, limit: 10 })).data.items[0].projectId;
      const draftId = new URL(location.href).searchParams.get('draft');
      const { draft } = (await call('draft.read', { projectId, draftId })).data;
      const answer = await call('asset.attach', { projectId, draftId, expectedRevision: draft.revision, asset: ${JSON.stringify(saved!.privateAsset)}, alt: 'The private ridge', markdown: draft.markdown + '\\n\\n![The private ridge](asset:${saved!.privateHash})\\n' });
      return { ok: answer.ok, error: answer.error };
    })()`);
    check(attached.ok, `the SDK attaches the record that names the private address (${JSON.stringify(attached.error ?? null)})`);
    await tab.send('Page.reload');
    await tab.until(`document.querySelectorAll('.ProseMirror .mp-image > canvas').length === 2`, 'both images in the draft', 30_000);
    await chooseMode(tab, 'Preview');
    const preview = 'dialog[aria-label="Preview"]';
    await settledFrames(preview);
    const previewed = (await frames(preview)).find((f) => f.state === 'refused') ?? { state: 'none', button: '', disabled: false, canvas: false, image: false };
    check(previewed.state === 'refused' && previewed.button === REFUSED && previewed.disabled && previewed.canvas, `Studio's Preview keeps the placeholder and says "${previewed.button}"`);
    await js(`(() => { const f = document.querySelector(${JSON.stringify(`${preview} .mp-external[data-state="refused"]`)}); f.querySelector('canvas').click(); f.querySelector('button').click(); })()`);
    await Bun.sleep(500);
    check(none(toPrivate()), `Studio on staging requested nothing at the private address (log ${toPrivate().log}, server ${toPrivate().server})`);
    if (SHOTS) for (const width of [390, 1280]) {
      await size(width);
      await Bun.sleep(400);
      await tab.screenshot(join(SHOTS, `staging-preview-${width}.png`));
    }
    await size(1280);
    await tab.press('Escape');
    await tab.until(`!${q(preview)}?.open`, 'Preview closed');
    const link = await publish(tab);
    check(link.startsWith(`${READER}/read#`), `the entry fits a link (${link.length} characters)`);
    await closePublish(tab);

    // ---- Staging /read: the entry opens, and the private address is never requested ----
    const fragment = link.slice(link.indexOf('#'));
    forget();
    const opened = await openLink(tab, link);
    check(opened.status.startsWith('Signature valid'), `the link verifies: ${opened.status}`);
    check((await marker()) === null, 'a staging /read carries no marker');
    await settledFrames('.mp-pub-body');
    const shown = await frames('.mp-pub-body');
    const refused = shown.find((f) => f.state === 'refused');
    const offered = shown.find((f) => f.state === 'placeholder');
    check(refused?.button === REFUSED && refused.disabled && refused.canvas && !refused.image, `the private image keeps its placeholder and says "${refused?.button}"`);
    check(offered?.button === `Load · ${PUBLIC_HOST}` && !offered.disabled, `the public image offers a load (${offered?.button})`);
    // Everything a reader can select on the refused image.
    await js(`(() => { const f = document.querySelector('.mp-pub-body .mp-external[data-state="refused"]'); f.querySelector('canvas').click(); f.querySelector('button').click(); f.click(); })()`);
    await Bun.sleep(500);
    check(none(toPrivate()) && none(toPublic()), `selecting the refused image requests nothing (log ${toPrivate().log}, server ${toPrivate().server})`);

    for (const width of WIDTHS) {
      await size(width);
      await Bun.sleep(400);
      const fit = await js<{ page: number; window: number; line: number; frame: number }>(`(() => { const f = document.querySelector('.mp-pub-body .mp-external[data-state="refused"]'); const b = f.querySelector('button').getBoundingClientRect(); const r = f.getBoundingClientRect(); return { page: document.documentElement.scrollWidth, window: innerWidth, line: b.right - r.right, frame: b.left - r.left }; })()`);
      check(fit.page <= fit.window && fit.line <= 0 && fit.frame >= 0, `at ${width} the page is no wider than the window and the line sits inside its image (${JSON.stringify(fit)})`);
      if (SHOTS) {
        await js(`document.querySelector('.mp-pub-body .mp-external[data-state="refused"]').scrollIntoView({ block: 'center' })`);
        await Bun.sleep(300);
        await tab.screenshot(join(SHOTS, `staging-read-${width}.png`));
      }
    }
    await size(1280);

    await js(`document.querySelector('.mp-pub-body .mp-external[data-state="placeholder"] button').click()`);
    await tab.until(`${q('.mp-pub-body .mp-external[data-state="verified"] img')}?.complete`, 'the public image verified', 20_000);
    check(toPublic().log === 1 && toPublic().server === 1, `the public image is requested once and drawn (log ${toPublic().log}, server ${toPublic().server})`);
    if (SHOTS) for (const width of [390, 1280]) {
      await size(width);
      await js(`document.querySelector('.mp-pub-body .mp-external[data-state="refused"]').scrollIntoView({ block: 'center' })`);
      await Bun.sleep(400);
      await tab.screenshot(join(SHOTS, `staging-read-loaded-${width}.png`));
    }
    await size(1280);
    // The print stylesheet of /read, then back.
    await tab.send('Emulation.setEmulatedMedia', { media: 'print' });
    await Bun.sleep(700);
    await tab.send('Emulation.setEmulatedMedia', { media: '' });
    check(none(toPrivate()), `/read under print media requests nothing at the private address (log ${toPrivate().log}, server ${toPrivate().server})`);
    const everything = [...asked];

    // ---- Staging /print ----
    forget();
    await tab.send('Page.navigate', { url: `${READER}/print${fragment}` });
    await tab.until(`${q('[data-part="status"]')} && !/Preparing|Checking/.test(${q('[data-part="status"]')}.textContent) && ${q('.pp-crop')}`, 'the print preparation', 45_000);
    await tab.send('Emulation.setEmulatedMedia', { media: 'print' });
    await Bun.sleep(700);
    await tab.send('Emulation.setEmulatedMedia', { media: '' });
    check((await marker()) === null, 'a staging /print carries no marker');
    check(none(toPrivate()) && none(toPublic()), `/print requests neither image address (log ${JSON.stringify([toPublic().log, toPrivate().log])}, server ${arrived.length})`);
    everything.push(...asked);
    const elsewhere = [...new Set(everything.map((url) => (url.startsWith('http') ? new URL(url).host : url.slice(0, 5))))];
    check(elsewhere.every((name) => ['staging.manifest.page', PUBLIC_HOST, 'blob:', 'data:'].includes(name)), `/read and /print asked only these hosts: ${elsewhere.join(', ')}`);

  }
  check(tab.problems.length === 0, `no console error, exception or CSP violation (${tab.problems.join(' ;; ') || 'none'})`);
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
} finally {
  log.close();
  tab.close();
  host.stop(true);
}

if (failures.length) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
console.log(`\nprivate-images (${PROFILE}): all checks passed`);
