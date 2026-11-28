// An agent on Studio's page bridge (window.manifest), end to end on a Worker (BASE_PORT), with one
// identity passkey. Every signature is a ceremony core prepares; Studio reviews it and its own button
// makes the passkey prompt (tests/e2e/bridge.ts). The caller never sends a proof.
//
//   1. Through the screens: the identity, a publication and its first entry.
//   2. edition.prepare returns one ceremony for the identity passkey and no value to write; edition.publish
//      opens Studio's review, which names the fingerprint, the publication and the entry, and its button
//      signs and writes. link.inspect reads the new link, and the reader verifies it.
//   3. A publish that carries the caller's own proof is refused before any review, a ceremony a later
//      prepare replaced is refused before any prompt, and a declined review signs and writes nothing.
//   4. edition.delete refuses a published entry; edition.prepareDelete gives one sign ceremony that names the
//      entry, and ceremony.commit, approved in a review that names it, deletes it (DESIGN 29.6). value.prepareSave
//      then gives one save ceremony on the identity passkey, committed through its own review.
//   5. A publication made over the bridge publishes its first entry with one ceremony on the same passkey.
//
// Evidence class: Chromium's virtual authenticator with the SYNTHETIC large blob of large-blob.ts; the
// review's button is pressed over CDP. Not a production unattended ceremony: the page performs a get()
// on a virtual device.
//
//   BASE_PORT=8951 CDP_PORT_OFFSET=951 CHROME_PATH=... bun tests/e2e/bridge-publish.ts
import { launch } from './cdp';
import { acceptDialogs, call, commit, commitReviewed, projectOf, publishEntry } from './bridge';
import { passkeyValue } from './trust-support';
import { syntheticLargeBlob } from './large-blob';
import { openLink } from './reader';
import * as S from './studio';

const { check } = S;
const tab = await launch(9490);
let stopDialogs = () => {};
try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const { authenticatorId } = await S.withPasskey(tab);
  await syntheticLargeBlob(tab);
  stopDialogs = await acceptDialogs(9490);
  check((await S.openStudio(tab, '/', { publication: 'Agent zine' })) === 'writing', 'the identity passkey made at the gate, and the first publication named');
  await S.writeDraft(tab, { title: 'From the screen', body: 'The first entry, made by hand.' });
  await S.publish(tab);
  await S.closePublish(tab);

  const projectId = await projectOf(tab);
  const listed = await call(tab, 'publication.list', { projectId, cursor: null, limit: 10 });
  const publication = listed.items[0];
  const publicationId = publication.publicationId as string;
  const credentials = (await tab.send('WebAuthn.getCredentials', { authenticatorId })).credentials as Array<{ credentialId: string; userHandle: string }>;
  check(credentials.length === 1, 'the device holds one passkey, the identity');
  const identityId = Buffer.from(credentials[0]!.credentialId, 'base64').toString('base64url');
  const copy = async () => (await call(tab, 'identity.read', { projectId })).passkey as string;
  check((await copy()) === 'current' && publication.log.signed === true, 'after the first publish the copy is current and the head signed');

  // 2. A publish over the bridge.
  const revision = (await call(tab, 'publisher.read', { projectId })).projectRevision;
  const { draft } = await call(tab, 'draft.create', { projectId, publicationId, expectedRevision: revision, title: 'Probe', markdown: '# Probe\n\nWritten by an agent.' });
  const prepared = await call(tab, 'edition.prepare', { projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
  check(prepared.ceremony?.kind === 'publish' && prepared.ceremony.credentialId === identityId && prepared.ceremony.write === null, 'edition.prepare: one ceremony for the identity passkey, and no value to write in the caller’s hands');
  // 3. What a caller cannot do: send its own proof, commit a replaced ceremony, or get past a declined review.
  const valueBefore = await passkeyValue(tab);
  const sameValue = async () => Buffer.compare(Buffer.from(valueBefore ?? new Uint8Array()), Buffer.from((await passkeyValue(tab)) ?? new Uint8Array())) === 0;
  const size = async () => (await call(tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0].log.size as number;
  const fake = { profile: 'webauthn-es256-v1', purpose: 'publication-head', commitmentHash: 'A', keyId: 'A', nonce: 'A', credentialId: 'A', clientDataJSON: 'A', authenticatorData: 'A', signature: 'A' };
  const own = await commitReviewed(tab, 'edition.publish', { projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId, proof: fake, written: true });
  check(!own.response.ok && own.response.error.code === 'INVALID_ARGUMENT' && own.response.error.diagnosticCode === 'caller-proof' && own.review === '', `a caller's own proof is refused before any review: ${own.response.error?.code} ${own.response.error?.fieldPath}`);
  const other = await call(tab, 'edition.prepare', { projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' });
  check(other.ceremony.ceremonyId !== prepared.ceremony.ceremonyId, 'a second edition.prepare of the same draft gives a second ceremony');
  const replaced = await commitReviewed(tab, 'edition.publish', { projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId });
  check(!replaced.response.ok && replaced.response.error.code === 'STALE_PREPARATION' && replaced.review === '', `the ceremony the second prepare replaced is refused before any review or prompt: ${replaced.response.error?.code}`);
  const declined = await commitReviewed(tab, 'edition.publish', { projectId, preparationId: other.preparationId, ceremonyId: other.ceremony.ceremonyId }, 'decline');
  check(!declined.response.ok && declined.response.error.code === 'PASSKEY_CANCELLED', `a declined review answers ${declined.response.error?.code}: ${declined.response.error?.message}`);
  check(/^Publish “Probe”\?/.test(declined.review) && /Publication\s*Agent zine/.test(declined.review) && declined.review.includes('Fingerprint'), `the review names the operation, the entry, the publication and the fingerprint: ${declined.review}`);
  check((await size()) === 1 && (await sameValue()), 'none of the three published anything or changed the passkey value');
  const approved = await commitReviewed(tab, 'edition.publish', { projectId, preparationId: other.preparationId, ceremonyId: other.ceremony.ceremonyId });
  check(approved.response.ok && (await size()) === 2 && !(await sameValue()), 'the same ceremony, approved in the review, publishes and writes the passkey');
  const fresh = await publishEntry(tab, projectId, publicationId, 'Second', '# Second\n\nPublished over the bridge.');
  check(fresh.written === true, 'edition.publish approved in the review signs, and the device wrote the value (the copy is current)');
  const inspected = await call(tab, 'link.inspect', { input: { kind: 'url', url: fresh.url } });
  check(JSON.stringify(inspected).includes(publicationId) || JSON.stringify(inspected).includes('Second'), 'link.inspect reads the new link');
  const opened = await openLink(tab, fresh.url);
  check(opened.state === 'verified', `the reader verifies it: "${opened.status}"`);

  // 4. Delete an entry, then save the value.
  await S.openStudio(tab, '/');
  // The page was loaded again, so this tab holds no key (DESIGN 32.19 part 5): a ceremony over the bridge needs a read first, by "Check passkey".
  await S.checkPasskey(tab);
  const before = await copy();
  check(typeof fresh.editionId === 'string' && fresh.editionId.length > 0, 'edition.publish names the new entry');
  const unsignedDelete = await tab.evaluate<string>(`window.manifest.call({ apiVersion: 1, operation: 'edition.delete', requestId: crypto.randomUUID(), params: ${JSON.stringify({ projectId, publicationId, editionId: fresh.editionId })} }).then((r) => r.ok ? 'deleted' : r.error.diagnosticCode)`);
  const kept = (await call(tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0];
  check(unsignedDelete === 'delete-needs-signature' && kept.log.deleted.length === 0 && (await copy()) === before, `edition.delete refuses a published entry and changes nothing (${unsignedDelete}, copy ${await copy()})`);
  // A deletion is signed at the delete (DESIGN 29.6, MP2-216): one sign ceremony that names the entry, reviewed by its title.
  const signing = await call(tab, 'edition.prepareDelete', { projectId, publicationId, editionId: fresh.editionId });
  check(signing.ceremony?.kind === 'sign' && signing.ceremony.deletes === fresh.editionId && signing.ceremony.publicationId === publicationId && signing.ceremony.credentialId === identityId && signing.ceremony.write === null, 'edition.prepareDelete gives a sign ceremony that names the entry, with no value for the script');
  const signed = await commitReviewed(tab, 'ceremony.commit', { projectId, ceremonyId: signing.ceremony.ceremonyId });
  check(signed.response.ok && signed.review.startsWith('Delete “Second”?'), `ceremony.commit opens the review "${signed.review}"`);
  const stale = (await call(tab, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0];
  check(stale.log.size === 3 && stale.log.deleted.length === 1 && stale.log.settingsWait === false, `the entry is listed as deleted and nothing waits (size ${stale.log.size}, deleted ${JSON.stringify(stale.log.deleted)})`);
  const saving = await call(tab, 'value.prepareSave', { projectId });
  check(saving.ceremony?.kind === 'save' && saving.ceremony.credentialId === identityId && saving.ceremony.write === null, 'then value.prepareSave gives one save ceremony for the identity passkey');
  const saved = await commitReviewed(tab, 'ceremony.commit', { projectId, ceremonyId: saving.ceremony.ceremonyId });
  check(saved.response.ok && saved.review.startsWith('Save to your passkey?'), `ceremony.commit opens the review "${saved.review}"`);
  check((await copy()) === 'current', `ceremony.commit saves it and the copy is current again (${await copy()})`);

  // 5. A publication made over the bridge.
  const read = await call(tab, 'publisher.read', { projectId });
  const made = await call(tab, 'publication.create', { projectId, expectedRevision: read.projectRevision, publisherId: read.publisher.publisherId, title: 'Bridge zine', description: '', branding: null });
  const newId = made.publication.publicationId;
  const r2 = (await call(tab, 'publisher.read', { projectId })).projectRevision;
  const d2 = (await call(tab, 'draft.create', { projectId, publicationId: newId, expectedRevision: r2, title: 'Nothing yet', markdown: '# Nothing yet\n\nText.' })).draft;
  const p2 = await call(tab, 'edition.prepare', { projectId, draftId: d2.id, expectedRevision: d2.revision, includeSource: false, outputFormat: 'url' });
  check(p2.ceremony?.kind === 'publish' && p2.ceremony.credentialId === identityId, 'a new publication’s first entry: one ceremony on the identity passkey');
  const published2 = await commit(tab, 'edition.publish', { projectId, preparationId: p2.preparationId, ceremonyId: p2.ceremony.ceremonyId });
  check(typeof published2.url === 'string' && (await openLink(tab, published2.url)).state === 'verified', 'it publishes, and the reader verifies its link');

  check(tab.problems.length === 0, `no console errors, exceptions or CSP violations${tab.problems.length ? `: ${tab.problems.join(' | ')}` : ''}`);
} finally {
  stopDialogs();
  tab.close();
}
