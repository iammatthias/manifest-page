// The passkey storage probe at Studio's /probe, in headless Chromium with a CDP virtual
// authenticator: once with large blob and PRF support, once without. This proves only that the page
// runs every step and reports it under the content policy. It says nothing about Safari, iCloud
// Keychain, real size limits or sync.
//
//   BASE_PORT=8809 CDP_PORT_OFFSET=809 CHROME_PATH=... bun tests/e2e/probe.ts
import { launch, type Tab } from './cdp';
import { check, q, STUDIO } from './studio';

const PROBE = `${STUDIO}/probe`;
const SHOTS = process.env['SHOTS'];

const results = (step: string) =>
  `[...document.querySelectorAll('[data-results="${step}"] li')].map((li) => li.textContent)`;

async function run(tab: Tab, name: string, step: string): Promise<string[]> {
  const before = await tab.evaluate<number>(`${results(step)}.length`);
  await tab.evaluate(`document.querySelector('[data-run="${name}"]').click()`);
  await tab.until(`${results(step)}.length > ${before} && document.querySelector('[data-probe]').getAttribute('aria-busy') === 'false'`, `${name} result`, 30_000);
  return (await tab.evaluate<string[]>(results(step))).slice(before);
}

async function open(largeBlob: boolean): Promise<Tab> {
  const tab = await launch(largeBlob ? 9410 : 9420);
  await tab.send('WebAuthn.enable');
  await tab.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      hasLargeBlob: largeBlob,
      hasPrf: largeBlob,
    },
  });
  // Counts passkey prompts, and can turn the Nth get into the NotAllowedError a lost gesture gives.
  await tab.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      if (!navigator.credentials) return;
      const g = navigator.credentials.get.bind(navigator.credentials);
      window.__gets = 0; window.__failGetAt = 0;
      navigator.credentials.get = (o) => (++window.__gets === window.__failGetAt ? Promise.reject(new DOMException('not allowed', 'NotAllowedError')) : g(o));
    })();`,
  });
  await tab.send('Page.navigate', { url: PROBE });
  await tab.until(`${q('[data-probe]')}?.dataset.ready === 'true'`, 'the probe page');
  return tab;
}

const has = (lines: string[], text: string) => lines.some((line) => line.includes(text));

// ---------- with large blob support ----------
{
  const tab = await open(true);
  try {
    const capabilities = await run(tab, 'capabilities', 'capabilities');
    check(has(capabilities, 'extension:largeBlob') && has(capabilities, 'user-verifying platform authenticator: true'), `capabilities are listed: ${capabilities.join(' | ')}`);

    const created = await run(tab, 'create', 'create');
    check(has(created, 'largeBlob.supported true') && has(created, 'prf.enabled true'), `the passkey is made with large blob and PRF: ${created.join(' | ')}`);
    check(has(created, 'algorithm -7'), 'the public key is kept for step 5');

    const written = await run(tab, 'write', 'write');
    check(has(written, '64 bytes, counter 1') && has(written, 'written true'), `a 64-byte write is reported as written: ${written.join(' | ')}`);
    const writeSize = async (size: number) => {
      const before = await tab.evaluate<number>(`${results('write')}.length`);
      await tab.evaluate(`document.querySelector('[data-run="write"][data-size="${size}"]').click()`);
      await tab.until(`${results('write')}.length > ${before} && document.querySelector('[data-probe]').getAttribute('aria-busy') === 'false'`, `${size} write`);
      return (await tab.evaluate<string[]>(results('write')))[before]!;
    };
    const half = await writeSize(512);
    check(half.includes('512 bytes, counter 2') && half.includes('written true'), `a 512-byte write is reported as written: ${half}`);
    // Chromium's virtual device holds less than 1,024 bytes in all, so this write is refused.
    const refused = await writeSize(1024);
    check(refused.includes('1024 bytes, counter 3') && refused.includes('written false') && refused.includes('signature 7'), `a refused write says written false and that a signature came back: ${refused}`);

    const stored = await run(tab, 'read-stored', 'read');
    check(has(stored, 'blob 512 bytes, verifies, 512 bytes, counter 2'), `reading with the stored id returns the last written blob, untouched by the refused write: ${stored.join(' | ')}`);
    const any = await run(tab, 'read-any', 'read');
    check(has(any, 'any passkey:') && has(any, 'verifies, 512 bytes, counter 2') && !has(any, 'not the stored passkey'), `a discoverable read returns the same blob and user handle: ${any.join(' | ')}`);

    const signed = await run(tab, 'sign-write', 'sign-write');
    check(has(signed, 'written true') && has(signed, 'challenge matches') && has(signed, 'signature valid'), `one prompt signs and writes, and the signature verifies: ${signed.join(' | ')}`);

    await tab.evaluate(`document.querySelector('[data-part="counter"]').value = '7'`);
    await run(tab, 'conflict-write', 'conflict');
    const conflict = await run(tab, 'conflict-read', 'conflict');
    check(has(conflict, 'verifies, 256 bytes, counter 7'), `the conflict read shows the counter written: ${conflict.join(' | ')}`);

    const prf = await run(tab, 'prf', 'prf');
    check(prf.some((line) => /first 8 bytes [0-9a-f]{16} of 32/.test(line)), `PRF gives an output: ${prf.join(' | ')}`);
    const again = await run(tab, 'prf', 'prf');
    check(again[0]!.split('first 8 bytes ')[1] === prf[0]!.split('first 8 bytes ')[1], 'PRF gives the same output for the same input');

    // The virtual device's own storage limit is unknown here; the search only has to bracket it.
    await tab.evaluate(`document.querySelector('[data-run="search"]').click()`);
    await tab.until(`${results('write')}.some((line) => line.includes('find the largest done'))`, 'the search', 120_000);
    const summary = (await tab.evaluate<string[]>(results('write'))).find((line) => line.includes('find the largest done'))!;
    check(/largest written \d+, smallest refused (\d+|none)/.test(summary) && summary.includes('read back verifies'), `the search brackets the limit and reads back: ${summary}`);

    // A thrown write pauses the search; Try again repeats that size, Count as refused moves the bound.
    const searchHint = () => tab.evaluate<string>(`${q('[data-part="search"]')}.textContent`);
    const visible = (name: string) => tab.evaluate<boolean>(`!${q(`[data-run="${name}"]`)}.hidden`);
    await tab.evaluate('window.__failGetAt = window.__gets + 3');
    await tab.evaluate(`document.querySelector('[data-run="search"]').click()`);
    await tab.until(`${q('[data-part="search"]')}.textContent.startsWith('Paused after prompt 3')`, 'the first pause', 30_000);
    check((await searchHint()).includes('writing 256 bytes threw NotAllowedError') && (await visible('search-continue')) && (await visible('search-refused')), `a thrown write pauses the search: ${await searchHint()}`);
    await tab.evaluate('window.__failGetAt = window.__gets + 2');
    await tab.evaluate(`document.querySelector('[data-run="search-continue"]').click()`);
    await tab.until(`${q('[data-part="search"]')}.textContent.startsWith('Paused after prompt 5')`, 'the second pause', 30_000);
    const retried = (await tab.evaluate<string[]>(results('write'))).filter((line) => /^256 bytes/.test(line)).at(-1)!;
    check(retried.includes('written true') && (await searchHint()).includes('writing 512 bytes threw'), `Try again repeats the same size and goes on: ${retried}`);
    await tab.evaluate(`document.querySelector('[data-run="search-refused"]').click()`);
    await tab.until(`${results('write')}.filter((line) => line.includes('find the largest done')).length === 2`, 'the resumed search', 60_000);
    const resumed = (await tab.evaluate<string[]>(results('write'))).filter((line) => line.includes('find the largest done')).at(-1)!;
    check(resumed.includes('largest written 448, smallest refused 512') && resumed.includes('read back verifies, 448 bytes'), `Count as refused sets the bound and the search finishes: ${resumed}`);

    if (SHOTS) {
      for (const width of [390, 1280]) {
        await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
        await Bun.sleep(200);
        const overflow = await tab.evaluate<number>('document.documentElement.scrollWidth - window.innerWidth');
        check(overflow <= 0, `no sideways overflow at ${width}px`);
        await tab.screenshot(`${SHOTS}/probe-${width}.png`);
      }
    }

    const report = await tab.evaluate<string>(`document.querySelector('[data-part="report"]').value`);
    check(
      report.startsWith('manifest.page passkey probe') && report.includes(`origin: ${STUDIO}`) && report.includes('user agent: ') && report.includes('rp id: studio.manifest.localhost') && report.includes('sign-write:') && report.includes('signature valid'),
      'the report holds the origin, RP ID, user agent and every result',
    );

    const forgot = await run(tab, 'forget', 'cleanup');
    check(has(forgot, 'forgot ') && (await tab.evaluate<string>(`${q('[data-part="stored"]')}.textContent`)) === 'Stored: none', 'clean up forgets the stored id');

    if (tab.problems.length > 0) throw new Error(`FAIL console errors, exceptions or CSP violations:\n${tab.problems.join('\n')}`);
    check(true, 'no console errors, uncaught exceptions or CSP violations with large blob support');
  } finally {
    tab.close();
  }
}

// ---------- without large blob support ----------
{
  const tab = await open(false);
  try {
    const created = await run(tab, 'create', 'create');
    check(created.some((line) => /largeBlob\.supported (false|absent)/.test(line)), `a passkey without large blob says so: ${created.join(' | ')}`);
    const written = await run(tab, 'write', 'write');
    check(written.length === 1 && /written (false|absent)|threw /.test(written[0]!), `a write without large blob is reported, not crashed: ${written[0]}`);
    const read = await run(tab, 'read-stored', 'read');
    check(read.length === 1 && /largeBlob absent|blob (absent|undefined)|threw /.test(read[0]!), `a read without large blob is reported: ${read[0]}`);
    const prf = await run(tab, 'prf', 'prf');
    check(prf.length === 1, `PRF without support is reported: ${prf[0]}`);
    if (tab.problems.length > 0) throw new Error(`FAIL console errors, exceptions or CSP violations:\n${tab.problems.join('\n')}`);
    check(true, 'no console errors, uncaught exceptions or CSP violations without large blob support');
  } finally {
    tab.close();
  }
}
