// Saves release-review finding S2: the bridge's approval comes after the passkey has signed and written, so a declined publish leaves its entry on the passkey.
// Chromium's virtual authenticator with the synthetic large blob: test-only evidence.
import { launch } from './cdp';
import { call, projectOf, signCeremony } from './bridge';
import { syntheticLargeBlob } from './large-blob';
import * as S from './studio';
import { answerDialogs, passkeyTitles, prove, setup } from './trust-support';

const TITLE = 'CANARYDECLINED';

/** Starts a bridge call and declines whatever approval it shows: a JavaScript dialog (by the dialog socket) or an open modal dialog (by Escape). */
async function declined(tab: Awaited<ReturnType<typeof launch>>, operation: string, params: object) {
  await tab.evaluate(`void (window.__trust = null, window.manifest.call({ apiVersion: 1, operation: ${JSON.stringify(operation)}, requestId: crypto.randomUUID(), params: ${JSON.stringify(params)} }).then((r) => (window.__trust = r)))`);
  for (let i = 0; i < 300; i++) {
    const done = await tab.evaluate<any>('window.__trust');
    if (done) return done as { ok: boolean; data?: any; error?: { code: string; message: string } };
    if (await tab.evaluate<boolean>(`!!document.querySelector('dialog[open]')`)) await tab.press('Escape');
    await Bun.sleep(100);
  }
  throw new Error(`${operation} did not answer after its approval was declined`);
}

await prove('S2', async () => {
  const tab = await launch(9490);
  let decline = false;
  const dialogs = await answerDialogs(9490, () => decline);
  try {
    await S.withPasskey(tab);
    await syntheticLargeBlob(tab);
    await S.openStudio(tab, '/', { publication: 'Zine' });
    await S.writeDraft(tab, { title: 'First', body: 'First issue.' });
    await S.publish(tab);
    await S.closePublish(tab);
    const projectId = await projectOf(tab);
    const publicationId = (await call(tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0].publicationId;
    setup(!(await passkeyTitles(tab)).includes(TITLE), 'the passkey does not hold the entry before the agent starts');

    // An agent prepares a publish and follows the bridge's contract; the person declines every approval.
    const revision = (await call(tab, 'publisher.read', { projectId })).projectRevision;
    const { draft } = await call(tab, 'draft.create', { projectId, publicationId, expectedRevision: revision, title: TITLE, markdown: `# ${TITLE}\n\nThe person declined this.` });
    decline = true;
    const prepared = await declined(tab, 'edition.prepare', { projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
    let outcome = `edition.prepare: ${prepared.ok ? 'prepared' : prepared.error?.code}`;
    if (prepared.ok) {
      const ceremony = prepared.data.ceremony;
      // While the bridge hands the caller a ceremony with a value to write, the caller makes the get() itself.
      const signed = ceremony?.write ? await signCeremony(tab, ceremony) : null;
      if (signed) outcome += `; the caller's get() returned written = ${signed.written}`;
      const published = await declined(tab, 'edition.publish', { projectId, preparationId: prepared.data.preparationId, ...(ceremony ? { ceremonyId: ceremony.ceremonyId } : {}), ...(signed ? { proof: signed.proof, written: signed.written } : {}) });
      setup(!published.ok, `the declined publish is not published (${JSON.stringify(published).slice(0, 160)})`);
      outcome += `; edition.publish after the decline: ${published.error?.code} "${published.error?.message}"`;
    }
    decline = false;
    const titles = await passkeyTitles(tab);
    return {
      holds: !titles.includes(TITLE),
      saw: `${outcome}; approvals: ${dialogs.seen.join(' | ') || 'none'}; the passkey value lists ${JSON.stringify(titles)}`,
    };
  } finally {
    dialogs.close();
    tab.close();
  }
});
