// Making the publisher at the passkey gate, in headless Chromium with a CDP virtual authenticator, at
// phone size. A failed passkey stores nothing and the gate stays; a cancelled create stores nothing
// and keeps the same button; "Create a passkey" is one prompt, a create, named "manifest.page ·
// {date, time}" with the 32-byte time-coded handle; a reload in the same session opens Studio with no
// prompt. A virtual authenticator is test-only evidence and does not qualify a real passkey provider.
//
//   BASE_PORT=8796 CDP_PORT_OFFSET=796 CHROME_PATH=... bun tests/e2e/studio-enroll.ts
import { launch } from './cdp';
import { FIRST_PUBLISHER, check, click, createPasskey, enter, gateShown, goHome, openGate, q, textOf, withPasskey, verifyAgain } from './studio';

const tab = await launch(9333);
const GATE = '[data-part="gate"]';
const js = <T>(expression: string) => tab.evaluate<T>(expression);

try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  // Counts passkey prompts on each page, and can turn the Nth create or get into a cancel.
  await tab.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      if (!navigator.credentials) return;
      const c = navigator.credentials.create.bind(navigator.credentials), g = navigator.credentials.get.bind(navigator.credentials);
      window.__creates = 0; window.__gets = 0; window.__cancelGetAt = 0; window.__cancelCreateAt = 0;
      navigator.credentials.create = (o) => (++window.__creates === window.__cancelCreateAt ? Promise.reject(new DOMException('cancelled', 'NotAllowedError')) : c(o));
      navigator.credentials.get = (o) => (++window.__gets === window.__cancelGetAt ? Promise.reject(new DOMException('cancelled', 'NotAllowedError')) : g(o));
    })();`,
  });
  let { authenticatorId } = await withPasskey(tab, { verified: false });
  const credentials = async () => (await tab.send('WebAuthn.getCredentials', { authenticatorId })).credentials as unknown[];

  check((await openGate(tab, '/')) === 'gate' && (await gateShown(tab)) === 'new', 'a fresh browser has no publisher: Studio shows the first-visit gate');
  await createPasskey(tab);
  await tab.until(`${q(`${GATE} [role="alert"]`)}`, 'the failed ceremony', 20_000);
  check((await textOf(tab, `${GATE} [role="alert"]`)).includes('Nothing was saved'), 'a failed user verification says nothing was saved');
  await tab.send('Page.reload');
  await tab.until(`${q(GATE)}`, 'Studio after reload');
  check((await gateShown(tab)) === 'new', 'a failed ceremony stores no publisher: the first-visit gate shows again');

  check((await credentials()).length === 0, 'a passkey that failed user verification was not made');

  // A cancelled create saves nothing and leaves the same button. The next tap makes the identity
  // passkey with one prompt, a create, and Studio opens on a blank writing page.
  authenticatorId = await verifyAgain(tab, authenticatorId);
  await js('window.__cancelCreateAt = window.__creates + 1');
  await createPasskey(tab);
  await tab.until(`${q(`${GATE} [role="alert"]`)} && ${q(`${GATE} [data-part="create-continue"]`)}?.disabled === false`, 'the cancelled create', 20_000);
  check((await gateShown(tab)) === 'new' && (await credentials()).length === 0, `a cancelled create makes nothing and keeps the gate with its button: ${await textOf(tab, `${GATE} [role="alert"]`)}`);
  await js('window.__creates = 0; window.__gets = 0; window.__cancelCreateAt = 0');
  check((await enter(tab)) === 'writing', '"Create a passkey" names the first publication and opens a first draft');
  check((await js<number>('window.__creates')) === 1 && (await js<number>('window.__gets')) === 0, 'the gate asked once: one create, no get');
  const made = (await credentials()) as Array<{ userHandle: string; userName?: string }>;
  check(made.length === 1, 'the device holds one discoverable credential');
  check(Buffer.from(made[0]!.userHandle, 'base64').length === 32, 'the identity passkey has the time-coded 32-byte handle');
  check(made[0]!.userName === FIRST_PUBLISHER, `the passkey is named for its publisher, as typed (DESIGN 33.5): "${made[0]!.userName}"`);
  // DESIGN 33.1: this browser keeps, per passkey made here, the account its creation committed, its name and its handle.
  const note = await js<{ made?: string; name?: string; handle?: string } | null>(`(() => { const key = Object.keys(localStorage).find((k) => k.startsWith('manifest.studio.passkey.')); return key ? JSON.parse(localStorage.getItem(key)) : null; })()`);
  check(note !== null && /^[0-9a-f-]{36}$/.test(note.made ?? '') && note.name === made[0]!.userName && note.handle !== undefined && Buffer.from(note.handle, 'base64url').length === 32, `the passkey made here is noted with its account, name and handle: ${JSON.stringify(note && { ...note, handle: note.handle?.length })}`);
  await goHome(tab);
  check(!(await js<boolean>(`!!${q('[data-part="fingerprint"]')}`)), 'home shows no fingerprint');
  // Removal says what is deleted here, and nothing of what the passkey holds (release review S1).
  await click(tab, '#mp-account-menu [data-part="remove-from-browser"]');
  await tab.until(`${q('dialog[aria-labelledby="mp-remove-title"]')}?.open`, 'the removal dialog');
  check((await textOf(tab, '[data-part="remove-line"]')) === 'Drafts and publications in this browser are deleted.', `removal says what is deleted here: ${await textOf(tab, '[data-part="remove-line"]')}`);
  await click(tab, '[data-part="cancel-remove"]');
  await tab.until(`!${q('dialog[aria-labelledby="mp-remove-title"]')}.open`, 'the removal dialog to close');

  await tab.send('Page.reload');
  await tab.until(`${q('[data-part="home"]')} || ${q('.ProseMirror')} || ${q(GATE)}`, 'Studio after reload');
  check(!(await js<boolean>(`!!${q(GATE)}`)), 'the publisher is still there after a reload in this session, with no passkey prompt');
  if (process.env['SCREENSHOT']) await tab.screenshot(process.env['SCREENSHOT']);
  if (tab.problems.length > 0) throw new Error(`FAIL console errors, exceptions or CSP violations:\n${tab.problems.join('\n')}`);
  check(true, 'no console errors, uncaught exceptions or CSP violations');
} finally {
  tab.close();
}
