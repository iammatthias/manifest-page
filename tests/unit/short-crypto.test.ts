// Short-link keys, ciphertexts, slugs and listing proofs (DESIGN 34.1, 34.3, 34.13, 34.14 item 1).
// The vectors are frozen: they were checked against Node's own HKDF and AES-GCM, so a change to an
// info string, the input order, the additional data or the byte layout fails here.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { encodeBase64Url } from '../../packages/protocol/src';
import { decryptIssue, digestOf, encryptIssue, listSecrets, newKey, randomSlug, unwrapKey, wrapKey } from '../../apps/web/src/short/crypto';
import { parseListingProof, verifyListing } from '../../apps/web/src/short/proof';
import { challengeJson, isFragmentKey, isSlug, SLUG, type ListingProof, type Op } from '../../apps/web/src/short/shape';
import { WORDS } from '../../apps/web/src/short/words';
import { render, RESERVED, SOURCE, SOURCE_SHA256, TARGET, vocabulary } from '../../factory/short-words/generate';
import { anyId, ENVIRONMENT, signer, type Signer } from './short-fixtures';

const SEED = encodeBase64Url(new Uint8Array(32).map((_, i) => i));
const IDENTITY = encodeBase64Url(new Uint8Array(32).map((_, i) => 255 - i));
const ISSUE_KEY = new Uint8Array(16).fill(7);
const NONCE = new Uint8Array(12).fill(9);
const SLUG_A = 'apple-brick-cloud';

describe('frozen vectors', () => {
  test('the list key and locator: HKDF-SHA-256 over seed ‖ publicationIdentity, empty salt, their two info strings', async () => {
    const { listKey, locator } = await listSecrets(SEED, IDENTITY);
    expect(encodeBase64Url(listKey)).toBe('x2GYdToSieR1DRJH8zP3EQ');
    expect(locator).toBe('6_fJErUpQ2-Sis0UyHkWaSWb7ui8mQdTC_7PIbKLG-w');
  });

  test('an issue ciphertext is nonce ‖ AES-128-GCM ‖ tag under its slug', async () => {
    expect(encodeBase64Url(await encryptIssue(ISSUE_KEY, SLUG_A, 'v=2&p=AAAA', NONCE))).toBe('CQkJCQkJCQkJCQkJ1JNYdynojepLIN-1JMPraxMdkz1e8DbfKZE');
  });

  test('a wrapped key is exactly 44 bytes under the list key', async () => {
    const { listKey } = await listSecrets(SEED, IDENTITY);
    const wrapped = await wrapKey(listKey, SLUG_A, ISSUE_KEY, NONCE);
    expect(wrapped.length).toBe(44);
    expect(encodeBase64Url(wrapped)).toBe('CQkJCQkJCQkJCQkJbqbPR2xOsYYTIiDZ8Y3ZLAGy9Fy0DPaXsmf64P57190');
  });

  test('the seed and the identity must each be 32 bytes', async () => {
    await expect(listSecrets(encodeBase64Url(new Uint8Array(31)), IDENTITY)).rejects.toThrow();
  });
});

describe('ciphertexts open only with their key under their slug', () => {
  test('round trip, then a wrong key, another slug and a changed byte each fail', async () => {
    const key = newKey();
    const sealed = await encryptIssue(key, SLUG_A, 'v=2&p=BBBB');
    expect(await decryptIssue(key, SLUG_A, sealed)).toBe('v=2&p=BBBB');
    expect(await decryptIssue(newKey(), SLUG_A, sealed)).toBeNull();
    expect(await decryptIssue(key, 'apple-brick-cloudy', sealed)).toBeNull();
    const changed = sealed.slice();
    changed[20]! ^= 1;
    expect(await decryptIssue(key, SLUG_A, changed)).toBeNull();
    // Each encryption has its own nonce.
    expect(encodeBase64Url(await encryptIssue(key, SLUG_A, 'x'))).not.toBe(encodeBase64Url(await encryptIssue(key, SLUG_A, 'x')));
  });

  test('a wrapped key does not unwrap under another slug: a swapped wrapped key opens nothing', async () => {
    const listKey = newKey();
    const wrapped = await wrapKey(listKey, SLUG_A, ISSUE_KEY);
    expect(await unwrapKey(listKey, SLUG_A, wrapped)).toEqual(ISSUE_KEY);
    expect(await unwrapKey(listKey, 'other-brick-cloud', wrapped)).toBeNull();
  });
});

describe('slugs (34.1)', () => {
  test('the vocabulary is the checked-in EFF list, filtered by its rules, and the generated file is current', () => {
    const source = readFileSync(SOURCE);
    expect(createHash('sha256').update(source).digest('hex')).toBe(SOURCE_SHA256);
    expect(readFileSync(TARGET, 'utf8')).toBe(render(vocabulary(source.toString('utf8'))));
  });

  test('every word is 3 to 9 lowercase letters, distinct and not reserved; capacity is the count cubed', () => {
    expect(WORDS.every((word) => /^[a-z]{3,9}$/.test(word))).toBe(true);
    expect(new Set(WORDS).size).toBe(WORDS.length);
    expect(WORDS.some((word) => RESERVED.includes(word))).toBe(false);
    console.log(`short-link vocabulary: ${WORDS.length} words, ${WORDS.length ** 3} three-word slugs`);
    expect(WORDS.length).toBe(7_772);
  });

  test('a random slug matches the grammar; the grammar refuses anything else', () => {
    for (let i = 0; i < 200; i++) expect(SLUG.test(randomSlug())).toBe(true);
    for (const bad of ['api', 'ab-cde-fgh', 'Apple-brick-cloud', 'apple-brick', 'apple-brick-cloud-dust', 'apple_brick_cloud', 'apple-brick-cloud/', 'applebrickcloudy-a-b', '%61pple-brick-cloud']) expect(isSlug(bad)).toBe(false);
  });

  test('the fragment key is exactly 22 Base64url characters of 16 bytes', () => {
    expect(isFragmentKey(encodeBase64Url(newKey()))).toBe(true);
    expect(isFragmentKey(encodeBase64Url(newKey()) + 'A')).toBe(false);
    expect(isFragmentKey('x2GYdToSieR1DRJH8zP3E=')).toBe(false);
    // 22 characters whose last one carries bits past 16 bytes are not canonical.
    expect(isFragmentKey('x2GYdToSieR1DRJH8zP3EB')).toBe(false);
  });
});

describe('listing proofs: the reader checks the whole assertion and both digests (34.13, 34.14 item 1)', () => {
  const profile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page', environment: ENVIRONMENT };
  const NONCE_TOKEN = `${'n'.repeat(32)}.${'m'.repeat(42)}k`;
  const locator = anyId();

  async function listed(who: Signer, publisher: string, slug = randomSlug(), kind: 'list-issue' | 'put-issue' = 'list-issue') {
    const ciphertext = crypto.getRandomValues(new Uint8Array(100));
    const wrappedKey = crypto.getRandomValues(new Uint8Array(44));
    const op: Op =
      kind === 'list-issue'
        ? { kind, slug, locator, ciphertext: await digestOf(ciphertext), wrappedKey: await digestOf(wrappedKey), listGeneration: 1 }
        : { kind, slug, ciphertext: await digestOf(ciphertext), expiresAt: null, locator, wrappedKey: await digestOf(wrappedKey), listGeneration: 1 };
    const challenge = challengeJson({ purpose: 'short-write', v: 1, environment: ENVIRONMENT, publisher, keyId: who.key.keyId, nonce: NONCE_TOKEN, op });
    const proof: ListingProof = { challenge, ...(await who.assert(challenge)) };
    return { item: { slug, locator, ciphertext, wrappedKey }, proof };
  }

  const child = (publisher: string, keys: Signer[]) => ({
    head: { publisherId: publisher },
    authority: { keys: new Map(keys.map((k) => [k.key.keyId, { keyId: k.key.keyId, credentialId: 'x', publicKey: { alg: 'ES256', crv: 'P-256', x: k.key.x, y: k.key.y } }])) },
  }) as never;

  test('a genuine listing passes, from list-issue and from a listed put', async () => {
    const who = await signer();
    const publisher = anyId();
    for (const kind of ['list-issue', 'put-issue'] as const) {
      const { item, proof } = await listed(who, publisher, randomSlug(), kind);
      expect(parseListingProof(JSON.parse(JSON.stringify(proof)))).toEqual(proof);
      expect(await verifyListing(proof, item, child(publisher, [who]), profile)).toBe(true);
    }
  });

  test('substitutions fail: another edition under the same wrapped key, another wrapped key, another slug or locator', async () => {
    const who = await signer();
    const publisher = anyId();
    const { item, proof } = await listed(who, publisher);
    const other = crypto.getRandomValues(new Uint8Array(100));
    expect(await verifyListing(proof, { ...item, ciphertext: other }, child(publisher, [who]), profile)).toBe(false);
    expect(await verifyListing(proof, { ...item, wrappedKey: crypto.getRandomValues(new Uint8Array(44)) }, child(publisher, [who]), profile)).toBe(false);
    expect(await verifyListing(proof, { ...item, slug: randomSlug() }, child(publisher, [who]), profile)).toBe(false);
    expect(await verifyListing(proof, { ...item, locator: anyId() }, child(publisher, [who]), profile)).toBe(false);
  });

  test("an invited publisher cannot list someone else's issue: the child's publisher and final-epoch keys decide", async () => {
    const who = await signer();
    const intruder = await signer();
    const publisher = anyId();
    const { item, proof } = await listed(intruder, anyId());
    expect(await verifyListing(proof, item, child(publisher, [who]), profile)).toBe(false);
    // The intruder claims the child's publisher but signs with a key outside its final epoch.
    const claimed = await listed(intruder, publisher);
    expect(await verifyListing(claimed.proof, claimed.item, child(publisher, [who]), profile)).toBe(false);
  });

  test('a challenge that is not canonical, a changed signature, or one made on another origin fails', async () => {
    const who = await signer();
    const publisher = anyId();
    const { item, proof } = await listed(who, publisher);
    // Signed as it stands: only its form is wrong.
    const spaced = proof.challenge.replace('{', '{ ');
    expect(await verifyListing({ challenge: spaced, ...(await who.assert(spaced)) }, item, child(publisher, [who]), profile)).toBe(false);
    const signature = proof.signature.slice(0, -2) + (proof.signature.endsWith('AA') ? 'AB' : 'AA');
    expect(await verifyListing({ ...proof, signature }, item, child(publisher, [who]), profile)).toBe(false);
    const elsewhere = { challenge: proof.challenge, ...(await who.assert(proof.challenge, { origin: 'https://studio.staging.manifest.page' })) };
    expect(await verifyListing(elsewhere, item, child(publisher, [who]), profile)).toBe(false);
  });

  test("a signed challenge the environment's own Worker would not have built fails: another environment, no nonce, a nonce of another form, an extra member", async () => {
    const who = await signer();
    const publisher = anyId();
    const { item, proof } = await listed(who, publisher);
    const genuine = JSON.parse(proof.challenge) as Record<string, unknown>;
    const { nonce: _, ...bare } = genuine;
    // The same bytes as NONCE_TOKEN, in an encoding no Worker writes: the last character has an unused bit set.
    const loose = { ...genuine, nonce: `${NONCE_TOKEN.slice(0, -1)}l` };
    for (const changed of [{ ...genuine, environment: 'staging' }, bare, loose, { ...genuine, nonce: 'n' }, { ...genuine, note: 'x' }]) {
      const challenge = challengeJson(changed as never);
      expect([changed, await verifyListing({ challenge, ...(await who.assert(challenge)) }, item, child(publisher, [who]), profile)]).toEqual([changed, false]);
    }
    expect(await verifyListing(proof, item, child(publisher, [who]), { ...profile, environment: 'staging' })).toBe(false);
  });

  test('a proof with an extra member, or one over 4,096 bytes as a whole, is not a proof', () => {
    expect(parseListingProof({ challenge: '{}', authenticatorData: 'a', clientDataJSON: 'b', signature: 'c', credentialId: 'd' })).toBeNull();
    const sized = (bytes: number) => {
      const proof = { challenge: '{}', authenticatorData: 'a', clientDataJSON: 'b', signature: 'c' };
      return { ...proof, clientDataJSON: 'b'.repeat(1 + bytes - JSON.stringify(proof).length) };
    };
    expect(parseListingProof(sized(4_096))).not.toBeNull();
    expect(parseListingProof(sized(4_097))).toBeNull();
    // Counted in UTF-8: 1,500 characters of three bytes each are over.
    expect(parseListingProof({ challenge: '語'.repeat(1_500), authenticatorData: 'a', clientDataJSON: 'b', signature: 'c' })).toBeNull();
  });
});
