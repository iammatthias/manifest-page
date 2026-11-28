// SOFTWARE-KEY FIXTURES: the identity press's deterministic keys. Never a passkey.
// Saves release review finding L1 (factory/reviews/release-review-2026-11-23.md): an accepted limit with no format fix, pinned as today's behaviour.
// The press's key history: epoch 0 founds with key F, epoch 1 adds S, epoch 2 retires F.
import { expect, test } from 'bun:test';
import type { AuthorityCertificate, KeyDescriptor } from '../../src/records';
import { headOf, publicationLog } from '../../src/v2/build';
import { linkOf } from '../../src/v2/link';
import { recordHash2, type PublicationRecord2 } from '../../src/v2/types';
import { makeIdentityPress } from './identity-press';
import { modelSigner } from './model';
import { inspectJson, verdict, type FixtureDescriptor } from './press';

const press = await makeIdentityPress();
const zine = await press.publication(7);
const IN_2031 = Date.parse('2031-07-01T00:00:00.000Z');

/** A link of four new entries of `record`, head `revision` dated `createdAt`, signed by `signer` under `chain`. */
async function headLink(record: PublicationRecord2, chain: AuthorityCertificate[], signer: FixtureDescriptor, revision: number, createdAt: string) {
  const editions = await press.editions(record, 4);
  const log = await publicationLog(editions.map((e) => e.edition));
  const head = await headOf({ publication: record, revision, log, createdAt });
  return linkOf({ publisher: press.publisher, authorityChain: chain, head, authorization: await press.signHead(head, signer), publication: record }, log, editions[3]!);
}

const shown = async (link: Awaited<ReturnType<typeof headLink>>, now?: number) => {
  const result = await inspectJson(link, now === undefined ? {} : { now });
  if (result.status !== 'verified') throw new Error(`expected verified, got ${result.status}`);
  return { publisherId: result.verified.publisher.publisherId, epoch: result.verified.authority.body.epoch };
};

test('L1 (accepted, no format fix): control, a head the retired key signs under the full key history is INVALID_AUTHORITY', async () => {
  expect(await verdict(await headLink(zine, press.chains.retired, press.founding, 9999, '2031-06-02T00:00:00.000Z'), { now: IN_2031 })).toBe('INVALID_AUTHORITY');
});

test('L1 (accepted, no format fix): the retired key signs a new head under the history cut before its retirement, and it verifies under the same fingerprint', async () => {
  const real = await shown(await headLink(zine, press.chains.retired, press.second, 4, '2026-11-21T12:00:00.000Z'));
  const forged = await shown(await headLink(zine, press.chains.added, press.founding, 9999, '2031-06-02T00:00:00.000Z'), IN_2031);
  expect(forged).toEqual({ publisherId: real.publisherId, epoch: 1 });
  expect(real.epoch).toBe(2);
});

test('L1 (accepted, no format fix): a longer key history forged from the retired key verifies, with a higher key list number than the real one', async () => {
  const { prove } = await modelSigner();
  const raw = (keyId: string) => Buffer.from(keyId, 'base64url');
  const descriptor = (k: KeyDescriptor) => ({ keyId: k.keyId, credentialId: k.credentialId, publicKey: k.publicKey });
  async function next(previous: AuthorityCertificate, keys: FixtureDescriptor[], approver: FixtureDescriptor, added: FixtureDescriptor[], createdAt: string): Promise<AuthorityCertificate> {
    const body = { ...previous.body, epoch: previous.body.epoch + 1, previous: await recordHash2(previous.body), activeKeys: keys.map(descriptor).sort((a, b) => Buffer.compare(raw(a.keyId), raw(b.keyId))), createdAt };
    const commitment = await recordHash2(body);
    const approvals = [await prove(approver.fixture, approver.keyId, 'authority', commitment, `forged ${body.epoch}`), ...(await Promise.all(added.map((k) => prove(k.fixture, k.keyId, 'key-accept', commitment, `forged accept ${body.epoch}`))))];
    return { body, approvals };
  }
  const [a1, a2] = [await press.keyAt(77n), await press.keyAt(78n)];
  const e1 = await next(press.chains.founded[0]!, [press.founding, a1], press.founding, [a1], '2030-01-01T00:00:00.000Z');
  const e2 = await next(e1, [a1, a2], a1, [a2], '2031-01-01T00:00:00.000Z');
  const e3 = await next(e2, [a2], a2, [], '2031-02-01T00:00:00.000Z');
  const forged = await shown(await headLink(await press.publication(3, 'Victim zine'), [press.chains.founded[0]!, e1, e2, e3], a2, 2, '2031-06-02T00:00:00.000Z'), IN_2031);
  expect(forged).toEqual({ publisherId: press.publisher.publisherId, epoch: 3 });
});

test('L1 (accepted, no format fix): no date is checked, so a head dated years before its signing key existed verifies', async () => {
  expect(await verdict(await headLink(zine, press.chains.retired, press.second, 2, '2000-01-01T00:00:00.000Z'))).toBe('verified');
});
