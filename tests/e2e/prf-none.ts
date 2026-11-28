// A passkey whose device gives no PRF (DESIGN 32.19 part 5, "A provider with no PRF"), through Studio's screens.
//
//   A's virtual device answers the PRF extension with `enabled: false` (studio.ts `PrfMode` 'none') and nothing else. A makes the
//   passkey, names "Zine", and publishes one entry. The passkey signs and its link works, but no tag can be made, so Studio writes
//   nothing to the passkey: the account menu says "This browser cannot save to your passkey. Keep a backup." A second browser with
//   the same passkey (the provider's sync of credential and value) signs in and lists nothing.
//
// Evidence class: Chromium's virtual authenticator without PRF and the SYNTHETIC large blob of large-blob.ts, the script acting as the
// provider's sync. No synthetic PRF here: this journey is about the absence of one. Not a real provider with no PRF, not Safari.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/prf-none.ts
import { assertTapped } from './prompts';
import { openLink } from './reader';
import { browser, blobOf, closeAll, counted, describe, homeText, signInAt, syncPasskeys, syncValue, type Browser } from './key-support';
import * as S from './studio';

const { check, q, textOf } = S;
const opened: Browser[] = [];
try {
  const A = await browser('A', 9860, { prf: 'none', synthetic: false });
  opened.push(A);
  check((await S.openGate(A.tab, '/')) === 'gate' && (await S.gateShown(A.tab)) === 'new', 'A: a fresh browser shows the first-visit gate');
  await counted(A);
  check((await S.enter(A.tab, { publication: 'Zine' })) === 'writing', 'A: the passkey is created and the first publication named');
  await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1, written without a PRF.' });
  const link = await S.publish(A.tab);
  await S.closePublish(A.tab);
  const made = await counted(A);
  check(made.length === 2 && made[0]!.kind === 'create' && made[1]!.kind === 'get' && !made[1]!.write && !made[1]!.read && !made[1]!.prf, `A: the first entry is 2 prompts, the creation and a signature that writes nothing (${describe(made)})`);
  assertTapped(made);
  check((await blobOf(A)) === null, 'nothing was written to the passkey: the synthetic store holds no value for it');
  const read = await openLink(A.tab, link);
  check(read.state === 'verified', `the entry's link works in the reader: "${read.status}"`);

  await S.openGate(A.tab, '/');
  await A.tab.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`, 'home', 20_000);
  await S.pointerClick(A.tab, q('[data-part="account"]'));
  await A.tab.until(`${q(S.ACCOUNT)}?.matches(':popover-open')`, 'the account menu');
  const menu = await textOf(A.tab, S.ACCOUNT);
  check(menu.includes('This browser cannot save to your passkey. Keep a backup.'), `the account menu says so: "${menu.slice(0, 80)}"`);
  check(!(await A.tab.evaluate<boolean>(`!!${q('[data-part="replace"]')} || !!${q('[data-part="save"]')} || !!${q('[data-part="passkey-choice"]')}`)), 'and offers no "Save" and no "Replace"');
  check((await counted(A)).length === 0, 'home makes no prompt');

  // A second browser with the same passkey: the sync carries the credential and the value, which is nothing.
  const B = await browser('B', 9861, { prf: 'none', synthetic: false });
  opened.push(B);
  await syncPasskeys(A, B);
  await S.openGate(B.tab, '/');
  await syncValue(A, B);
  await counted(B);
  const signed = await signInAt(B);
  const listed = await B.tab.evaluate<number>(`document.querySelectorAll('[data-part="publication"], [data-part="edition"]').length`);
  check(listed === 0 && !(await B.tab.evaluate<boolean>(`document.body.innerText.includes('Z1')`)), `B signs in with A's passkey and lists nothing (lands on "${signed.page}", ${signed.confirms} confirm step${signed.confirms === 1 ? '' : 's'}, ${listed} publications and entries)`);
  const list = await counted(B);
  console.log(`     B's sign-in prompts: ${describe(list)}`);
  if (signed.page === 'home') check(!(await homeText(B.tab)).includes('Z1'), 'B home lists no entry');
  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
  console.log('prf-none: passed (virtual authenticator without PRF, synthetic large blob; not a real provider)');
} finally {
  closeAll(opened);
}
