// DESIGN 32, rule 2, as a journey (J2): the honest second device gets better, not worse.
//
//   A makes "Zine" and publishes Z1 and Z2, renames it "Zine Two", then deletes Z1. (A's first publish
//   is one prompt after the create on Chromium, whose creation key is the read key, DESIGN 32.19 part 5.) After each act a
//   fresh browser signs in with A's passkey and the value that act's own prompt wrote. Nothing is
//   planted: every browser is honest.
//
// End state, for each: the publication and its entries are listed with no "Not signed here" anywhere;
// the publish after it opens straight on the publication with no "Also signs" line, and is the same
// two taps and one prompt as on A. Today each act arrives unsigned until A's next write (29.15 B,
// flows 1 to 3), so the first check fails on the mark or on "Also signs: “Z2”".
//
// Evidence class: Chromium's virtual authenticator with the SYNTHETIC large blob of large-blob.ts and
// the SYNTHETIC PRF of synthetic-prf.ts, the script acting as the provider's sync. Not a second device, Safari or a real passkey provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/vouched-second-device.ts
import { launch, type Tab } from './cdp';
import { putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { clearPrompts, countPrompts, prompts } from './prompts';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';

const { q, pointerClick, textOf, byText, check } = S;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const TO = `${PUBLISH} select[data-part="publish-to"]`;
const SIGN = byText(PUBLISH, 'Sign and publish');
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
const section = (name: string) => `[...document.querySelectorAll('[data-part="publication"]')].find((p) => p.querySelector('.mp-pub-name').textContent.trim() === ${JSON.stringify(name)})`;
const row = (title: string) => `[...document.querySelectorAll('[data-part="edition"]')].find((r) => r.querySelector('.mp-list-title').textContent.endsWith(${JSON.stringify(` · ${title}`)}))`;

type Browser = { tab: Tab; authenticatorId: string };
const opened: Browser[] = [];
async function browser(port: number): Promise<Browser> {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  // A copied credential carries no PRF secret on the virtual authenticator: every browser uses the SYNTHETIC PRF.
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  const made = { tab, ...(await S.withPasskey(tab)) };
  opened.push(made);
  return made;
}
async function counted(tab: Tab): Promise<string> {
  const list = await prompts(tab);
  await clearPrompts(tab);
  return list.map((p) => `${p.kind}${p.read ? '+read' : ''}${p.write ? '+write' : ''}/${p.allowed}`).join(', ') || 'none';
}
/** A fresh browser signed in with A's passkey and `values`, what A's passkey held at some moment. */
async function signIn(port: number, A: Browser, values: Record<string, string>): Promise<Browser> {
  const second = await browser(port);
  for (const credential of (await A.tab.send('WebAuthn.getCredentials', { authenticatorId: A.authenticatorId })).credentials) await second.tab.send('WebAuthn.addCredential', { authenticatorId: second.authenticatorId, credential });
  await S.openGate(second.tab, '/');
  await putSyntheticValues(second.tab, values);
  check((await S.enter(second.tab, { signIn: true })) === 'home', 'the second browser signs in and lands on home');
  await second.tab.until(homeReady, 'home', 20_000);
  const signedIn = await counted(second.tab);
  check(signedIn === 'get+read/0', `sign-in is one read (${signedIn})`);
  return second;
}
/** What home lists: each publication's name and entry titles, and how many "Not signed here" marks are drawn. */
const homeOf = (tab: Tab) =>
  tab.evaluate<{ names: string[]; titles: string[]; marks: number; text: string }>(
    `({ names: [...document.querySelectorAll('[data-part="publication"] .mp-pub-name')].map((e) => e.textContent.trim()), titles: [...document.querySelectorAll('[data-part="edition"] .mp-list-title')].map((e) => e.textContent.trim().split(' · ').pop()), marks: document.querySelectorAll('[data-part="not-signed"]').length, text: ${q('[data-part="home"]')}.innerText.replace(/\\s+/g, ' ') })`,
  );
/** A new draft published from `b`: Publish must open straight on `name`, with no choice and no line, and be one prompt. */
async function publishAfter(b: Browser, name: string, what: string) {
  await S.newDraft(b.tab);
  await S.writeDraft(b.tab, { title: 'B1', body: 'From the second device.' });
  check((await S.pressPublish(b.tab)) === 'publish', `${what}: Publish opens (tap 1)`);
  await b.tab.until(`${SIGN} && !${SIGN}.disabled`, '"Sign and publish"', 30_000);
  const seen = { chooser: await b.tab.evaluate<boolean>(`!!${q(TO)}`), name: await textOf(b.tab, `${PUBLISH} .mp-pub-name`), also: await textOf(b.tab, `${PUBLISH} [data-part="unsigned"]`), text: await b.tab.evaluate<string>(`${q(PUBLISH)}.innerText.replace(/\\s+/g, ' ')`) };
  check(!seen.chooser && seen.name === name, `${what}: Publish goes straight to "${name}", with no choice: ${JSON.stringify({ chooser: seen.chooser, name: seen.name })}`);
  check(seen.also === '' && !seen.text.includes('Also signs') && !seen.text.includes('Not signed here'), `${what}: no "Also signs" line and no "Not signed here" in Publish (${JSON.stringify(seen.also)})`);
  await counted(b.tab);
  await S.pressStage(b.tab, 'Sign and publish');
  await b.tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  check((await textOf(b.tab, `${PUBLISH} [data-part="failure"]`)) === '', `${what}: "Sign and publish" publishes (tap 2)`);
  const made = await counted(b.tab);
  check(made === 'get+write/1', `${what}: one prompt, as on the first device (${made})`);
}

try {
  const A = await browser(9896);
  await S.openStudio(A.tab, '/', { publication: 'Zine' });
  await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1 from the first device.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  await S.newDraft(A.tab);
  await S.writeDraft(A.tab, { title: 'Z2', body: 'Z2 from the first device.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  const afterPublish = await syntheticValues(A.tab);

  // ---- A publish made on the other device
  const B = await signIn(9897, A, afterPublish);
  const b = await homeOf(B.tab);
  check(b.names.join() === 'Zine' && b.titles.includes('Z1') && b.titles.includes('Z2'), `a publish: both entries are listed: ${JSON.stringify(b.titles)}`);
  check(b.marks === 0 && !b.text.includes('Not signed here'), `a publish: nothing on home is marked "Not signed here" (${b.marks} marks)`);
  await publishAfter(B, 'Zine', 'a publish');

  // ---- A rename made on the other device (two prompts there: "Save" reads, "Sign" signs, 27.16)
  await S.goHome(A.tab).catch(() => {});
  await A.tab.until(homeReady, 'home on A', 20_000);
  const saveStep = q(`${SETTINGS} [data-part="settings-save"]`);
  const signStep = q(`${SETTINGS} [data-part="settings-sign"]`);
  await pointerClick(A.tab, `${section('Zine')}.querySelector('[data-part="settings"]')`);
  await A.tab.until(`${q(SETTINGS)}.open && ${q(`${SETTINGS} [data-part="name"]`)} && ${saveStep} && !${saveStep}.disabled`, 'settings, with its read prepared', 20_000);
  await A.tab.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.focus(); f.select(); })()`);
  await A.tab.type('Zine Two');
  await pointerClick(A.tab, saveStep);
  await A.tab.until(`${signStep} && !${signStep}.disabled`, '"Sign" after the read', 20_000);
  await pointerClick(A.tab, signStep);
  await A.tab.until(`!${q(SETTINGS)}.open && ${section('Zine Two')} && ${homeReady}`, 'the rename', 20_000);
  const C = await signIn(9898, A, await syntheticValues(A.tab));
  const c = await homeOf(C.tab);
  check(c.names.join() === 'Zine Two', `a rename: the new name is followed: ${JSON.stringify(c.names)}`);
  check(c.marks === 0 && !c.text.includes('Not signed here'), `a rename: nothing on home is marked "Not signed here" (${c.marks} marks)`);
  await publishAfter(C, 'Zine Two', 'a rename');

  // ---- A delete made on the other device (one prompt there, MP2-216)
  await S.deleteEntry(A.tab, row('Z1'));
  await A.tab.until(`!${row('Z1')} && ${homeReady}`, 'the delete on A', 20_000);
  const D = await signIn(9899, A, await syntheticValues(A.tab));
  const d = await homeOf(D.tab);
  check(!d.titles.includes('Z1') && d.titles.includes('Z2'), `a delete: the deleted entry is not listed, the other is: ${JSON.stringify(d.titles)}`);
  check(d.marks === 0 && !d.text.includes('Not signed here'), `a delete: nothing on home is marked "Not signed here" (${d.marks} marks)`);
  await publishAfter(D, 'Zine Two', 'a delete');
  console.log('vouched-second-device: passed');
} finally {
  for (const { tab } of opened) try { tab.close(); } catch {}
}
