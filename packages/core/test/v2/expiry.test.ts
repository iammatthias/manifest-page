// SYNTHETIC signer: see ../software-authenticator.ts. Entry expiry (MP2-156) at core's boundary: the
// host's clock is the verifier's, an expired entry is refused with diagnosticCode EXPIRED and nothing of
// it is reported, and a live one reads as before. The links are format 4 links of the protocol's
// identity press (software key fixtures: one identity key signs the head), signed under the same
// profile as this world's.
import { describe, expect, test } from 'bun:test';
import { encodeLinkUrl } from '@manifest/protocol/v2';
import { makeIdentityPress } from '../../../protocol/test/v2/identity-press';
import { v2World } from './support';

/** The world's clock starts at 2026-11-21T10:00:00Z and ticks a second per reading, so these are before and after it. */
async function entry(expiresAt: string) {
  const press = await makeIdentityPress();
  const published = await press.editions(await press.publication(7), 2, () => expiresAt);
  return encodeLinkUrl((await (await press.state(published)).link(2)) as never);
}

describe('link.inspect and adoption read the host clock', () => {
  test('an entry past its expiresAt is invalid with one EXPIRED diagnostic and nothing of the entry', async () => {
    const w = await v2World();
    const data = await w.data2('link.inspect', { input: { kind: 'url', url: await entry('2026-02-01T00:00:00.000Z') } });
    expect(data).toEqual({
      valid: false,
      publisherId: null,
      publicationId: null,
      headHash: null,
      size: null,
      sequence: null,
      editionId: null,
      publicationTitle: null,
      editionTitle: null,
      expiresAt: '2026-02-01T00:00:00.000Z',
      stages: { structure: 'passed', contentPolicy: 'passed' },
      diagnostics: [{ code: 'EXPIRED', message: 'This issue expired on 2026-02-01T00:00:00.000Z.', fieldPath: null, severity: 'error' }],
    });
  });

  test('the same entry with its expiresAt still ahead of the clock reads as valid', async () => {
    const w = await v2World();
    const data = await w.data2('link.inspect', { input: { kind: 'url', url: await entry('2030-02-01T00:00:00.000Z') } });
    expect(data).toMatchObject({ valid: true, sequence: 2, size: 2, editionTitle: 'Field Notes, edition 2' });
  });

  test('adopting an expired entry is refused as EXPIRED before anything else is read', async () => {
    const w = await v2World();
    const error = await w.error2('publication.adopt', { projectId: w.projectId, input: { kind: 'url', url: await entry('2026-02-01T00:00:00.000Z') } });
    expect(error).toMatchObject({ code: 'INVALID_ARGUMENT', diagnosticCode: 'EXPIRED' });
  });
});
