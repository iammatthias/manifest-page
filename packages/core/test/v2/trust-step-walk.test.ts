// The unproven step cannot be walked without a real signature (DESIGN 29.7, MP2-214; fix review 3 found it
// sound, and this keeps its run). SYNTHETIC: software keys stand in for passkeys, and a synthetic PRF output per
// software credential stands in for a passkey's PRF (./session.ts). Nothing here is device evidence.
//
// Format 8 (DESIGN 32.19, 32.20): a value whose body was edited by a party with no key fails its tag and is refused
// whole. A head revision far above every signature is content only a writer of bad bytes makes, so the step is reached
// here through a party that HOLDS the passkey's key (32.19 part 6, theft by script): `keyHolder` below.
import { expect, test } from 'bun:test';
import { encodeBase64Url } from '@manifest/protocol';
import { deriveValueKey, sealValue, valueMacInput } from '@manifest/protocol/v2';
import { encodeCbor, type CborValue } from '../../../protocol/src/v2/cbor';
import { deflateRaw } from '../../../protocol/src/v2/deflate';
import { DICTIONARY_1 } from '../../../protocol/src/v2/dictionary';
import { UNPROVEN_REVISION_MAX, UNPROVEN_STEP } from '../../src/v2/revision';
import { softwarePrfOutput } from './session';
import { commitWith, identityBlob, identityValue, publishNext2, secondBrowser, v2World } from './support';
import { bodyOf, bytesOfBody, copyOf, itemOf, list, merge, rowOf, started, type Browser } from './trust-support';

/** `body` sealed under the synthetic key of the passkey `credentialId`: what a party holding that passkey's key writes (32.19 part 6). */
async function sealBody(body: CborValue, credentialId: string) {
  const key = await deriveValueKey(await softwarePrfOutput(credentialId));
  const previous = new Uint8Array(32);
  const stream = deflateRaw(encodeCbor(body), DICTIONARY_1);
  return encodeBase64Url(sealValue(key.keyCheck, previous, await key.tag(valueMacInput(key.keyCheck, previous, stream)), stream));
}

/**
 * The honest value `bytes` on `credentialId` with row `index`'s head revision set to `revision` and its `vouchers` dropped,
 * so the head is unsigned input (32.4). `keep`: the proof slot (proof or base) is kept as it is; else it is emptied.
 * `by`: 'holder' seals the body under the passkey's key; 'provider' keeps the honest envelope, so the tag fails.
 */
async function headRevision(bytes: string, credentialId: string, index: number, revision: number, keep: boolean, by: 'holder' | 'provider') {
  const body = await bodyOf(bytes, credentialId);
  const row = body[1]![index] as CborValue[];
  (row[0] as CborValue[])[0] = revision;
  if (!keep) row[3] = null;
  row[6] = null;
  return by === 'holder' ? sealBody(body, credentialId) : bytesOfBody(body, bytes);
}

const save = async (b: Browser, key: Parameters<typeof commitWith>[1]) => {
  const prepared = await b.data2('value.prepareSave', { projectId: b.projectId });
  if (prepared.ceremony) await commitWith(b, key, prepared.ceremony);
};

async function setup() {
  const a = await v2World();
  const credentialId = a.session.credentialId;
  const zine = await started(a, a.authenticator, 'Zine', 'A1');
  await save(a, a.authenticator);
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  // A key holder puts the head at the bound with no proof; B takes it unsigned, signs over it and saves.
  const planted = await merge(b, await headRevision(identityBlob(a)!, credentialId, rowOf(await identityValue(a), zine.publicationId), UNPROVEN_REVISION_MAX, false, 'holder'));
  expect(planted.ok && planted.data.outcome).toBe('merged');
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ revision: UNPROVEN_REVISION_MAX, standing: 'unsigned' });
  await commitWith(b, a.authenticator, (await b.data2('publication.prepareSign', { projectId: b.projectId, publicationId: zine.publicationId })).ceremony!);
  await save(b, a.authenticator);
  // B publishes: the value now holds a head with no proof over B's signed head as its base.
  await publishNext2(b, a.authenticator, zine.publicationId, 'B2');
  return { a, zine, credentialId };
}

test('values that keep the real proven base move an unproven head at most one step past the newest signature (planted by a key holder, 32.19 part 6)', async () => {
  const { a, zine, credentialId } = await setup();
  const value = identityBlob(a)!;
  const row = rowOf(await identityValue(a), zine.publicationId);
  const signed = UNPROVEN_REVISION_MAX + 1;
  const keepBase = (revision: number) => headRevision(value, credentialId, row, revision, true, 'holder');
  /** A browser that holds nothing reads the value with its head revision planted; the revision it then holds, past the signed one. */
  const taken = async (planted: number) => {
    const fresh = await secondBrowser(a);
    await merge(fresh, await keepBase(planted));
    const held = (await itemOf(fresh, zine.publicationId))?.log?.revision ?? null;
    return held === null ? null : held - signed;
  };
  expect(await taken(signed + UNPROVEN_STEP)).toBe(UNPROVEN_STEP);
  expect(await taken(signed + 2 * UNPROVEN_STEP)).not.toBe(2 * UNPROVEN_STEP);
  expect(await taken(signed + 2 * UNPROVEN_STEP + 1)).not.toBe(2 * UNPROVEN_STEP + 1);
  // A browser that took one step is not moved a second by the same base: no signature was made in between.
  const d = await secondBrowser(a);
  await merge(d, await keepBase(signed + UNPROVEN_STEP));
  expect((await itemOf(d, zine.publicationId))!.log).toMatchObject({ standing: 'unsigned' });
  await merge(d, await keepBase(signed + 2 * UNPROVEN_STEP));
  expect((await itemOf(d, zine.publicationId))!.log!.revision - signed).toBe(UNPROVEN_STEP);
});

test('a party with no key cannot walk the step at all: its edited value is refused whole (32.19)', async () => {
  // The same plant as above, by the provider. Rule 2 of the switch: it holds no key, so the tag fails and nothing is taken.
  const { a, zine, credentialId } = await setup();
  const value = identityBlob(a)!;
  const row = rowOf(await identityValue(a), zine.publicationId);
  const fresh = await secondBrowser(a);
  const merged = await merge(fresh, await headRevision(value, credentialId, row, UNPROVEN_REVISION_MAX + 1 + UNPROVEN_STEP, true, 'provider'));
  expect(merged.ok && merged.data).toMatchObject({ outcome: 'refused', reason: 'unvouched', added: 0, changed: 0 });
  expect(await list(fresh)).toEqual([]);
  expect(await copyOf(fresh)).toBe('ahead');
});
