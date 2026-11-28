// A passkey whose creation returns no PRF result (DESIGN 32.19 part 5, "The first visit"), through Studio's screens.
//
//   A's virtual device answers create() with `prf.enabled: true` and no result, and every get() with one (studio.ts `PrfMode`
//   'read-first'; the synthetic PRF's `atCreation: false` stands in for the same at a copied credential's reads, so a second
//   browser derives the same key). A makes the passkey, names "Zine", and publishes one entry. No key exists after the creation,
//   so the first "Sign and publish" runs a read first: the first visit through the first entry is exactly three prompts, the
//   creation (asks PRF), a read (asks PRF, reads the value) and a write (asks no PRF). The entry is then on the passkey: a second
//   browser lists it after one prompt.
//
// Evidence class: Chromium's virtual authenticator, the SYNTHETIC large blob of large-blob.ts and the SYNTHETIC PRF of
// synthetic-prf.ts, the script acting as the provider's sync. Not Safari, where creation may return no result, and not a real provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/prf-read-first.ts
import { assertTapped } from './prompts';
import { openLink } from './reader';
import { browser, blobOf, closeAll, counted, describe, listing, signInAt, syncPasskeys, syncValue, type Browser } from './key-support';
import * as S from './studio';

const { check } = S;
const opened: Browser[] = [];
try {
  const A = await browser('A', 9862, { prf: 'read-first', atCreation: false });
  opened.push(A);
  check((await S.openGate(A.tab, '/')) === 'gate' && (await S.gateShown(A.tab)) === 'new', 'A: a fresh browser shows the first-visit gate');
  await counted(A);
  await S.enter(A.tab, { publication: 'Zine' });
  await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1, the first entry.' });
  const link = await S.publish(A.tab);
  await S.closePublish(A.tab);
  const made = await counted(A);
  check(made.length === 3 && made[0]!.kind === 'create' && made[0]!.prf, `A: the creation asks PRF (${describe(made)})`);
  check(made[1]!.kind === 'get' && made[1]!.read && !made[1]!.write && made[1]!.prf && made[1]!.allowed === 1, `A: the second prompt is a read of the passkey that asks PRF`);
  check(made[2]!.kind === 'get' && made[2]!.write && !made[2]!.read && !made[2]!.prf && made[2]!.allowed === 1, `A: the third prompt is the write, with no PRF`);
  check(made.length === 3, `the first visit through the first entry is exactly 3 prompts (${describe(made)})`);
  assertTapped(made.slice(0, 2));
  const blob = await blobOf(A);
  check(blob !== null && blob.base64.length > 0 && Buffer.from(blob.base64, 'base64')[0] === 8, `the entry is on the passkey: a format 8 value of ${blob ? Buffer.from(blob.base64, 'base64').length : 0} bytes`);
  check((await openLink(A.tab, link)).state === 'verified', 'the entry\'s link works in the reader');

  const B = await browser('B', 9863, { atCreation: false });
  opened.push(B);
  await syncPasskeys(A, B);
  await S.openGate(B.tab, '/');
  await syncValue(A, B);
  await counted(B);
  const signed = await signInAt(B);
  check(signed.page === 'home' && signed.confirms === 0, `B signs in and lands on home with no confirm step (${signed.page}, ${signed.confirms} confirms)`);
  const list = await counted(B);
  check(list.length === 1 && list[0]!.kind === 'get' && list[0]!.read && !list[0]!.write && list[0]!.prf && list[0]!.allowed === 0, `a second browser lists the entry after 1 prompt, a read that asks PRF (${describe(list)})`);
  check(JSON.stringify(await listing(B.tab)) === JSON.stringify({ Zine: ['Z1'] }), `B lists Z1: ${JSON.stringify(await listing(B.tab))}`);
  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
  console.log('prf-read-first: passed (virtual authenticator, synthetic large blob and PRF; not Safari, not a real provider)');
} finally {
  closeAll(opened);
}
