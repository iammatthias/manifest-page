// The keys and ciphertexts of short links (DESIGN 34.3, 34.13). An issue key is 16 random bytes and
// lives in the short link's fragment. A publication's list key and locator come from HKDF over its
// seed and its `publicationIdentity` (section 31), which only a holder of one of its links knows; no
// request carries either input. Every ciphertext is `nonce (12) ‖ AES-128-GCM ciphertext ‖ tag (16)`
// with its own random nonce, bound to its slug by the additional data.
import { decodeBase64Url, encodeBase64Url, sha256 } from '@manifest/protocol';
import { epochZeroHash, publicationIdentity, type VerifiedLink } from '@manifest/protocol/v2';
import { WORDS } from './words';

const NONCE_BYTES = 12;
export const KEY_BYTES = 16;
const text = (value: string) => new TextEncoder().encode(value);

async function hkdf(ikm: Uint8Array, info: string, bytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm as Uint8Array<ArrayBuffer>, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: text(info) }, key, bytes * 8));
}

/** The list key (16 bytes) and the locator (32 bytes, Base64url) of the publication with this seed and identity, each 32 decoded bytes. */
export async function listSecrets(seed: string, identity: string): Promise<{ listKey: Uint8Array<ArrayBuffer>; locator: string }> {
  const seedBytes = decodeBase64Url(seed);
  const identityBytes = decodeBase64Url(identity);
  if (seedBytes.length !== 32 || identityBytes.length !== 32) throw new RangeError('the seed and the publication identity are 32 bytes each');
  const ikm = new Uint8Array(64);
  ikm.set(seedBytes);
  ikm.set(identityBytes, 32);
  return { listKey: await hkdf(ikm, 'mp-short-list-key-v1', KEY_BYTES), locator: encodeBase64Url(await hkdf(ikm, 'mp-short-locator-v1', 32)) };
}

/** The list secrets of the publication a verified link belongs to: its own seed and identity, whatever the revision. */
export async function listSecretsOf(verified: Pick<VerifiedLink, 'publication' | 'head' | 'link'>) {
  const identity = await publicationIdentity(await epochZeroHash(verified.link.authorityChain), verified.head.publisherId, verified.head.publicationId);
  return listSecrets(verified.publication.seed, identity);
}

const aesKey = (key: Uint8Array, usage: 'encrypt' | 'decrypt') => {
  if (key.length !== KEY_BYTES) throw new RangeError('an AES-128 key is 16 bytes');
  return crypto.subtle.importKey('raw', key as Uint8Array<ArrayBuffer>, 'AES-GCM', false, [usage]);
};

async function seal(key: Uint8Array, additional: string, plaintext: Uint8Array, nonce: Uint8Array = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))): Promise<Uint8Array<ArrayBuffer>> {
  if (nonce.length !== NONCE_BYTES) throw new RangeError('an AES-GCM nonce here is 12 bytes');
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce as Uint8Array<ArrayBuffer>, additionalData: text(additional) }, await aesKey(key, 'encrypt'), plaintext as Uint8Array<ArrayBuffer>));
  const out = new Uint8Array(NONCE_BYTES + sealed.length);
  out.set(nonce);
  out.set(sealed, NONCE_BYTES);
  return out;
}

/** The plaintext, or null for any failure: a wrong key, other additional data, a changed byte. */
async function open(key: Uint8Array, additional: string, bytes: Uint8Array): Promise<Uint8Array | null> {
  if (bytes.length < NONCE_BYTES + 16) return null;
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, NONCE_BYTES) as Uint8Array<ArrayBuffer>, additionalData: text(additional) }, await aesKey(key, 'decrypt'), bytes.subarray(NONCE_BYTES) as Uint8Array<ArrayBuffer>));
  } catch {
    return null;
  }
}

const issueData = (slug: string) => `mp-short-v1|issue|${slug}`;
const wrapData = (slug: string) => `mp-short-v1|wrap|${slug}`;

/** An issue's link fragment (the text after `#`) under its issue key. `nonce` is for frozen test vectors only. */
export const encryptIssue = (issueKey: Uint8Array, slug: string, fragment: string, nonce?: Uint8Array) => seal(issueKey, issueData(slug), text(fragment), nonce);

export async function decryptIssue(issueKey: Uint8Array, slug: string, ciphertext: Uint8Array): Promise<string | null> {
  const plain = await open(issueKey, issueData(slug), ciphertext);
  if (!plain) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(plain);
  } catch {
    return null;
  }
}

/** The issue key under the list key: exactly 44 bytes. */
export const wrapKey = (listKey: Uint8Array, slug: string, issueKey: Uint8Array, nonce?: Uint8Array) => seal(listKey, wrapData(slug), issueKey, nonce);

export async function unwrapKey(listKey: Uint8Array, slug: string, wrapped: Uint8Array): Promise<Uint8Array | null> {
  const key = await open(listKey, wrapData(slug), wrapped);
  return key?.length === KEY_BYTES ? key : null;
}

/** SHA-256 of some bytes, unpadded Base64url: what an op names them by. */
export const digestOf = async (bytes: Uint8Array) => encodeBase64Url(await sha256(bytes));

export const newKey = () => crypto.getRandomValues(new Uint8Array(KEY_BYTES));

/** Three distinct words of the vocabulary, chosen uniformly by rejection sampling. */
export function randomSlug(words: readonly string[] = WORDS): string {
  const limit = Math.floor(0x1_0000_0000 / words.length) * words.length;
  const picked: string[] = [];
  while (picked.length < 3) {
    const [n] = crypto.getRandomValues(new Uint32Array(1));
    if (n! >= limit) continue;
    const word = words[n! % words.length]!;
    if (!picked.includes(word)) picked.push(word);
  }
  return picked.join('-');
}
