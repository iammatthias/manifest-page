// DESIGN 33, journey accounts-remove-one (M3, 33.7): "Remove from this browser" in A's account menu
// removes A alone, with no prompt. B's drafts, per-credential keys and session record are unchanged,
// byte for byte; A's keys are gone; a tab left on A shows the gate; the gate, which still holds B,
// says "Removed." and offers "Sign in" first. VIRTUAL AUTHENTICATOR EVIDENCE with the synthetic PRF
// and large blob (accounts-support.ts).
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-remove-one.ts
import { closeAll, counted } from './key-support';
import { GATE, check, createAccount, row, credentialsOn, home, keysNaming, lock, loggedInto, person, q, secondTab, sessionRecords, signInOn, textOf, urlId, words, type Person } from './accounts-support';
import * as S from './studio';

const REMOVE = 'dialog[aria-labelledby="mp-remove-title"]';

const opened: Person[] = [];
try {
  const p = await person('P', 9549);
  opened.push(p);
  await S.openGate(p.tab, '/');
  const b = await createAccount(p, 'B', 'Bo Reyes', 'Harbour Log');
  await S.writeDraft(p.tab, { title: 'B1', body: 'First of B.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  await S.newDraft(p.tab);
  await S.writeDraft(p.tab, { title: 'B unfinished', body: 'Kept.' });
  await home(p.tab);
  const projectB = (await loggedInto(p.tab))!;
  await lock(p.tab);
  const a = await createAccount(p, 'A', 'Ana Field', 'Field Notes');
  await S.writeDraft(p.tab, { title: 'A1', body: 'First of A.' });
  await S.publish(p.tab);
  await S.closePublish(p.tab);
  const projectA = (await loggedInto(p.tab))!;

  // Tab 2 on B (its session record), tab 3 on A (left there through the removal).
  const two = await secondTab(p);
  await S.openGate(two.tab, '/');
  await signInOn(two.tab, two.devices.values(), two.devices.get('B')!);
  await home(two.tab);
  const three = await secondTab(p);
  await S.openGate(three.tab, '/');
  await signInOn(three.tab, three.devices.values(), three.devices.get('A')!);

  const idsB = (await credentialsOn(p.tab, b.device)).map((c) => urlId(c.credentialId));
  const idsA = (await credentialsOn(p.tab, a.device)).map((c) => urlId(c.credentialId));
  const keysB = await keysNaming(p.tab, [projectB, ...idsB]);
  const recordB = (await sessionRecords(p.tab))[projectB];
  const draftsB = await S.homeDrafts(two.tab);
  check(Object.keys(keysB).length > 0 && recordB !== undefined && Object.keys(await keysNaming(p.tab, [projectA, ...idsA])).length > 0, `before: B has ${Object.keys(keysB).length} keys and a session record, A has keys of its own`);

  await home(p.tab);
  await counted(p);
  await S.pointerClick(p.tab, q(`${S.ACCOUNT} [data-part="remove-from-browser"]`));
  await p.tab.until(`${q(REMOVE)}?.open && ${q(`${REMOVE} [data-part="remove-line"]`)}?.hasAttribute('data-one')`, 'the removal dialog for one account');
  check((await textOf(p.tab, '#mp-remove-title')) === 'Remove this publisher?' && (await textOf(p.tab, `${REMOVE} [data-part="remove-line"]`)) === 'Its drafts and publications in this browser are deleted.', `the dialog says it removes this publisher: "${await textOf(p.tab, '#mp-remove-title')}" / "${await textOf(p.tab, `${REMOVE} [data-part="remove-line"]`)}"`);
  await S.pointerClick(p.tab, q(`${REMOVE} [data-part="remove"]`));
  await p.tab.until(`${q(GATE)}`, 'the gate after removing A', 20_000);
  const removing = await counted(p);
  await row('Remove the open account, one of several', removing, '0');
  check(removing.length === 0, `removing A makes no prompt (${words(removing)})`);
  check((await p.tab.evaluate<string>(`${q(GATE)}.dataset.gate`)) === 'locked' && (await textOf(p.tab, '[data-part="gate-status"]')) === 'Removed.' && (await p.tab.evaluate<boolean>(`${q(`${GATE} .mp-gate-actions .mp-button`)}?.dataset.part === 'use-existing'`)), 'the gate still holds B, says "Removed." and offers "Sign in" first');

  check(Object.keys(await keysNaming(p.tab, [projectA, ...idsA])).length === 0, "A's project keys and its passkey's keys are gone");
  check(JSON.stringify(await keysNaming(p.tab, [projectB, ...idsB])) === JSON.stringify(keysB), "B's keys are unchanged, byte for byte");
  check(JSON.stringify((await sessionRecords(p.tab))[projectB]) === JSON.stringify(recordB) && (await sessionRecords(p.tab))[projectA] === undefined, "B's session record is unchanged and A's is gone");
  await three.tab.until(`${q(GATE)}`, 'the tab left on A to show the gate', 20_000);
  check((await loggedInto(three.tab)) === null, 'a tab left on A shows the gate');
  await Bun.sleep(1000);
  check((await loggedInto(two.tab)) === projectB && JSON.stringify(await S.homeDrafts(two.tab)) === JSON.stringify(draftsB), `the tab on B stays, with B's drafts: ${JSON.stringify(await S.homeDrafts(two.tab))}`);
  // A's passkey opens nothing here now: nothing names it, and its value is A's, which goes in again as an account beside B (33.3, step 4).
  for (const t of [two, three]) t.tab.close();
  check(p.tab.problems.length === 0, `no console errors, exceptions or CSP violations${p.tab.problems.length ? `: ${p.tab.problems.join(' | ')}` : ''}`);
} finally {
  closeAll(opened);
}
