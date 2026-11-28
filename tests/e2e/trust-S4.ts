// Saves release-review finding S4: a tab whose "Sign and publish" is armed keeps writing the passkey after a newer build opens Studio's database at a higher version.
// Chromium's virtual authenticator with the synthetic large blob: test-only evidence.
import { launch } from './cdp';
import { syntheticLargeBlob } from './large-blob';
import * as S from './studio';
import { openFrom, passkeyValue, prove, setup } from './trust-support';

const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SIGN = S.byText(PUBLISH, 'Sign and publish');

await prove('S4', async () => {
  const tab = await launch(9490);
  try {
    await S.withPasskey(tab);
    await syntheticLargeBlob(tab);
    await S.openStudio(tab, '/', { publication: 'Zine' });
    await S.writeDraft(tab, { title: 'E1', body: 'one' });
    await S.publish(tab);
    await S.closePublish(tab);
    await S.newDraft(tab);
    await S.writeDraft(tab, { title: 'OLD-TAB-ENTRY', body: 'two' });
    await S.pressPublish(tab);
    await tab.until(`${SIGN} && !${SIGN}.disabled`, '"Sign and publish" armed', 20_000);
    const before = await passkeyValue(tab);
    setup(before !== null, 'the passkey holds a value before the upgrade');

    // The newer build: another tab of the same origin opens the database at a higher version.
    const newer = await openFrom(9490, tab, `${S.STUDIO}/docs`);
    const upgraded = await newer.evaluate<string>(`new Promise((res) => { const r = indexedDB.open('manifest-studio-identity', 99); r.onupgradeneeded = () => {}; r.onsuccess = () => { r.result.close(); res('upgraded to ' + r.result.version); }; r.onerror = () => res('error ' + r.error.name); r.onblocked = () => res('blocked'); })`);
    newer.close();
    setup(upgraded === 'upgraded to 99', `the newer build opens the database (${upgraded})`);
    await Bun.sleep(1000);

    const armed = await tab.evaluate<boolean>(`!!${SIGN} && !${SIGN}.disabled`);
    if (armed) {
      await S.pointerClick(tab, SIGN);
      await Bun.sleep(3000);
    }
    const after = await passkeyValue(tab);
    const changed = Buffer.compare(Buffer.from(before!), Buffer.from(after ?? new Uint8Array())) !== 0;
    // DESIGN 29.9 "Tabs": the old tab says so, in the dialog the person is looking at.
    const says = (await S.textOf(tab, PUBLISH)).includes('Studio was updated. Reload.');
    return {
      holds: !changed && says,
      saw: `after the database went to version 99 the old tab's button was ${armed ? 'still enabled' : 'disarmed'}${armed ? `, its tap ${changed ? 'changed' : 'left'} the passkey value` : ''} (old tab says: ${(await S.textOf(tab, PUBLISH)).slice(-80)}; the update line is ${says ? 'shown' : 'missing'})`,
    };
  } finally {
    tab.close();
  }
});
