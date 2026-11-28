// Saves release-review finding V2 at Studio's gate: signing in with a passkey whose value this build cannot read (a format-7 value, a value cut short) takes the no-value path, and the first publish overwrites the value.
// Once fixed (MP2-202), the planted bytes survive the publish, and only the person's choice replaces them: home's "Replace" (after "Reload" for a newer format), its confirm, then the ordinary "Save".
// Chromium's virtual authenticators with the synthetic large blob, synced by copying the value: test-only evidence.
import { launch, type Tab } from './cdp';
import { putSyntheticValues, SYNTHETIC_BLOB, syntheticLargeBlob, syntheticValues } from './large-blob';
import * as S from './studio';
import { passkeyValue, prove, setup } from './trust-support';
import { readValue } from './provider';
import { syntheticPrf } from './synthetic-prf';

const GATE = '[data-part="gate"]';
/** The gate's "Confirm" (or "Confirm again" after an unanswered prompt). */
const CONFIRM = `[...document.querySelectorAll('${GATE} button')].find((b) => /^Confirm/.test(b.textContent.trim()) && !b.disabled)`;
const homeReady = `${S.q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;

/** The person chooses to replace what the passkey holds: "Reload" first where that is all home offers, then "Replace", its confirm, and "Save". */
async function chooseReplace(tab: Tab): Promise<string> {
  if ((await S.studioPage(tab)) !== 'home') await S.goHome(tab);
  await tab.until(`${homeReady} && ${S.q('[data-part="passkey-choice"]')}`, 'the line about what the passkey holds', 15_000);
  const line = await S.textOf(tab, '[data-part="passkey-choice"]');
  if (!(await tab.evaluate<boolean>(`!!${S.q('[data-part="replace"]')}`)) && (await tab.evaluate<boolean>(`!!${S.q('[data-part="reload"]')}`))) {
    await S.click(tab, '[data-part="reload"]');
    await tab.until(`document.readyState === 'complete' && (${S.q('.ProseMirror')} || ${homeReady})`, 'Studio after the reload', 20_000);
    if ((await S.studioPage(tab)) !== 'home') await S.goHome(tab);
  }
  // The read that met the bytes happened while this browser held nothing, so it offered no "Replace" (DESIGN 32.20 C2, MP2-231). The
  // person has published since, and "Check passkey" reads again, now as a browser that holds publications.
  if (!(await tab.evaluate<boolean>(`!!${S.q('[data-part="replace"]')}`))) await S.checkPasskey(tab);
  await tab.until(`${homeReady} && ${S.q('[data-part="replace"]')}`, '"Replace"', 15_000).catch(async (error: Error) => {
    throw new Error(`${error.message}: home says "${await S.textOf(tab, '[data-part="home"]')}"`);
  });
  // Bytes Studio could not read never make it say this browser cannot save: Replace is the way out of them (29.9).
  setup(!(await tab.evaluate<boolean>(`document.body.innerText.includes('cannot save')`)), 'home offers Replace and does not also say this browser cannot save');
  await S.click(tab, '[data-part="replace"]');
  await tab.until(`${S.q('dialog[aria-labelledby="mp-replace-title"]')}?.open`, 'the Replace confirm');
  await S.click(tab, '[data-part="replace-confirm"]');
  await tab.until(`${S.q('[data-part="save"]')} && !${S.q('[data-part="save"]')}.disabled`, '"Save" after Replace', 20_000);
  await S.click(tab, '[data-part="save"]');
  await tab.until(`${S.q('[data-part="home-note"]')}?.textContent.trim() === 'Saved'`, 'the write that replaces it', 20_000);
  return line;
}

/** A fresh browser with the same passkey and `value` planted as its synced value: signs in, follows the screen, publishes once if Studio lets it. */
async function signInOver(requested: number, from: Tab, authenticatorId: string, values: Record<string, string>, key: string, value: Uint8Array, { newer = false }: { newer?: boolean } = {}) {
  const tab = await launch(requested);
  try {
    await syntheticPrf(tab); // A's credential carries no PRF secret into this browser: both use the SYNTHETIC PRF (test-only)
    await syntheticLargeBlob(tab);
    await S.copyPasskeys(from, authenticatorId, tab.send);
    await S.openGate(tab, '/');
    await putSyntheticValues(tab, { ...values, [key]: Buffer.from(value).toString('base64') });
    setup(Buffer.compare(Buffer.from((await passkeyValue(tab))!), Buffer.from(value)) === 0, 'the unreadable value is planted');
    await S.openGate(tab, '/');
    await S.click(tab, `${GATE} [data-part="use-existing"]`);
    await tab.until(`${CONFIRM} || ${S.q('[data-part="name-publication"]')} || ${S.q('[data-part="home"]')} || ${S.q('.ProseMirror')} || ${S.q(`${GATE} [role="alert"]`)}`, 'the sign-in to answer', 30_000);
    const screen = (await tab.evaluate<string>(`(${S.q(GATE)} ?? document.body).innerText.replace(/\\s+/g, ' ').trim()`)).slice(0, 120);
    // The person follows the screen: Confirm, then a name, then one entry.
    let followed = '';
    for (let i = 0; i < 3 && (await tab.evaluate<boolean>(`!!${CONFIRM}`)); i++) {
      await S.pointerClick(tab, CONFIRM);
      await tab.until(`${S.q('[data-part="name-publication"]')} || ${S.q('.ProseMirror')} || ${S.q('[data-part="home"]')}`, 'Studio to open', 15_000).catch(() => {});
    }
    if ((await S.studioPage(tab)) === 'gate') followed = `stayed at the gate ("${(await tab.evaluate<string>(`${S.q(GATE)}.innerText.replace(/\\s+/g, ' ').trim()`)).slice(0, 100)}")`;
    else {
      if ((await S.enter(tab, { publication: 'Mine' })) === 'home') await S.newDraft(tab);
      await S.writeDraft(tab, { title: 'OVER', body: 'Written over the value.' });
      followed = await S.publish(tab).then(() => 'published one entry', (e: Error) => `publish refused: ${e.message.slice(0, 60)}`);
    }
    const after = await passkeyValue(tab);
    const kept = !!after && Buffer.compare(Buffer.from(after), Buffer.from(value)) === 0;
    let replaced = '';
    if (kept) {
      // The person's own choice does write: the passkey then holds this browser's value, which unpacks.
      if (await S.publishOpen(tab)) await S.closePublish(tab);
      if (newer) {
        // A NEWER Studio wrote it (first byte 9 to 31, DESIGN 32.20): this build never replaces it. Home says so and offers "Reload", never "Replace", even after a reload.
        if ((await S.studioPage(tab)) !== 'home') await S.goHome(tab);
        await S.checkPasskey(tab);
        await tab.until(`${S.q('[data-part="passkey-choice"]')}`, 'the line about what the passkey holds', 15_000);
        const line = await S.textOf(tab, '[data-part="passkey-choice"]');
        setup(line === 'A newer Studio wrote to this passkey. Reload.' && !(await tab.evaluate<boolean>(`!!${S.q('[data-part="replace"]')}`)), `a newer Studio's copy says "${line}" and is not offered "Replace"`);
        await S.click(tab, '[data-part="reload"]');
        await tab.until(`document.readyState === 'complete' && (${S.q('.ProseMirror')} || ${homeReady})`, 'Studio after the reload', 20_000);
        if ((await S.studioPage(tab)) !== 'home') await S.goHome(tab);
        await S.checkPasskey(tab);
        setup(!(await tab.evaluate<boolean>(`!!${S.q('[data-part="replace"]')}`)) && Buffer.compare(Buffer.from((await passkeyValue(tab))!), Buffer.from(value)) === 0, 'after a reload and another read there is still no "Replace", and the value is untouched');
        return { holds: true, saw: `the gate said "${screen}", the person ${followed}, and a newer Studio's copy was kept, with "${line}", no Replace and the value untouched` };
      }
      const line = await chooseReplace(tab);
      const now = await passkeyValue(tab);
      // The test gets the passkey's key as Studio does (synthetic PRF) and opens what Replace and Save wrote.
      const opens = !!now && (await readValue(tab, key.slice(SYNTHETIC_BLOB.length), Buffer.from(now).toString('base64')).then(() => true, () => false));
      setup(!!now && opens && Buffer.compare(Buffer.from(now), Buffer.from(value)) !== 0, `Replace and Save wrote this browser's value (home said "${line}")`);
      replaced = `; home said "${line}", and Replace then Save wrote a value of ${now!.length} bytes that opens`;
    }
    return { holds: kept, saw: `the gate said "${screen}", the person ${followed}, and the value ${kept ? 'was kept' : `became format ${after?.[0]}, ${after?.length} bytes (was ${value.length})`}${replaced}` };
  } finally {
    tab.close();
  }
}

await prove('V2', async () => {
  const A = await launch(9490);
  try {
    const { authenticatorId } = await S.withPasskey(A);
    await syntheticPrf(A);
    await syntheticLargeBlob(A);
    await S.openStudio(A, '/', { publication: 'Zine' });
    await S.writeDraft(A, { title: 'A1', body: 'Held on the passkey.' });
    await S.publish(A);
    await S.closePublish(A);
    const values = await syntheticValues(A);
    const key = Object.keys(values).find((k) => k.startsWith(SYNTHETIC_BLOB));
    setup(!!key, 'A wrote a value');
    const held = new Uint8Array(Buffer.from(values[key!]!, 'base64'));
    setup(held[0] === 8, `the value is format 8, sealed by the passkey's PRF key (${held[0]})`);
    const newer = new Uint8Array(held);
    newer[0] = 7;
    const format7 = await signInOver(9491, A, authenticatorId, values, key!, newer);
    const cut = await signInOver(9492, A, authenticatorId, values, key!, held.subarray(0, held.length - 5));
    // Larger than a new browser's first offer (131,072 bytes): Replace must still be offered.
    const large = new Uint8Array(200_000).map((_, i) => (i === 0 ? 6 : (i * 2654435761) >>> 24));
    const big = await signInOver(9493, A, authenticatorId, values, key!, large);
    // First byte 9: a NEWER Studio's value. Replace is withheld for good (DESIGN 32.20): the old "format 7 is newer" case lives here now.
    const ahead = new Uint8Array(held);
    ahead[0] = 9;
    const format9 = await signInOver(9494, A, authenticatorId, values, key!, ahead, { newer: true });
    return { holds: format7.holds && cut.holds && big.holds && format9.holds, saw: `format 7: ${format7.saw}; cut by 5 bytes: ${cut.saw}; 200,000 damaged bytes: ${big.saw}; format 9: ${format9.saw}` };
  } finally {
    A.close();
  }
});
