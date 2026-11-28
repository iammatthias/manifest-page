// DESIGN 33, journey accounts-switch: A, then B, then A in one tab. Each switch is "Switch account" in
// the account menu, whose tap opens the passkey picker and locks the account left (owner, 2026-11-25):
// one prompt, and the next publish one. A draft open before a switch is saved and opens again in its own
// account. A second tab on B publishes at one prompt until a Lock of B in the first tab sends it to the
// gate. VIRTUAL AUTHENTICATOR EVIDENCE with the synthetic PRF and large blob (accounts-support.ts).
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-switch.ts
import { assertTapped } from './prompts';
import { closeAll } from './key-support';
import { check, createAccount, row, switchTo, home, isRead, isWrite, lock, loggedInto, person, promptsOf, publications, publishNew, q, secondTab, signInOn, words, GATE, type Person } from './accounts-support';
import * as S from './studio';

const opened: Person[] = [];
try {
  const p = await person('P', 9545);
  opened.push(p);
  await S.openGate(p.tab, '/');
  const a = await createAccount(p, 'A', 'Ana Field', 'Field Notes');
  await S.writeDraft(p.tab, { title: 'A1', body: 'First of A.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  const projectA = await loggedInto(p.tab);
  await lock(p.tab);
  const b = await createAccount(p, 'B', 'Bo Reyes', 'Harbour Log');
  await S.writeDraft(p.tab, { title: 'B1', body: 'First of B.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  const projectB = await loggedInto(p.tab);
  check(projectA !== null && projectB !== null && projectA !== projectB, 'two accounts, two projects');

  // A draft open in B's editor, then the switch: it is saved first, and opens again in B.
  await S.newDraft(p.tab);
  await S.writeDraft(p.tab, { title: 'B open draft', body: 'Not published yet.' });
  const toA = await switchTo(p, a.device);
  assertTapped(toA);
  check(isRead(toA) && toA[0]!.allowed === 0 && (await loggedInto(p.tab)) === projectA && JSON.stringify(await publications(p.tab)) === JSON.stringify(['Field Notes']), `"Switch account" to A is one read with no allow list, and A opens (${words(toA)})`);
  await row('Switch to another account held here', toA, '1');
  const a2 = await publishNew(p, 'A2');
  check(isWrite(a2), `the first publish after the switch is one prompt: the switch's read holds the key (${words(a2)})`);
  const toB = await switchTo(p, b.device);
  check(isRead(toB) && (await loggedInto(p.tab)) === projectB, `switching back to B is one read (${words(toB)})`);
  const b2 = await publishNew(p, 'B2');
  await row('Switch back, then the first write', [...toB, ...b2], '1, then 1');
  check(isWrite(b2), `then B's first publish is one prompt (${words(b2)})`);
  await S.openGate(p.tab, '/write');
  await p.tab.until(`${q('.mp-title-field')}`, 'the writing page');
  const title = await p.tab.evaluate<string>(`${q('.mp-title-field')}.value ?? ${q('.mp-title-field')}.textContent`);
  check(title === 'B2' || title === 'B open draft', `B's own last draft opens in B: "${title}"`);
  const drafts = (await (async () => (await home(p.tab), S.homeDrafts(p.tab)))());
  check(drafts.includes('B open draft'), `the draft open before the switch was saved in B: ${JSON.stringify(drafts)}`);

  // A second tab on B: its own session storage, so it signs in (one read), then publishes with one prompt.
  const two = await secondTab(p);
  await S.openGate(two.tab, '/');
  const inB = await signInOn(two.tab, two.devices.values(), two.devices.get('B')!);
  check(inB.page !== 'gate' && (await loggedInto(two.tab)) === projectB, 'the second tab signs in to B');
  await promptsOf(two.tab);
  const b3 = await publishNew(two, 'B3');
  check(isWrite(b3), `the second tab on B publishes with one prompt (${words(b3)})`);

  // Lock B in the first tab: the second tab, showing B, goes to the gate too (R1, 33.6).
  await lock(p.tab);
  await two.tab.until(`${q(GATE)}`, 'the second tab to leave for the gate', 20_000);
  check((await loggedInto(two.tab)) === null && (await two.tab.evaluate<string | null>(`${q(GATE)}?.dataset.gate ?? null`)) === 'locked', 'a Lock of B in the first tab sends the second tab showing B to the gate');
  two.tab.close();
  for (const tab of [p.tab]) check(tab.problems.length === 0, `no console errors, exceptions or CSP violations${tab.problems.length ? `: ${tab.problems.join(' | ')}` : ''}`);
} finally {
  closeAll(opened);
}
