// DESIGN 33, journey accounts-idle (R4): with the clock moved 31 minutes in tab 1, logged into A, the
// next input sends it to the gate, and tab 2, logged into B, stays. Back on A is one prompt, to look.
// The skew is a test script installed before the page's own (`Date.now` plus `window.__skew`), not a
// product hook. VIRTUAL AUTHENTICATOR EVIDENCE with the synthetic PRF and large blob (accounts-support.ts).
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-idle.ts
import { closeAll, counted } from './key-support';
import { GATE, check, createAccount, publishNew, row, home, isRead, lock, loggedInto, person, q, secondTab, signInOn, words, type Person } from './accounts-support';
import * as S from './studio';

const SKEW = `(() => { const real = Date.now.bind(Date); Date.now = () => real() + (globalThis.__skew || 0); })();`;

const opened: Person[] = [];
try {
  const p = await person('P', 9547);
  opened.push(p);
  await p.tab.send('Page.addScriptToEvaluateOnNewDocument', { source: SKEW });
  await S.openGate(p.tab, '/');
  const a = await createAccount(p, 'A', 'Ana Field', 'Field Notes');
  await S.writeDraft(p.tab, { title: 'A1', body: 'First of A.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  await lock(p.tab);
  const b = await createAccount(p, 'B', 'Bo Reyes', 'Harbour Log');
  await S.writeDraft(p.tab, { title: 'B1', body: 'First of B.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  const projectB = await loggedInto(p.tab);
  // Tab 1 goes back to A (its Lock locks B everywhere, so tab 2 logs into B after it); tab 2 stays on B.
  await lock(p.tab);
  await signInOn(p.tab, p.devices.values(), a.device);
  await home(p.tab);
  const projectA = await loggedInto(p.tab);
  check(projectA !== null && projectA !== projectB, 'tab 1 is logged into A');
  const two = await secondTab(p);
  await S.openGate(two.tab, '/');
  await signInOn(two.tab, two.devices.values(), two.devices.get('B')!);
  check((await loggedInto(two.tab)) === projectB, 'tab 2 is logged into B');
  // Two tabs on two accounts publish in turn: each write is one prompt (33.2).
  const inTwo = await publishNew(two, 'B tab 2');
  const inOne = await publishNew(p, 'A tab 1');
  await row('Two tabs on two accounts, each write', [...inTwo, ...inOne], '1');
  check(inTwo.length === 1 && inOne.length === 1 && inTwo[0]!.write && inOne[0]!.write, `two tabs on two accounts each publish with one prompt (${words(inTwo)}; ${words(inOne)})`);

  // 31 minutes with no input in A, in tab 1's clock: its next input finds A idle.
  await p.tab.evaluate(`globalThis.__skew = 31 * 60_000`);
  await p.tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
  await p.tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
  await p.tab.until(`${q(GATE)}`, 'tab 1 to leave for the gate', 20_000);
  check((await loggedInto(p.tab)) === null && (await p.tab.evaluate<string>(`${q(GATE)}.dataset.gate`)) === 'locked', 'after 30 minutes with no input in A, the next input sends tab 1 to the gate');
  await Bun.sleep(1500);
  check((await loggedInto(two.tab)) === projectB && (await two.tab.evaluate<boolean>(`!${q(GATE)}`)), "tab 2, on B, stays: inactivity is counted per account");
  await counted(p);
  await signInOn(p.tab, p.devices.values(), a.device);
  await home(p.tab);
  const back = await counted(p);
  await row('Back after 30 minutes away, to look', back, '1');
  check(isRead(back), `back on A after 30 minutes away, to look, is one prompt (${words(back)})`);
  const after = await publishNew(p, 'A after the break');
  await row('Back after 30 minutes away, to publish', [...back, ...after], '2, in two taps');
  check(after.length === 1 && after[0]!.write, `and its publish is one prompt more, two taps in all (${words(after)})`);
  two.tab.close();
  void b;
  check(p.tab.problems.length === 0, `no console errors, exceptions or CSP violations${p.tab.problems.length ? `: ${p.tab.problems.join(' | ')}` : ''}`);
} finally {
  closeAll(opened);
}
