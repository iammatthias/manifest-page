// Saves release-review finding S3 (2026-11-23); SYNTHETIC evidence: software keys from ./support.ts and a synthetic PRF
// output per software credential (./session.ts), not a passkey.
// A ceremony refused after its get() reported `written: true` leaves the passkey holding a value this
// browser never committed, so the copy of this browser's passkey must not stay `current`. Each
// refusal below happens before `wroteUncommitted` runs. Setup and the refusal are asserted in a
// passing test; only each final claim is `test.failing`, and it compares a value `beforeAll` sets,
// so a broken setup leaves it undefined and turns the expected failure red.
import { beforeAll, describe, expect, test } from 'bun:test';
import type { ApiError, Ceremony, HeadCeremony } from '../../src';
import { blobs, identityBlob, perform, publishNext2, ready2, v2World, type World2 } from './support';

type Observed = { before: string; refusal: ApiError; after: string; write: string | null; committed: string | null };

const copyOf = async (w: World2) => (await w.data2('identity.read', { projectId: w.projectId })).passkey;

/** A world whose first edition was published with `written: true`, so the copy is `current`, and a second draft to prepare. */
async function published() {
  const w = await v2World();
  const { publicationId } = await w.publication('Zine');
  await publishNext2(w, w.authenticator, publicationId, 'Z1');
  const draft = await w.draft(publicationId, '# Z2\n\nZ2.', 'Z2');
  return { w, publicationId, draft };
}

/**
 * The tap on `ceremony` as the host makes it (DESIGN 32.18 N1): its prepared write is sealed and the passkey takes it,
 * then `commit` is sent and refused, then the host notes a write that was not committed. Returns what the passkey holds
 * now (`write`), what it held from the last commit before (`committed`), the refusal, and the copy core states right
 * after it (`after`), before the host's session ends.
 */
async function tapThenRefused(w: World2, ceremony: Ceremony, commit: () => Promise<ApiError>) {
  const committed = identityBlob(w);
  const write = ceremony.write === null ? null : await w.session.seal(ceremony.write);
  if (write !== null) blobs.set(ceremony.credentialId, write);
  const refusal = await commit();
  // The copy as core states it after the refused commit, before the host notes the write and ends its session.
  const after = await copyOf(w);
  w.session.noteWrite(ceremony.write, true, false);
  return { refusal, write, committed, after };
}

/** edition.publish of `preparationId` under `ceremony`, the tap having written: the refusal. */
const publishWritten = async (w: World2, preparationId: string, ceremony: HeadCeremony) =>
  tapThenRefused(w, ceremony, async () => w.error2('edition.publish', { projectId: w.projectId, preparationId, ceremonyId: ceremony.ceremonyId, proof: await perform(w.authenticator, ceremony), written: true }));

function setupHolds(observed: () => Observed | undefined, diagnosticCode: string) {
  const o = observed()!;
  expect(o.write).not.toBeNull();
  // The get() wrote a value other than the one this browser last committed.
  expect(o.write).not.toBe(o.committed);
  expect(o.before).toBe('current');
  expect(o.refusal).toMatchObject({ code: 'STALE_PREPARATION', diagnosticCode });
}

describe('S3: edition.publish of a ceremony a second edition.prepare replaced (edition.ts:370)', () => {
  let observed: Observed | undefined;
  beforeAll(async () => {
    const { w, draft } = await published();
    const first = await ready2(w, draft.id);
    const second = await ready2(w, draft.id);
    expect(second.ceremony.ceremonyId).not.toBe(first.ceremony.ceremonyId);
    const before = await copyOf(w);
    const tapped = await publishWritten(w, first.preparationId, first.ceremony);
    observed = { before, ...tapped };
  });
  test('S3: setup: the copy is current before the commit, and the replaced ceremony is refused', () => setupHolds(() => observed, 'ceremony-not-found'));
  test('S3: a refused publish after a written get() leaves the copy not current', () => {
    expect(observed?.after).not.toBe('current');
  });
});

describe('S3: edition.publish of a discarded preparation (edition.ts:368)', () => {
  let observed: Observed | undefined;
  beforeAll(async () => {
    const { w, draft } = await published();
    const prepared = await ready2(w, draft.id);
    expect(await w.data2('edition.discardPreparation', { projectId: w.projectId, preparationId: prepared.preparationId })).toEqual({ discarded: true });
    const before = await copyOf(w);
    const tapped = await publishWritten(w, prepared.preparationId, prepared.ceremony);
    observed = { before, ...tapped };
  });
  test('S3: setup: the copy is current after the discard, and the publish is refused', () => setupHolds(() => observed, 'preparation-discarded'));
  test('S3: a refused publish of a discarded preparation after a written get() leaves the copy not current', () => {
    expect(observed?.after).not.toBe('current');
  });
});

describe('S3: edition.publish under the ceremony of another preparation (edition.ts:371)', () => {
  let observed: Observed | undefined;
  beforeAll(async () => {
    const { w, draft } = await published();
    const { publicationId: other } = await w.publication('Notes');
    const otherDraft = await w.draft(other, '# N1\n\nN1.', 'N1');
    const mine = await ready2(w, draft.id);
    const theirs = await ready2(w, otherDraft.id);
    const before = await copyOf(w);
    // The tap answered (and wrote) the other preparation's ceremony; the commit names this preparation.
    const tapped = await publishWritten(w, mine.preparationId, theirs.ceremony);
    observed = { before, ...tapped };
  });
  test('S3: setup: the copy is current before the commit, and the mismatched ceremony is refused', () => setupHolds(() => observed, 'ceremony-of-another-preparation'));
  test('S3: a refused publish under another preparation’s written ceremony leaves the copy not current', () => {
    expect(observed?.after).not.toBe('current');
  });
});

describe('S3: ceremony.commit of a save a second value.prepareSave replaced (publication.ts:246)', () => {
  let observed: Observed | undefined;
  beforeAll(async () => {
    const { w } = await published();
    const first = (await w.data2('value.prepareSave', { projectId: w.projectId })).ceremony!;
    const second = (await w.data2('value.prepareSave', { projectId: w.projectId })).ceremony!;
    expect(first.kind).toBe('save');
    expect(second.ceremonyId).not.toBe(first.ceremonyId);
    const before = await copyOf(w);
    const tapped = await tapThenRefused(w, first, async () => w.error2('ceremony.commit', { projectId: w.projectId, ceremonyId: first.ceremonyId, proof: await perform(w.authenticator, first), written: true }));
    observed = { before, ...tapped };
  });
  test('S3: setup: the copy is current before the commit, and the replaced save is refused', () => setupHolds(() => observed, 'ceremony-not-found'));
  test('S3: a refused save after a written get() leaves the copy not current', () => {
    expect(observed?.after).not.toBe('current');
  });
});

describe('S3: ceremony.commit of a sign a second publication.prepareSign replaced (publication.ts:246)', () => {
  let observed: Observed | undefined;
  beforeAll(async () => {
    const { w, publicationId } = await published();
    const local = (await w.data2('publication.list', { projectId: w.projectId, cursor: null, limit: 50 })).items.find((i) => i.log !== null)!.publication!;
    await w.data2('publication.update', { projectId: w.projectId, publicationId, expectedRevision: local.settingsRevision, title: 'Zine renamed', description: local.description, branding: local.branding });
    const first = (await w.data2('publication.prepareSign', { projectId: w.projectId, publicationId })).ceremony!;
    const second = (await w.data2('publication.prepareSign', { projectId: w.projectId, publicationId })).ceremony!;
    expect(second.ceremonyId).not.toBe(first.ceremonyId);
    const before = await copyOf(w);
    const tapped = await tapThenRefused(w, first, async () => w.error2('ceremony.commit', { projectId: w.projectId, ceremonyId: first.ceremonyId, proof: await perform(w.authenticator, first), written: true }));
    observed = { before, ...tapped };
  });
  test('S3: setup: the copy is current after the rename, and the replaced sign is refused', () => setupHolds(() => observed, 'ceremony-not-found'));
  test('S3: a refused sign after a written get() leaves the copy not current', () => {
    expect(observed?.after).not.toBe('current');
  });
});
