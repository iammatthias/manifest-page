// DESIGN 33, journey accounts-other-device: the owner's case, twice. Browser 1 holds A, locked. Browser 2
// makes B and publishes, so B's passkey holds B's value, and then C, which publishes nothing, so C's
// passkey holds nothing. Each passkey reaches browser 1 as a provider's sync would. "Sign in" there picks
// B: one prompt, and B opens beside A. Then C: the read and recovery's proofs (three at most), and C opens
// beside them. A's drafts are unchanged after each. VIRTUAL AUTHENTICATOR EVIDENCE with the synthetic
// PRF and large blob (accounts-support.ts); the sync is a CDP copy of the credential.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/accounts-other-device.ts
import { closeAll, counted } from './key-support';
import { carry, check, createAccount, row, credentialsOn, deviceOf, home, isRead, lock, person, publications, signInOn, words, type Person } from './accounts-support';
import * as S from './studio';

const opened: Person[] = [];
try {
  const one = await person('one', 9542);
  const two = await person('two', 9543);
  opened.push(one, two);
  await S.openGate(one.tab, '/');
  await createAccount(one, 'A', 'Ana Field', 'Field Notes');
  await S.writeDraft(one.tab, { title: 'A1', body: 'First of A.' });
  await S.publish(one.tab);
  await S.closePublish(one.tab);
  await S.newDraft(one.tab);
  await S.writeDraft(one.tab, { title: 'A unfinished', body: 'Only in browser one.' });
  await home(one.tab);
  const draftsOfA = await S.homeDrafts(one.tab);
  await lock(one.tab);

  // Browser 2: B publishes, so its passkey holds B's value.
  await S.openGate(two.tab, '/');
  const b = await createAccount(two, 'B', 'Bo Reyes', 'Harbour Log');
  await S.writeDraft(two.tab, { title: 'B1', body: 'First of B.' });
  await S.publish(two.tab);
  await S.closePublish(two.tab);
  await carry(two.tab, b.device, one.tab, await deviceOf(one, 'B'), { value: true });

  await counted(one);
  const inB = await signInOn(one.tab, one.devices.values(), one.devices.get('B')!);
  await home(one.tab);
  const signedB = await counted(one);
  await row("The owner's case: the Mac's passkey holds B's value", signedB, '1, and A stays');
  check(inB.page !== 'gate' && isRead(signedB) && signedB[0]!.allowed === 0, `browser one: "Sign in" with B's passkey, which holds B's value, is one prompt (${words(signedB)})`);
  check(JSON.stringify(await publications(one.tab)) === JSON.stringify(['Harbour Log']), `B opens beside A, from its value: ${JSON.stringify(await publications(one.tab))}`);

  // Browser 2 again: C publishes nothing, so its passkey holds nothing.
  await lock(two.tab);
  const c = await createAccount(two, 'C', 'Cy Moss', 'Empty Shelf');
  await carry(two.tab, c.device, one.tab, await deviceOf(one, 'C'), { value: false });
  await lock(one.tab);
  await counted(one);
  const inC = await signInOn(one.tab, one.devices.values(), one.devices.get('C')!);
  const signedC = await counted(one);
  await row("The owner's case: the Mac's passkey holds nothing yet", signedC, '3, and A stays', 'recovery asks its second proof only when two signatures leave two candidate keys');
  // Recovery's second proof ("Confirm again") comes only when two signatures leave two candidate keys: 33.10's 3 is the most, as today.
  check(inC.confirms >= 1 && signedC.length === 1 + inC.confirms && signedC.length <= 3 && signedC[0]!.read && signedC[0]!.allowed === 0, `browser one: "Sign in" with C's passkey, which holds nothing, is the read and recovery's proofs, ${signedC.length} prompts (${words(signedC)})`);
  check(inC.page === 'naming', `C is a new account beside A and B: its first publication is named next (${inC.page})`);
  await S.nameFirst(one.tab, 'Second Shelf');

  // A is as it was.
  await lock(one.tab);
  const inA = await signInOn(one.tab, one.devices.values(), one.devices.get('A')!);
  await home(one.tab);
  check(inA.page !== 'gate' && JSON.stringify(await publications(one.tab)) === JSON.stringify(['Field Notes']) && JSON.stringify(await S.homeDrafts(one.tab)) === JSON.stringify(draftsOfA), `A's drafts and publication are unchanged: ${JSON.stringify(await S.homeDrafts(one.tab))}`);
  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
} catch (error) {
  for (const b of opened) console.log(`${b.name} at failure: ${await S.studioPage(b.tab).catch(() => '?')} | ${(await b.tab.evaluate<string>('document.body.innerText').catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)}`);
  for (const [name, id] of opened[0]!.devices) console.log(`one's device ${name}: ${(await credentialsOn(opened[0]!.tab, id).catch(() => [])).length} credentials`);
  throw error;
} finally {
  closeAll(opened);
}
