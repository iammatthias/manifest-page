// SYNTHETIC passkeys: software keys stand in for the passkey (see support.ts).
// CS-03 (factory/reviews/codex-core-signing.md): the ceremony a caller is handed is a copy, so changing it
// never changes what a commit checks against; and a held head ceremony without `covers` is never committed
// (DESIGN 29.3 item 9, API HeadCeremony).
import { expect, test } from 'bun:test';
import type { Publisher } from '../../src/publish';
import type { HeadCeremony } from '../../src/v2/ceremony';
import { heldCeremony, hold, type Held } from '../../src/v2/sign';
import { perform, ready2, v2World } from './support';
import { itemOf, started } from './trust-support';

test('removing covers and changing the nonce on a returned sign ceremony does not reach the held one', async () => {
  const a = await v2World();
  const { publicationId } = await started(a, a.authenticator, 'Zine', 'One');
  const { publication } = (await itemOf(a, publicationId))!;
  await a.data2('publication.update', { projectId: a.projectId, publicationId, expectedRevision: publication!.settingsRevision, title: 'Renamed', description: publication!.description, branding: publication!.branding });
  const ceremony = (await a.data2('publication.prepareSign', { projectId: a.projectId, publicationId })).ceremony as HeadCeremony;
  const handed = structuredClone(ceremony);
  Reflect.deleteProperty(ceremony, 'covers');
  ceremony.input.nonce = 'A'.repeat(43);
  const signed = await a.call2('ceremony.commit', { projectId: a.projectId, ceremonyId: ceremony.ceremonyId, proof: await perform(a.authenticator, handed), written: false });
  expect(signed.ok).toBe(true);
  const item = await itemOf(a, publicationId);
  expect({ title: item?.title, settingsWait: item?.log?.settingsWait }).toEqual({ title: 'Renamed', settingsWait: false });
});

test('removing covers and changing the nonce on a returned publish ceremony does not reach the held one', async () => {
  const a = await v2World();
  const { publicationId } = await started(a, a.authenticator, 'Zine', 'One');
  const { projectRevision } = await a.data2('publisher.read', { projectId: a.projectId });
  const { draft } = await a.data2('draft.create', { projectId: a.projectId, publicationId, expectedRevision: projectRevision, title: 'Two', markdown: '# Two' });
  const p = await ready2(a, draft.id);
  const handed = structuredClone(p.ceremony);
  Reflect.deleteProperty(p.ceremony, 'covers');
  p.ceremony.input.nonce = 'A'.repeat(43);
  const published = await a.call2('edition.publish', { projectId: a.projectId, preparationId: p.preparationId, ceremonyId: p.ceremony.ceremonyId, proof: await perform(a.authenticator, handed), written: false });
  expect(published.ok && published.data.sequence).toBe(2);
});

test('a held head ceremony without covers is refused at commit', () => {
  const service = {} as Publisher;
  const ceremony = { ceremonyId: 'c1', kind: 'sign', publicationId: 'p1', credentialId: 'k1', challenge: '', input: { purpose: 'publication-head', commitmentHash: '', keyId: '', nonce: '' }, write: null } as unknown as HeadCeremony;
  hold(service, { kind: 'sign', ceremony, projectId: 'project', serial: 1, authorityHash: '', copy: { offered: false, unfit: false }, own: true } as unknown as Held & { ceremony: HeadCeremony });
  expect(() => heldCeremony(service, 'project', 'c1', ['sign'])).toThrow(expect.objectContaining({ error: expect.objectContaining({ code: 'STALE_PREPARATION', diagnosticCode: 'ceremony-without-covers' }) }));
});
