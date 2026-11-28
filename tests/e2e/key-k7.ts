// T-K7 (DESIGN 32.20, "T-K7 is corrected"): a second browser whose PRF for the SAME passkey differs from the first device's.
//
//   A makes "Zine" and publishes Z1 and Z2: the passkey's value is sealed by A's key. Three more browsers hold A's passkey and its
//   value, and each gets a DIFFERENT key from that passkey (the synthetic PRF with a variant, a second PRF secret for the same
//   credential id; no second authenticator is needed to give another key):
//   B  differs from the start and holds nothing. It reads another key's check and has no pin, so the verdict is `other-key`. It
//      lists nothing from the value. After it names a publication of its own (it now holds one) home says "Studio cannot check this
//      passkey's saved copy on this device. Nothing in this browser is lost." with "Back up" and "Add a new passkey". After that
//      publication is deleted (it holds nothing again) the line is "...Open Studio on a device you have used before." with NO offer.
//   C  reads A's value honestly (a confirmed pin), then its PRF changes (`setPrfVariant`). "Check passkey" says `key-changed`:
//      "This device no longer gets the key it used for your passkey's saved copy. Nothing in this browser is lost." with "Back up"
//      and "Add a new passkey". C keeps listing what it holds.
//   Neither B nor C is offered "Replace" or "Replace anyway", and neither makes a write prompt. The passkey's value is byte for
//   byte what A wrote after both, and A unlocks, lists Z1 and Z2 and shows no mark.
//
// Evidence class: Chromium's virtual authenticator, the SYNTHETIC large blob and the SYNTHETIC PRF with a variant, the script acting
// as the provider's sync. A real provider that gives two devices different keys is NOT measured (DESIGN 32.20 D1): this journey proves
// what Studio does if one does.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/key-k7.ts
import { browser, blobOf, closeAll, counted, describe, listing, passkeyHolds, signInAt, syncPasskeys, syncValue, homeText, type Browser } from './key-support';
import { setPrfVariant } from './synthetic-prf';
import * as S from './studio';

const { check, q, pointerClick } = S;
const opened: Browser[] = [];
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const KEY_CHANGED = 'This device no longer gets the key it used for your passkey’s saved copy. Nothing in this browser is lost.';
const OTHER_KEY_HELD = 'Studio cannot check this passkey’s saved copy on this device. Nothing in this browser is lost.';
const OTHER_KEY_NOTHING = 'Studio cannot check this passkey’s saved copy on this device. Open Studio on a device you have used before.';

/** The wrong-key line home draws and the offers under it, in order. */
// The line and, where this browser holds publications, the line under it that nothing here is lost (WrongKey.svelte shows them apart).
const wrongKey = (b: Browser) =>
  b.tab.evaluate<{ line: string; offers: string[]; replace: boolean }>(
    `({ line: [document.querySelector('[data-part="wrong-key-line"]'), document.querySelector('[data-part="wrong-key-safe"]')].filter(Boolean).map((e) => e.textContent.trim()).join(' '), offers: [...document.querySelectorAll('[data-part="wrong-key-offers"] button')].map((e) => e.textContent.trim()), replace: !!document.querySelector('[data-part="replace"], [data-part="replace-anyway"], [data-part="replace-unrelated"]') })`,
  );
/** Waits until home shows a wrong-key line. */
const untilLine = (b: Browser) => b.tab.until(`${S.q('[data-part="wrong-key-line"]')}`, `${b.name}: the wrong-key line`, 20_000);
const writes = (b: Browser) => b.all.filter((p) => p.write);

try {
  const A = await browser('A', 9867);
  opened.push(A);
  await S.openGate(A.tab, '/');
  await S.enter(A.tab, { publication: 'Zine' });
  await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1, from the first device.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  await S.newDraft(A.tab);
  await S.writeDraft(A.tab, { title: 'Z2', body: 'Z2, from the first device.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  await counted(A);
  const written = await blobOf(A);
  const heldByA = await passkeyHolds(A);
  check(written !== null && Buffer.from(written.base64, 'base64')[0] === 8, 'A: the passkey holds a format 8 value of two entries');

  // ---- B: another key from the start, holding nothing
  const B = await browser('B', 9868, { variant: 'second-device' });
  opened.push(B);
  await syncPasskeys(A, B);
  await S.openGate(B.tab, '/');
  await syncValue(A, B);
  await counted(B);
  const signed = await signInAt(B);
  check(signed.page === 'naming', `B: the value does not open under B's key, so B lists nothing and is asked to name a publication (${signed.page}, ${signed.confirms} confirm steps)`);
  await S.nameFirst(B.tab, 'Mine');
  await S.goHome(B.tab);
  await untilLine(B);
  let shown = await wrongKey(B);
  check(!(await homeText(B.tab)).includes('Z1') && JSON.stringify(await listing(B.tab)) === JSON.stringify({ Mine: [] }), `B lists nothing of A's value: ${JSON.stringify(await listing(B.tab))}`);
  check(shown.line === OTHER_KEY_HELD && shown.offers.join('|') === 'Back up|Add a new passkey' && !shown.replace, `B holds a publication: the line says nothing is lost and offers "Back up" and "Add a new passkey", no "Replace" (${JSON.stringify(shown)})`);
  // The one publication it holds is deleted (no entries, so no signature): B holds nothing again, and the line has no offer.
  await pointerClick(B.tab, `[...document.querySelectorAll('[data-part="publication"]')].find((p) => p.querySelector('.mp-pub-name').textContent.trim() === 'Mine').querySelector('[data-part="settings"]')`);
  await B.tab.until(`${q(`${SETTINGS} [data-part="delete-publication"]`)}`, 'the settings');
  await pointerClick(B.tab, q(`${SETTINGS} [data-part="delete-publication"]`));
  const confirm = q(`${SETTINGS} [data-part="delete-publication-confirm"]`);
  await B.tab.until(`${confirm} && !${confirm}.disabled`, 'the delete confirm', 20_000);
  await pointerClick(B.tab, confirm);
  await B.tab.until(`!document.querySelector('[data-part="publication"]') && ${S.q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`, 'the publication gone', 20_000);
  await B.tab.until(`${S.q('[data-part="wrong-key-line"]')}?.textContent.trim() === ${JSON.stringify(OTHER_KEY_NOTHING)}`, 'the line for a browser that holds nothing', 20_000).catch(async (error: Error) => {
    throw new Error(`${error.message}: it says ${JSON.stringify(await wrongKey(B))}`);
  });
  shown = await wrongKey(B);
  check(shown.line === OTHER_KEY_NOTHING && shown.offers.length === 0 && !shown.replace, `B holds nothing: the line says to open Studio on a device used before, with no offer and no "Replace" (${JSON.stringify(shown)})`);
  await counted(B);
  check(writes(B).length === 0, 'B made no write prompt');

  // ---- C: a confirmed pin, then a key that changes
  const C = await browser('C', 9869);
  opened.push(C);
  await syncPasskeys(A, C);
  await S.openGate(C.tab, '/');
  await syncValue(A, C);
  await counted(C);
  check((await signInAt(C)).page === 'home' && JSON.stringify(await listing(C.tab)) === JSON.stringify({ Zine: ['Z1', 'Z2'] }), 'C: with the first device\'s key it reads the value and lists Z1 and Z2');
  await setPrfVariant(C.tab, 'changed');
  await S.checkPasskey(C.tab);
  await untilLine(C);
  shown = await wrongKey(C);
  check(shown.line === KEY_CHANGED && shown.offers.join('|') === 'Back up|Add a new passkey' && !shown.replace, `C: "Check passkey" says its key changed, with "Back up" and "Add a new passkey", no "Replace" (${JSON.stringify(shown)})`);
  check(JSON.stringify(await listing(C.tab)) === JSON.stringify({ Zine: ['Z1', 'Z2'] }), 'C: what it holds is still listed');
  await counted(C);
  check(writes(C).length === 0, 'C made no write prompt');

  // ---- The first device's value is untouched, and A still opens it
  const heldByB = await blobOf(B);
  const heldByC = await blobOf(C);
  check(heldByB?.base64 === written!.base64 && heldByC?.base64 === written!.base64, "the passkey's value in B and in C is byte for byte what A wrote");
  check((await passkeyHolds(A)) === heldByA, "and A's own store is unchanged");
  await S.lockStudio(A.tab);
  await counted(A);
  await S.enter(A.tab);
  if ((await S.studioPage(A.tab)) === 'writing') await S.goHome(A.tab);
  await A.tab.until(`${S.q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`, 'A home', 20_000);
  check(JSON.stringify(await listing(A.tab)) === JSON.stringify({ Zine: ['Z1', 'Z2'] }) && !(await homeText(A.tab)).includes('Not signed here') && !(await wrongKey(A)).line, 'A unlocks, lists Z1 and Z2 with no mark and no wrong-key line');
  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
  console.log(`key-k7: passed (virtual authenticator, synthetic PRF variants; not a real provider). B's prompts: ${describe(B.all)}`);
} finally {
  closeAll(opened);
}
