// Saves release-review finding S1: "Remove from this browser" says publications stay on the passkey after another device's write has replaced them.
// Chromium's virtual authenticators with the synthetic large blob, synced by copying the value: test-only evidence.
import { launch } from './cdp';
import { call, projectOf, publishEntry } from './bridge';
import { putSyntheticValues, syntheticLargeBlob, syntheticValues } from './large-blob';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';
import { answerDialogs, passkeyTitles, prove, setup } from './trust-support';

const REMOVE = 'dialog[aria-labelledby="mp-remove-title"]';

await prove('S1', async () => {
  const A = await launch(9490);
  const C = await launch(9491);
  const dialogsA = await answerDialogs(9490);
  const dialogsC = await answerDialogs(9491);
  try {
    const { authenticatorId: aId } = await S.withPasskey(A);
    await syntheticPrf(A); // C holds A's credential, which carries no PRF secret: both use the SYNTHETIC PRF (test-only)
    await syntheticLargeBlob(A);
    const { authenticatorId: cId } = await S.withPasskey(C);
    await syntheticPrf(C);
    await syntheticLargeBlob(C);
    await S.openStudio(A, '/', { publication: 'Zine' });
    await S.writeDraft(A, { title: 'A1', body: 'From A.' });
    await S.publish(A);
    await S.closePublish(A);

    // C is the same person's other device: the provider syncs the passkey and its value.
    for (const credential of (await A.send('WebAuthn.getCredentials', { authenticatorId: aId })).credentials) await C.send('WebAuthn.addCredential', { authenticatorId: cId, credential });
    await S.openGate(C, '/');
    await putSyntheticValues(C, await syntheticValues(A));
    await S.openGate(C, '/');
    await S.enter(C, { signIn: true });
    const pc = await projectOf(C);
    const pa = await projectOf(A);
    const publicationId = (await call(C, 'publication.list', { projectId: pc, cursor: null, limit: 5 })).items[0].publicationId;
    // A1 reaches C without its proof (its own ceremony could not carry it) and VOUCHED by the passkey C read (DESIGN 32.4), so Publish
    // goes straight to "Zine" without asking which publication (before 32.19 it asked, 29.3 item 10).
    await S.newDraft(C);
    await S.writeDraft(C, { title: 'C2-ONLY-ON-C', body: 'Published on device C.' });
    await S.publish(C);
    await S.closePublish(C);
    setup((await call(C, 'identity.read', { projectId: pc })).passkey === 'current', 'C wrote its entry to the passkey');

    // A publishes without reading C's write, so A's value replaces it; the sync brings it back to C.
    await putSyntheticValues(A, await syntheticValues(C));
    const a2 = await publishEntry(A, pa, publicationId, 'A2', '# A2\n\nPublished on A without reading.');
    setup(a2.written === true, 'A wrote its entry to the passkey');
    await putSyntheticValues(C, await syntheticValues(A));
    const onPasskey = await passkeyTitles(C);
    setup(onPasskey.includes('A2') && !onPasskey.includes('C2-ONLY-ON-C'), `the passkey no longer holds C2 (${JSON.stringify(onPasskey)})`);

    await S.openStudio(C, '/');
    await S.pointerClick(C, S.q(`${S.ACCOUNT} [data-part="remove-from-browser"]`));
    await C.until(`${S.q(REMOVE)}?.open`, 'the Remove dialog');
    await Bun.sleep(1500);
    const says = await S.textOf(C, REMOVE);
    return {
      holds: !/stay on (your|the) passkey/i.test(says),
      saw: `the passkey holds ${JSON.stringify(onPasskey)} and C's Remove dialog says "${says}"`,
    };
  } finally {
    dialogsA.close();
    dialogsC.close();
    A.close();
    C.close();
  }
});
