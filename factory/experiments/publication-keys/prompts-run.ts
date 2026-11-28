// Drives the passkey prompt test page (/prompts) through every step in headless Chromium with a CDP
// virtual authenticator that has large blob and PRF. VIRTUAL-AUTHENTICATOR EVIDENCE ONLY: no real
// passkey, no provider, no system sheet, no sync. It always verifies the user and shows nothing, so
// the prompt counts, the UV steps and the user-activation steps prove only that the page records them.
// Run: CHROME_PATH=... CDP_PORT_OFFSET=883 OUT=<folder for screenshots> bun factory/experiments/publication-keys/prompts-run.ts
import { mkdirSync } from 'node:fs';
import { launch, type Tab } from '../../../tests/e2e/cdp';

const PORT = 8873; // its own server, so the owner's running one on 8871 is left alone
const PAGE = `http://localhost:${PORT}/prompts`;
const dir = new URL('.', import.meta.url).pathname;
const OUT = process.env['OUT'] ?? `${dir}out`;
mkdirSync(OUT, { recursive: true });
const options = { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasLargeBlob: true, hasPrf: true };

const server = Bun.spawn(['bun', `${dir}serve.ts`], { env: { ...process.env, PORT: String(PORT) }, stdout: 'ignore', stderr: 'inherit' });
let failed = 0;
const check = (what: string, pass: boolean, seen: unknown = '') => {
  if (!pass) failed++;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${what}${seen === '' ? '' : ': ' + (typeof seen === 'string' ? seen : JSON.stringify(seen))}`);
};

/** A real pointer tap through the browser's input pipeline, so the page sees user activation. */
async function tap(tab: Tab, selector: string) {
  const box = await tab.evaluate<{ x: number; y: number } | null>(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) return null; n.scrollIntoView({ block: 'center' }); const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!box) throw new Error(`nothing to tap at ${selector}`);
  for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
}
const active = (tab: Tab) => tab.evaluate<string | null>(`document.querySelector('[aria-current="step"]')?.dataset.step ?? null`);
const statuses = (tab: Tab) => tab.evaluate<Record<string, string>>(`Object.fromEntries([...document.querySelectorAll('[data-step]')].map((n) => [n.dataset.step, n.dataset.status]))`);
const found = (tab: Tab) => tab.evaluate<string[]>(`[...document.querySelectorAll('[data-verdicts] li')].map((n) => n.textContent)`);

/** Runs the active step: taps its button, taps Continue when the page asks, then answers the count. */
async function runActive(tab: Tab, sheets: number) {
  const id = await active(tab);
  if (!id) throw new Error('no active step');
  const at = `[data-step="${id}"]`;
  await tap(tab, `${at} [data-run]`);
  for (;;) {
    await tab.until(`document.querySelector('${at} [data-answer]') || document.querySelector('${at} [data-continue]') || document.querySelector('${at}').dataset.status !== 'active'`, `step ${id} to answer`, 20_000);
    if (!(await tab.evaluate<boolean>(`!!document.querySelector('${at} [data-continue]')`))) break;
    await tap(tab, `${at} [data-continue]`);
  }
  if (await tab.evaluate<boolean>(`!!document.querySelector('${at} [data-answer="${sheets}"]')`)) await tap(tab, `${at} [data-answer="${sheets}"]`);
  return id;
}

async function phone(tab: Tab, dark = false) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
}
async function shot(tab: Tab, name: string) {
  const { cssContentSize } = await tab.send('Page.getLayoutMetrics');
  const wide = await tab.evaluate<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check(`${name}: no sideways scroll at 390`, wide <= 0, wide);
  await Bun.write(`${OUT}/${name}.png`, Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 390, height: Math.ceil(cssContentSize.height), scale: 1 } })).data, 'base64'));
}

let tab: Tab | undefined;
try {
  for (let i = 0; i < 50 && !(await fetch(PAGE).then((r) => r.ok, () => false)); i++) await Bun.sleep(100);
  tab = await launch(9000);
  await tab.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await tab.send('WebAuthn.addVirtualAuthenticator', { options });
  await tab.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: `http://localhost:${PORT}` }).catch(() => {});
  await phone(tab);
  await tab.send('Page.navigate', { url: PAGE });
  await tab.until(`document.querySelector('[data-step]')`, 'the page');
  await shot(tab, '01-start');

  // First device: every step, in order.
  const first = await runActive(tab, 0);
  check('step 1 is the create, read, write chain', first === 'first');
  await shot(tab, '02-after-step-1');
  await tab.until(`document.querySelector('[data-step="read"] [data-run]')`, 'step 2');
  await tap(tab, '[data-step="read"] [data-run]');
  await tab.until(`document.querySelector('[data-step="read"] [data-answer]')`, 'the question');
  await shot(tab, '03-question');
  await tap(tab, '[data-step="read"] [data-answer="0"]');

  // Progress is stored: a reload resumes at the same step.
  const before = await active(tab);
  await tab.send('Page.reload');
  await tab.until(`document.querySelector('[aria-current="step"]')`, 'the page after a reload');
  check('a reload resumes at the same step', (await active(tab)) === before, before);

  for (let guard = 0; guard < 20; guard++) {
    const id = await active(tab);
    if (!id || id === 'link') break;
    await runActive(tab, 0);
  }
  check('every passkey step ran; the link step is next', (await active(tab)) === 'link', await statuses(tab));
  await tap(tab, '[data-step="link"] [data-run]');
  await tab.until(`document.querySelector('[data-step="link"]').dataset.status === 'done'`, 'the link');
  await shot(tab, '04-first-device-done');
  await phone(tab, true);
  await shot(tab, '05-first-device-done-dark');
  await phone(tab);
  const firstFound = await found(tab);
  console.log('\nFOUND (first device, virtual authenticator):\n' + firstFound.map((l) => '  ' + l).join('\n') + '\n');
  check('read and write in one call is refused with NotSupportedError', firstFound.some((l) => /Read and write in one prompt: not allowed here \(NotSupportedError/.test(l)));
  check('the write-then-read line is confirmed', firstFound.some((l) => /cannot contain its own signature: confirmed/.test(l)));
  check('PRF gives a fingerprint', firstFound.some((l) => /^PRF fingerprint on this device: [0-9a-f]{12}$/.test(l)));
  const report = await tab.evaluate<string>('buildReport()');
  await Bun.write(`${OUT}/report-first.txt`, report);
  check('the report leads with what was found and has the capabilities', report.indexOf('--- found') < report.indexOf('--- steps') && report.includes('getClientCapabilities'));
  check('the report holds no PRF output, only 12-character fingerprints', !/"first"|results/.test(report));
  await tap(tab, '[data-copy]');
  await tab.until(`document.querySelector('[data-copied]').textContent !== ''`, 'the copy answer');
  check('Copy report answers', true, await tab.evaluate<string>(`document.querySelector('[data-copied]').textContent`));
  const linkUrl = await tab.evaluate<string>('linkText()');
  const credentials = (await tab.send('WebAuthn.getCredentials', { authenticatorId })).credentials as any[];
  check('one passkey exists, the one the page made', credentials.length === 1, credentials.map((c) => atob(c.userHandle).slice(0, 4)));

  // Second device: the same authenticator stands in for a synced passkey, under the link.
  await tab.send('Page.navigate', { url: 'about:blank' });
  await tab.send('Page.navigate', { url: linkUrl });
  await tab.until(`document.querySelector('[data-step="d2-prf"]')`, 'the second-device list');
  await shot(tab, '06-second-device-start');
  await runActive(tab, 0);
  await tab.until(`document.querySelector('[data-step="d2-compare"] [data-other]')`, 'the compare step');
  check('the link fills in the first device’s fingerprint', (await tab.evaluate<string>(`document.querySelector('[data-other]').value`)).length === 12);
  await shot(tab, '06b-compare');
  await tap(tab, '[data-step="d2-compare"] [data-run]');
  for (let guard = 0; guard < 10 && (await active(tab)); guard++) await runActive(tab, 0);
  await shot(tab, '07-second-device-done');
  const secondFound = await found(tab);
  console.log('\nFOUND (second-device list, same virtual authenticator):\n' + secondFound.map((l) => '  ' + l).join('\n') + '\n');
  check('the fingerprints compare as Same', secondFound.some((l) => /^PRF across devices: Same/.test(l)));
  check('the second-device write steps ran after the handle check', Object.values(await statuses(tab)).every((s) => s === 'done'), await statuses(tab));

  check('the second device says its own copy answered', secondFound.some((l) => /^The passkey answered by this device’s own copy/.test(l)), secondFound[0]);

  // A second browser on the second device still finds the first device's value: writes there put back what was read.
  await tap(tab, '[data-remove]');
  await tap(tab, '[data-remove-yes]');
  await tab.until(`document.querySelector('[data-step="d2-prf"] [data-run]')`, 'the cleared second-device list');
  await runActive(tab, 0);
  check('a second run of the second-device list still finds the first device’s value', (await found(tab)).some((l) => /^The stored value arrived on this device/.test(l)), (await found(tab))[1]);

  // The guard fails closed: a link naming a passkey this page did not make gets no write.
  const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const foreign = { credentialId: Buffer.from(crypto.getRandomValues(new Uint8Array(20))).toString('base64'), isResidentCredential: true, rpId: 'localhost', privateKey: Buffer.from(await crypto.subtle.exportKey('pkcs8', key.privateKey)).toString('base64'), userHandle: Buffer.from('SOMEONE-ELSE').toString('base64'), signCount: 0 };
  await tab.send('WebAuthn.addCredential', { authenticatorId, credential: foreign });
  const foreignId = foreign.credentialId.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await tab.send('Page.navigate', { url: 'about:blank' });
  await tab.send('Page.navigate', { url: `${PAGE}#id=${foreignId}` });
  await tab.until(`document.querySelector('[data-step="d2-prf"] [data-run]')`, 'the foreign link');
  await runActive(tab, 0);
  await tab.until(`!document.querySelector('[aria-current="step"]') || document.querySelector('[aria-current="step"]').dataset.step === 'd2-disc-read' || document.querySelector('[aria-current="step"]').dataset.step === 'd2-compare'`, 'the list to move on');
  const guarded = await statuses(tab);
  check('a passkey without this page’s handle: both write steps cannot run', guarded['d2-both'] === 'skipped' && guarded['d2-chain'] === 'skipped', guarded);
  const refusedInCode = await tab.evaluate<any>(`callGet({ label: 'write', write: true }, false, 'guard')`);
  check('and the page refuses the write call itself', refusedInCode.error === 'PageRefused', refusedInCode.message);
  const after = (await tab.send('WebAuthn.getCredential', { authenticatorId, credentialId: foreign.credentialId })).credential;
  check('the foreign passkey holds no value', !after.largeBlob, after.largeBlob ?? 'none');
  await shot(tab, '08-foreign-link-guard');

  // A chained call that the browser refuses without asking: the page records it and asks for a tap.
  await tab.send('Page.navigate', { url: 'about:blank' });
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const real = navigator.credentials.get.bind(navigator.credentials); let taps = 0; window.__tapOnly = false; document.addEventListener('mousedown', () => { taps = 1; }, true); navigator.credentials.get = (o) => (window.__tapOnly && taps-- < 1 ? Promise.reject(new DOMException('No tap (simulated by the test run).', 'NotAllowedError')) : real(o)); })();` });
  await tab.send('Page.navigate', { url: PAGE });
  await tab.until(`document.querySelector('[data-step="chain"] [data-again]')`, 'the first-device page again');
  await tab.evaluate('window.__tapOnly = true');
  await tap(tab, '[data-step="chain"] [data-again]');
  await tab.until(`document.querySelector('[data-step="chain"] [data-continue]')`, 'the Continue button');
  await shot(tab, '09-needs-a-new-tap');
  await tap(tab, '[data-step="chain"] [data-continue]');
  await tab.until(`document.querySelector('[data-step="chain"] [data-answer]')`, 'the question after Continue');
  await tap(tab, '[data-step="chain"] [data-answer="2"]');
  const tapFound = await found(tab);
  check('a refused chained call is recorded as needing a new tap', tapFound.some((l) => /Two prompts from one tap: no, the write did not start without a new tap \(NotAllowedError: No tap \(simulated by the test run\).\), the write was stored, asked to confirm twice/.test(l)), tapFound.find((l) => l.startsWith('Two prompts')));
  check('and the summary counts it', tapFound.some((l) => /Calls started without a tap of their own: \d+ of \d+ \(position/.test(l)), tapFound.find((l) => l.startsWith('Calls started')));
  await tab.evaluate('window.__tapOnly = false');

  // A page that closed during step 1, after the passkey existed, resumes and never makes a second one.
  await tab.evaluate(`(() => { const s = JSON.parse(localStorage.getItem('prompts-test:1')); delete s.results.first; s.pending = null; localStorage.setItem('prompts-test:1', JSON.stringify(s)); })()`);
  await tab.send('Page.reload');
  await tab.until(`document.querySelector('[data-step="first"] [data-continue]')`, 'Continue on step 1');
  check('an interrupted step 1 offers Continue, not a second create', !(await tab.evaluate<boolean>(`!!document.querySelector('[data-step="first"] [data-run]')`)));
  const again = await tab.evaluate<any>(`callCreate({ label: 'create' }, false)`);
  check('and the page refuses a second create itself', again.error === 'PageRefused', again.message);
  await tap(tab, '[data-step="first"] [data-continue]');
  await tab.until(`document.querySelector('[data-step="first"] [data-answer]')`, 'step 1 to finish');
  await tap(tab, '[data-step="first"] [data-answer="2"]');
  check('still one passkey from this page', ((await tab.send('WebAuthn.getCredentials', { authenticatorId })).credentials as any[]).length === 2);

  // Removal signals only the passkey the page made.
  await tap(tab, '[data-remove]');
  await tab.until(`!document.querySelector('[data-confirm]').hidden`, 'the confirm');
  await shot(tab, '10-remove-confirm');
  await tap(tab, '[data-remove-yes]');
  await tab.until(`document.querySelector('[data-remove]').textContent.startsWith('Clear')`, 'the removal');
  const left = (await tab.send('WebAuthn.getCredentials', { authenticatorId })).credentials as any[];
  check('after removal the page’s passkey is gone and the other one is untouched', left.length === 1 && left[0].credentialId === foreign.credentialId, left.map((c) => atob(c.userHandle).slice(0, 12)));
  await shot(tab, '11-removed');
  check('no console error, exception or CSP violation', tab.problems.length === 0, tab.problems);
} catch (error) {
  failed++;
  console.log(`FAIL the run stopped: ${error instanceof Error ? error.message : error}`);
  if (tab) await shot(tab, 'stopped').catch(() => {});
} finally {
  tab?.close();
  server.kill();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed (virtual authenticator, not a real passkey).');
process.exit(failed ? 1 : 0);
