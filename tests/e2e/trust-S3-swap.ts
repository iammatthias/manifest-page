// Saves release-review finding S3 (replaced ceremony): a bridge edition.prepare replaces the ceremony an armed Publish holds; the tap still writes the passkey, Studio says "Not published", and the copy stays current.
// Chromium's virtual authenticator with the synthetic large blob: test-only evidence.
import { launch } from './cdp';
import { call, projectOf } from './bridge';
import { syntheticLargeBlob } from './large-blob';
import * as S from './studio';
import { answerDialogs, passkeyValue, prove, setup } from './trust-support';

const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SIGN = S.byText(PUBLISH, 'Sign and publish');
const PUBLISHED = S.q(`${PUBLISH} [data-part="copy-status"]`);

await prove('S3', async () => {
  const tab = await launch(9490);
  const dialogs = await answerDialogs(9490);
  try {
    await S.withPasskey(tab);
    await syntheticLargeBlob(tab);
    await S.openStudio(tab, '/', { publication: 'Zine' });
    await S.writeDraft(tab, { title: 'E1', body: 'one' });
    await S.publish(tab);
    await S.closePublish(tab);
    const projectId = await projectOf(tab);
    await S.newDraft(tab);
    await S.writeDraft(tab, { title: 'ARMED', body: 'armed' });
    await S.pressPublish(tab);
    await tab.until(`${SIGN} && !${SIGN}.disabled`, '"Sign and publish" armed', 20_000);

    // An agent prepares the same draft through the bridge while the button is armed.
    const draftId = new URL(await tab.evaluate<string>('location.href')).searchParams.get('draft');
    setup(!!draftId, 'the writing page names its draft');
    const read = await call(tab, 'draft.read', { projectId, draftId });
    const draft = read.draft ?? read;
    await call(tab, 'edition.prepare', { projectId, draftId, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
    setup((await call(tab, 'identity.read', { projectId })).passkey === 'current', 'the copy is current before the tap');
    const before = await passkeyValue(tab);
    await Bun.sleep(1000);

    const armed = await tab.evaluate<boolean>(`!!${SIGN} && !${SIGN}.disabled`);
    if (armed) {
      await S.pointerClick(tab, SIGN);
      await tab.until(`${PUBLISHED} || /Not published|Try again/.test(${S.q(PUBLISH)}.textContent)`, 'the tap to settle', 20_000).catch(() => {});
      await Bun.sleep(1000);
    }
    const after = await passkeyValue(tab);
    const changed = Buffer.compare(Buffer.from(before ?? new Uint8Array()), Buffer.from(after ?? new Uint8Array())) !== 0;
    const published = await tab.evaluate<boolean>(`!!${PUBLISHED}`);
    const copy = (await call(tab, 'identity.read', { projectId })).passkey;
    return {
      holds: !(changed && !published && copy === 'current'),
      saw: `after a second edition.prepare the button was ${armed ? 'still enabled' : 'disarmed'}; the tap ${changed ? 'changed' : 'left'} the passkey value, ${published ? 'published' : 'did not publish'}, and the copy is ${copy}`,
    };
  } finally {
    dialogs.close();
    tab.close();
  }
});
