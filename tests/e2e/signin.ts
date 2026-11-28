// "Sign in" on the passkey gate, in fresh browsers on a Worker (BASE_PORT), as
// a person meets it (DESIGN 27.5, one identity passkey):
//
//   1. Browser A makes the identity, a publication and its first entry (2 prompts). The device holds
//      one passkey.
//   2. A cancelled sign-in stores nothing and keeps the same button.
//   3. The identity passkey with its value, in a browser that held nothing: one prompt, a read that
//      allows any passkey; home lists the publication and its entry, with A's publisher, and shows no
//      "Updated from another browser" (that line is for a browser that held something).
//   4. The identity passkey with no value: "Confirm", and "Confirm again" when the first signature
//      leaves two candidate keys, each its own tap (2 or 3 prompts in all); the same publisher as A's.
//      It holds no publication, so the screen that names the first one follows.
//      (A line above Confirm says what is being confirmed; Cancel there shows no error.)
//      Repeated on cleared site data until both paths have run.
//
// Evidence class: Chromium's virtual authenticator with the SYNTHETIC large blob of large-blob.ts and
// the SYNTHETIC PRF of synthetic-prf.ts (the script is the sync: it copies credentials and values
// between browsers). Not evidence about Safari or
// a real provider.
//
//   BASE_PORT=8951 CDP_PORT_OFFSET=951 CHROME_PATH=... bun tests/e2e/signin.ts
import { launch, type Tab } from './cdp';
import { putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { syntheticPrf } from './synthetic-prf';
import { assertTapped, clearPrompts, countPrompts, prompts } from './prompts';
import { call, projectOf } from './bridge';
import * as S from './studio';

const { q, check, pointerClick, textOf } = S;
const GATE = '[data-part="gate"]';
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
type Credential = { credentialId: string; userHandle: string; largeBlob?: string };
type Browser = { tab: Tab; authenticatorId: string };

async function browser(port: number): Promise<Browser> {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  // A copied credential carries no PRF secret on the virtual authenticator, so every browser here uses the SYNTHETIC PRF (synthetic-prf.ts).
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  const { authenticatorId } = await S.withPasskey(tab);
  return { tab, authenticatorId };
}
const credentials = async (b: Browser) => (await b.tab.send('WebAuthn.getCredentials', { authenticatorId: b.authenticatorId })).credentials as Credential[];
const handleLength = (c: Credential) => Buffer.from(c.userHandle, 'base64').length;
/** The publisher this browser holds, read over the bridge: Studio shows no fingerprint on home. */
const fingerprint = async (tab: Tab) => (await call(tab, 'publisher.read', { projectId: await projectOf(tab) })).publisher.publisherId as string;

const opened: Browser[] = [];
try {
  const A = await browser(9377);
  opened.push(A);
  check((await S.openStudio(A.tab, '/', { publication: 'Kinds zine' })) === 'writing', 'A makes the identity passkey at the gate and names its publication');
  await S.writeDraft(A.tab, { title: 'Kinds', body: 'An entry.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  const firstVisit = await prompts(A.tab);
  check(firstVisit.length === 2 && firstVisit[0]!.kind === 'create' && firstVisit[1]!.write, `A: 2 prompts to the first entry (${firstVisit.map((p) => p.kind).join(', ')})`);
  const made = await credentials(A);
  const identity = made.find((c) => handleLength(c) === 32)!;
  check(made.length === 1 && !!identity, 'A holds one passkey, the identity');
  const values = await syntheticValues(A.tab);
  const publisher = await fingerprint(A.tab);

  // A cancelled sign-in stores nothing.
  const C = await browser(9378);
  opened.push(C);
  await C.tab.send('WebAuthn.addCredential', { authenticatorId: C.authenticatorId, credential: identity });
  await S.openGate(C.tab, '/');
  await putSyntheticValues(C.tab, values);
  await C.tab.send('WebAuthn.setUserVerified', { authenticatorId: C.authenticatorId, isUserVerified: false });
  await pointerClick(C.tab, q(`${GATE} [data-part="use-existing"]`));
  await C.tab.until(`${q(`${GATE} [role="alert"]`)} && !${q(`${GATE} [data-part="use-existing"]`)}.disabled`, 'the cancelled sign-in', 20_000);
  check((await S.gateShown(C.tab)) === 'new', `a cancelled sign-in keeps the first-visit gate and its button: ${await textOf(C.tab, `${GATE} [role="alert"]`)}`);
  C.authenticatorId = await S.verifyAgain(C.tab, C.authenticatorId);

  // The identity passkey with its value, on a first sign-in.
  await clearPrompts(C.tab);
  await pointerClick(C.tab, q(`${GATE} [data-part="use-existing"]`));
  await C.tab.until(`${homeReady} || ${q(`${GATE} [role="alert"]`)}`, 'C after sign-in', 20_000);
  check(!(await textOf(C.tab, `${GATE} [role="alert"]`)), 'C signs in with the identity passkey and its value');
  const list = await prompts(C.tab);
  check(list.length === 1 && list[0]!.kind === 'get' && list[0]!.read && !list[0]!.write && list[0]!.allowed === 0, `C: 1 prompt, a read that allows any passkey (${JSON.stringify(list)})`);
  assertTapped(list);
  check((await C.tab.evaluate<number>(`document.querySelectorAll('[data-part="publication"]').length`)) === 1, 'C lists the publication from the value');
  check((await S.homeEditions(C.tab)).some((t) => t.includes('Kinds')), 'C lists its entry');
  check((await fingerprint(C.tab)) === publisher, 'C has A’s publisher');
  const lines = await C.tab.evaluate<string[]>(`[...document.querySelectorAll('[data-part="home-line"]')].map((e) => e.textContent.trim())`);
  check(!lines.some((l) => l.startsWith('Updated from another browser')), `a first sign-in says nothing about another browser (${JSON.stringify(lines)})`);

  // The identity passkey with no value: two more prompts, each behind its own button.
  const D = await browser(9379);
  opened.push(D);
  await D.tab.send('WebAuthn.addCredential', { authenticatorId: D.authenticatorId, credential: { ...identity, largeBlob: undefined } });
  // "Confirm again" is needed only when the first signature leaves two candidate keys, so the sign-in
  // repeats on cleared site data until both paths have run.
  const confirm = q(`${GATE} [data-part="confirm"]`);
  const settled = `${homeReady} || ${q('[data-part="name-publication"]')} || ${q('.ProseMirror')} || ${q(`${GATE} [role="alert"]`)}`;
  const seen = new Map<number, number>();
  for (let attempt = 1; attempt <= 16 && !(seen.has(2) && seen.has(3)); attempt++) {
    await D.tab.send('Page.navigate', { url: 'about:blank' });
    await D.tab.until(`location.href === 'about:blank'`, 'about:blank');
    await D.tab.send('Storage.clearDataForOrigin', { origin: S.STUDIO, storageTypes: 'all' });
    await S.openGate(D.tab, '/');
    await clearPrompts(D.tab);
    await pointerClick(D.tab, q(`${GATE} [data-part="use-existing"]`));
    for (const label of ['Confirm', 'Confirm again']) {
      await D.tab.until(`(${confirm}?.textContent.trim() === ${JSON.stringify(label)} && !${confirm}.disabled) || ${settled}`, `"${label}" or Studio`, 20_000);
      if (!(await D.tab.evaluate<boolean>(`${confirm}?.textContent.trim() === ${JSON.stringify(label)}`))) break;
      if (attempt === 1 && label === 'Confirm') {
        // Cancel on the confirm step is the person's own choice: no error, the usual gate, and the next try goes on.
        await pointerClick(D.tab, q(`${GATE} [data-part="cancel-recovery"]`));
        await D.tab.until(`${q(`${GATE} [data-part="use-existing"]`)} && !${confirm}`, 'the usual gate after Cancel', 10_000);
        check(!(await textOf(D.tab, `${GATE} [role="alert"]`)) && (await S.gateShown(D.tab)) === 'new', 'D: Cancel on the confirm step shows no error and the same gate');
        await clearPrompts(D.tab);
        await pointerClick(D.tab, q(`${GATE} [data-part="use-existing"]`));
        await D.tab.until(`(${confirm}?.textContent.trim() === 'Confirm' && !${confirm}.disabled) || ${settled}`, '"Confirm" again', 20_000);
      }
      check((await textOf(D.tab, `${GATE} [data-part="confirm-line"]`)) === 'This passkey has no publications stored. Confirm to continue.', `D sign-in ${attempt}: a line says what "${label}" confirms`);
      await pointerClick(D.tab, confirm);
    }
    await D.tab.until(settled, 'D in', 20_000);
    check(!(await textOf(D.tab, `${GATE} [role="alert"]`)) && !(await S.gateShown(D.tab)), `D sign-in ${attempt}: the identity recovered`);
    const list = await prompts(D.tab);
    check(list.length === 2 || list.length === 3, `D sign-in ${attempt}: ${list.length} prompts, the sign-in and ${list.length === 3 ? '"Confirm" and "Confirm again"' : '"Confirm"'}, each behind its own button`);
    assertTapped(list);
    seen.set(list.length, (seen.get(list.length) ?? 0) + 1);
    check((await S.studioPage(D.tab)) === 'naming', `D sign-in ${attempt}: a passkey that holds no publication goes on to name the first one`);
    check((await fingerprint(D.tab)) === publisher, `D sign-in ${attempt}: A’s publisher`);
  }
  check(seen.has(2) && seen.has(3), `both recovery paths ran: ${[...seen].map(([n, times]) => `${n} prompts ×${times}`).join(', ')}`);

  for (const b of opened) check(b.tab.problems.length === 0, `no console errors, exceptions or CSP violations${b.tab.problems.length ? `: ${b.tab.problems.join(' | ')}` : ''}`);
} finally {
  for (const b of opened) b.tab.close();
}
