// Release-review finding S3, for an entry's "Delete" (DESIGN 29.6, MP2-216): a prepared delete must not
// stay armed once its ground moved, or its tap would write the passkey and then be refused.
//
//   1. Another tab. The confirm of E1 is armed; another tab of the same session changes the project.
//      The delete is prepared again on what is there now, so the tap deletes E1 and the passkey's
//      value no longer carries it.
//   2. A script. The confirm of E2 is armed; a script prepares a delete of the same entry through the
//      page bridge, which replaces the ceremony core holds. The button is disarmed, so no tap writes.
//
// Chromium's virtual authenticator with the synthetic large blob: test-only evidence.
import { launch } from './cdp';
import { call, projectOf } from './bridge';
import { syntheticLargeBlob } from './large-blob';
import * as S from './studio';
import { answerDialogs, openFrom, passkeyTitles, passkeyValue, prove, setup } from './trust-support';

const row = (title: string) => `[...document.querySelectorAll('[data-part="edition"]')].find((r) => r.querySelector('.mp-list-title').textContent.endsWith(${JSON.stringify(` · ${title}`)}))`;
const enabled = (title: string) => `!!${row(title)} && !${S.deleteConfirm(row(title))}.disabled`;
const alertOf = (title: string) => `${row(title)}?.querySelector('dialog [role="alert"]')?.textContent.trim() ?? ''`;

await prove('S3', async () => {
  const tab = await launch(9490);
  const dialogs = await answerDialogs(9490);
  try {
    await S.withPasskey(tab);
    await syntheticLargeBlob(tab);
    await S.openStudio(tab, '/', { publication: 'Zine' });
    for (const title of ['E1', 'E2']) {
      if (title !== 'E1') await S.newDraft(tab);
      await S.writeDraft(tab, { title, body: title });
      await S.publish(tab);
      await S.closePublish(tab);
    }
    const projectId = await projectOf(tab);
    const { projectRevision, publisher } = await call(tab, 'publisher.read', { projectId });
    const elsewhere = (await call(tab, 'publication.create', { projectId, expectedRevision: projectRevision, publisherId: publisher.publisherId, title: 'Elsewhere', description: '', branding: null })).publication.publicationId as string;
    await tab.until(`!!${row('E1')} && !!${row('E2')}`, 'home with both entries', 20_000);

    // 1. Another tab changes the project while the confirm of E1 is armed.
    await tab.evaluate(`${row('E1')}.scrollIntoView({ block: 'center' })`);
    await S.askDeleteEntry(tab, row('E1'));
    const other = await openFrom(9490, tab, `${S.STUDIO}/`, 'window.manifest');
    const moved = await other.evaluate<string>(`window.manifest.call({ apiVersion: 1, operation: 'publication.delete', requestId: crypto.randomUUID(), params: ${JSON.stringify({ projectId, publicationId: elsewhere })} }).then((r) => r.ok ? 'deleted' : r.error.code)`);
    other.close();
    setup(moved === 'deleted', `the other tab deletes a publication never published (${moved})`);
    await Bun.sleep(1500);
    await tab.until(enabled('E1'), 'the delete of E1 prepared again', 20_000);
    await S.pointerClick(tab, S.deleteConfirm(row('E1')));
    await tab.until(`!${row('E1')} || ${alertOf('E1')} !== ''`, 'the tap to settle', 20_000).catch(() => {});
    await Bun.sleep(1000);
    const gone = !(await tab.evaluate<boolean>(`!!${row('E1')}`));
    const said = gone ? '' : await tab.evaluate<string>(alertOf('E1'));
    const carried = (await passkeyTitles(tab)).includes('E1');
    const tabHolds = gone && !carried;
    if (!tabHolds) return { holds: false, saw: `after another tab changed the project the tap on "Delete" for E1 ${gone ? 'deleted E1' : `said "${said}"`}, and the passkey ${carried ? 'still carries' : 'no longer carries'} E1` };

    // 2. A script prepares a delete of E2 while its confirm is armed.
    await tab.until(`!!${row('E2')}`, 'home with E2', 20_000);
    const { publicationId, log } = (await call(tab, 'publication.list', { projectId, cursor: null, limit: 5 })).items.find((p: { title: string }) => p.title === 'Zine');
    await tab.evaluate(`${row('E2')}.scrollIntoView({ block: 'center' })`);
    await S.askDeleteEntry(tab, row('E2'));
    await call(tab, 'edition.prepareDelete', { projectId, publicationId, editionId: log.newestEditionId });
    const before = await passkeyValue(tab);
    await Bun.sleep(1000);
    const armed = await tab.evaluate<boolean>(enabled('E2'));
    if (armed) {
      await S.pointerClick(tab, S.deleteConfirm(row('E2')));
      await tab.until(`!${row('E2')} || ${alertOf('E2')} !== ''`, 'the tap to settle', 20_000).catch(() => {});
      await Bun.sleep(1000);
    }
    const after = await passkeyValue(tab);
    const changed = Buffer.compare(Buffer.from(before ?? new Uint8Array()), Buffer.from(after ?? new Uint8Array())) !== 0;
    const listed = await tab.evaluate<boolean>(`!!${row('E2')}`);
    const swapHolds = !(changed && listed);
    return {
      holds: tabHolds && swapHolds,
      saw: `after another tab changed the project the delete of E1 was prepared again and its tap ${gone ? 'deleted E1' : `said "${said}"`}, and the passkey ${carried ? 'still carries' : 'no longer carries'} E1; after a script prepared a delete of E2 the button was ${armed ? 'still enabled' : 'disarmed'}, the passkey value ${changed ? 'changed' : 'did not change'} and E2 is ${listed ? 'still listed' : 'gone'}`,
    };
  } finally {
    dialogs.close();
    tab.close();
  }
});
