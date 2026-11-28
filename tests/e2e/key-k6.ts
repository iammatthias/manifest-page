// T-K6 (DESIGN 32.19 part 5, 32.20): the first visit on the authenticator's own PRF is two prompts, and the entry is on the passkey.
//
//   Part 1, the device's OWN PRF (no synthetic PRF): A makes the passkey, names "Zine" and publishes Z1. The creation returned a
//   result and no read comes first, so the first visit through the first entry is exactly 2 prompts (the creation, which asks PRF,
//   and the write, which does not). The creation's key is the key every later read gives, here on the virtual authenticator: after
//   a reload, publishing Z2 reads the passkey (two taps: Publish's "Check passkey" is a read that asks PRF, then "Sign and publish"
//   writes, MP-PUB-007), the read finds A's own value,
//   and the screen shows no wrong-key line and no "Replace".
//   Part 2, a SECOND BROWSER: a credential copied with CDP carries no PRF secret, so both browsers use the synthetic PRF. The first
//   visit is again 2 prompts, and a second browser that signs in with the passkey and its value lists the entry after 1 prompt.
//
// Evidence class: Chromium's virtual authenticator (part 1 with its own PRF), the SYNTHETIC large blob and (part 2) the SYNTHETIC
// PRF, the script acting as the provider's sync. Not a real device, Safari or provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/key-k6.ts
import { assertTapped } from './prompts';
import { browser, blobOf, closeAll, counted, describe, listing, signInAt, syncPasskeys, syncValue, homeText, type Browser } from './key-support';
import * as S from './studio';

const { check, q } = S;
const opened: Browser[] = [];
const isWrite = (l: readonly { kind: string; write: boolean; read: boolean; prf: boolean; allowed: number }[]) => l.length === 1 && l[0]!.kind === 'get' && l[0]!.write && !l[0]!.read && !l[0]!.prf && l[0]!.allowed === 1;
try {
  // ---- Part 1: the device's own PRF
  const A = await browser('A', 9864, { synthetic: false });
  opened.push(A);
  check((await S.openGate(A.tab, '/')) === 'gate', 'A: the first-visit gate');
  await counted(A);
  await S.enter(A.tab, { publication: 'Zine' });
  await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1, the first entry.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  let list = await counted(A);
  check(list.length === 2 && list[0]!.kind === 'create' && list[0]!.prf && isWrite(list.slice(1)), `part 1: the first visit through the first entry is 2 prompts on the device's own PRF (${describe(list)})`);
  assertTapped(list);
  const held = await blobOf(A);
  check(held !== null && Buffer.from(held.base64, 'base64')[0] === 8, 'part 1: the entry is on the passkey, a format 8 value');
  // The creation's key is the read key: a read after a reload verifies the value A wrote, with no wrong-key line.
  await S.openStudio(A.tab, '/');
  if ((await S.studioPage(A.tab)) === 'writing') await S.goHome(A.tab);
  await S.newDraft(A.tab);
  await S.writeDraft(A.tab, { title: 'Z2', body: 'Z2, after a reload.' });
  await counted(A);
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  list = await counted(A);
  check(list.length === 2 && list[0]!.kind === 'get' && list[0]!.read && list[0]!.prf && !list[0]!.write && isWrite(list.slice(1)), `part 1: after a reload a publish reads, then writes: 2 prompts, the read asks PRF (${describe(list)})`);
  check(list.every((p) => p.sinceTap !== null), `part 1: after a reload Publish is two taps, "Check passkey" and then "Sign and publish" (taps before each prompt: ${list.map((p) => p.sinceTap).join(', ')})`);
  check(!(await A.tab.evaluate<boolean>(`!!${q('[data-part="wrong-key"]')} || !!${q('[data-part="passkey-choice"]')} || !!${q('[data-part="replace"]')}`)), "part 1: the read found A's own value under the creation's key: no wrong-key line and no \"Replace\"");
  check(JSON.stringify(await listing(A.tab)) === JSON.stringify({ Zine: ['Z1', 'Z2'] }), 'part 1: home lists both entries');

  // ---- Part 2: a second browser, on the synthetic PRF
  const C = await browser('C', 9865);
  const D = await browser('D', 9866);
  opened.push(C, D);
  await S.openGate(C.tab, '/');
  await counted(C);
  await S.enter(C.tab, { publication: 'Notes' });
  await S.writeDraft(C.tab, { title: 'N1', body: 'N1, the first entry.' });
  await S.publish(C.tab);
  await S.closePublish(C.tab);
  list = await counted(C);
  check(list.length === 2 && list[0]!.kind === 'create' && list[0]!.prf && isWrite(list.slice(1)), `part 2: the first visit is 2 prompts (${describe(list)})`);
  await syncPasskeys(C, D);
  await S.openGate(D.tab, '/');
  await syncValue(C, D);
  await counted(D);
  const signed = await signInAt(D);
  list = await counted(D);
  check(signed.page === 'home' && signed.confirms === 0 && list.length === 1 && list[0]!.kind === 'get' && list[0]!.read && !list[0]!.write && list[0]!.prf && list[0]!.allowed === 0, `part 2: a second browser lists the entry after 1 prompt (${describe(list)}, ${signed.page})`);
  check(JSON.stringify(await listing(D.tab)) === JSON.stringify({ Notes: ['N1'] }), `part 2: D lists N1: ${JSON.stringify(await listing(D.tab))}`);
  check(!(await homeText(D.tab)).includes('Not signed here'), 'part 2: nothing on D is marked "Not signed here" (the head arrives vouched, DESIGN 32.4)');
  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
  console.log('key-k6: passed (virtual authenticator; part 1 on its own PRF, part 2 on the synthetic PRF; not a real device)');
} finally {
  closeAll(opened);
}
