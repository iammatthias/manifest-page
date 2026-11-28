// SYNTHETIC signer: see ../deterministic.ts. Version 2 operations with one identity passkey
// (DESIGN 27), recorded by a format 2 service into tests/api-fixtures/v2/ and checked against
// factory/protocol-v2/api.schema.json. Every key is a deterministic software key standing in for a
// passkey; every ceremony is that key signing the challenge core prepared. Each browser's host has a
// software session (../v2/session.ts) with a seeded id and a synthetic PRF output per credential:
// it reads the passkey before a write, and seals a ceremony's prepared write at the tap. The value
// travels between browsers as the sealed write. Nothing here is a PRF, a provider or a device.
import { openStudio, studioMigrationsV2, type LocalId } from '@manifest/adapters-browser';
import { decodeBase64Url, encodeBase64Url, type ChallengeInput } from '@manifest/protocol';
import type { WebAuthnProof2 } from '@manifest/protocol/v2';
import { IDBFactory } from 'fake-indexeddb';
import { AuthorService, type HeadCeremony, type SignedCeremony } from '../../src';
import { seededRandom, seededUuid } from '../deterministic';
import type { SoftwareAuthenticator } from '../software-authenticator';
import { softwareSession, type SoftwareSession } from '../v2/session';
import type { Recorder } from './recorder';

/** The recording browser's host session, made fresh for each run so a second run records the same bytes. */
let session: SoftwareSession;
export const options = () => {
  session = softwareSession(seededRandom('api-fixtures/v2/session'));
  return { format: 2 as const, bareFounding: true, host: { session: session.port } };
};

const proveWith = async (key: SoftwareAuthenticator, ceremony: SignedCeremony) => (await key.prove(ceremony.input as unknown as ChallengeInput)) as unknown as WebAuthnProof2;

export async function record(r: Recorder) {
  const { w } = r;
  const projectId = w.projectId;
  const credentialId = encodeBase64Url(w.authenticator.credentialId);
  const { selectedAuthorityChain } = await w.data2('publisher.read', { projectId });
  const keyId = selectedAuthorityChain[0]!.body.activeKeys[0]!.keyId;
  // The host's read of the new passkey, which holds nothing: the basis of the first write (MP2-227, 32.5).
  await session.hold(credentialId, keyId, null);
  const revision = async () => (await w.data2('publisher.read', { projectId })).projectRevision;
  await r.call2('reads the publisher founded with an unapproved epoch 0', 'publisher.read', { projectId });
  // A backup taken before anything is published: restored as new projects, it stands for the same publisher's other browsers.
  const early = await w.data('project.export', { projectId, expectedRevision: await revision() });
  await r.call2('creates a publication, local until its first publish', 'publication.create', { projectId, expectedRevision: await revision(), publisherId: w.publisherId, title: 'Night Shift', description: '', branding: null });
  const { publicationId } = await w.publication();
  const draft = await w.draft(publicationId);
  const prepare = { projectId, draftId: draft.id, expectedRevision: draft.revision, includeSource: false, outputFormat: 'url' as const };
  const key = w.authenticator;

  const prepared = await r.call2('freezes the draft as the next edition; the ceremony signs its head with the identity key and writes the value', 'edition.prepare', prepare);
  if (!prepared.ok || prepared.data.state === 'blocked' || prepared.data.state === 'unsigned') throw new Error('edition.prepare failed');
  await r.call2('a stale draft revision fails', 'edition.prepare', { ...prepare, expectedRevision: draft.revision + 1 });
  const { preparationId, ceremony } = prepared.data;
  await r.call2('reads the preparation back', 'preparation.read', { projectId, preparationId });
  const proof = await proveWith(key, ceremony);
  const publishId = r.newRequestId();
  const publishParams = { projectId, preparationId, ceremonyId: ceremony.ceremonyId, proof, written: true };
  const published = await r.call2('the identity key signs the head and the value is written', 'edition.publish', publishParams, publishId);
  if (!published.ok) throw new Error('edition.publish failed');
  // The host sealed the prepared write at the tap, and the passkey took it.
  const value = await session.seal(ceremony.write!);
  session.noteWrite(ceremony.write, true, true);
  await r.call2('reads the value’s copy state and the heads that lack their proof here', 'identity.read', { projectId });
  await r.call2('a replayed request returns the same receipt', 'edition.publish', publishParams, publishId);
  await r.call2('a reused request id for another preparation conflicts', 'edition.publish', { ...publishParams, preparationId: 'A'.repeat(43) }, publishId);

  const blocked = await w.draft(publicationId, '# Hi\n\n<script>alert(1)</script>\n', 'Raw HTML');
  await r.call2('raw HTML blocks preparation', 'edition.prepare', { ...prepare, draftId: blocked.id, expectedRevision: blocked.revision });
  const next = await w.draft(publicationId, '# Issue two\n\nThe river again.\n', 'Issue two');
  const second = await r.call2('prepares edition 2 on the right edge', 'edition.prepare', { ...prepare, draftId: next.id, expectedRevision: next.revision });
  if (!second.ok || second.data.state === 'blocked' || second.data.state === 'unsigned') throw new Error('edition.prepare failed');
  await r.call2('discards a preparation', 'edition.discardPreparation', { projectId, preparationId: second.data.preparationId });
  await r.call2('discarding again reports nothing discarded', 'edition.discardPreparation', { projectId, preparationId: second.data.preparationId });

  await r.call2('lists publications with their logs', 'publication.list', { projectId, cursor: null, limit: 10 });
  const local = (await w.data2('publication.list', { projectId, cursor: null, limit: 10 })).items.find((i) => i.publicationId === publicationId)!.publication!;
  const update = { projectId, publicationId, expectedRevision: local.settingsRevision, title: 'Renamed', description: local.description, branding: local.branding };
  await r.call2('saves a new name locally; the next head signs it', 'publication.update', update);
  await r.invalid('a version 2 update takes no rssEnabled', 'publication.update', { apiVersion: 1, operation: 'publication.update', requestId: r.newRequestId(), params: { ...update, rssEnabled: true } });
  const sign = await r.call2('the identity key signs a settings-only head', 'publication.prepareSign', { projectId, publicationId });
  if (!sign.ok || !sign.data.ceremony) throw new Error('publication.prepareSign failed');
  await r.call2('commits the settings head', 'ceremony.commit', { projectId, ceremonyId: sign.data.ceremony.ceremonyId, proof: await proveWith(key, sign.data.ceremony), written: true });
  session.noteWrite(sign.data.ceremony.write, true, true);
  await r.call2('nothing to sign when the head matches the settings', 'publication.prepareSign', { projectId, publicationId });

  const editionId = published.data.editionId;
  const link = await r.call2('exports an edition link under the current head', 'link.export', { projectId, publicationId, editionId, outputFormat: 'url' });
  if (!link.ok) throw new Error('link.export failed');
  await r.call2('exports the same edition as a file', 'link.export', { projectId, publicationId, editionId, outputFormat: 'file' });
  await r.call2('verifies a link', 'link.inspect', { input: { kind: 'url', url: link.data.url! } });
  await r.call2('a version 1 link is the older format', 'link.inspect', { input: { kind: 'url', url: 'https://manifest.page/read#p=H4sIAAAAAAAAA6tWKkktLlGyUlAqS8wpTVWqBQBAwYZMEgAAAA' } });

  /** Another browser of the same publisher: a fresh version 2 store with the early backup restored into it. */
  const browser = async (seed: string, bytes: string = early.bytes) => {
    const opened = await openStudio({ factory: new IDBFactory(), channel: null, now: w.deps.now, migrations: studioMigrationsV2, newId: seededUuid(seededRandom(seed)) as () => LocalId });
    if (opened.kind !== 'ok') throw new Error('store did not open');
    const host = softwareSession(seededRandom(`${seed}/session`));
    const service = new AuthorService({ ...w.deps, store: opened.value, session: host.port });
    const call = async (params: object) => {
      const response = await service.call({ apiVersion: 1, operation: 'project.import', requestId: r.newRequestId(), params });
      if (!response.ok) throw new Error(JSON.stringify(response.error));
      return response.data as { mode: string; projectId?: string; summary: { previewDigest: string } };
    };
    const preview = await call({ bytes, mode: 'preview', destinationProjectId: null, expectedRevision: 0, previewDigest: null, strategy: 'new' });
    const applied = await call({ bytes, mode: 'apply', destinationProjectId: null, expectedRevision: 0, previewDigest: preview.summary.previewDigest, strategy: 'new' });
    return { service, host, call, projectId: applied.projectId! };
  };
  const other = await browser('v2/other-browser');
  await r.call2On(other.service, 'adopts the publication from its newest link, with the head proof it carries', 'publication.adopt', { projectId: other.projectId, input: { kind: 'url', url: link.data.url! } });
  await r.call2On(other.service, 'the same link again changes nothing', 'publication.adopt', { projectId: other.projectId, input: { kind: 'url', url: link.data.url! } });
  const third = await browser('v2/third-browser');
  // A browser whose host has not read the passkey holds no key: nothing is judged, and the copy is as it was.
  await r.call2On(third.service, 'a host that holds no key judges nothing', 'value.merge', { projectId: third.projectId, bytes: value });
  // The host's read of the passkey: the key from its PRF, and the basis, then the merge (32.19 part 4).
  await third.host.hold(credentialId, keyId, decodeBase64Url(value));
  await r.call2On(third.service, 'merges the value: the publication and its entries arrive, vouched by the passkey read', 'value.merge', { projectId: third.projectId, bytes: value });
  await r.call2On(third.service, 'the same value again is nothing new', 'value.merge', { projectId: third.projectId, bytes: value });
  const tagged = decodeBase64Url(value);
  tagged[60] = tagged[60]! ^ 1;
  await r.call2On(third.service, 'a value whose tag does not verify under the key of the passkey read is refused whole', 'value.merge', { projectId: third.projectId, bytes: encodeBase64Url(tagged) });
  await r.call2On(third.service, 'a value the host could not hand over is refused, and the copy is ahead', 'value.merge', { projectId: third.projectId, bytes: null });
  await r.call2On(third.service, 'bytes of an older format are refused, and the copy stays ahead', 'value.merge', { projectId: third.projectId, bytes: 'BwECAw' });
  await r.call2On(third.service, 'bytes of a newer format are refused, and the copy stays ahead', 'value.merge', { projectId: third.projectId, bytes: 'CQECAw' });
  await r.call2On(third.service, 'no bytes from a passkey seen to hold a value is unreadable', 'value.merge', { projectId: third.projectId, bytes: '', heldValue: true });
  await r.call2On(third.service, 'says why the copy is ahead', 'identity.read', { projectId: third.projectId });
  await r.call2On(third.service, 'the person chooses to replace what the passkey holds: the copy is stale', 'value.overwrite', { projectId: third.projectId });
  await r.call2On(third.service, 'a copy that is not ahead is left as it is', 'value.overwrite', { projectId: third.projectId });

  // Deleting a published entry: one ceremony signs the head that names it (MP2-216). An entry no signature covers is dropped with no prompt.
  // The third browser holds the head vouched, which a backup does not carry (32.4): restored in a fourth browser, it is unsigned input there.
  const thirdRevision = ((await third.service.call2({ apiVersion: 1, operation: 'publisher.read', requestId: r.newRequestId(), params: { projectId: third.projectId } })) as { data: { projectRevision: number } }).data.projectRevision;
  const exported = await third.service.call({ apiVersion: 1, operation: 'project.export', requestId: r.newRequestId(), params: { projectId: third.projectId, expectedRevision: thirdRevision } });
  if (!exported.ok) throw new Error(JSON.stringify(exported.error));
  const fourth = await browser('v2/fourth-browser', (exported.data as { bytes: string }).bytes);
  await r.call2On(fourth.service, 'drops an entry no signature here covers, with no prompt', 'edition.delete', { projectId: fourth.projectId, publicationId, editionId });
  await r.call2('a published entry is not deleted without a signature', 'edition.delete', { projectId, publicationId, editionId });
  const deleting = await r.call2('prepares the ceremony that deletes a published entry', 'edition.prepareDelete', { projectId, publicationId, editionId });
  if (!deleting.ok || !deleting.data.ceremony) throw new Error('edition.prepareDelete failed');
  await r.call2('commits the delete: the head names the entry and it leaves this browser', 'ceremony.commit', { projectId, ceremonyId: deleting.data.ceremony.ceremonyId, proof: await proveWith(key, deleting.data.ceremony), written: true });
  session.noteWrite(deleting.data.ceremony.write, true, true);
  await r.call2('an entry already deleted is not deleted again', 'edition.prepareDelete', { projectId, publicationId, editionId });
  const save = await r.call2('Save: one get() that writes the value and signs nothing', 'value.prepareSave', { projectId });
  if (!save.ok || !save.data.ceremony) throw new Error('value.prepareSave failed');
  await r.call2('commits the save: the copy is current', 'ceremony.commit', { projectId, ceremonyId: save.data.ceremony.ceremonyId, proof: null, written: true });
  session.noteWrite(save.data.ceremony.write, true, true);

  // Entry expiry (MP2-153): a publication's default, and one entry's override of it.
  const expiring = await r.call2('creates a publication whose entries expire after a week', 'publication.create', { projectId, expectedRevision: await revision(), publisherId: w.publisherId, title: 'Fades', description: '', branding: null, expiry: 604_800 });
  if (!expiring.ok) throw new Error('publication.create failed');
  const fades = expiring.data.publication.publicationId;
  const soon = await w.draft(fades, '# Soon\n\nGone by the new year.\n', 'Soon');
  const soonPrepare = { projectId, draftId: soon.id, expectedRevision: soon.revision, includeSource: false, outputFormat: 'url' as const };
  await r.call2('freezes an entry that expires at an exact time', 'edition.prepare', { ...soonPrepare, expires: { kind: 'at', at: '2026-12-01T00:00:00.000Z' } });
  await r.call2('freezes an entry that never expires, whatever the default', 'edition.prepare', { ...soonPrepare, expires: { kind: 'never' } });
  await r.call2('an entry cannot expire before it is made', 'edition.prepare', { ...soonPrepare, expires: { kind: 'at', at: '2020-01-01T00:00:00.000Z' } });
  const fadesLocal = (await w.data2('publication.list', { projectId, cursor: null, limit: 10 })).items.find((i) => i.publicationId === fades)!.publication!;
  await r.call2('clears the default expiry locally; the next head signs it', 'publication.update', { projectId, publicationId: fades, expectedRevision: fadesLocal.settingsRevision, title: fadesLocal.title, description: fadesLocal.description, branding: fadesLocal.branding, expiry: null });

  // Deleting a published publication: one ceremony signs its close (MP2-196). It leaves this browser and stays closed for ever.
  const gone = await w.publication('Gone');
  const goneDraft = await w.draft(gone.publicationId, '# Last\n\nThe last one.\n', 'Last');
  const goneReady = await w.data2('edition.prepare', { projectId, draftId: goneDraft.id, expectedRevision: goneDraft.revision, includeSource: false, outputFormat: 'url' });
  if (goneReady.state === 'blocked' || goneReady.state === 'unsigned') throw new Error('edition.prepare failed');
  await w.data2('edition.publish', { projectId, preparationId: goneReady.preparationId, ceremonyId: goneReady.ceremony.ceremonyId, proof: await proveWith(key, goneReady.ceremony), written: true });
  session.noteWrite(goneReady.ceremony.write, true, true);
  await r.call2('a published publication is not deleted without a signature', 'publication.delete', { projectId, publicationId: gone.publicationId });
  const closing = await r.call2('prepares the ceremony that deletes a published publication', 'publication.prepareClose', { projectId, publicationId: gone.publicationId });
  if (!closing.ok || !closing.data.ceremony) throw new Error('publication.prepareClose failed');
  await r.call2('commits the close: the publication leaves this browser', 'ceremony.commit', { projectId, ceremonyId: closing.data.ceremony.ceremonyId, proof: await proveWith(key, closing.data.ceremony), written: true });
  session.noteWrite(closing.data.ceremony.write, true, true);
  const blank = await w.publication('Blank');
  await r.call2('nothing to sign for a publication never published', 'publication.prepareClose', { projectId, publicationId: blank.publicationId });
  await r.call2('deletes a publication never published, with no prompt', 'publication.delete', { projectId, publicationId: blank.publicationId });
}
