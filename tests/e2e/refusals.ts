// Refused prompts through Studio's screens, at phone size, on a Worker (BASE_PORT): every refusal
// leaves the same button with one line and makes no second prompt without a tap.
//
//   1. "Sign and publish" refused once (user verification off), then tapped again.
//   2. The newest entry deleted: its "Delete" prompt refused once (the entry stays), then tapped again.
//   3. "Delete publication" asks once and makes no prompt; Cancel keeps the publication.
//   4. Passkeys, "Add a passkey": each of its four prompts behind its own button, the new one made on
//      a second virtual device; the last writes the whole value to it. Closing the dialog while a
//      prompt waits gives it up; publishing works after.
//   5. A passkey that holds about 1 KB (Chromium's own virtual large blob, no synthetic blob): Chromium
//      fails the whole get() over the publish's write of more than 2 KB before it asks the device, so
//      the same tap asks again without the write and publishes. Two get() calls, and the device's
//      sign count moves by one: one prompt. The account menu then says "This browser cannot save to
//      your passkey. Keep a backup.", with its dot.
//   6. MP2-193 rule 6: a browser whose get() fails whole over a write of more than 2 KB reads a larger
//      value another browser wrote. Its first publish signs without writing in one tap: the passkey
//      keeps the larger value, and the account menu says "This browser cannot save to your passkey.
//      Keep a backup."
//
// Evidence class: Chromium's virtual authenticator; parts 1 to 4 and 6 with the SYNTHETIC large blob
// of large-blob.ts (part 6 with its stand-in for Chromium's 2 KB check). Refusals are the virtual
// device's (user verification off, a size limit), not a real provider's sheet.
//
//   BASE_PORT=8951 CDP_PORT_OFFSET=951 CHROME_PATH=... bun tests/e2e/refusals.ts
import { syntheticPrf } from './synthetic-prf';
import { launch, type Tab } from './cdp';
import { putSyntheticValues, SYNTHETIC_BLOB, syntheticLargeBlob, syntheticValues } from './large-blob';
import { assertTapped, clearPrompts, countPrompts, prompts } from './prompts';
import * as S from './studio';

const { q, check, pointerClick, byText, textOf } = S;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const PASSKEYS = 'dialog[data-part="passkeys"]';
const GATE = '[data-part="gate"]';

async function phone(port: number, synthetic: boolean | { refuseWholeOver: number }) {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  // This journey puts credentials back (verifyAgain) and copies one to a second browser; a copied credential carries no
  // PRF secret on the virtual authenticator, so every browser here uses the SYNTHETIC PRF (synthetic-prf.ts).
  await syntheticPrf(tab);
  if (synthetic) await syntheticLargeBlob(tab, 131_072, synthetic === true ? {} : synthetic);
  await countPrompts(tab);
  const { authenticatorId } = await S.withPasskey(tab);
  return { tab, authenticatorId };
}

/** With SHOTS set, the screen at 320, 390, 768 and 1280 (then back to `back`), failing on sideways overflow. */
async function shoot(tab: Tab, name: string, back: { width: number; height: number; mobile: boolean }, reopen?: () => Promise<void>) {
  const dir = process.env['SHOTS'];
  if (!dir) return;
  for (const width of [320, 390, 768, 1280]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 768 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 768 });
    await Bun.sleep(300);
    if (reopen) await reopen();
    const wide = await tab.evaluate<number>('document.documentElement.scrollWidth');
    S.check(wide <= width, `${name} at ${width}: nothing wider than the viewport (${wide})`);
    await tab.screenshot(`${dir}/${name}-${width}.png`);
  }
  await tab.send('Emulation.setDeviceMetricsOverride', { ...back, deviceScaleFactor: back.mobile ? 2 : 1 });
  await Bun.sleep(200);
}

const opened: Tab[] = [];
try {
  const { tab, authenticatorId: first } = await phone(9480, true);
  opened.push(tab);
  let one = first;
  /** Chromium's virtual device keeps refusing once verification was refused: the same credentials on a fresh device. */
  const verified = async (on: boolean) => {
    if (on) one = await S.verifyAgain(tab, one);
    else await tab.send('WebAuthn.setUserVerified', { authenticatorId: one, isUserVerified: false });
  };
  const ready = (scope: string, label: string) => tab.until(`${byText(scope, label)} && !${byText(scope, label)}.disabled`, `"${label}"`, 30_000);

  /** Taps `label` with verification off: the same button must come back with one line and one prompt; then taps it again. */
  async function refuseThenTap(scope: string, label: string, then: string) {
    await ready(scope, label);
    await verified(false);
    await clearPrompts(tab);
    await pointerClick(tab, byText(scope, label));
    await tab.until(`${q(`${scope} [role="alert"]`)}?.textContent.toLowerCase().includes('cancelled') && ${byText(scope, label)} && !${byText(scope, label)}.disabled`, `${label}: the line and the same button`, 20_000);
    check((await prompts(tab)).length === 1, `"${label}" refused: one prompt, "${await textOf(tab, `${scope} [role="alert"]`)}", and the same button`);
    await verified(true);
    await clearPrompts(tab);
    await pointerClick(tab, byText(scope, label));
    await tab.until(then, `${label} goes on`, 30_000);
    const list = await prompts(tab);
    check(list.length === 1, `"${label}" tapped again: one prompt, and it goes on`);
    assertTapped(list);
  }

  // 1. "Sign and publish" refused once.
  await S.openGate(tab, '/');
  await S.createPasskey(tab);
  await S.nameFirst(tab, 'Refusals');
  await S.writeDraft(tab, { title: 'Refused', body: 'Text.' });
  await S.pressPublish(tab);
  await refuseThenTap(PUBLISH, 'Sign and publish', `${q(`${PUBLISH} [data-part="copy-status"]`)}`);
  await S.closePublish(tab);

  // 2. The newest entry deleted (DESIGN 29.6, MP2-216); its prompt refused once.
  await S.newDraft(tab);
  await S.writeDraft(tab, { title: 'Newest', body: 'To be deleted.' });
  await S.publish(tab);
  await S.closePublish(tab);
  const row = `[...document.querySelectorAll('[data-part="edition"]')].find((r) => r.textContent.includes('Newest'))`;
  await clearPrompts(tab);
  await S.askDeleteEntry(tab, row);
  const confirmEntry = S.deleteConfirm(row);
  const entryAlert = `${row}.querySelector('dialog [role="alert"]')`;
  check((await prompts(tab)).length === 0, 'opening an entry\'s delete confirm makes no prompt');
  await shoot(tab, 'entry-delete', { width: 390, height: 844, mobile: true });
  await verified(false);
  await clearPrompts(tab);
  await pointerClick(tab, confirmEntry);
  await tab.until(`${entryAlert}?.textContent.toLowerCase().includes('cancelled') && !${confirmEntry}.disabled`, '"Delete": the line and the same button', 20_000);
  check((await prompts(tab)).length === 1 && (await tab.evaluate<boolean>(`!!${row}`)), `"Delete" refused: one prompt, "${await tab.evaluate<string>(`${entryAlert}.textContent.trim()`)}", the same button, and the entry still listed`);
  await verified(true);
  await clearPrompts(tab);
  await pointerClick(tab, confirmEntry);
  await tab.until(`!${row}`, 'the entry gone', 20_000);
  const removed = await prompts(tab);
  check(removed.length === 1 && removed[0]!.kind === 'get' && removed[0]!.write && !removed[0]!.read && removed[0]!.allowed === 1, '"Delete" tapped again: one get() that writes, one allowed credential');
  assertTapped(removed);
  check(!(await tab.evaluate<boolean>(`!!${q('[data-part="save"]')}`)), 'nothing waits for "Save" after the delete');

  // 3. "Delete publication" asks once and makes no prompt before its button is tapped; Cancel keeps the publication.
  await clearPrompts(tab);
  await pointerClick(tab, q('[data-part="settings"]'));
  // The button stays mounted while the dialog is closed, so the wait is for the dialog it sits in to be open.
  await tab.until(`${q('[data-part="delete-publication"]')}?.closest('dialog')?.open === true`, 'settings open');
  await pointerClick(tab, q('[data-part="delete-publication"]'));
  await ready(SETTINGS, 'Delete');
  check(!(await textOf(tab, SETTINGS)).includes('passkey'), `the delete confirm says nothing of a passkey: "${await textOf(tab, SETTINGS)}"`);
  await pointerClick(tab, byText(SETTINGS, 'Cancel'));
  await tab.evaluate(`${q(SETTINGS)}.close()`);
  check((await tab.evaluate<number>(`document.querySelectorAll('[data-part="publication"]').length`)) === 1 && (await prompts(tab)).length === 0, 'Cancel keeps the publication, with no prompt');

  // 4. Adding an identity passkey, made on a second device.
  const two = (await tab.send('WebAuthn.addVirtualAuthenticator', { options: { ...S.authenticatorOptions(), transport: 'usb' } })).authenticatorId as string;
  const answering = async (id: string) => {
    for (const device of [one, two]) await tab.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: device, enabled: device === id });
  };
  await pointerClick(tab, q('[data-part="passkeys"]'));
  await tab.until(`${q(PASSKEYS)}?.open && ${q('[data-part="add-passkey"]')} && !${q('[data-part="add-passkey"]')}.disabled`, 'Passkeys');
  check(!(await textOf(tab, PASSKEYS)).includes('Publications'), 'Passkeys has no Publications group');
  await clearPrompts(tab);
  await pointerClick(tab, q('[data-part="add-passkey"]'));
  const labels: string[] = [];
  for (const device of [two, two, one, two]) {
    await tab.until(`${q('[data-part="passkey-prompt"]')} && !${q('[data-part="passkey-prompt"]')}.disabled`, `prompt ${labels.length + 1} of adding a passkey`, 20_000).catch(async (e: Error) => {
      throw new Error(`${e.message} after ${JSON.stringify(labels)}: ${await textOf(tab, PASSKEYS)} | ${JSON.stringify(await prompts(tab))}`);
    });
    labels.push(await textOf(tab, '[data-part="passkey-prompt"]'));
    if (labels.length === 4) await shoot(tab, 'passkeys-save-to-new', { width: 390, height: 844, mobile: true });
    await answering(device);
    await pointerClick(tab, q('[data-part="passkey-prompt"]'));
    await tab.until(`!${q('[data-part="passkey-prompt"]')} || ${q('[data-part="passkey-prompt"]')}.textContent.trim() !== ${JSON.stringify(labels.at(-1))}`, 'the next step', 20_000);
  }
  const added = await prompts(tab);
  check(added.length === 4, `adding an identity passkey: ${added.length} prompts behind "Add a passkey", "${labels.join('", "')}"`);
  check(added[3]!.kind === 'get' && added[3]!.allowed === 1 && added[3]!.write && !added[3]!.read, 'the last prompt writes the whole value to the new passkey alone');
  await tab.until(`${q(PASSKEYS)}.textContent.includes('Passkey added')`, 'the add to finish', 20_000);
  check(labels[3] === 'Save to new passkey' && (await textOf(tab, PASSKEYS)).includes('Passkey added.') && !(await textOf(tab, PASSKEYS)).includes('not saved'), `the fourth is "Save to new passkey", then "Passkey added." (${await textOf(tab, PASSKEYS)})`);
  assertTapped(added);
  // From here only the first device answers, as a person uses the phone that holds the passkey.
  await answering(one);

  // Closing while a prompt waits gives it up; publishing still works after.
  await tab.until(`${q('[data-part="add-passkey"]')} && !${q('[data-part="add-passkey"]')}.disabled`, '"Add a passkey" again');
  await pointerClick(tab, q('[data-part="add-passkey"]'));
  await tab.until(`${q('[data-part="passkey-prompt"]')}`, 'the waiting prompt', 20_000);
  await pointerClick(tab, q(`${PASSKEYS} .mp-dialog-close`));
  await tab.until(`!${q(PASSKEYS)}.open`, 'the dialog to close', 5000);
  check(true, 'closing Passkeys gives up a waiting prompt');
  await S.newDraft(tab);
  await S.writeDraft(tab, { title: 'After', body: 'Still publishing.' });
  await S.publish(tab);
  check(true, 'a publish after the abandoned add commits');
  await S.closePublish(tab);

  // 5. A passkey that holds about 1 KB refuses a large write.
  const small = await phone(9481, false);
  opened.push(small.tab);
  await S.openStudio(small.tab, '/', { publication: 'Small device' });
  await S.writeDraft(small.tab, { title: 'Large', body: Array.from({ length: 120 }, (_, i) => `Line ${i} with words that do not repeat ${crypto.randomUUID().replaceAll('-', ' ')}.`).join(' ') });
  await S.pressPublish(small.tab);
  await clearPrompts(small.tab);
  const sign = byText(PUBLISH, 'Sign and publish');
  await small.tab.until(`${sign} && !${sign}.disabled`, '"Sign and publish"', 20_000);
  const signCount = async () => ((await small.tab.send('WebAuthn.getCredentials', { authenticatorId: small.authenticatorId })).credentials as { signCount: number }[])[0]!.signCount;
  const countBefore = await signCount();
  await pointerClick(small.tab, sign);
  const settled = `${q(`${PUBLISH} [data-part="copy-status"]`)} || (${q(`${PUBLISH} [data-part="failure"]`)} && ${sign} && !${sign}.disabled)`;
  await small.tab.until(settled, 'published or refused', 30_000);
  check(await small.tab.evaluate<boolean>(`!!${q(`${PUBLISH} [data-part="copy-status"]`)}`), `the first tap publishes (${await textOf(small.tab, `${PUBLISH} [data-part="failure"]`) || 'no line'})`);
  const calls5 = await prompts(small.tab);
  check(calls5.length === 2 && calls5[0]!.write && !calls5[1]!.write && calls5[1]!.allowed === 1, `two get() calls, the second without the write (${calls5.map((p) => `${p.kind}${p.write ? '+write' : ''}/${p.allowed}`).join(', ')})`);
  check((await signCount()) - countBefore === 1, `the device was asked once: its sign count moved by ${(await signCount()) - countBefore}`);
  // The second call follows the browser's refusal of the first, not a new tap: the first showed no prompt.
  assertTapped(calls5.slice(0, 1));
  await S.closePublish(small.tab);
  check(await small.tab.evaluate<boolean>(`!!${q('[data-part="account-dot"]')}`), 'the account button has its dot');
  // Chromium's 2 KB refusal makes this passkey one that cannot carry issues (owner, 2026-11-30): the menu and Passkeys say what stays here.
  check((await textOf(small.tab, '[data-part="passkey-unsupported"]')) === 'Your issues and drafts stay in this browser. Back up to move them.', `the account menu says "${await textOf(small.tab, '[data-part="passkey-unsupported"]')}"`);
  await small.tab.press('Escape');
  await pointerClick(small.tab, q('[data-part="passkeys"]'));
  await small.tab.until(`${q(PASSKEYS)}?.open && !!${q(`${PASSKEYS} [data-part="passkey-list"]`)}`, 'Passkeys', 15_000);
  const carryLine = await textOf(small.tab, `${PASSKEYS} [data-part="carry-line"]`);
  check(carryLine === 'Any device with this passkey publishes as the same publisher. Your issues and drafts stay in this browser. Back up to move them.', `Passkeys says "${carryLine}"`);
  await pointerClick(small.tab, q(`${PASSKEYS} .mp-dialog-close`));

  // 6. Rule 6: a browser that read a larger value than it may write signs without writing. The first browser writes a value over 2 KB.
  await S.newDraft(tab);
  await S.writeDraft(tab, { title: 'Long', body: Array.from({ length: 120 }, (_, i) => `Line ${i} ${crypto.randomUUID().replaceAll('-', ' ')}.`).join(' ') });
  await S.publish(tab);
  await S.closePublish(tab);
  const sharedId = (await tab.send('WebAuthn.getCredentials', { authenticatorId: one })).credentials[0];
  const values = await syntheticValues(tab);
  const valueKey = SYNTHETIC_BLOB + Buffer.from(sharedId.credentialId, 'base64').toString('base64url');
  const larger = values[valueKey]!;
  check(Buffer.from(larger, 'base64').length > 2048, `the passkey holds a value of ${Buffer.from(larger, 'base64').length} bytes, more than 2 KB`);
  const chrome = await phone(9482, { refuseWholeOver: 2048 });
  opened.push(chrome.tab);
  await chrome.tab.send('WebAuthn.addCredential', { authenticatorId: chrome.authenticatorId, credential: sharedId });
  await S.openGate(chrome.tab, '/');
  await putSyntheticValues(chrome.tab, values);
  await pointerClick(chrome.tab, q(`${GATE} [data-part="use-existing"]`));
  await chrome.tab.until(`${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false' || ${q(`${GATE} [role="alert"]`)}`, 'the small browser signed in', 20_000);
  await S.newDraft(chrome.tab);
  await S.writeDraft(chrome.tab, { title: 'From a small browser', body: 'Signed here, not written.' });
  await clearPrompts(chrome.tab);
  await S.pressPublish(chrome.tab);
  await chrome.tab.until(`${sign} && !${sign}.disabled`, '"Sign and publish"', 20_000);
  await pointerClick(chrome.tab, sign);
  await chrome.tab.until(settled, 'published or refused', 30_000);
  check(await chrome.tab.evaluate<boolean>(`!!${q(`${PUBLISH} [data-part="copy-status"]`)}`), `the first tap publishes (${await textOf(chrome.tab, `${PUBLISH} [data-part="failure"]`) || 'no line'})`);
  const small6 = await prompts(chrome.tab);
  check(small6.length === 2 && small6[0]!.write && !small6[1]!.write && small6[1]!.allowed === 1, `two get() calls in one tap, the second signs without writing (${small6.map((p) => `${p.kind}${p.write ? '+write' : ''}/${p.allowed}`).join(', ')})`);
  assertTapped(small6.slice(0, 1));
  check((await syntheticValues(chrome.tab))[valueKey] === larger, 'the passkey keeps the larger value: nothing smaller was written over it');
  await S.closePublish(chrome.tab);
  await pointerClick(chrome.tab, q('[data-part="account"]'));
  await chrome.tab.until(`${q('[data-part="passkey-unsupported"]')}`, 'the account menu line', 10_000);
  const line6 = await textOf(chrome.tab, '[data-part="passkey-unsupported"]');
  check(line6 === 'This browser cannot save to your passkey. Keep a backup.', `the account menu says "${line6}"`);
  // The passkey holds the issues another browser wrote: Passkeys does not say they stay here.
  await chrome.tab.press('Escape');
  await pointerClick(chrome.tab, q('[data-part="passkeys"]'));
  await chrome.tab.until(`${q(PASSKEYS)}?.open && !!${q(`${PASSKEYS} [data-part="passkey-list"]`)}`, 'Passkeys', 15_000);
  check(!(await chrome.tab.evaluate<boolean>(`!!${q(`${PASSKEYS} [data-part="carry-line"]`)}`)), 'Passkeys has no carry line for a passkey that holds a larger value');
  await pointerClick(chrome.tab, q(`${PASSKEYS} .mp-dialog-close`));
  // The menu is placed when it opens, so it is opened again at each width.
  await shoot(chrome.tab, 'account-cannot-save', { width: 390, height: 844, mobile: true }, async () => {
    await chrome.tab.press('Escape');
    await pointerClick(chrome.tab, q('[data-part="account"]'));
    await chrome.tab.until(`${q('#mp-account-menu')}?.matches(':popover-open')`, 'the account menu');
  });

  for (const t of opened) check(t.problems.length === 0, `no console errors, exceptions or CSP violations${t.problems.length ? `: ${t.problems.join(' | ')}` : ''}`);
} finally {
  for (const t of opened) t.close();
}
