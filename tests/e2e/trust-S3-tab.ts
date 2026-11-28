// Saves release-review finding S3 (another tab): Publish stays armed after another tab changes the publication, and its tap writes the shown entry to the passkey though Studio says it was not published.
// Chromium's virtual authenticator with the synthetic large blob: test-only evidence.
import { launch } from './cdp';
import { call, projectOf } from './bridge';
import { syntheticLargeBlob } from './large-blob';
import * as S from './studio';
import { answerDialogs, openFrom, passkeyTitles, prove, setup } from './trust-support';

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
    await S.newDraft(tab);
    await S.writeDraft(tab, { title: 'E2', body: 'two' });
    await S.publish(tab);
    await S.closePublish(tab);
    const projectId = await projectOf(tab);
    // A second publication with nothing published, for the other tab to delete.
    const { projectRevision, publisher } = await call(tab, 'publisher.read', { projectId });
    const elsewhere = (await call(tab, 'publication.create', { projectId, expectedRevision: projectRevision, publisherId: publisher.publisherId, title: 'Elsewhere', description: '', branding: null })).publication.publicationId as string;
    await S.newDraft(tab);
    await S.writeDraft(tab, { title: 'E3-SHOWN', body: 'three' });
    await S.pressPublish(tab);
    await tab.until(`${SIGN} && !${SIGN}.disabled`, '"Sign and publish" armed', 20_000);

    // Another tab of the same session changes the project with no prompt: it deletes a publication that was never
    // published, which moves what every prepared prompt was built on. (Deleting an entry there takes its own prompt, DESIGN 29.6.)
    const other = await openFrom(9490, tab, `${S.STUDIO}/`, 'window.manifest');
    const deleted = await other.evaluate<string>(`window.manifest.call({ apiVersion: 1, operation: 'publication.delete', requestId: crypto.randomUUID(), params: ${JSON.stringify({ projectId, publicationId: elsewhere })} }).then((r) => r.ok ? 'deleted' : r.error.code)`);
    other.close();
    setup(deleted === 'deleted', `the other tab deletes a publication never published (${deleted})`);
    setup(!(await passkeyTitles(tab)).includes('E3-SHOWN'), 'the passkey does not hold E3 before the tap');
    await Bun.sleep(1500);

    const armed = await tab.evaluate<boolean>(`!!${SIGN} && !${SIGN}.disabled`);
    if (armed) {
      await S.pointerClick(tab, SIGN);
      await tab.until(`${PUBLISHED} || ${S.q(`${PUBLISH} [data-part="failure"]`)} || /Try again/.test(${S.q(PUBLISH)}.textContent)`, 'the tap to settle', 20_000).catch(() => {});
      await Bun.sleep(1000);
    }
    const published = await tab.evaluate<boolean>(`!!${PUBLISHED}`);
    const onPasskey = (await passkeyTitles(tab)).includes('E3-SHOWN');
    const says = (await S.textOf(tab, PUBLISH)).replace(/^.*It cannot be changed after it is signed\.\s*/, '').replace(/\s*Details.*$/, '');
    return {
      holds: !(onPasskey && !published),
      saw: `after another tab changed the project the button was ${armed ? 'still enabled' : 'disarmed'}; ${armed ? `after the tap the passkey ${onPasskey ? 'holds' : 'does not hold'} E3-SHOWN and Studio says "${says}"` : 'no tap'}`,
    };
  } finally {
    dialogs.close();
    tab.close();
  }
});
