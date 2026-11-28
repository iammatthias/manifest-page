// SOFTWARE-KEY FIXTURES: the conformance corpus's version 1 bundle and links the protocol's identity press signs. Never a passkey.
// Release review findings L2 and L6 (factory/reviews/release-review-2026-11-23.md): one format (DESIGN 29.10).
import { expect, test } from 'bun:test';
import { inspectBundle, type Transport } from '@manifest/protocol';
import { encodeLinkFile, encodeLinkUrl } from '@manifest/protocol/v2';
import { runVerification, type ReaderSource } from '../src';
import { headOf, publicationLog } from '../../protocol/src/v2/build';
import { linkOf } from '../../protocol/src/v2/link';
import { recordHash2 } from '../../protocol/src/v2/types';
import { makeIdentityPress } from '../../protocol/test/v2/identity-press';
import { NOW } from '../../protocol/test/v2/press';
import { fixtureBytes, fixtureText } from './support/dom';
import { PROFILE } from './support/sign';

const verdict = async (source: ReaderSource) => {
  const { outcome } = await runVerification(source, { profile: PROFILE, now: NOW });
  return outcome.status === 'rejected' || outcome.status === 'content-rejected' ? `${outcome.status} ${outcome.error.code}` : outcome.status;
};

const v1Link = await fixtureText('valid.url.txt');
const v1File = await fixtureBytes('valid.manifest');

test('L2 precondition: the corpus link and file are valid version 1 bundles', async () => {
  for (const transport of [{ form: 'url', url: v1Link }, { form: 'file', bytes: v1File }] satisfies Transport[]) {
    const inspection = await inspectBundle(transport, { profile: PROFILE, contentPolicy: () => ({ ok: true }) });
    expect(inspection.status).toBe('verified');
  }
});

test('L2: the reader refuses a version 1 link as UNSUPPORTED_VERSION', async () => {
  expect(await verdict({ kind: 'url', url: v1Link })).toBe('rejected UNSUPPORTED_VERSION');
});

test('L2: the reader refuses a version 1 file as UNSUPPORTED_VERSION', async () => {
  expect(await verdict({ kind: 'file', bytes: v1File })).toBe('rejected UNSUPPORTED_VERSION');
});

/** A format 4 link of two editions, signed by the founding key, whose editions name `record` as their publication. */
async function linkNaming(record: object | null) {
  const press = await makeIdentityPress();
  const zine = await press.publication(7);
  const editions = await press.editions(zine, 2);
  if (record === null) return (await press.state(editions)).link(2);
  let previous: string | null = null;
  for (const e of editions) {
    e.publication = record as never;
    e.edition = { ...e.edition, publicationHash: await recordHash2(record as never), previous };
    previous = await recordHash2(e.edition);
  }
  const log = await publicationLog(editions.map((e) => e.edition));
  const publication = { ...zine, revision: 2, previous: await recordHash2(record as never) };
  const head = await headOf({ publication, revision: 2, log, createdAt: '2026-11-21T12:00:00.000Z' });
  return linkOf({ publisher: press.publisher, authorityChain: press.chains.founded, head, authorization: await press.signHead(head), publication }, log, editions[1]!);
}

test('L2 precondition: the same format 4 link over version 2 records verifies', async () => {
  expect(await verdict({ kind: 'url', url: await encodeLinkUrl(await linkNaming(null)) })).toBe('verified');
});

test('L2: a format 4 link whose editions name a version 1 PublicationRecord is refused', async () => {
  const zine = await (await makeIdentityPress()).publication(7);
  const v1 = { v: 1, kind: 'publication', publisherId: zine.publisherId, publicationId: zine.publicationId, seed: zine.seed, revision: 1, previous: null, title: 'Old v1 record', description: '', branding: zine.branding, rssEnabled: true };
  expect(await verdict({ kind: 'url', url: await encodeLinkUrl(await linkNaming(v1)) })).not.toBe('verified');
});

test('L6: a file whose pack byte is 3 is UNSUPPORTED_VERSION', async () => {
  const bytes = await encodeLinkFile(await linkNaming(null));
  bytes[0] = 3;
  expect(await verdict({ kind: 'file', bytes })).toBe('rejected UNSUPPORTED_VERSION');
});
