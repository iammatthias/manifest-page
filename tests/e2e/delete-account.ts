// "Delete account" in Studio's account menu (owner, 2026-11-23: "users need a way to delete their
// passkey from within the app"), through the screens, on a Worker (BASE_PORT):
//
//   1. A browser with a passkey and a published entry opens Delete account: the dialog's words, Cancel
//      has focus, Back up works, Cancel deletes nothing. While another Studio tab is open, the dialog
//      says to close it, its button is off, and nothing is prompted or signalled. A prompt that does
//      not sign deletes nothing, says so, and offers "Remove from this browser". Delete account then
//      makes 1 passkey prompt (a get() for one credential that signs the close and reads the value, with no PRF and no write, within 50 ms of the
//      tap; owner, 2026-11-23: "Yes, it should require auth with a passkey"), removes Studio's data
//      from this browser, then calls PublicKeyCredential.signalUnknownCredential once for the passkey
//      (data first: a removal that fails never leaves the data without its passkey), and shows the
//      gate with "Publisher deleted here. Your device was asked to delete the passkey." and "Create a
//      passkey" first. The shared link still opens on the reader.
//   2. With the signal method missing from the page: the other status line, and no error.
//   3. "Remove from this browser" makes no prompt and no signal call and leaves the passkey on the device.
//   4. With the passkey gone from the device: Delete account's prompt fails, the dialog offers
//      "Remove from this browser", and that clears this browser with no passkey.
//
// Evidence class: Chromium's virtual authenticator in headless Chromium, with the synthetic large blob
// of large-blob.ts. The signal is the real browser method, wrapped to record its calls; what the
// virtual device does with it is Chromium's own behaviour. It proves Studio's code path, not what a
// real provider (iCloud Keychain, Google Password Manager) does with the signal.
//
//   BASE_PORT=8901 CDP_PORT_OFFSET=911 CHROME_PATH=... bun tests/e2e/delete-account.ts
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, type Tab } from './cdp';
import { syntheticLargeBlob } from './large-blob';
import { assertTapped, clearPrompts, prompts, countPrompts } from './prompts';
import { openLink } from './reader';
import { watchTargets } from './targets';
import { STUDIO, byText, check, closePublish, enter, goHome, openGate, publish, pointerClick, q, textOf, verifyAgain, withPasskey, writeDraft, homeEditions } from './studio';

process.env['CDP_PORT_OFFSET'] ??= '911';
const FILES = mkdtempSync(join(tmpdir(), 'delete-account-'));
const DIALOG = 'dialog[aria-labelledby="mp-delete-account-title"]';
const GATE = '[data-part="gate"]';
const ASKED = 'Publisher deleted here. Your device was asked to delete the passkey.';
const MANUAL = "Publisher deleted here. Delete the passkey in your device's passwords settings.";
const BODY =
  'Studio deletes your drafts and publications in this browser and asks your device to delete your passkey. Without the passkey you cannot publish as this publisher again, and links you shared keep opening.';

const NOT_SIGNED = 'Nothing was deleted. Try again, or remove Studio from this browser.';
const CONFIRM = `${DIALOG} [data-part="delete-account-confirm"]`;
/** The button is on once its prompt is prepared. */
const armed = (tab: Tab) => tab.until(`${q(CONFIRM)} && !${q(CONFIRM)}.disabled`, 'the prepared Delete account button', 10_000);

const SIGNALS = '__signals';
/**
 * Wraps the browser's signalUnknownCredential to record each call's arguments in the tab's
 * sessionStorage, with the Studio databases that still existed when it was called, then calls it.
 */
const recordSignals = `(() => {
  const C = globalThis.PublicKeyCredential;
  if (!C || typeof C.signalUnknownCredential !== 'function') return;
  const real = C.signalUnknownCredential.bind(C);
  C.signalUnknownCredential = async (options) => {
    const databases = (await indexedDB.databases().catch(() => [])).map((d) => d.name).filter((name) => name?.startsWith('manifest-studio'));
    try {
      const list = JSON.parse(sessionStorage.getItem(${JSON.stringify(SIGNALS)}) || '[]');
      list.push({ rpId: options?.rpId ?? null, credentialId: options?.credentialId ?? null, databases });
      sessionStorage.setItem(${JSON.stringify(SIGNALS)}, JSON.stringify(list));
    } catch {}
    return real(options);
  };
})();`;
/** The page as it is where the method does not exist. */
const withoutSignal = `(() => { try { delete globalThis.PublicKeyCredential.signalUnknownCredential; } catch {} })();`;

type Device = { tab: Tab; authenticatorId: string };
type Credential = { credentialId: string; userHandle: string };

async function browser(port: number, { signal }: { signal: boolean }): Promise<Device> {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const { authenticatorId } = await withPasskey(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: signal ? recordSignals : withoutSignal });
  return { tab, authenticatorId };
}

const credentialsOf = async (d: Device) => (await d.tab.send('WebAuthn.getCredentials', { authenticatorId: d.authenticatorId })).credentials as Credential[];
const signalsOf = (tab: Tab) => tab.evaluate<Array<{ rpId: string | null; credentialId: string | null; databases: string[] }>>(`JSON.parse(sessionStorage.getItem(${JSON.stringify(SIGNALS)}) || '[]')`);
/** WebAuthn.getCredentials gives standard base64; the signal takes base64url. */
const base64Url = (id: string) => id.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
/** What the session leaves in this browser (DESIGN 32.20): its own database, and a pin per passkey. On the Studio origin. */
const sessionLeft = (tab: Tab) =>
  tab.evaluate<{ database: boolean; pins: number }>(`(async () => ({ database: (await indexedDB.databases()).some((d) => d.name === 'manifest-studio-session'), pins: Object.keys(localStorage).filter((k) => k.startsWith('manifest:pin:')).length }))()`);

async function openDelete(tab: Tab) {
  await pointerClick(tab, q('#mp-account-menu [data-part="delete-account"]'));
  await tab.until(`${q(DIALOG)}?.open`, 'the Delete account dialog');
}

/** What the first-visit gate shows after Studio was left. */
const gateNow = (tab: Tab) =>
  tab.evaluate<{ kind: string | null; status: string; order: string[]; primary: string }>(
    `({ kind: ${q(GATE)}?.dataset.gate ?? null, status: ${q('[data-part="gate-status"]')}?.textContent.trim() ?? '', order: [...document.querySelectorAll('[data-part="gate"] .mp-gate-actions button')].map((b) => b.textContent.trim()), primary: document.querySelector('[data-part="gate"] .mp-button-primary')?.textContent.trim() ?? '' })`,
  );

/** The first publication, one entry, and home. Returns the entry's link. */
async function publishOne(tab: Tab): Promise<string> {
  check((await openGate(tab, '/')) === 'gate' && (await enter(tab, { publication: 'Field Notes' })) === 'writing', 'a passkey is made and the first publication named');
  await writeDraft(tab, { title: 'Hill walk', body: 'The path goes up through the field.' });
  const link = await publish(tab);
  check((await closePublish(tab)) === 'home', 'Done goes home');
  await tab.until(homeReady, 'home');
  return link;
}

const opened: Device[] = [];
const targets: Array<Awaited<ReturnType<typeof watchTargets>>> = [];
try {
  console.log('== 1. Delete account, with the signal method present');
  const a = await browser(9650, { signal: true });
  opened.push(a);
  const link = await publishOne(a.tab);
  const before = await credentialsOf(a);
  check(before.length === 1, 'the device holds one passkey (the identity)');
  await a.tab.until(`${q('#mp-account-menu [data-part="delete-account"]')}`, 'the menu item');
  const order = await a.tab.evaluate<string[]>(`[...document.querySelectorAll('#mp-account-menu [data-part]')].map((e) => e.dataset.part)`);
  const at = order.indexOf('remove-from-browser');
  check(at >= 0 && order[at + 1] === 'delete-account', `"Delete account" is the item right under "Remove from this browser": ${order.join(', ')}`);
  check(await a.tab.evaluate<boolean>(`${q('#mp-account-menu [data-part="delete-account"]')}.dataset.tone === 'danger' && ${q('#mp-account-menu [data-part="delete-account"]')}.textContent.trim() === 'Delete account'`), 'the item reads "Delete account" and is red');

  await openDelete(a.tab);
  const title = await textOf(a.tab, `${DIALOG} .mp-dialog-title`);
  check(title === 'Delete account?', `the title: ${title}`);
  check((await textOf(a.tab, `${DIALOG} [data-part="delete-line"]`)) === BODY, `the body is two sentences: ${await textOf(a.tab, `${DIALOG} [data-part="delete-line"]`)}`);
  const buttons = await a.tab.evaluate<string[]>(`[...document.querySelectorAll(${JSON.stringify(`${DIALOG} button`)})].map((b) => b.textContent.trim())`);
  check(buttons.join() === 'Back up,Cancel,Delete account', `the buttons are Back up, Cancel and Delete account: ${buttons.join()}`);
  check(await a.tab.evaluate<boolean>(`document.activeElement === ${q(`${DIALOG} [data-part="cancel-delete-account"]`)}`), 'Cancel has focus when the dialog opens');
  check(await a.tab.evaluate<boolean>(`${q(`${DIALOG} [data-part="delete-account-confirm"]`)}.classList.contains('mp-button-danger')`), 'the confirm button is the red one');

  // Back up works from the dialog.
  const directory = mkdtempSync(join(FILES, 'download-'));
  await a.tab.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
  await pointerClick(a.tab, q(`${DIALOG} [data-part="back-up-first"]`));
  await a.tab.until(`/^Saved .+\\.manifest-project\\.$/.test(${q(`${DIALOG} [role="status"]`)}?.textContent.trim() ?? '')`, 'the saved line', 20_000);
  const saved = await textOf(a.tab, `${DIALOG} [role="status"]`);
  for (let attempt = 0; attempt < 100 && !readdirSync(directory).includes(saved.slice('Saved '.length, -1)); attempt++) await Bun.sleep(50);
  check(readdirSync(directory).includes(saved.slice('Saved '.length, -1)), `"Back up" in the dialog says "${saved}" and the browser wrote the file`);

  // Cancel deletes nothing and signals nothing.
  await pointerClick(a.tab, byText(DIALOG, 'Cancel'));
  await a.tab.until(`!${q(DIALOG)}.open`, 'the dialog to close');
  check((await credentialsOf(a)).length === 1 && (await signalsOf(a.tab)).length === 0 && (await homeEditions(a.tab)).length === 1, 'Cancel leaves the passkey, the entry and no signal');

  // Another Studio tab is open: the dialog says to close it, and nothing is signalled.
  const watching = await watchTargets(9650);
  targets.push(watching);
  const sibling = await watching.openPage(`${STUDIO}/`);
  for (let i = 0; i < 100 && !(await sibling.evaluate<string | null>(`document.querySelector('[data-part="gate"]')?.dataset.gate ?? null`)); i++) await Bun.sleep(100);
  await clearPrompts(a.tab);
  await openDelete(a.tab);
  await a.tab.until(`${q(`${DIALOG} [role="alert"]`)}`, 'the line about the other tab', 10_000);
  check((await textOf(a.tab, `${DIALOG} [role="alert"]`)) === 'Close Studio in other tabs to continue.', 'with Studio open in another tab, the dialog says to close it');
  check(await a.tab.evaluate<boolean>(`${q(CONFIRM)}.disabled`), 'and its Delete account button is off');
  check((await prompts(a.tab)).length === 0 && (await signalsOf(a.tab)).length === 0 && (await credentialsOf(a)).length === 1, 'and prompts and signals nothing');
  await sibling.close();
  await Bun.sleep(500);
  // Coming back to this tab asks again (headless Chromium sends no focus event of its own).
  await a.tab.evaluate(`window.dispatchEvent(new Event('focus'))`);
  await armed(a.tab);
  check(!(await a.tab.evaluate<boolean>(`!!${q(`${DIALOG} [role="alert"]`)}`)), 'once the other tab is closed the line goes and the button is on');

  // A prompt that does not sign: nothing is deleted, one line says so, and removal without the passkey is offered.
  await a.tab.send('WebAuthn.setUserVerified', { authenticatorId: a.authenticatorId, isUserVerified: false });
  await pointerClick(a.tab, q(CONFIRM));
  await a.tab.until(`${q(`${DIALOG} [role="alert"]`)}`, 'the line after a refused prompt', 10_000);
  check((await textOf(a.tab, `${DIALOG} [role="alert"]`)) === NOT_SIGNED, `a refused prompt says: ${await textOf(a.tab, `${DIALOG} [role="alert"]`)}`);
  check((await textOf(a.tab, `${DIALOG} [data-part="remove-instead"]`)) === 'Remove from this browser', 'and offers "Remove from this browser"');
  check((await prompts(a.tab)).length === 1 && (await signalsOf(a.tab)).length === 0 && (await credentialsOf(a)).length === 1, 'after 1 prompt, with nothing signalled');
  await pointerClick(a.tab, byText(DIALOG, 'Cancel'));
  await a.tab.until(`!${q(DIALOG)}.open`, 'the dialog to close');
  check((await homeEditions(a.tab)).length === 1, 'and the entry is still on home');
  // Chromium's virtual device does not take verification back: a new one holds the same passkey.
  a.authenticatorId = await verifyAgain(a.tab, a.authenticatorId);

  const heldBefore = await sessionLeft(a.tab);
  check(heldBefore.database && heldBefore.pins === 1, `before: the session's database and the passkey's pin are in this browser (${JSON.stringify(heldBefore)})`);
  // Delete account.
  await clearPrompts(a.tab);
  await openDelete(a.tab);
  await armed(a.tab);
  check(await a.tab.evaluate<boolean>(`!!${q(`${CONFIRM} svg`)}`), 'the button carries the passkey icon');
  await pointerClick(a.tab, q(CONFIRM));
  await a.tab.until(`${q(GATE)}?.dataset.gate === 'new'`, 'the first-visit gate', 20_000);
  const gate = await gateNow(a.tab);
  check(gate.status === ASKED, `the gate says: ${gate.status}`);
  check(gate.order.join() === 'Create a passkey,Sign in' && gate.primary === 'Create a passkey', `the gate offers "Create a passkey" first: ${gate.order.join()}`);
  const made = await prompts(a.tab);
  // DESIGN 32.18 and 32.19 part 5: the account close is one call that signs and reads the value, and it carries no PRF (an assertion that
  // leaves the device never asks for one, part 3). Before the value was keyed by the PRF this call read nothing.
  check(made.length === 1 && made[0]!.kind === 'get' && made[0]!.allowed === 1 && !made[0]!.write && made[0]!.read && !made[0]!.prf, `Delete account made 1 passkey prompt, a get() for one credential that signs and reads, with no PRF and no write: ${JSON.stringify(made)}`);
  assertTapped(made);
  check(true, `the prompt came ${made[0]!.sinceTap} ms after the tap`);
  const signals = await signalsOf(a.tab);
  check(signals.length === 1 && signals[0]!.credentialId === base64Url(before[0]!.credentialId) && !!signals[0]!.rpId, `signalUnknownCredential was called once, with the passkey's id and the relying party: ${JSON.stringify(signals)}`);
  check(signals[0]!.databases.length === 0, `Studio's data was removed before the device was asked: databases at the signal ${JSON.stringify(signals[0]!.databases)}`);
  const after = await credentialsOf(a);
  console.log(`     virtual authenticator, before the signal: ${before.length} credential; after: ${after.length} (Chromium's own response to the signal, not a real provider's)`);
  check(after.length === 0, "Chromium's virtual authenticator dropped the passkey on the signal");
  check(
    await a.tab.evaluate<boolean>(`Object.keys(localStorage).every((key) => !key.startsWith('manifest.studio') && key !== 'manifest.persistence-answer') && Object.keys(sessionStorage).every((key) => !key.startsWith('manifest.studio'))`),
    'no Studio key is left in localStorage or sessionStorage',
  );
  const leftA = await sessionLeft(a.tab);
  check(!leftA.database && leftA.pins === 0, `Delete account deleted the session's database and the pin (${JSON.stringify(leftA)})`);
  // The gate's page load reopens an empty database of the same name: what matters is that it holds no record.
  const rows = await a.tab.evaluate<number>(`new Promise((resolve, reject) => {
    const open = indexedDB.open('manifest-studio-identity');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const names = [...db.objectStoreNames];
      if (names.length === 0) return resolve(0);
      const transaction = db.transaction(names, 'readonly');
      let total = 0;
      for (const name of names) transaction.objectStore(name).count().onsuccess = (event) => (total += event.target.result);
      transaction.oncomplete = () => (db.close(), resolve(total));
    };
  })`);
  check(rows === 0, `Studio's database holds no record: ${rows}`);
  await a.tab.send('Page.reload');
  await a.tab.until(q(GATE), 'the gate after a reload');
  check((await gateNow(a.tab)).status === '', 'a reload shows the usual gate, without the line');
  await openLink(a.tab, link);
  check((await a.tab.evaluate<string>(`${q('h1.mr-title')}?.textContent.trim() ?? ''`)) === 'Hill walk', 'the link shared before still opens on the reader');
  check((await openGate(a.tab, '/')) === 'gate' && (await enter(a.tab, { publication: 'Second Notes' })) === 'writing', '"Create a passkey" makes a new account');
  if (a.tab.problems.length > 0) throw new Error(`FAIL console errors, exceptions or CSP violations:\n${a.tab.problems.join('\n')}`);
  check(true, 'no console errors, uncaught exceptions or CSP violations');

  console.log('== 2. Delete account, with no signal method in the page');
  const b = await browser(9651, { signal: false });
  opened.push(b);
  check((await openGate(b.tab, '/')) === 'gate' && (await enter(b.tab, { publication: 'Field Notes' })) === 'writing', 'a passkey is made');
  check(await b.tab.evaluate<boolean>(`typeof PublicKeyCredential.signalUnknownCredential === 'undefined'`), 'the page has no signalUnknownCredential');
  await goHome(b.tab);
  const heldB = await credentialsOf(b);
  await clearPrompts(b.tab);
  await openDelete(b.tab);
  await armed(b.tab);
  await pointerClick(b.tab, q(CONFIRM));
  await b.tab.until(`${q(GATE)}?.dataset.gate === 'new'`, 'the first-visit gate', 20_000);
  const gateB = await gateNow(b.tab);
  check(gateB.status === MANUAL && gateB.primary === 'Create a passkey', `without the method the gate says: ${gateB.status}`);
  check((await prompts(b.tab)).length === 1 && (await credentialsOf(b)).length === heldB.length, '1 prompt, and the passkey stays on the device');
  check(b.tab.problems.length === 0, `no error: ${b.tab.problems.join('; ')}`);

  console.log('== 3. Remove from this browser makes no signal');
  const c = await browser(9652, { signal: true });
  opened.push(c);
  check((await openGate(c.tab, '/')) === 'gate' && (await enter(c.tab, { publication: 'Field Notes' })) === 'writing', 'a passkey is made');
  await goHome(c.tab);
  const heldC = await sessionLeft(c.tab);
  check(heldC.database && heldC.pins === 1, `before: the session's database and the passkey's pin are in this browser (${JSON.stringify(heldC)})`);
  await clearPrompts(c.tab);
  await pointerClick(c.tab, q('#mp-account-menu [data-part="remove-from-browser"]'));
  await c.tab.until(`${q('dialog[aria-labelledby="mp-remove-title"]')}?.open`, 'the removal dialog');
  await pointerClick(c.tab, q('[data-part="remove"]'));
  await c.tab.until(`${q(GATE)}?.dataset.gate === 'new'`, 'the first-visit gate', 20_000);
  const gateC = await gateNow(c.tab);
  check(gateC.status === 'Removed.' && gateC.order.join() === 'Sign in,Create a passkey', `removal still says "Removed." and offers Sign in first: ${JSON.stringify(gateC)}`);
  check((await prompts(c.tab)).length === 0 && (await signalsOf(c.tab)).length === 0 && (await credentialsOf(c)).length === 1, 'removal made no prompt and no signal call and left the passkey on the device');
  const leftC = await sessionLeft(c.tab);
  check(!leftC.database && leftC.pins === 0, `Remove from this browser deleted the session's database and the pin (${JSON.stringify(leftC)})`);
  check(await c.tab.evaluate<boolean>(`Object.keys(localStorage).every((key) => !key.startsWith('manifest.studio')) && Object.keys(sessionStorage).every((key) => key === 'manifest.studio.removed' || !key.startsWith('manifest.studio'))`), 'and no other Studio key, the verdicts and the replace choice among them');

  console.log('== 4. The passkey is gone from the device: Delete account leads to Remove from this browser');
  const d = await browser(9653, { signal: true });
  opened.push(d);
  check((await openGate(d.tab, '/')) === 'gate' && (await enter(d.tab, { publication: 'Field Notes' })) === 'writing', 'a passkey is made');
  await goHome(d.tab);
  await d.tab.send('WebAuthn.clearCredentials', { authenticatorId: d.authenticatorId });
  check((await credentialsOf(d)).length === 0, 'the device no longer holds the passkey');
  await openDelete(d.tab);
  await armed(d.tab);
  await pointerClick(d.tab, q(CONFIRM));
  await d.tab.until(`${q(`${DIALOG} [role="alert"]`)}`, 'the line after the failed prompt', 15_000);
  check((await textOf(d.tab, `${DIALOG} [role="alert"]`)) === NOT_SIGNED, 'the failed prompt says nothing was deleted');
  await pointerClick(d.tab, q(`${DIALOG} [data-part="remove-instead"]`));
  await d.tab.until(`${q('dialog[aria-labelledby="mp-remove-title"]')}?.open && !${q(DIALOG)}.open`, 'the removal dialog in place of this one');
  await pointerClick(d.tab, q('[data-part="remove"]'));
  await d.tab.until(`${q(GATE)}?.dataset.gate === 'new'`, 'the first-visit gate', 20_000);
  check((await gateNow(d.tab)).status === 'Removed.', 'this browser is cleared with no passkey, and the gate says "Removed."');
  check((await signalsOf(d.tab)).length === 0, 'and no signal was sent');
  check(d.tab.problems.length === 0, `no error: ${d.tab.problems.join('; ')}`);
} finally {
  for (const t of targets) t.close();
  for (const d of opened) d.tab.close();
}
