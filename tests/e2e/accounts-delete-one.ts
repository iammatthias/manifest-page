// DESIGN 33, journey accounts-delete-one (33.7, H1, L3): Delete account of A, one of two accounts, is one
// prompt. The device is asked to delete only the passkeys this browser made for A (the signal stub
// records each call), /usage gets A's account report alone, no request carries B's key, and B is as it
// was. VIRTUAL AUTHENTICATOR EVIDENCE with the synthetic PRF and large blob (accounts-support.ts); the
// signal stub and the usage recorder are test scripts installed before the page's own.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-delete-one.ts
import { closeAll, counted } from './key-support';
import { GATE, check, createAccount, row, secondTab, credentialsOn, home, lock, loggedInto, person, publications, q, signInOn, textOf, urlId, words, type Person } from './accounts-support';
import * as S from './studio';

const DIALOG = 'dialog[aria-labelledby="mp-delete-account-title"]';
const CONFIRM = `${DIALOG} [data-part="delete-account-confirm"]`;
/** Records each signalUnknownCredential call (and lets it through) in sessionStorage. */
const SIGNALS = `(() => {
  const C = globalThis.PublicKeyCredential;
  if (!C || typeof C.signalUnknownCredential !== 'function') return;
  const real = C.signalUnknownCredential.bind(C);
  C.signalUnknownCredential = async (options) => {
    const list = JSON.parse(sessionStorage.getItem('__signals') || '[]');
    list.push(options?.credentialId ?? null);
    sessionStorage.setItem('__signals', JSON.stringify(list));
    return real(options);
  };
})();`;
/** Records the body of every request to /usage in sessionStorage, and answers 204 without the network. */
const USAGE = `(() => {
  const real = globalThis.fetch;
  globalThis.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (new URL(url, location.href).pathname !== '/usage') return real.apply(this, arguments);
    const list = JSON.parse(sessionStorage.getItem('__usage') || '[]');
    list.push(String((init && init.body) || ''));
    sessionStorage.setItem('__usage', JSON.stringify(list));
    return Promise.resolve(new Response(null, { status: 204 }));
  };
})();`;
type Report = { kind: string; key: { x: string; y: string } };
const sent = async (p: Person) => (await p.tab.evaluate<string[]>(`JSON.parse(sessionStorage.getItem('__usage') || '[]')`)).map((body) => (JSON.parse(body) as { reports: Report[] }).reports);

const opened: Person[] = [];
try {
  const p = await person('P', 9551);
  opened.push(p);
  await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: SIGNALS });
  await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: USAGE });
  await S.openGate(p.tab, '/');
  const b = await createAccount(p, 'B', 'Bo Reyes', 'Harbour Log');
  await S.writeDraft(p.tab, { title: 'B1', body: 'First of B.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  // B's public key, as its head's report carries it.
  await p.tab.until(`JSON.parse(sessionStorage.getItem('__usage') || '[]').length > 0`, "B's report", 10_000);
  const keyB = (await sent(p)).flat().find((r) => r.kind === 'head')!.key.x;
  await lock(p.tab);
  const a = await createAccount(p, 'A', 'Ana Field', 'Field Notes');
  await S.writeDraft(p.tab, { title: 'A1', body: 'First of A.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  await home(p.tab);
  const projectA = await loggedInto(p.tab);
  const idsA = (await credentialsOn(p.tab, a.device)).map((c) => urlId(c.credentialId));
  await p.tab.evaluate(`sessionStorage.setItem('__usage', '[]'); sessionStorage.setItem('__signals', '[]')`);

  // A second tab, on B, stays open through A's deletion: removing one account of several asks no tab to close (33.7).
  const two = await secondTab(p);
  await S.openGate(two.tab, '/');
  await signInOn(two.tab, two.devices.values(), two.devices.get('B')!);
  await S.pointerClick(p.tab, q(`${S.ACCOUNT} [data-part="delete-account"]`));
  await p.tab.until(`${q(DIALOG)}?.open && ${q(CONFIRM)} && !${q(CONFIRM)}.disabled`, 'Delete account, prepared', 20_000);
  await counted(p);
  await S.pointerClick(p.tab, q(CONFIRM));
  await p.tab.until(`${q(GATE)}`, 'the gate after Delete account', 20_000);
  const deleting = await counted(p);
  await row('Delete account, one of several', deleting, '1');
  check(deleting.length === 1 && deleting[0]!.kind === 'get' && deleting[0]!.read && !deleting[0]!.prf, `Delete account of A, one of two, is one prompt (${words(deleting)})`);
  const signals = await p.tab.evaluate<string[]>(`JSON.parse(sessionStorage.getItem('__signals') || '[]')`);
  check(JSON.stringify(signals) === JSON.stringify(idsA), `the device is asked about A's passkey made here, and nothing else: ${JSON.stringify(signals)} (A's: ${JSON.stringify(idsA)})`);
  check((await p.tab.evaluate<string>(`${q(GATE)}.dataset.gate`)) === 'locked' && (await textOf(p.tab, '[data-part="gate-status"]')) === 'Publisher deleted here. Your device was asked to delete the passkey.', `the gate, which still holds B, says "${await textOf(p.tab, '[data-part="gate-status"]')}"`);
  await Bun.sleep(1500);
  const requests = await sent(p);
  check(requests.some((reports) => reports.length === 1 && reports[0]!.kind === 'account'), `/usage gets A's account report alone: ${JSON.stringify(requests.map((r) => r.map((x) => x.kind)))}`);
  check(requests.every((reports) => reports.every((r) => r.key.x !== keyB)), "no request carries B's key");
  check(!(await p.tab.evaluate<boolean>(`Object.keys(localStorage).some((k) => k.endsWith(${JSON.stringify(projectA)}))`)), "A's keys are gone");

  check((await loggedInto(two.tab)) !== null && !(await two.tab.evaluate<boolean>(`!!${q(GATE)}`)), 'the tab on B stayed open and logged in');
  two.tab.close();
  // B is as it was.
  await counted(p);
  await signInOn(p.tab, p.devices.values(), b.device);
  await home(p.tab);
  check(JSON.stringify(await publications(p.tab)) === JSON.stringify(['Harbour Log']) && (await S.homeEditions(p.tab)).length === 1, `B opens as it was: ${JSON.stringify(await publications(p.tab))}`);
  check(p.tab.problems.length === 0, `no console errors, exceptions or CSP violations${p.tab.problems.length ? `: ${p.tab.problems.join(' | ')}` : ''}`);
} finally {
  closeAll(opened);
}
