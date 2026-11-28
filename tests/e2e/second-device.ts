// Where a new draft goes on a second device (DESIGN 29.3 item 10, as DESIGN 32.4 changed it), in headless Chromium against the
// owner's preview (BASE_PORT, default 8787). Nothing is planted here: both browsers are honest.
//
//   A makes "Zine" and publishes Z1, then Z2. Two more browsers sign in with A's passkey:
//   B. With the value A's first publish wrote. That prompt signed the head and wrote the value in one get(), so the
//      value cannot hold the signature it was made beside (DESIGN 27.1). BEFORE the value was keyed by the passkey's PRF
//      the head arrived with no proof: home marked it "Not signed here", Publish asked which publication, and drew "Also
//      signs: This publication, No. 1". NOW it arrives VOUCHED by the passkey that was read (DESIGN 32.4): no mark, Publish
//      goes straight to "Zine" with no "Also signs" line, and "Sign and publish" is one prompt, as on A.
//   C. With the value A's second publish wrote: the same, naming nothing, since Z2's head is vouched too.
//
//   Look from the draft opens with no "Not signed here" note. `vouched-second-device.ts` covers rename and delete.
//
// Evidence class: Chromium's virtual authenticator with the SYNTHETIC large blob of large-blob.ts,
// the script acting as the provider's sync. Not a second device, Safari or a real passkey provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=... bun tests/e2e/second-device.ts      SHOTS=dir
import { launch, type Tab } from './cdp';
import { putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { clearPrompts, countPrompts, prompts } from './prompts';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';

const { q, pointerClick, textOf, byText } = S;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const TO = `${PUBLISH} select[data-part="publish-to"]`;
const SIGN = byText(PUBLISH, 'Sign and publish');
const section = `[...document.querySelectorAll('[data-part="publication"]')].find((p) => p.querySelector('.mp-pub-name').textContent.trim() === 'Zine')`;

function check(condition: boolean, label: string) {
  if (!condition) throw new Error(`FAIL ${label}`);
  console.log(`ok   ${label}`);
}

type Browser = { tab: Tab; authenticatorId: string };
async function browser(port: number): Promise<Browser> {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  // A copied credential carries no PRF secret on the virtual authenticator: every browser uses the SYNTHETIC PRF (synthetic-prf.ts, test-only).
  await syntheticPrf(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  return { tab, ...(await S.withPasskey(tab)) };
}

/** The prompts since the last call, as "get+write/1". */
async function counted(tab: Tab): Promise<string> {
  const list = await prompts(tab);
  await clearPrompts(tab);
  return list.map((p) => `${p.kind}${p.read ? '+read' : ''}${p.write ? '+write' : ''}/${p.allowed}`).join(', ') || 'none';
}

/** Signs a second browser in with A's passkey and `values`, what A's passkey held at some moment. */
async function signIn(port: number, A: Browser, values: Record<string, string>): Promise<Browser> {
  const second = await browser(port);
  opened.push(second);
  for (const credential of (await A.tab.send('WebAuthn.getCredentials', { authenticatorId: A.authenticatorId })).credentials) await second.tab.send('WebAuthn.addCredential', { authenticatorId: second.authenticatorId, credential });
  await S.openGate(second.tab, '/');
  await putSyntheticValues(second.tab, values);
  check((await S.enter(second.tab, { signIn: true })) === 'home', 'the second browser signs in and lands on home');
  await counted(second.tab);
  return second;
}

const opened: Browser[] = [];
try {
  const A = await browser(9796);
  opened.push(A);
  await S.openStudio(A.tab, '/', { publication: 'Zine' });
  await S.writeDraft(A.tab, { title: 'Z1', body: 'Z1 from the first device.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);

  const afterFirst = await syntheticValues(A.tab);
  await S.newDraft(A.tab);
  await S.writeDraft(A.tab, { title: 'Z2', body: 'Z2 from the first device.' });
  await S.publish(A.tab);
  await S.closePublish(A.tab);
  const afterSecond = await syntheticValues(A.tab);

  // ---- C: the value A's second publish wrote carries the signature over Z1
  const late = await signIn(9797, A, afterSecond);
  check(await late.tab.evaluate<boolean>(`!${section}.querySelector('[data-part="publication-notes"] [data-part="not-signed"]')`), 'after two entries: the publication is not marked "Not signed here"');
  await S.newDraft(late.tab);
  await S.writeDraft(late.tab, { title: 'B1', body: 'From the second device.' });
  check((await S.pressPublish(late.tab)) === 'publish', 'after two entries: Publish opens (tap 1)');
  await late.tab.until(`${SIGN} && !${SIGN}.disabled`, '"Sign and publish"', 30_000);
  const b = { chooser: await late.tab.evaluate<boolean>(`!!${q(TO)}`), name: await textOf(late.tab, `${PUBLISH} .mp-pub-name`), also: await textOf(late.tab, `${PUBLISH} [data-part="unsigned"]`) };
  check(!b.chooser && b.name === 'Zine' && b.also === '', `after two entries: Publish goes straight to "Zine", with no choice and no "Also signs" line (the head is vouched, DESIGN 32.4): ${JSON.stringify(b)}`);
  await S.pressStage(late.tab, 'Sign and publish');
  await late.tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  check((await textOf(late.tab, `${PUBLISH} [data-part="failure"]`)) === '', 'after two entries: "Sign and publish" publishes (tap 2)');
  const bPrompts = await counted(late.tab);
  check(bPrompts === 'get+write/1', `after two entries: one prompt (${bPrompts})`);

  // ---- B: the value A's first publish wrote holds no signature over the publication, and vouches for it (DESIGN 32.4)
  const early = await signIn(9798, A, afterFirst);
  check(await early.tab.evaluate<boolean>(`!${section}.querySelector('[data-part="publication-notes"] [data-part="not-signed"]')`), 'after one entry: home does not mark the publication "Not signed here"');
  await S.newDraft(early.tab);
  await S.writeDraft(early.tab, { title: 'C1', body: 'From the second device.' });
  // Look from this draft opens, on the one publication there is, with no note about a signature.
  const LOOK = 'dialog[aria-labelledby="mp-settings-title"]';
  await S.click(early.tab, '.mp-corner-end .mp-corner-control:not(.mp-corner-primary)');
  await early.tab.until(`${q('#mp-mode-menu')}?.matches(':popover-open')`, 'the mode menu');
  await pointerClick(early.tab, byText('#mp-mode-menu', 'Look'));
  await early.tab.until(`${q(LOOK)}?.open && ${q(`${LOOK} .mp-look-preview .mp-pub`)}`, 'the look dialog', 15_000);
  check((await textOf(early.tab, '#mp-settings-title')) === 'Zine' && !(await early.tab.evaluate<boolean>(`!!${q(`${LOOK} [data-part="look-not-signed"]`)}`)), 'after one entry: Look names the publication and carries no "Not signed here" note');
  await pointerClick(early.tab, byText(LOOK, 'Cancel'));
  await early.tab.until(`!${q(LOOK)}.open`, 'the look dialog to close');
  check((await S.pressPublish(early.tab)) === 'publish', 'after one entry: Publish opens (tap 1)');
  await early.tab.until(`${SIGN} && !${SIGN}.disabled`, '"Sign and publish"', 30_000);
  const first = { chooser: await early.tab.evaluate<boolean>(`!!${q(TO)}`), name: await textOf(early.tab, `${PUBLISH} .mp-pub-name`), also: await textOf(early.tab, `${PUBLISH} [data-part="unsigned"]`), text: await early.tab.evaluate<string>(`${q(PUBLISH)}.innerText.replace(/\\s+/g, ' ')`) };
  check(!first.chooser && first.name === 'Zine' && first.also === '' && !first.text.includes('Also signs') && !first.text.includes('Not signed here'), `after one entry: Publish goes straight to "Zine", with no choice, no "Also signs" and no "Not signed here": ${JSON.stringify({ chooser: first.chooser, name: first.name, also: first.also })}`);
  check((await counted(early.tab)) === 'none', 'after one entry: opening it makes no prompt');
  const shots = process.env['SHOTS'];
  /** With SHOTS set: the dialog at four widths, failing on anything wider than the window. */
  async function look(tab: Tab, name: string) {
    if (!shots) return;
    for (const width of [320, 390, 768, 1280]) {
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 768 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 768 });
      await Bun.sleep(300);
      const wide = await tab.evaluate<number>(`Math.max(document.documentElement.scrollWidth, ${q(PUBLISH)}.scrollWidth)`);
      check(wide <= width, `${name} at ${width}: nothing wider than the window (${wide})`);
      await tab.screenshot(`${shots}/second-device-${name}-${width}.png`);
    }
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await Bun.sleep(300);
  }
  await look(early.tab, 'ready');
  await S.pressStage(early.tab, 'Sign and publish');
  await early.tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 30_000);
  check((await textOf(early.tab, `${PUBLISH} [data-part="failure"]`)) === '', 'after one entry: "Sign and publish" publishes (tap 2)');
  const cPrompts = await counted(early.tab);
  check(cPrompts === 'get+write/1', `after one entry: one prompt, as on the first device (${cPrompts})`);
  await S.closePublish(early.tab);
  if ((await S.studioPage(early.tab)) === 'writing') await S.goHome(early.tab);
  await early.tab.until(`!!${section} && ${section}.dataset.signed === 'true'`, 'home after the publish', 20_000);
  check(await early.tab.evaluate<boolean>(`!${section}.querySelector('[data-part="not-signed"]')`), 'after one entry: the publication is signed here now');

  // The next draft goes straight there.
  await S.newDraft(early.tab);
  await S.writeDraft(early.tab, { title: 'C2', body: 'The next one.' });
  check((await S.pressPublish(early.tab)) === 'publish', 'after one entry: Publish opens for the next draft');
  await early.tab.until(`${SIGN} && !${SIGN}.disabled`, '"Sign and publish"', 30_000);
  check(await early.tab.evaluate<boolean>(`!${q(TO)} && ${q(`${PUBLISH} .mp-pub-name`)}.textContent.trim() === 'Zine'`), 'after one entry: the next draft goes straight to "Zine", with no choice');
  console.log('ok   a second device publishes in two taps and one prompt, straight to its publication, whether its value came from the first publish or the second (the head arrives vouched, DESIGN 32.4)');
} finally {
  for (const b of opened) b.tab.close();
}
