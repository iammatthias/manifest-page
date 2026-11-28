// What Studio sends to POST /usage (DESIGN 30.5), through the screens, on a Worker (BASE_PORT):
//
//   1. One browser publishes, renames, backs up and restores, deletes an entry, publishes again,
//      signs a rename from home, deletes a second entry, starts a second publication, deletes
//      the first, saves, publishes from a script through Studio's review and deletes the account. Every fetch to /usage
//      is recorded with its body: a passkey creation, a rename's read, a restore,
//      an unlock, a "Save" that only writes and "Sign again" send nothing; each publish, each signed rename, each entry's deletion (its one prompt signs a head), the close and the
//      account deletion send one report with the members checked
//      here. No body holds a title, an entry's text, a link, a publication id, the publisher id, a
//      credential id or the user handle.
//   2. A second browser signs in with the same passkey: nothing is sent. Its own rename is sent (the
//      control that the recording works there), and so is the next rename after "Sign again".
//   3. Every recorded report, in the order sent, goes through the endpoint's own code (record.ts) over
//      SQLite in this process, with this Worker's origin: each is answered 204 and the counters are
//      as expected. So the signatures a browser made verify as the endpoint verifies them.
//   4. A report the endpoint does not answer waits in localStorage and goes again after the next
//      unlock. With the endpoint never answering, Delete account still finishes, and neither it nor
//      "Remove from this browser" leaves the waiting reports behind.
//
// Evidence class: Chromium's virtual authenticator in headless Chromium with the synthetic large blob
// of large-blob.ts, and the script as the provider's sync. Not a real passkey, provider or device.
// Part 3 runs the endpoint's functions in Bun over SQLite, not workerd over D1. A Worker without its
// database or secret (the owner's preview) answers 204 and counts nothing.
//
//   CDP_PORT_OFFSET=733 CHROME_PATH=... bun tests/e2e/usage.ts
import { Database } from 'bun:sqlite';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordUsage, type UsageDatabase, type UsageStatement } from '../../apps/web/src/usage/record';
import { USAGE_QUEUE_PREFIX } from '../../apps/web/src/usage/report';
import type { UsageReport } from '../../apps/web/src/usage/shape';
import { call, projectOf, publishEntry } from './bridge';
import { launch, type Tab } from './cdp';
import { putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { syntheticPrf } from './synthetic-prf';
import { clearPrompts, countPrompts, prompts } from './prompts';
import { watchTargets } from './targets';
import * as S from './studio';

process.env['CDP_PORT_OFFSET'] ??= '733';
const { q, check, pointerClick, byText, textOf } = S;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const RESTORE = 'dialog[aria-labelledby="mp-restore-title"]';
const DELETE_ACCOUNT = 'dialog[aria-labelledby="mp-delete-account-title"]';
const GATE = '[data-part="gate"]';
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
const FILES = mkdtempSync(join(tmpdir(), 'manifest-usage-'));

const SENT = '__usage';
const MODE = '__usage_mode';
/**
 * Records every fetch to /usage in the tab's sessionStorage, which outlives a page load: what was
 * asked, and the status once answered. With MODE 'fail' the fetch rejects as a dead network does;
 * with 'hold' it never answers; with 'taken' it answers 204 without the network, so part 4 does not
 * depend on the endpoint's rate limit.
 */
const recordUsageCalls = `(() => {
  const real = globalThis.fetch;
  globalThis.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (new URL(url, location.href).pathname !== '/usage') return real.apply(this, arguments);
    const read = () => JSON.parse(sessionStorage.getItem(${JSON.stringify(SENT)}) || '[]');
    const list = read();
    const index = list.push({ at: Date.now(), origin: location.origin, method: init && init.method, credentials: init && init.credentials, keepalive: !!(init && init.keepalive), body: String((init && init.body) || ''), status: null }) - 1;
    sessionStorage.setItem(${JSON.stringify(SENT)}, JSON.stringify(list));
    const mode = sessionStorage.getItem(${JSON.stringify(MODE)});
    if (mode === 'fail') return Promise.reject(new TypeError('Failed to fetch'));
    if (mode === 'hold') return new Promise(() => {});
    if (mode === 'taken') return Promise.resolve(new Response(null, { status: 204 }));
    return real.apply(this, arguments).then((response) => {
      const now = read();
      now[index].status = response.status;
      sessionStorage.setItem(${JSON.stringify(SENT)}, JSON.stringify(now));
      return response;
    });
  };
})();`;

type Call = { at: number; origin: string; method?: string; credentials?: string; keepalive: boolean; body: string; status: number | null };
type Browser = { name: string; tab: Tab; authenticatorId: string; port: number };
type Credential = { credentialId: string; userHandle: string };

async function browser(name: string, port: number): Promise<Browser> {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  // The second browser signs in with A's credential, which carries no PRF secret: both use the SYNTHETIC PRF (synthetic-prf.ts, test-only).
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: recordUsageCalls });
  const { authenticatorId } = await S.withPasskey(tab);
  return { name, tab, authenticatorId, port };
}

/** Every recorded call of this tab's Studio origin. A page with no storage (about:blank) has made none. */
const sent = (tab: Tab) => tab.evaluate<Call[]>(`(() => { try { return JSON.parse(sessionStorage.getItem(${JSON.stringify(SENT)}) || '[]'); } catch { return []; } })()`);
const reportsOf = (c: Call) => (JSON.parse(c.body) as { reports: UsageReport[] }).reports;
/** The one account's waiting reports (DESIGN 33.7: one queue per account), or null. */
const QUEUED = `(() => { const key = Object.keys(localStorage).find((k) => k.startsWith(${JSON.stringify(USAGE_QUEUE_PREFIX)})); return key ? localStorage.getItem(key) : null; })()`;
const queued = (tab: Tab) => tab.evaluate<string | null>(QUEUED);
const setMode = (tab: Tab, mode: 'fail' | 'hold' | 'taken') => tab.evaluate(`sessionStorage.setItem(${JSON.stringify(MODE)}, ${JSON.stringify(mode)})`);

/** The signature of every report already seen, in any browser: a report that waited goes again with the next one. */
const seen = new Set<string>();
/** Every report in the order it was first sent, for part 3. */
const inOrder: UsageReport[] = [];

/** The reports this browser has sent or holds to send, in order: every recorded request's, then those waiting in localStorage. */
async function reportsIn(b: Browser, from = 0): Promise<UsageReport[]> {
  const waiting = JSON.parse((await queued(b.tab).catch(() => null)) ?? '[]') as UsageReport[];
  return [...(await sent(b.tab)).slice(from).flatMap(reportsOf), ...waiting];
}
const fresh = (reports: readonly UsageReport[]) => reports.filter((r, i) => !seen.has(r.proof.signature) && reports.findIndex((o) => o.proof.signature === r.proof.signature) === i);

/**
 * Runs `step`, which must make exactly one new report, and returns it. The endpoint limits requests
 * by address, and every journey on this machine shares one address. A request answered 429 leaves
 * its reports waiting, and Studio sends them again, oldest first and 3 to a request, before a new
 * one. So the new report is looked for in the requests and among those waiting, a request may
 * carry reports seen before, and its answer is 204 or 429.
 */
async function sendsOne<Kind extends UsageReport['kind']>(b: Browser, what: string, kind: Kind, step: () => Promise<unknown>, { answered = true }: { answered?: boolean } = {}): Promise<Extract<UsageReport, { kind: Kind }>> {
  const before = (await sent(b.tab)).length;
  await step();
  for (let i = 0; i < 160; i++) {
    const now = await sent(b.tab);
    if (fresh(await reportsIn(b, before)).length > 0 && now.length > before && (!answered || now.at(-1)!.status !== null)) break;
    await Bun.sleep(50);
  }
  await Bun.sleep(400);
  const added = (await sent(b.tab)).slice(before);
  const unique = fresh(await reportsIn(b, before));
  check(added.length >= 1 && unique.length === 1, `${b.name}: ${what} makes 1 new report (${unique.length} new, ${added.length} request${added.length === 1 ? '' : 's'})`);
  for (const request of added) {
    check(request.method === 'POST' && request.credentials === 'omit' && request.keepalive && request.origin === S.STUDIO, `${b.name}: the request is a POST from Studio's origin with no credentials and keepalive`);
    if (answered) check(request.status === 204 || request.status === 429, `${b.name}: it is answered ${request.status}${request.status === 429 ? ' (limited: its reports wait and go again)' : ''}`);
  }
  const [report] = unique;
  seen.add(report!.proof.signature);
  inOrder.push(report!);
  check(report!.kind === kind, `${b.name}: it is a ${kind} report (${report!.kind})`);
  check(Object.keys(report!.proof).sort().join() === 'authenticatorData,clientDataJSON,nonce,signature' && Object.keys(report!.key).sort().join() === 'x,y', `${b.name}: its proof and key have no credential id`);
  return report as Extract<UsageReport, { kind: Kind }>;
}

/** Runs `step`, which must make no new report. Reports that waited after a 429 may go again: they are not new. */
async function sendsNothing(b: Browser, what: string, step: () => Promise<unknown>) {
  const before = (await sent(b.tab)).length;
  await step();
  await Bun.sleep(800);
  const added = (await sent(b.tab)).slice(before);
  const made = fresh(await reportsIn(b, before));
  check(made.length === 0, `${b.name}: ${what} sends nothing new (${made.length} new reports${added.length ? `, ${added.length} request with reports that waited` : ''})`);
}

/** Waits until nothing waits to be sent in `b`, unlocking again after the limiter's minute when something does. */
async function drained(b: Browser) {
  for (let attempt = 0; attempt < 3 && (await queued(b.tab)) !== null; attempt++) {
    console.log(`     ${b.name}: reports wait after a 429; waiting out the limiter's minute`);
    await Bun.sleep(62_000);
    await relock(b);
    await Bun.sleep(1500);
  }
  check((await queued(b.tab)) === null, `${b.name}: nothing waits to be sent`);
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const section = (name: string) => `[...document.querySelectorAll('[data-part="publication"]')].find((p) => p.querySelector('.mp-pub-name').textContent.trim() === ${JSON.stringify(name)})`;
const row = (title: string) => `[...document.querySelectorAll('[data-part="edition"]')].find((r) => r.querySelector('.mp-list-title').textContent.endsWith(${JSON.stringify(` · ${title}`)}))`;
const names = (tab: Tab) => tab.evaluate<string[]>(`[...document.querySelectorAll('[data-part="publication"] .mp-pub-name')].map((e) => e.textContent.trim())`);

/** Opens Publish on a new draft, for the publication named `to`, and stops before the tap. */
async function readyToPublish(b: Browser, to: string, title: string, body: string, expires?: string) {
  if ((await S.studioPage(b.tab)) !== 'writing' || (await b.tab.evaluate<string>(`${q('.mp-title-field')}?.value ?? ''`)) !== '') await S.newDraft(b.tab);
  await S.writeDraft(b.tab, { title, body });
  await S.pressPublish(b.tab);
  await b.tab.until(`${byText(PUBLISH, 'Sign and publish')}`, 'the publish dialog', 20_000);
  await S.publishToNamed(b.tab, to);
  if (expires) await b.tab.evaluate(`(() => { const s = ${q(`${PUBLISH} [data-part="expires"]`)}; s.selectedIndex = [...s.options].findIndex((o) => o.textContent === ${JSON.stringify(expires)}); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await Bun.sleep(300);
}

/** The tap on "Sign and publish", through the published card, and back home. Returns the link. */
async function signAndPublish(b: Browser): Promise<string> {
  const link = await S.publish(b.tab);
  await S.closePublish(b.tab);
  return link;
}

const saveStep = q(`${SETTINGS} [data-part="settings-save"]`);
const signStep = q(`${SETTINGS} [data-part="settings-sign"]`);
/** Opens `from`'s settings, types `to` and taps "Save" (the read of the passkey). Ends on the dialog's "Sign". */
async function renameRead(b: Browser, from: string, to: string) {
  await pointerClick(b.tab, `${section(from)}.querySelector('[data-part="settings"]')`);
  await b.tab.until(`${q(SETTINGS)}.open && ${q(`${SETTINGS} [data-part="name"]`)} && ${saveStep} && !${saveStep}.disabled`, 'settings, with its read prepared', 20_000);
  await b.tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.focus(); f.select(); })()`);
  await b.tab.type(to);
  await pointerClick(b.tab, saveStep);
  await b.tab.until(`${signStep} && !${signStep}.disabled`, `${b.name}: "Sign" after the read`, 20_000);
}
async function renameSign(b: Browser, to: string) {
  await pointerClick(b.tab, signStep);
  await b.tab.until(`!${q(SETTINGS)}.open && ${section(to)} && ${homeReady}`, `${b.name}: the rename to ${to}`, 20_000);
}

async function syncPasskeys(from: Browser, to: Browser) {
  const { credentials } = await from.tab.send('WebAuthn.getCredentials', { authenticatorId: from.authenticatorId });
  for (const credential of credentials as Credential[]) await to.tab.send('WebAuthn.addCredential', { authenticatorId: to.authenticatorId, credential });
}
async function relock(b: Browser) {
  await S.lockStudio(b.tab);
  await S.enter(b.tab);
  if ((await S.studioPage(b.tab)) === 'writing') await S.goHome(b.tab);
  await b.tab.until(homeReady, `${b.name} home`, 20_000);
}

/** The endpoint's own code over SQLite, for this Worker's origin. */
function endpoint() {
  const sqlite = new Database(':memory:');
  const statement = (query: string, values: unknown[] = []): UsageStatement & { run(): void } => ({ bind: (...bound) => statement(query, bound), run: () => void sqlite.query(query).run(...(values as never[])) });
  const db: UsageDatabase = { prepare: (query) => statement(query), batch: async (statements) => sqlite.transaction(() => statements.forEach((s) => (s as ReturnType<typeof statement>).run()))() };
  return {
    take: async (body: string) => (await recordUsage(new Request(`${S.STUDIO}/usage`, { method: 'POST', headers: { Origin: S.STUDIO }, body }), { db, limiter: undefined, secret: 'a local secret', studioOrigin: S.STUDIO, rpId: new URL(S.STUDIO).hostname, now: Date.now() })).status,
    counts: () => Object.fromEntries((sqlite.query('SELECT kind, SUM(count) AS n FROM usage GROUP BY kind').all() as { kind: string; n: number }[]).map((r) => [r.kind, r.n])),
    buckets: () => Object.fromEntries((sqlite.query('SELECT kind, expiry, SUM(count) AS n FROM usage GROUP BY kind, expiry').all() as { kind: string; expiry: string; n: number }[]).map((r) => [`${r.kind} ${r.expiry}`, r.n])),
  };
}

const opened: Browser[] = [];
const watchers: Array<Awaited<ReturnType<typeof watchTargets>>> = [];
try {
  // ---- 1. One browser, from the first passkey to Delete account ----
  console.log('== 1. Publish, rename, restore, delete an entry, publish, delete the publication, delete the account');
  const A = await browser('A', 9760);
  opened.push(A);
  const watching = await watchTargets(9760);
  watchers.push(watching);
  const HILL = 'The path goes up through the field behind the mill.';
  await sendsNothing(A, 'creating the passkey and naming the publication', async () => {
    check((await S.openGate(A.tab, '/')) === 'gate' && (await S.enter(A.tab, { publication: 'Field Notes' })) === 'writing', 'A: a passkey is made and the first publication named');
  });
  await readyToPublish(A, 'Field Notes', 'Hill walk', HILL, 'After 1 week');
  let link = '';
  const first = await sendsOne(A, 'the first publish', 'head', async () => (link = await signAndPublish(A)));
  check(first.claim.size === 1 && first.newest === day(Date.now() + 7 * 86_400_000) && first.deleted === undefined && first.gone.length === 0 && first.claim.deleted === undefined, `A: size 1, the entry's expiry day, nothing deleted: ${JSON.stringify({ size: first.claim.size, newest: first.newest, gone: first.gone })}`);

  const projectId = await projectOf(A.tab);
  const publications = (await call(A.tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items as Array<{ publicationId: string }>;
  const { publisher } = await call(A.tab, 'publisher.read', { projectId });
  const [credential] = (await A.tab.send('WebAuthn.getCredentials', { authenticatorId: A.authenticatorId })).credentials as Credential[];
  const base64Url = (text: string) => text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const secrets: Record<string, string> = {
    'the first publication id': publications[0]!.publicationId,
    'the publisher id': publisher.publisherId,
    'the credential id': base64Url(credential!.credentialId),
    'the user handle': base64Url(credential!.userHandle),
    'the link': link,
    'the link fragment': link.slice(link.indexOf('#') + 1),
    'a title': 'Hill walk',
    'the entry text': HILL,
  };
  check(Object.values(secrets).every((value) => value.length >= 8), 'the values looked for in the bodies were read');

  // A rename: "Save" reads the passkey and sends nothing; "Sign" signs a head of the same size.
  await sendsNothing(A, 'the read before a rename', () => renameRead(A, 'Field Notes', 'Hill Notes'));
  const renamed = await sendsOne(A, 'the signed rename', 'head', () => renameSign(A, 'Hill Notes'));
  check(renamed.claim.size === 1 && renamed.claim.revision > first.claim.revision && renamed.newest === null && renamed.claim.identity === first.claim.identity && renamed.claim.publicationHash !== first.claim.publicationHash, 'A: the same size and identity, a later revision, other settings, and no new entry');

  // Back up, then restore the same file: nothing is signed, nothing is sent.
  await sendsNothing(A, 'Back up and Restore', async () => {
    const directory = mkdtempSync(join(FILES, 'download-'));
    await A.tab.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await pointerClick(A.tab, q('#mp-account-menu [data-part="back-up"]'));
    await A.tab.until(`/^Saved .+\\.manifest-project\\.$/.test(${q('[data-part="home-note"]')}?.textContent.trim() ?? '')`, 'the saved line', 20_000);
    const filename = (await textOf(A.tab, '[data-part="home-note"]')).slice('Saved '.length, -1);
    for (let attempt = 0; attempt < 100 && !readdirSync(directory).includes(filename); attempt++) await Bun.sleep(50);
    await pointerClick(A.tab, q('#mp-account-menu [data-part="restore"]'));
    const { root } = await A.tab.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await A.tab.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-part="restore-file"]' });
    await A.tab.send('DOM.setFileInputFiles', { nodeId, files: [join(directory, filename)] });
    await A.tab.until(`${q(RESTORE)}?.open`, 'the restore dialog');
    await pointerClick(A.tab, q(`${RESTORE} [data-part="restore"]`));
    await A.tab.until(`${q('[data-part="home-note"]')}?.textContent.trim() === 'Restored.'`, 'the restore', 20_000);
    check(true, 'A: the backup was restored');
  });

  // ---- 2. A second browser with the same passkey ----
  console.log('== 2. Sign-in on a second browser, and "Sign again"');
  const B = await browser('B', 9761);
  opened.push(B);
  await syncPasskeys(A, B);
  await S.openGate(B.tab, '/');
  await putSyntheticValues(B.tab, await syntheticValues(A.tab));
  await sendsNothing(B, 'signing in with the passkey', async () => {
    await S.enter(B.tab, { signIn: true });
    if ((await S.studioPage(B.tab)) === 'writing') await S.goHome(B.tab);
    await B.tab.until(`${homeReady} && ${section('Hill Notes')}`, 'B home', 20_000);
    check((await names(B.tab)).join() === 'Hill Notes', 'B: signed in, and home lists the publication');
  });
  // Both rename without reading each other, then each reads the other's value: one shows "Sign again".
  // B's rename is also the control that a signature made in B is recorded there.
  await renameRead(A, 'Hill Notes', 'Notes by A');
  await sendsOne(A, 'a rename', 'head', () => renameSign(A, 'Notes by A'));
  const fromA = await syntheticValues(A.tab);
  await renameRead(B, 'Hill Notes', 'Notes by B');
  const byB = await sendsOne(B, 'a rename', 'head', () => renameSign(B, 'Notes by B'));
  check(byB.claim.size === 1 && byB.newest === null && byB.claim.identity === first.claim.identity && byB.key.x === first.key.x, 'B: the same publication and key, the same size, no new entry');
  const fromB = await syntheticValues(B.tab);
  await putSyntheticValues(A.tab, fromB);
  await putSyntheticValues(B.tab, fromA);
  await sendsNothing(A, 'the unlock that reads the other rename', () => relock(A));
  await sendsNothing(B, 'the unlock that reads the other rename', () => relock(B));
  const action = (b: Browser) => textOf(b.tab, '[data-part="passkey-action"]');
  const [atA, atB] = [await action(A), await action(B)];
  check([atA, atB].sort().join('|') === '|Sign again', `exactly one browser shows "Sign again": A "${atA}", B "${atB}"`);
  const loser = atA === 'Sign again' ? A : B;
  const sign = q('[data-part="passkey-action"]');
  await loser.tab.until(`${sign} && !${sign}.disabled`, '"Sign again" prepared', 20_000);
  await clearPrompts(loser.tab);
  await sendsNothing(loser, '"Sign again"', async () => {
    await pointerClick(loser.tab, sign);
    await loser.tab.until(`!${sign} && ${homeReady}`, 'signed again', 20_000);
  });
  check((await prompts(loser.tab)).length === 1, `${loser.name}: "Sign again" made its 1 prompt, so a signature was made and not sent`);
  // The control in that browser: its next rename is sent.
  const [held] = await names(loser.tab);
  await renameRead(loser, held!, 'Notes again');
  await sendsOne(loser, 'the next rename', 'head', () => renameSign(loser, 'Notes again'));
  // A reads what B holds, so both are level before A goes on.
  if (loser === B) {
    await putSyntheticValues(A.tab, await syntheticValues(B.tab));
    await sendsNothing(A, 'the unlock that reads it', () => relock(A));
  }
  const [title] = await names(A.tab);
  check(!!title, `A: home lists the publication as "${title}"`);

  // ---- 1, continued ----
  console.log('== 1, continued. Delete an entry, publish, a second publication, delete the first, delete the account');
  // Deleting an entry is one prompt that signs a head naming it (DESIGN 29.6, MP2-216): that head is reported.
  await A.tab.evaluate(`${row('Hill walk')}.scrollIntoView({ block: 'center' })`);
  await sendsNothing(A, 'opening the delete confirm', () => S.askDeleteEntry(A.tab, row('Hill walk')));
  const removed = await sendsOne(A, 'deleting an entry', 'head', async () => {
    await pointerClick(A.tab, S.deleteConfirm(row('Hill walk')));
    await A.tab.until(`!${row('Hill walk')} && ${homeReady}`, 'the entry gone', 20_000);
  });
  check(removed.claim.size === 1 && removed.newest === null && removed.deleted?.length === 1 && removed.claim.deleted !== undefined, `A: the delete signs a head of the same size that lists 1 deleted entry: ${JSON.stringify({ size: removed.claim.size, deleted: removed.deleted?.length })}`);
  check(JSON.stringify(removed.gone) === JSON.stringify([{ expires: first.newest, n: 1 }]), `A: the deletion is 1 line under the deleted entry's own expiry day, so a deleted row keeps its expiry: ${JSON.stringify(removed.gone)}`);
  const WALK = 'A second walk, along the canal to the lock.';
  await readyToPublish(A, title!, 'Second walk', WALK);
  const second = await sendsOne(A, 'the publish after the deletion', 'head', () => signAndPublish(A));
  check(second.claim.size === 2 && second.newest === null && second.deleted?.length === 1 && second.gone.length === 0, `A: size 2, an entry that never expires, the deletion named again and not counted again: ${JSON.stringify({ size: second.claim.size, deleted: second.deleted?.length, gone: second.gone })}`);

  // Home's "Sign": a rename read in settings and left there is signed from home.
  const signOnHome = q('[data-part="passkey-action"]');
  const saveOnHome = q('[data-part="save"]');
  await renameRead(A, title!, 'Signed on home');
  await pointerClick(A.tab, byText(SETTINGS, 'Cancel'));
  await A.tab.until(`!${q(SETTINGS)}.open && ${signOnHome} && !${signOnHome}.disabled`, '"Sign" on home', 20_000);
  check((await textOf(A.tab, '[data-part="passkey-action"]')) === 'Sign', 'A: home shows "Sign" for the rename left unsigned');
  const onHome = await sendsOne(A, `home's "Sign"`, 'head', async () => {
    await pointerClick(A.tab, signOnHome);
    await A.tab.until(`!${signOnHome} && ${homeReady}`, 'signed on home', 20_000);
  });
  check(onHome.claim.size === 2 && onHome.newest === null && onHome.gone.length === 0 && onHome.deleted?.length === 1, 'A: the same size, the deletion named again and not counted again');

  // A third entry is published, then deleted: its prompt signs the deletion, and nothing waits for "Save".
  const CANAL = 'A third walk, as far as the canal bridge.';
  await readyToPublish(A, 'Signed on home', 'Canal walk', CANAL);
  const third = await sendsOne(A, 'a third publish', 'head', () => signAndPublish(A));
  check(third.claim.size === 3 && third.gone.length === 0, 'A: size 3');
  await A.tab.evaluate(`${row('Canal walk')}.scrollIntoView({ block: 'center' })`);
  const saved = await sendsOne(A, 'deleting the third entry', 'head', async () => {
    await S.deleteEntry(A.tab, row('Canal walk'));
    await A.tab.until(`!${row('Canal walk')} && !${saveOnHome} && ${homeReady}`, 'the entry gone, with no "Save"', 20_000);
  });
  check(saved.claim.size === 3 && saved.newest === null && saved.deleted?.length === 2 && JSON.stringify(saved.gone) === JSON.stringify([{ n: 1 }]), `A: the delete signs it: 2 deleted entries listed, 1 of them new, which never expires: ${JSON.stringify(saved.gone)}`);

  await S.newPublication(A.tab, { name: 'Later' });
  const LATER = 'Written for the second publication.';
  await readyToPublish(A, 'Later', 'Third walk', LATER);
  const other = await sendsOne(A, 'the first publish of a second publication', 'head', () => signAndPublish(A));
  check(other.claim.size === 1 && other.claim.identity !== first.claim.identity && other.gone.length === 0, 'A: another identity, size 1');
  const laterId = ((await call(A.tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items as Array<{ publicationId: string }>).map((p) => p.publicationId).find((id) => id !== publications[0]!.publicationId)!;
  Object.assign(secrets, { 'the second publication id': laterId, 'a later title': 'Second walk', 'later entry text': WALK, 'a publication name': 'Notes again', 'the second publication name': 'Later' });

  const closed = await sendsOne(A, 'deleting the first publication', 'close', async () => {
    await pointerClick(A.tab, `${section('Signed on home')}.querySelector('[data-part="settings"]')`);
    // The button stays mounted while the dialog is closed, so the wait is for the dialog it sits in to be open.
    await A.tab.until(`${q('[data-part="delete-publication"]')}?.closest('dialog')?.open === true`, 'settings open');
    const confirm = q('[data-part="delete-publication-confirm"]');
    await pointerClick(A.tab, q('[data-part="delete-publication"]'));
    await A.tab.until(confirm, 'the delete confirm');
    await A.tab.until(`${confirm} && !${confirm}.disabled`, 'the delete prompt prepared', 20_000);
    await pointerClick(A.tab, confirm);
    await A.tab.until(`!${section('Signed on home')} && ${homeReady}`, 'the publication gone', 20_000);
  });
  check(closed.identity === first.claim.identity && JSON.stringify(closed.gone) === JSON.stringify([{ n: 1 }]), `A: the close names the first publication's identity and the 1 entry it still had, which never expires: ${JSON.stringify(closed.gone)}`);

  // The close travels in the next write: home shows "Save", which writes the passkey and signs nothing.
  await A.tab.until(`${saveOnHome} && !${saveOnHome}.disabled`, '"Save" after deleting a publication', 20_000);
  await clearPrompts(A.tab);
  await sendsNothing(A, 'a "Save" that only writes', async () => {
    await pointerClick(A.tab, saveOnHome);
    await A.tab.until(`!${saveOnHome} && ${homeReady}`, 'saved', 20_000);
  });
  const wrote = await prompts(A.tab);
  check(wrote.length === 1 && wrote[0]!.write, `A: that "Save" made its 1 prompt, which wrote the passkey: ${JSON.stringify(wrote)}`);

  // A script's publish over the bridge, approved in Studio's review, is counted like any other.
  const SCRIPT = 'Written and published by a script on the page.';
  const scripted = await sendsOne(A, `a script's publish through Studio's review`, 'head', () => publishEntry(A.tab, projectId, laterId, 'Script walk', `# Script walk\n\n${SCRIPT}`));
  check(scripted.claim.size === 2 && scripted.claim.identity === other.claim.identity && scripted.gone.length === 0, 'A: the second publication at size 2');
  Object.assign(secrets, { 'a deleted title': 'Canal walk', 'its text': CANAL, 'a name signed on home': 'Signed on home', 'a script title': 'Script walk', 'a script text': SCRIPT });
  await S.openGate(A.tab, '/');
  await A.tab.until(homeReady, 'A home', 20_000);

  // The account report goes behind any report still waiting, and the deletion drops what waits.
  await drained(A);
  await clearPrompts(A.tab);
  const confirm = q(`${DELETE_ACCOUNT} [data-part="delete-account-confirm"]`);
  const account = await sendsOne(
    A,
    'Delete account',
    'account',
    async () => {
      await pointerClick(A.tab, q('#mp-account-menu [data-part="delete-account"]'));
      await A.tab.until(`${q(DELETE_ACCOUNT)}?.open && ${confirm} && !${confirm}.disabled`, 'the Delete account dialog, prepared', 20_000);
      await pointerClick(A.tab, confirm);
      await A.tab.until(`${q(GATE)}?.dataset.gate === 'new'`, 'the first-visit gate', 20_000);
    },
    // The page left while the request was on its way, so the recording has no status for it.
    { answered: false },
  );
  check(JSON.stringify(account.gone) === JSON.stringify([{ n: 2 }]) && account.key.x === first.key.x && !('identity' in account) && !('claim' in account), `A: the account report has the key and the 2 entries of the publication still open: ${JSON.stringify(account.gone)}`);
  const made = await prompts(A.tab);
  // DESIGN 32.19 part 5: the account close's one call signs and reads the value (with no PRF), so Studio can compare it with this browser's.
  check(made.length === 1 && made[0]!.kind === 'get' && made[0]!.allowed === 1 && !made[0]!.write && made[0]!.read && !made[0]!.prf, `A: Delete account made 1 prompt, which reads with no PRF: ${JSON.stringify(made)}`);
  check((await queued(A.tab)) === null, 'A: no report is left waiting in this browser');
  // The request left before the page did: the browser's own network log has an answer for each request.
  await Bun.sleep(1000);
  const asked = watching.requests.filter((r) => new URL(r.url).pathname === '/usage').length;
  const answeredCount = watching.responses.filter((r) => new URL(r.url).pathname === '/usage').length;
  const madeByA = (await sent(A.tab)).length;
  check(asked === madeByA && answeredCount === madeByA, `A: the browser sent ${asked} requests to /usage and got ${answeredCount} answers, for the ${madeByA} the page made, the account deletion among them`);

  // No body holds anything that names the person, the publication or the writing.
  const every = [...(await sent(A.tab)), ...(await sent(B.tab))].sort((a, b) => a.at - b.at);
  const bodies = every.map((c) => c.body).join('\n');
  for (const [name, value] of Object.entries(secrets)) check(!bodies.includes(value), `no body holds ${name}`);
  const members = new Set(every.flatMap((c) => reportsOf(c).flatMap((r) => Object.keys(r))));
  check([...members].sort().join() === 'claim,deleted,gone,identity,key,kind,newest,proof', `the reports have only these members: ${[...members].sort().join()}`);
  for (const b of [A, B]) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);

  // ---- 3. The same bodies through the endpoint's own code ----
  console.log(`== 3. The ${inOrder.length} reports, in the order sent, through the endpoint's code over SQLite (Bun, not workerd)`);
  const server = endpoint();
  const statuses: number[] = [];
  for (const report of inOrder) statuses.push(await server.take(JSON.stringify({ reports: [report] })));
  check(statuses.every((status) => status === 204), `every body verifies as the endpoint verifies it: ${statuses.join()}`);
  const counts = server.counts();
  check(
    JSON.stringify(counts) === JSON.stringify({ entry_created: 5, entry_deleted: 5, passkey_created: 1, passkey_deleted: 1, publication_created: 2, publication_deleted: 2 }),
    `the counters: ${JSON.stringify(counts)}`,
  );
  const buckets = server.buckets();
  check(buckets[`entry_created ${first.newest}`] === 1 && buckets[`entry_deleted ${first.newest}`] === 1 && buckets['entry_deleted none'] === 4, `the entry that expires is created and deleted under its day: ${JSON.stringify(buckets)}`);

  // ---- 4. A report the endpoint does not answer ----
  console.log('== 4. An endpoint that fails or never answers');
  const D = await browser('D', 9762);
  opened.push(D);
  check((await S.openGate(D.tab, '/')) === 'gate' && (await S.enter(D.tab, { publication: 'Field Notes' })) === 'writing', 'D: a passkey is made');
  await setMode(D.tab, 'fail');
  await readyToPublish(D, 'Field Notes', 'Offline walk', 'Published while the endpoint is down.');
  await signAndPublish(D);
  await D.tab.until(`${QUEUED} !== null`, 'the report to wait', 10_000);
  const waiting = JSON.parse((await queued(D.tab))!) as UsageReport[];
  check(waiting.length === 1 && waiting[0]!.kind === 'head' && (await S.homeEditions(D.tab)).length === 1, 'D: with the endpoint down the entry is published, and its report waits in this browser');
  await setMode(D.tab, 'taken');
  const callsBefore = (await sent(D.tab)).length;
  await relock(D);
  await D.tab.until(`${QUEUED} === null`, 'the waiting report to go', 10_000);
  const after = (await sent(D.tab)).slice(callsBefore);
  check(after.length === 1 && JSON.stringify(reportsOf(after[0]!)) === JSON.stringify(waiting), 'D: the next unlock sends the waiting report once, and nothing waits after its answer');
  await setMode(D.tab, 'hold');
  await readyToPublish(D, 'Field Notes', 'Held walk', 'Published while the endpoint never answers.');
  await signAndPublish(D);
  await D.tab.until(`${QUEUED} !== null`, 'the report to wait', 10_000);
  check((await S.homeEditions(D.tab)).length === 2, 'D: with the endpoint never answering the entry is published all the same');
  const dConfirm = q(`${DELETE_ACCOUNT} [data-part="delete-account-confirm"]`);
  await pointerClick(D.tab, q('#mp-account-menu [data-part="delete-account"]'));
  await D.tab.until(`${q(DELETE_ACCOUNT)}?.open && ${dConfirm} && !${dConfirm}.disabled`, 'the Delete account dialog, prepared', 20_000);
  await pointerClick(D.tab, dConfirm);
  await D.tab.until(`${q(GATE)}?.dataset.gate === 'new'`, 'the first-visit gate', 20_000);
  check((await queued(D.tab)) === null, 'D: Delete account finishes while the endpoint never answers, and leaves no report waiting');

  const E = await browser('E', 9763);
  opened.push(E);
  check((await S.openGate(E.tab, '/')) === 'gate' && (await S.enter(E.tab, { publication: 'Field Notes' })) === 'writing', 'E: a passkey is made');
  await setMode(E.tab, 'fail');
  await readyToPublish(E, 'Field Notes', 'Offline walk', 'Published while the endpoint is down.');
  await signAndPublish(E);
  await E.tab.until(`${QUEUED} !== null`, 'the report to wait', 10_000);
  await pointerClick(E.tab, q('#mp-account-menu [data-part="remove-from-browser"]'));
  await E.tab.until(`${q('dialog[aria-labelledby="mp-remove-title"]')}?.open`, 'the removal dialog');
  await pointerClick(E.tab, q('[data-part="remove"]'));
  await E.tab.until(`${q(GATE)}?.dataset.gate === 'new'`, 'the first-visit gate', 20_000);
  check((await queued(E.tab)) === null, 'E: "Remove from this browser" leaves no report waiting');
  console.log('usage journey passed');
} finally {
  for (const w of watchers) w.close();
  for (const b of opened) b.tab.close();
}
