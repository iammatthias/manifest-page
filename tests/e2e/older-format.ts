// A format 6 value left on the passkey by an older build (DESIGN 32.20 C2, "the rollout"), through Studio's screens.
//
//   A makes "Zine" and publishes Z1. The journey then writes format 6 bytes to A's passkey through the page's own large blob call, as
//   an older Studio would have (first byte 6; a build before the PRF key wrote nothing else there).
//   S (a second browser that signed in with the honest value, so it holds Z1 and has verified a read): the same bytes are written to its
//   copy of the passkey. "Check passkey" reads them and home says "An older Studio saved to this passkey. Reload Studio on your other
//   devices." and offers "Replace". "Replace" opens its confirmation and writes nothing; Cancel leaves the bytes; Replace in the
//   confirmation and then "Save" put S's own value on the passkey, a format 8 value the next read opens.
//   B (same passkey and the same format 6 bytes, a fresh browser that holds nothing): signs in and is offered no "Replace". After B
//   names a publication, deletes it (it holds nothing again) and reads the passkey, home says "An older Studio saved to this passkey.
//   Open Studio on a device that has your publications." and still offers no "Replace".
//   A (the browser that CREATED the passkey, last; its pin is provisional and never verified a value): the same read, line and
//   confirmation; then "Save" becomes available after Replace and writes a format 8 value. An earlier build left "Save" disabled here:
//   its capacity record took the shorter older bytes for A's own last write cut short, so it offered too few bytes to write.
//
// Evidence class: Chromium's virtual authenticator, the SYNTHETIC large blob (the older build's write goes through the page's own
// navigator.credentials.get with largeBlob.write, which the synthetic large blob keeps in localStorage) and the SYNTHETIC PRF, the
// script acting as the provider's sync. Not a real older Studio, a real provider or Safari.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/older-format.ts
import { openedValue, valueKeyOf } from './provider';
import { browser, blobOf, closeAll, counted, describe, listing, passkeyHolds, signInAt, syncPasskeys, syncValue, homeText, type Browser } from './key-support';
import * as S from './studio';

const { check, q, pointerClick } = S;
const opened: Browser[] = [];
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const OLDER = 'An older Studio saved to this passkey. Reload Studio on your other devices.';
const NOTHING_HELD = 'An older Studio saved to this passkey. Open Studio on a device that has your publications.';

/** Writes `bytes` to the passkey `credentialId` through the page, as an older build did: a get() with a large blob write. */
const writeThroughPage = (b: Browser, credentialId: string, bytes: number[]) =>
  b.tab.evaluate<boolean>(`(async () => {
    const id = Uint8Array.from(atob(${JSON.stringify(credentialId)}.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const got = await navigator.credentials.get({ publicKey: { rpId: location.hostname, challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: 'public-key', id }], userVerification: 'required', extensions: { largeBlob: { write: new Uint8Array(${JSON.stringify(bytes)}) } } } });
    return got.getClientExtensionResults().largeBlob?.written === true;
  })()`);
const older = (n: number) => [6, ...Array.from({ length: n }, (_, i) => (i * 37 + 11) & 0xff)];
const choice = (b: Browser) =>
  b.tab.evaluate<{ line: string; replace: boolean; replaceAnyway: boolean }>(`({ line: document.querySelector('[data-part="passkey-choice"]')?.textContent.trim() ?? document.querySelector('[data-part="wrong-key-line"]')?.textContent.trim() ?? '', replace: !!document.querySelector('[data-part="replace"]'), replaceAnyway: !!document.querySelector('[data-part="replace-anyway"]') })`);

try {
  const A = await browser('A', 9880);
  opened.push(A);
  await S.openGate(A.tab, '/');
  await S.enter(A.tab, { publication: 'Zine' });
  await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1, written before the older bytes.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  const id = (await blobOf(A))!.credentialId;
  await counted(A);
  check(Buffer.from((await blobOf(A))!.base64, 'base64')[0] === 8, 'A: the passkey holds the honest value, format 8');

  // ---- S, a second browser that holds a publication (it signed in with the honest value) ----
  const honest = await passkeyHolds(A);
  const S2 = await browser('S', 9882);
  opened.push(S2);
  await syncPasskeys(A, S2);
  await S.openGate(S2.tab, '/');
  await syncValue(A, S2);
  await counted(S2);
  check((await signInAt(S2)).page === 'home' && JSON.stringify(await listing(S2.tab)) === JSON.stringify({ Zine: ['Z1'] }), 'S: signs in with the honest value and lists Z1');
  check((await writeThroughPage(S2, id, older(300))) === true, 'S: the older build\'s bytes are written to its copy of the passkey (format 6)');
  await counted(S2);
  const s6 = await passkeyHolds(S2);
  await S.checkPasskey(S2.tab);
  await S2.tab.until(`${q('[data-part="passkey-choice"]')}`, 'the line about what the passkey holds', 15_000);
  let seen = await choice(S2);
  check(seen.line === OLDER && seen.replace && !seen.replaceAnyway, `S: home says the passkey holds an older Studio's copy and offers "Replace" (${JSON.stringify(seen)})`);
  check((await passkeyHolds(S2)) === s6, 'S: the read wrote nothing');
  await counted(S2);
  await pointerClick(S2.tab, q('[data-part="replace"]'));
  await S2.tab.until(`${q('dialog[aria-labelledby="mp-replace-title"]')}?.open`, 'the Replace confirm');
  check((await passkeyHolds(S2)) === s6 && (await counted(S2)).length === 0, 'S: "Replace" opens its confirmation and writes nothing, with no prompt');
  await pointerClick(S2.tab, S.byText('dialog[aria-labelledby="mp-replace-title"]', 'Cancel'));
  await S2.tab.until(`!${q('dialog[aria-labelledby="mp-replace-title"]')}.open`, 'the confirm to close');
  check((await passkeyHolds(S2)) === s6, 'S: Cancel leaves the older bytes as they were');
  await pointerClick(S2.tab, q('[data-part="replace"]'));
  await S2.tab.until(`${q('dialog[aria-labelledby="mp-replace-title"]')}?.open`, 'the Replace confirm again');
  await pointerClick(S2.tab, q('[data-part="replace-confirm"]'));
  await S2.tab.until(`${q('[data-part="save"]')} && !${q('[data-part="save"]')}.disabled`, '"Save" after Replace', 20_000);
  const sinceReplace = await counted(S2);
  check((await passkeyHolds(S2)) === s6, `S: confirming Replace writes nothing yet: the ordinary "Save" does (prompts since: ${describe(sinceReplace)})`);
  await pointerClick(S2.tab, q('[data-part="save"]'));
  await S2.tab.until(`${q('[data-part="home-note"]')}?.textContent.trim() === 'Saved'`, 'the write that replaces it', 20_000);
  const written = await counted(S2);
  const now = await blobOf(S2);
  check(now !== null && Buffer.from(now.base64, 'base64')[0] === 8 && written.some((p) => p.write), `S: "Save" wrote a format 8 value (${describe(written)}, ${now ? Buffer.from(now.base64, 'base64').length : 0} bytes)`);
  const opens = await openedValue(Uint8Array.from(Buffer.from(now!.base64, 'base64')), await valueKeyOf(S2.tab, id), id).then((v) => v.publications.length === 1, () => false);
  check(opens, "S: the passkey's value opens under the passkey's key and holds S's publication");
  await counted(S2);
  await S.checkPasskey(S2.tab);
  check(!(await choice(S2)).line && JSON.stringify(await listing(S2.tab)) === JSON.stringify({ Zine: ['Z1'] }), 'S: the next read finds no line and lists Z1');
  void honest;

  // ---- B, which holds nothing
  const B = await browser('B', 9881);
  opened.push(B);
  await syncPasskeys(A, B);
  await S.openGate(B.tab, '/');
  await syncValue(A, B);
  await writeThroughPage(B, id, older(300));
  await counted(B);
  const signed = await signInAt(B);
  check(signed.page === 'naming', `B: the older bytes cannot be read, so the sign-in recovers the identity and asks for a name (${signed.page})`);
  check(!(await B.tab.evaluate<boolean>(`document.body.innerText.includes('Replace')`)), 'B: no "Replace" is offered to a browser that holds nothing');
  await S.nameFirst(B.tab, 'Mine');
  await S.goHome(B.tab);
  await pointerClick(B.tab, `[...document.querySelectorAll('[data-part="publication"]')][0].querySelector('[data-part="settings"]')`);
  await B.tab.until(`${q(`${SETTINGS} [data-part="delete-publication"]`)}`, 'the settings');
  await pointerClick(B.tab, q(`${SETTINGS} [data-part="delete-publication"]`));
  const confirm = q(`${SETTINGS} [data-part="delete-publication-confirm"]`);
  await B.tab.until(`${confirm} && !${confirm}.disabled`, 'the delete confirm', 20_000);
  await pointerClick(B.tab, confirm);
  await B.tab.until(`!document.querySelector('[data-part="publication"]') && ${S.q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`, 'the publication gone', 20_000);
  await S.checkPasskey(B.tab);
  await B.tab.until(`${q('[data-part="wrong-key-line"]')} || ${q('[data-part="passkey-choice"]')}`, 'the line', 15_000);
  seen = await choice(B);
  check(seen.line === NOTHING_HELD && !seen.replace && !seen.replaceAnyway, `B holds nothing again: the line says to open Studio on a device that has the publications, and offers no "Replace" (${JSON.stringify(seen)})`);
  check((await homeText(B.tab)).includes(NOTHING_HELD), 'B: home says so');
  check((await counted(B)).every((p) => !p.write), 'B made no write prompt');
  // ---- A, the browser that created the passkey: the same bytes and the same steps
  check((await writeThroughPage(A, id, older(300))) === true, 'A: the older bytes are written to its copy of the passkey');
  await counted(A);
  const a6 = await passkeyHolds(A);
  await S.checkPasskey(A.tab);
  await A.tab.until(`${q('[data-part="passkey-choice"]')}`, 'the line about what the passkey holds', 15_000);
  seen = await choice(A);
  check(seen.line === OLDER && seen.replace && !seen.replaceAnyway, `A: home says the passkey holds an older Studio's copy and offers "Replace" (${JSON.stringify(seen)})`);
  await pointerClick(A.tab, q('[data-part="replace"]'));
  await A.tab.until(`${q('dialog[aria-labelledby="mp-replace-title"]')}?.open`, 'the Replace confirm');
  await pointerClick(A.tab, q('[data-part="replace-confirm"]'));
  await A.tab.until(`${q('[data-part="save"]')} && !${q('[data-part="save"]')}.disabled`, 'A: "Save" after Replace (DESIGN 32.20 C2: the write after Replace sets a provisional pin)', 20_000);
  check((await passkeyHolds(A)) === a6, 'A: confirming Replace writes nothing yet');
  await pointerClick(A.tab, q('[data-part="save"]'));
  await A.tab.until(`${q('[data-part="home-note"]')}?.textContent.trim() === 'Saved'`, 'the write that replaces it', 20_000);
  check(Buffer.from((await blobOf(A))!.base64, 'base64')[0] === 8, 'A: "Save" wrote a format 8 value');
  for (const b of opened) check(b.tab.problems.length === 0, `${b.name}: no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
  console.log('older-format: passed (virtual authenticator, synthetic large blob and PRF; not a real older Studio or provider)');
} finally {
  closeAll(opened);
}
