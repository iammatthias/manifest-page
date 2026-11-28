// DESIGN 33, journey accounts-naming (33.6, R1, R4; build review 33b F1): the account's check points
// start with the login, so they reach the screen that names the first publication, where every new
// account lands. A tab left there goes to the gate at its next input after 30 minutes with no input,
// and after a Lock of its account in another tab, and its bridge answers as locked. The skew is a test
// script installed before the page's own (`Date.now` plus `window.__skew`), not a product hook.
// VIRTUAL AUTHENTICATOR EVIDENCE with the synthetic PRF and large blob (accounts-support.ts).
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-naming.ts
import type { Tab } from './cdp';
import { closeAll } from './key-support';
import { GATE, answeredBy, bridgeCall, check, deviceOf, home, loggedInto, person, q, secondTab, signInOn, type Person } from './accounts-support';
import * as S from './studio';

const SKEW = `(() => { const real = Date.now.bind(Date); Date.now = () => real() + (globalThis.__skew || 0); })();`;
const NAMING = '[data-part="name-publication"]';
const LOCKED = 'INTERACTION_REQUIRED';

/** A trusted key press, the input 33.6 checks at. */
async function press(tab: Tab) {
  await tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
  await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
}

/** A new account on the gate, left on the screen that names its first publication. */
async function namingScreen(p: Person, publisher: string) {
  await S.openGate(p.tab, '/');
  await answeredBy(p.tab, p.devices.values(), await deviceOf(p, 'A'));
  await S.createPasskey(p.tab, publisher);
  await p.tab.until(q(NAMING), 'the naming screen', 30_000);
  const projectId = await loggedInto(p.tab);
  check(projectId !== null, `${p.name}: a new account lands on the naming screen, logged in`);
  return projectId!;
}

const opened: Person[] = [];
try {
  // Idle: 31 minutes with no input on the naming screen, then a key press.
  const p = await person('P', 9580);
  opened.push(p);
  await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: SKEW });
  await namingScreen(p, 'Ana Field');
  await p.tab.evaluate(`globalThis.__skew = 31 * 60_000`);
  await press(p.tab);
  await p.tab.until(`${q(GATE)}?.dataset.gate === 'locked'`, 'the naming screen to leave for the gate', 20_000);
  check((await loggedInto(p.tab)) === null, 'after 30 minutes with no input, the next input sends the naming screen to the gate');
  check(p.tab.problems.length === 0, `P: no console errors, exceptions or CSP violations${p.tab.problems.length ? `: ${p.tab.problems.join(' | ')}` : ''}`);

  // A Lock in another tab: tab 1 stays on the naming screen while tab 2 signs in to the same account and Locks it.
  const r = await person('R', 9581);
  opened.push(r);
  const projectA = await namingScreen(r, 'Bo Reyes');
  const two = await secondTab(r);
  await S.openGate(two.tab, '/');
  await signInOn(two.tab, two.devices.values(), two.devices.get('A')!);
  check((await loggedInto(two.tab)) === projectA, 'tab 2 is logged into the same account');
  // Before the Lock the bridge in tab 1 answers for the account.
  check((await bridgeCall(r.tab, 'project.list', { cursor: null, limit: 10 })).ok, "before the Lock, tab 1's bridge answers");
  if (await two.tab.evaluate<boolean>(`!!${q(NAMING)}`)) await S.nameFirst(two.tab, 'Harbour Log');
  await home(two.tab);
  await S.lockStudio(two.tab);
  // The storage event reaches tab 1 on the naming screen; a key press is the next input either way.
  await press(r.tab);
  await r.tab.until(`${q(GATE)}?.dataset.gate === 'locked'`, 'the naming screen in tab 1 to leave for the gate', 20_000);
  check((await loggedInto(r.tab)) === null, 'a Lock in tab 2 sends tab 1, on the naming screen of the same account, to the gate');
  const listed = await bridgeCall(r.tab, 'publication.list', { projectId: projectA, cursor: null, limit: 10 });
  check(!listed.ok && listed.error?.code === LOCKED && !/unlock/i.test(`${listed.error?.message} ${JSON.stringify(listed.error)}`), `then its bridge answers as locked, in the gate's words: ${listed.error?.code} "${listed.error?.message}"`);
  two.tab.close();
  check(r.tab.problems.length === 0, `R: no console errors, exceptions or CSP violations${r.tab.problems.length ? `: ${r.tab.problems.join(' | ')}` : ''}`);
} finally {
  closeAll(opened);
}
