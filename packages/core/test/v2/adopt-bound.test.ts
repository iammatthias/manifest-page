// SYNTHETIC passkeys: software keys stand in for the passkey (see support.ts).
// CS-02 (factory/reviews/codex-core-signing.md): adoption refuses an unproven head above the unproven
// revision bound with a structured refusal, and stores nothing (DESIGN 29.7, MP2-214). B holds the key
// history that retired K1 and has never held the publication; the link is signed by K1, so its proof
// does not count here.
import { expect, test } from 'bun:test';
import { encodeBase64Url, recordHash } from '@manifest/protocol';
import { decodeLinkTransport, encodeLinkUrl, epochZeroHash, headCommitment } from '@manifest/protocol/v2';
import { publishNext2, read, secondBrowser } from './support';
import { retire, twoKeys } from './trust-support';

async function retiredKeyLink() {
  const { w, k1, k1Id } = await twoKeys();
  const { publicationId } = await w.publication('Old key only');
  const published = (await publishNext2(w, k1, publicationId, 'Entry')).published;
  const original = JSON.parse(new TextDecoder().decode(await decodeLinkTransport({ form: 'url', url: published.url! })));
  await retire(w, k1Id);
  const target = await secondBrowser(w);
  for (const certificate of (await w.data2('publisher.read', { projectId: w.projectId })).selectedAuthorityChain.slice(1)) {
    const { publisher, projectRevision } = await target.data2('publisher.read', { projectId: target.projectId });
    const committed = await target.store.commitAuthority(target.projectId, {
      expectedRevision: projectRevision,
      expectedAuthorityHash: publisher!.selectedAuthorityHash,
      authority: { hash: await recordHash(certificate.body), certificate },
      credentials: publisher!.credentials,
      clearPending: false,
    });
    if (committed.kind !== 'ok') throw new Error(JSON.stringify(committed));
  }
  /** The newest link of the publication with its head at `revision`, signed by K1. */
  const at = async (revision: number) => {
    const head = { ...original.head, revision };
    const commitmentHash = await headCommitment(await epochZeroHash(original.authorityChain), head);
    const authorization = await k1.prove({ purpose: 'publication-head', commitmentHash, keyId: k1Id, nonce: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))) } as never);
    return encodeLinkUrl({ ...original, head, authorization });
  };
  const listed = async () => (await target.data2('publication.list', { projectId: target.projectId, cursor: null, limit: 50 })).items.map((i) => ({ revision: i.log?.revision, standing: i.log?.standing }));
  return { target, at, listed };
}

test('a head at revision 2,147,483,648 signed by a retired key is refused with a structured error and nothing stored', async () => {
  const { target, at, listed } = await retiredKeyLink();
  const url = await at(2_147_483_648);
  expect((await read(url)).status).toBe('verified');
  const result = await target.call2('publication.adopt', { projectId: target.projectId, input: { kind: 'url', url } });
  expect(result.ok === false && { code: result.error.code, diagnosticCode: result.error.diagnosticCode, fieldPath: result.error.fieldPath }).toEqual({
    code: 'INVALID_ARGUMENT',
    diagnosticCode: 'cannot-be-signed',
    fieldPath: '/params/input',
  });
  expect(await listed()).toEqual([]);
});

test('the same link at revision 2,147,483,647 is adopted, unsigned', async () => {
  const { target, at, listed } = await retiredKeyLink();
  const result = await target.call2('publication.adopt', { projectId: target.projectId, input: { kind: 'url', url: await at(2_147_483_647) } });
  expect(result.ok && result.data.publications[0]).toMatchObject({ outcome: 'adopted', stored: true });
  expect(await listed()).toEqual([{ revision: 2_147_483_647, standing: 'unsigned' }]);
});
