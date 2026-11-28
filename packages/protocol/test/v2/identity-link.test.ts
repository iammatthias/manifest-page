// Links (DESIGN 27.2, MP2-190): one identity key signs every publication's heads.
// SOFTWARE-KEY FIXTURES (identity-press.ts): the founding key is scalar 1, a second identity key scalar 9.
import { describe, expect, test } from 'bun:test';
import { decodeLinkTransport, encodeLinkFile, encodeLinkUrl, parseCanonicalLinkJson } from '../../src/v2/codec';
import { MEMBERS, packFrame, SHAPES } from '../../src/v2/frame';
import { headSigningRequest, inspectLink, parseLink, verifyHeadProof, verifyLink } from '../../src/v2/link';
import { PACK_FORMAT } from '../../src/v2/pack';
import { epochZeroHash, headCommitment, headHash } from '../../src/v2/types';
import { makeIdentityPress } from './identity-press';
import { makePress, NOW, PROFILE, standInPolicy, verdict } from './press';

const press = await makeIdentityPress();
const zine = await press.publication(7);
const notes = await press.publication(8, 'Notes');
const zineEditions = await press.editions(zine, 3);
const notesEditions = await press.editions(notes, 2);
const options = { profile: PROFILE, contentPolicy: standInPolicy, now: NOW };
const code = (result: Awaited<ReturnType<typeof inspectLink>>) => (result.status === 'rejected' || result.status === 'content-rejected' ? result.error.code : result.status);

describe('one identity key signs every publication', () => {
  test('two publications under the founding key verify, and each names the same publisher and signer', async () => {
    const a = await inspectLink({ form: 'url', url: await encodeLinkUrl(await (await press.state(zineEditions)).link(3)) }, options);
    const b = await inspectLink({ form: 'url', url: await encodeLinkUrl(await (await press.state(notesEditions)).link(1)) }, options);
    if (a.status !== 'verified' || b.status !== 'verified') throw new Error(`${code(a)} ${code(b)}`);
    expect(a.verified.head.publicationId).not.toBe(b.verified.head.publicationId);
    expect(a.verified.publisher.publisherId).toBe(b.verified.publisher.publisherId);
    expect(a.verified.signer).toEqual(press.publisher.foundingKey);
    expect(b.verified.signer).toEqual(press.publisher.foundingKey);
  });

  test('a second identity key signs once epoch 1 adds it, and the founding key still does', async () => {
    expect(await verdict(await (await press.state(zineEditions, { signer: press.second, authorityChain: press.chains.added })).link(2))).toBe('verified');
    expect(await verdict(await (await press.state(notesEditions, { authorityChain: press.chains.added })).link(2))).toBe('verified');
    expect(await verdict(await (await press.state(zineEditions, { authorityChain: press.chains.approved })).link(1))).toBe('verified');
  });

  test('verifyLink reports the last epoch as the authority and the key that signed', async () => {
    const link = parseLink(JSON.parse(JSON.stringify(await (await press.state(zineEditions, { signer: press.second, authorityChain: press.chains.retired })).link(3))));
    const verified = await verifyLink(link, PROFILE);
    expect(verified.authority.body.epoch).toBe(2);
    expect(verified.signer.keyId).toBe(press.second.keyId);
    expect(verified.realPasskeyCeremonyValidated).toBe(false);
  });
});

describe('the head proof key MUST be active in the last epoch of the key history', () => {
  test('a key retired by the chain the link carries is INVALID_AUTHORITY; under the chain before the retirement it verifies', async () => {
    const before = await (await press.state(zineEditions, { authorityChain: press.chains.added })).link(3);
    const after = await (await press.state(zineEditions, { authorityChain: press.chains.retired })).link(3);
    expect(await verdict(before)).toBe('verified');
    expect(await verdict(after)).toBe('INVALID_AUTHORITY');
    expect(await verdict(await (await press.state(zineEditions, { signer: press.second, authorityChain: press.chains.retired })).link(3))).toBe('verified');
  });

  test("another publisher's key, and a key never in the history, are INVALID_AUTHORITY", async () => {
    expect(await verdict(await (await press.state(zineEditions, { signer: await press.keyAt(5n) })).link(1))).toBe('INVALID_AUTHORITY');
    expect(await verdict(await (await press.state(zineEditions, { signer: await press.keyAt(2n) })).link(1))).toBe('INVALID_AUTHORITY');
  });

  test('a key the link’s chain has not added yet is INVALID_AUTHORITY', async () => {
    expect(await verdict(await (await press.state(zineEditions, { signer: press.second })).link(1))).toBe('INVALID_AUTHORITY');
  });

  test("another of MP2-190's purposes is INVALID_PROOF, and a purpose outside them is SCHEMA_INVALID", async () => {
    const s = await press.state(zineEditions);
    const link = await s.link(2);
    for (const purpose of ['snapshot', 'authority', 'key-accept']) expect(await verdict({ ...link, authorization: await press.signHead(s.head, press.founding, purpose) })).toBe('INVALID_PROOF');
    // author-head is section 22's withdrawn purpose.
    for (const purpose of ['author-head', 'head']) expect(await verdict({ ...link, authorization: await press.signHead(s.head, press.founding, purpose) })).toBe('SCHEMA_INVALID');
  });

  test('verifyHeadProof returns the key, and refuses one the epoch does not hold with its pointer', async () => {
    const s = await press.state(zineEditions);
    const link = parseLink(JSON.parse(JSON.stringify(await s.link(1))));
    const { authority } = await verifyLink(link, PROFILE);
    const epochZero = await epochZeroHash(link.authorityChain);
    expect(await verifyHeadProof(s.head, link.authorization, epochZero, authority, PROFILE)).toEqual(press.publisher.foundingKey);
    const stranger = await press.signHead(s.head, await press.keyAt(2n));
    const error = await verifyHeadProof(s.head, stranger, epochZero, authority, PROFILE).catch((e) => e);
    expect([error.code, error.fieldPath]).toEqual(['INVALID_AUTHORITY', '/authorization/keyId']);
  });

  test('headSigningRequest commits to the head under epoch 0 with purpose publication-head', async () => {
    const s = await press.state(zineEditions);
    const epochZero = await epochZeroHash(press.chains.founded);
    const request = await headSigningRequest(s.head, epochZero, press.founding.keyId, 'A'.repeat(43));
    expect(request.purpose).toBe('publication-head');
    expect(request.commitmentHash).toBe(await headCommitment(epochZero, s.head));
    expect(request.commitmentHash).not.toBe(await headHash(s.head));
    expect(request.challenge).toBeInstanceOf(Uint8Array);
  });
});

describe('a link travels in pack format 4', () => {
  test('a URL and a file decode back to the same link; the pack starts with byte 4', async () => {
    const link = await (await press.state(zineEditions)).link(3);
    const file = await encodeLinkFile(link);
    expect([file[0], PACK_FORMAT]).toEqual([4, 4]);
    const url = await encodeLinkUrl(link);
    expect(parseLink(parseCanonicalLinkJson(await decodeLinkTransport({ form: 'url', url })))).toEqual(link);
    expect(code(await inspectLink({ form: 'file', bytes: file }, options))).toBe('verified');
  });

  test('a pack whose first byte is 3 is UNSUPPORTED_VERSION, as a file and as a URL', async () => {
    const file = await encodeLinkFile(await (await press.state(zineEditions)).link(1));
    const three = new Uint8Array([3, ...file.subarray(1)]);
    expect(code(await inspectLink({ form: 'file', bytes: three }, options))).toBe('UNSUPPORTED_VERSION');
    expect(code(await inspectLink({ form: 'url', url: `https://manifest.page/read#v=2&p=${Buffer.from(three).toString('base64url')}` }, options))).toBe('UNSUPPORTED_VERSION');
  });

  test('the frame tables: 73 members and 25 shapes, the link at shape 23, a head with deleted at shape 24', () => {
    expect(MEMBERS.length).toBe(73);
    expect(MEMBERS.at(-1)).toBe('deleted');
    expect(SHAPES.length).toBe(25);
    expect(SHAPES[23]).toEqual(['authorityChain', 'authorization', 'head', 'kind', 'path', 'records', 'v']);
    expect(SHAPES[24]).toEqual(['createdAt', 'deleted', 'kind', 'publicationHash', 'publicationId', 'publisherId', 'revision', 'root', 'size', 'v']);
  });

  test('the head proof travels derived: its clientDataJSON, authenticatorData and signature take their short forms', async () => {
    const link = await (await press.state(zineEditions)).link(3);
    const derived = (await packFrame(link as never)).length;
    const whole = (await packFrame(link as never, { derive: 'hashes' })).length;
    expect(whole - derived).toBeGreaterThan(100);
  });

  test('size: a one-edition link of the test press is 428 bytes, 604 URL characters (software-key fixtures)', async () => {
    const published = await (await makePress()).editions(1);
    // A fresh press, so its signature labels, and so its bytes, are the ones measured.
    const link = await (await (await makeIdentityPress()).state(published)).link(1);
    expect(await verdict(link)).toBe('verified');
    expect([(await encodeLinkFile(link)).length, (await encodeLinkUrl(link)).length]).toEqual([428, 604]);
  });
});
