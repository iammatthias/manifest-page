// DESIGN 33, unit 4: accounts.ts against the model (packages/core/test/v2/accounts-model.ts). Each row
// of 33.3's login table runs twice: on the model's `signIn`, and on `resolveRead` with real ES256 keys
// and real assertions. SOFTWARE KEYS: every passkey here is a WebCrypto P-256 key in this process and
// every assertion is that key signing a made-up challenge; nothing is a passkey ceremony, a provider, a
// sync or a device. The stores are in-memory stand-ins for localStorage and sessionStorage.
import { describe, expect, test } from 'bun:test';
import {
  beginAuthorityTransition,
  challengeFor,
  completeAuthorityTransition,
  decodeBase64Url,
  encodeBase64Url,
  encodeUserHandle,
  foundPublisher,
  keyIdOf,
  recordHash,
  sha256,
  type AuthorityCertificate,
  type KeyDescriptor,
  type ProofRequest,
  type PublicKey,
  type WebAuthnProof,
} from '../../packages/protocol/src';
import { Browser, MINUTE, type File, type Outcome } from '../../packages/core/test/v2/accounts-model';
import { LOGIN, accountNote, checkAccount, firstLoad, loginOf, markLogin, noteActive, raiseLock, sweepAccount } from '../../apps/web/src/studio/accounts';
import { USAGE_QUEUE_KEY, usageQueueKey } from '../../apps/web/src/usage/report';
import { resolveRead, type Claim, type HeldAccount, type LoginRead, type Resolution } from '../../apps/web/src/studio/login';
import { ACCOUNT_PREFIX, LAST_DRAFT, LAST_DRAFT_PREFIX, LAST_PUBLICATION, LAST_PUBLICATION_PREFIX, PASSKEY_PREFIX, PIN_PREFIX, SECOND_PASSKEY_DISMISSED, SHORT_LINKS_PREFIX } from '../../apps/web/src/studio/local-keys';
import { freeName, mayAsk, notePasskey, passkeyNote } from '../../apps/web/src/studio/passkey-note';
import { readCame, writeCame } from '../../apps/web/src/studio/passkey-value';

const profile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' } as Parameters<typeof resolveRead>[4];
const AT = '2026-11-25T10:00:00.000Z';
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  };
}

/** A fresh localStorage for this test: passkey-note.ts writes the page's own. */
function asLocalStorage(): Storage {
  const storage = memoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  return storage;
}

// ---- Software passkeys, key histories and assertions ----

type Passkey = { credentialId: string; pair: CryptoKeyPair; descriptor: KeyDescriptor };
/** Every software passkey made here, by key id, so a key history can be approved by its keys. */
const made = new Map<string, Passkey>();

async function passkey(credentialId = encodeBase64Url(random(16))): Promise<Passkey> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicKey: PublicKey = { alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! };
  const key = { credentialId, pair, descriptor: { keyId: await keyIdOf(publicKey), credentialId, publicKey } };
  made.set(key.descriptor.keyId, key);
  return key;
}

function der(raw: Uint8Array): Uint8Array {
  const integer = (bytes: Uint8Array) => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    const magnitude = bytes.subarray(start);
    const padded = magnitude[0]! >= 0x80 ? [0, ...magnitude] : [...magnitude];
    return [0x02, padded.length, ...padded];
  };
  const body = [...integer(raw.subarray(0, 32)), ...integer(raw.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

/** A get() answered by `credentialId`, signed by `signer`'s key (another key than the credential's own for M1), with the user handle `handle`. */
async function assertion(credentialId: string, signer: Passkey, handle: Uint8Array | null, challenge = random(32)): Promise<LoginRead> {
  const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: encodeBase64Url(challenge), origin: profile.origin, crossOrigin: false }));
  const authenticatorData = new Uint8Array([...(await sha256(new TextEncoder().encode(profile.rpId))), 0x05, 0, 0, 0, 1]);
  const signed = new Uint8Array([...authenticatorData, ...(await sha256(clientDataJSON))]);
  const signature = der(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer.pair.privateKey, signed)));
  return { credentialId, clientDataJSON, authenticatorData, signature, challenge, userHandle: handle };
}

const foundingHandle = (createdAt = AT) => encodeUserHandle(Date.parse(createdAt), random(24));
const addedHandle = () => random(16);

/** The proof a software passkey of this file gives for `request`. */
async function proofOf(request: ProofRequest): Promise<WebAuthnProof> {
  const signer = made.get(request.keyId)!;
  const challenge = await challengeFor(request);
  const signed = await assertion(request.credentialId, signer, null, challenge);
  return { profile: 'webauthn-es256-v1', ...request, clientDataJSON: encodeBase64Url(signed.clientDataJSON), authenticatorData: encodeBase64Url(signed.authenticatorData), signature: encodeBase64Url(signed.signature) };
}

/**
 * A publisher founded on `founding` at `createdAt` (epoch 0 with no approval, as Studio founds), then one
 * epoch for each list of active keys, approved by a key of the epoch before and accepted by each new key,
 * so every chain verifies as resolveRead requires.
 */
async function history(founding: KeyDescriptor, createdAt = AT, ...epochs: KeyDescriptor[][]): Promise<Claim> {
  const { publisher, authority } = await foundPublisher(founding.publicKey, decodeBase64Url(founding.credentialId), createdAt);
  let chain: AuthorityCertificate[] = [{ body: authority, approvals: [] }];
  for (const activeKeys of epochs) {
    const before = chain.at(-1)!.body.activeKeys;
    const add = activeKeys.filter((k) => !before.some((b) => b.keyId === k.keyId));
    const retire = before.filter((b) => !activeKeys.some((k) => k.keyId === b.keyId)).map((b) => b.keyId);
    const options = { epochZeroApproval: 'optional' } as const;
    const pending = await beginAuthorityTransition({ publisher, chain }, { add, retire, authorizer: before[0]!.keyId, createdAt, profile, ...options });
    chain = (await completeAuthorityTransition({ publisher, chain }, pending, await Promise.all(pending.requests.map(proofOf)), profile, options)).chain;
  }
  return { publisher, chain };
}

/** The same shape with no approval in any epoch: a chain that does not verify, as a file or a bug could hand one over. */
async function unapproved(founding: KeyDescriptor, ...epochs: KeyDescriptor[][]): Promise<Claim> {
  const { publisher, authority, authorityHash } = await foundPublisher(founding.publicKey, decodeBase64Url(founding.credentialId), AT);
  const chain: AuthorityCertificate[] = [{ body: authority, approvals: [] }];
  let previous = authorityHash;
  for (const activeKeys of epochs) {
    const body = { ...authority, epoch: chain.length, previous, activeKeys };
    chain.push({ body, approvals: [] });
    previous = await recordHash(body);
  }
  return { publisher, chain };
}
/** A held account; `signing`: the key this browser signs with there, the first active one unless named (core's `signingKey`). */
const held = (claim: Claim, projectId: string, signing = claim.chain.at(-1)!.body.activeKeys[0]!.keyId): HeldAccount => ({ ...claim, projectId, signing });

// ---- The comparison ----

/** One normalised answer, so the model and accounts.ts can be compared: `open`, `add`, `recover` or `refused:<reason>`. */
const real = (r: Resolution) => (r.kind === 'refused' ? `refused:${r.reason}` : r.kind);
function modelled(b: Browser, run: () => Outcome): string {
  const before = new Set(b.accounts.keys());
  const out = run();
  if (out.refused) return `refused:${out.refused}`;
  if (out.prompts === 3) return 'recover';
  return before.has(out.project!) ? 'open' : 'add';
}

/** A browser of the model holding A, made and published in t1, then locked. */
function modelA() {
  const b = new Browser();
  const a = b.create('t1').project!;
  b.publish('t1');
  return { b, a, keyA: b.account(a).active[0]! };
}

type Row = { name: string; expected: string; model: () => string; real: () => Promise<string> };

const rows: Row[] = [
  {
    name: 'active in one held account it proves: that account opens',
    expected: 'open',
    model: () => {
      const { b, keyA } = modelA();
      b.lock('t1');
      return modelled(b, () => b.signIn('t1', keyA));
    },
    real: async () => {
      const k = await passkey();
      const a = await history(k.descriptor);
      return real(await resolveRead(await assertion(k.credentialId, k, foundingHandle()), [held(a, 'A')], null, null, profile));
    },
  },
  {
    name: 'retired in a held account: refused as removed',
    expected: 'refused:removed',
    model: () => {
      const { b, keyA } = modelA();
      b.addPasskey('t1');
      b.retirePasskey('t1', keyA);
      b.lock('t1');
      return modelled(b, () => b.signIn('t1', keyA));
    },
    real: async () => {
      const [k, k2] = await Promise.all([passkey(), passkey()]);
      const a = await history(k.descriptor, AT, [k.descriptor, k2.descriptor], [k2.descriptor]);
      return real(await resolveRead(await assertion(k.credentialId, k, foundingHandle()), [held(a, 'A')], null, null, profile));
    },
  },
  {
    name: 'not named here; its value is a held publisher’s, with a longer history that names it: it joins that account',
    expected: 'open',
    model: () => {
      const { b, a } = modelA();
      const ac = b.account(a);
      b.passkey('phone-key', null, { publisher: ac.publisher, history: [...ac.active, 'phone-key'], epoch: ac.epoch + 1, sealedWith: 'phone-key' }, ac.publisher);
      b.lock('t1');
      return modelled(b, () => b.signIn('t1', 'phone-key'));
    },
    real: async () => {
      const [k, phone] = await Promise.all([passkey(), passkey()]);
      const here = await history(k.descriptor);
      const longer = await history(k.descriptor, AT, [k.descriptor, phone.descriptor]);
      return real(await resolveRead(await assertion(phone.credentialId, phone, addedHandle()), [held(here, 'A')], longer, null, profile));
    },
  },
  {
    name: 'not named here; its value is a held publisher’s and does not name it: refused',
    expected: 'refused:unvouched',
    model: () => {
      const { b, a, keyA } = modelA();
      b.passkey('odd-key', null, { publisher: b.account(a).publisher, history: [keyA], epoch: 5, sealedWith: 'odd-key' });
      b.lock('t1');
      return modelled(b, () => b.signIn('t1', 'odd-key'));
    },
    real: async () => {
      const [k, odd, k3] = await Promise.all([passkey(), passkey(), passkey()]);
      const here = await history(k.descriptor);
      const longer = await history(k.descriptor, AT, [k.descriptor, k3.descriptor]);
      return real(await resolveRead(await assertion(odd.credentialId, odd, addedHandle()), [held(here, 'A')], longer, null, profile));
    },
  },
  {
    name: 'its value is a publisher’s this browser does not hold (the owner’s case): a new account beside the others',
    expected: 'add',
    model: () => {
      const { b } = modelA();
      b.passkey('mac-key', 'publisher-B', { publisher: 'publisher-B', history: ['mac-key'], epoch: 0, sealedWith: 'mac-key' });
      b.lock('t1');
      return modelled(b, () => b.signIn('t1', 'mac-key'));
    },
    real: async () => {
      const [k, mac] = await Promise.all([passkey(), passkey()]);
      const theirs = await history(mac.descriptor);
      return real(await resolveRead(await assertion(mac.credentialId, mac, foundingHandle()), [held(await history(k.descriptor), 'A')], theirs, null, profile));
    },
  },
  {
    name: 'its value is a publisher’s not held whose history does not name it (N1): refused, nothing added',
    expected: 'refused:unvouched',
    model: () => {
      const b = new Browser();
      b.create('t1');
      b.passkey('odd-key', null, { publisher: 'publisher-Q', history: ['q-key'], epoch: 0, sealedWith: 'odd-key' }, 'publisher-Q');
      b.lock('t1');
      return modelled(b, () => b.signIn('t1', 'odd-key'));
    },
    real: async () => {
      const [k, odd, q] = await Promise.all([passkey(), passkey(), passkey()]);
      return real(await resolveRead(await assertion(odd.credentialId, odd, addedHandle()), [held(await history(k.descriptor), 'A')], await history(q.descriptor), null, profile));
    },
  },
  {
    name: 'a founding passkey of an account not held, holding nothing: recovery',
    expected: 'recover',
    model: () => {
      const { b } = modelA();
      b.passkey('mac-key', 'publisher-B', null);
      b.lock('t1');
      return modelled(b, () => b.signIn('t1', 'mac-key'));
    },
    real: async () => {
      const [k, mac] = await Promise.all([passkey(), passkey()]);
      return real(await resolveRead(await assertion(mac.credentialId, mac, foundingHandle()), [held(await history(k.descriptor), 'A')], null, null, profile));
    },
  },
  {
    name: 'a passkey added later, holding nothing, of an account not held: refused, nothing added',
    expected: 'refused:unvouched',
    model: () => {
      const b = new Browser();
      b.create('t1');
      b.passkey('stray-key', null, null, 'publisher-elsewhere');
      b.lock('t1');
      return modelled(b, () => b.signIn('t1', 'stray-key'));
    },
    real: async () => {
      const [k, stray] = await Promise.all([passkey(), passkey()]);
      return real(await resolveRead(await assertion(stray.credentialId, stray, addedHandle()), [held(await history(k.descriptor), 'A')], null, null, profile));
    },
  },
  {
    name: 'named only by a backup founded on its public key (H1): the backup does not count, and a passkey holding nothing is refused',
    expected: 'refused:unvouched',
    model: () => {
      const b = new Browser();
      b.passkey('phone-key', null, null, 'publisher-A');
      const phantom: File = { publisher: 'phantom', founding: 'phone-key', active: ['phone-key'], retired: [], epoch: 0 };
      b.restore('t1', phantom);
      return modelled(b, () => b.signIn('t1', 'phone-key'));
    },
    real: async () => {
      const phone = await passkey();
      const phantom = await history(phone.descriptor);
      return real(await resolveRead(await assertion(phone.credentialId, phone, addedHandle()), [], null, phantom, profile));
    },
  },
  {
    name: 'named by a held account, and by a held file whose own key carries its credential id (M1): the file does not count, and the held account opens',
    expected: 'open',
    model: () => {
      const b = new Browser({ ...new Browser().v, restore: 'gate', s1: 'key' });
      const a = b.create('t1').project!;
      const keyA = b.account(a).active[0]!;
      b.lock('t1');
      b.restore('t1', { publisher: 'spoof', founding: keyA, active: [keyA], retired: [], epoch: 0, keys: { [keyA]: 'k:attacker' } });
      return modelled(b, () => b.signIn('t1', keyA));
    },
    real: async () => {
      const k = await passkey();
      const attacker = await passkey(k.credentialId);
      const accounts = [held(await history(k.descriptor), 'A'), held(await history(attacker.descriptor), 'spoof')];
      const resolved = await resolveRead(await assertion(k.credentialId, k, foundingHandle()), accounts, null, null, profile);
      expect(resolved).toEqual({ kind: 'open', projectId: 'A' });
      return real(resolved);
    },
  },
  {
    name: 'active in two held accounts (L5): refused, nothing opens',
    expected: 'refused:ambiguous',
    model: () => {
      const b = new Browser({ ...new Browser().v, s1: 'off', restore: 'gate' });
      const a = b.create('t1').project!;
      const keyA = b.account(a).active[0]!;
      b.lock('t1');
      b.restore('t1', { publisher: 'publisher-Q', founding: 'q-key', active: ['q-key', keyA], retired: [], epoch: 1 });
      return modelled(b, () => b.signIn('t1', keyA));
    },
    real: async () => {
      const [k, q] = await Promise.all([passkey(), passkey()]);
      const accounts = [held(await history(k.descriptor), 'A'), held(await history(q.descriptor, AT, [q.descriptor, k.descriptor]), 'Q')];
      return real(await resolveRead(await assertion(k.credentialId, k, foundingHandle()), accounts, null, null, profile));
    },
  },
  {
    name: 'a founding passkey whose device returns another handle, holding a value that names its account: that account opens',
    expected: 'open',
    model: () => {
      const { b, keyA } = modelA();
      b.passkeys.get(keyA)!.handle = 'another-handle';
      b.lock('t1');
      return modelled(b, () => b.signIn('t1', keyA));
    },
    real: async () => {
      const k = await passkey();
      const a = await history(k.descriptor);
      return real(await resolveRead(await assertion(k.credentialId, k, foundingHandle('2026-11-24T10:00:00.000Z')), [held(a, 'A')], a, null, profile));
    },
  },
  {
    name: 'the same passkey holding nothing: refused (33.12, userHandleIsTheOneCreated false)',
    expected: 'refused:unvouched',
    model: () => {
      const { b, keyA } = modelA();
      b.passkeys.get(keyA)!.handle = 'another-handle';
      b.passkeys.get(keyA)!.value = null;
      b.lock('t1');
      return modelled(b, () => b.signIn('t1', keyA));
    },
    real: async () => {
      const k = await passkey();
      return real(await resolveRead(await assertion(k.credentialId, k, foundingHandle('2026-11-24T10:00:00.000Z')), [held(await history(k.descriptor), 'A')], null, null, profile));
    },
  },
];

describe('33.3: resolveRead answers every row of the login table as the model’s signIn does', () => {
  for (const row of rows) {
    test(row.name, async () => {
      expect([row.model(), await row.real()]).toEqual([row.expected, row.expected]);
    });
  }
});

describe('33.3, step 0: what a login must show before it counts an account (M1, H1)', () => {
  test('an assertion by X does not count an account whose key for X’s credential id is another key', async () => {
    const x = await passkey();
    const spoof = await history((await passkey(x.credentialId)).descriptor);
    expect(await resolveRead(await assertion(x.credentialId, x, foundingHandle()), [held(spoof, 'S')], null, null, profile)).toEqual({ kind: 'recover' });
  });

  test('a founding claim with a 16-byte handle, or a 32-byte handle of another createdAt, is refused; the right handle, or a value naming the account, is accepted', async () => {
    const k = await passkey();
    const a = await history(k.descriptor);
    const login = async (handle: Uint8Array, value: Claim | null) => resolveRead(await assertion(k.credentialId, k, handle), [held(a, 'A')], value, null, profile);
    expect(await login(addedHandle(), null)).toEqual({ kind: 'refused', reason: 'unvouched' });
    expect(await login(foundingHandle('2026-11-25T10:00:00.001Z'), null)).toEqual({ kind: 'refused', reason: 'unvouched' });
    expect(await login(foundingHandle(), null)).toEqual({ kind: 'open', projectId: 'A' });
    expect(await login(addedHandle(), a)).toEqual({ kind: 'open', projectId: 'A' });
  });

  test('review 33’s H1 file waits on an empty gate and never counts, whether the passkey holds nothing or its account’s value', async () => {
    const [founder, phone] = await Promise.all([passkey(), passkey()]);
    const phantom = await history(phone.descriptor);
    const aLonger = await history(founder.descriptor, AT, [founder.descriptor, phone.descriptor]);
    const read = await assertion(phone.credentialId, phone, addedHandle());
    expect(await resolveRead(read, [], null, phantom, profile)).toEqual({ kind: 'refused', reason: 'unvouched' });
    // Holding A's value, the value names A, which is added; the phantom file is not.
    expect(await resolveRead(read, [], aLonger, phantom, profile)).toEqual({ kind: 'add', from: 'value' });
  });

  test('Note D: a chain that does not verify counts for nothing, held, read or chosen (build review 33)', async () => {
    const [attacker, x] = await Promise.all([passkey(), passkey()]);
    const read = await assertion(x.credentialId, x, addedHandle());
    // A later epoch that names X with no key-accept proof, and an epoch 0 that holds X where the founding key is the attacker's.
    const later = await unapproved(attacker.descriptor, [attacker.descriptor, x.descriptor].sort((p, q) => (p.keyId < q.keyId ? -1 : 1)));
    const forged = await unapproved(attacker.descriptor);
    const zero: Claim = { ...forged, chain: [{ ...forged.chain[0]!, body: { ...forged.chain[0]!.body, activeKeys: [x.descriptor] } }] };
    for (const claim of [later, zero]) {
      expect(await resolveRead(read, [], null, claim, profile)).toEqual({ kind: 'refused', reason: 'unvouched' });
      expect(await resolveRead(read, [held(claim, 'S')], null, null, profile)).toEqual({ kind: 'refused', reason: 'unvouched' });
      expect(await resolveRead(read, [], claim, null, profile)).toEqual({ kind: 'refused', reason: 'unvouched' });
    }
  });

  test('a backup on an empty gate that the passkey does count for is added (step 5), and one of a publisher held here is not', async () => {
    const k = await passkey();
    const file = await history(k.descriptor);
    const read = await assertion(k.credentialId, k, foundingHandle());
    expect(await resolveRead(read, [], null, file, profile)).toEqual({ kind: 'add', from: 'backup' });
    const other = await passkey();
    expect(await resolveRead(await assertion(other.credentialId, other, foundingHandle()), [held(file, 'A')], null, file, profile)).toEqual({ kind: 'recover' });
  });
});

describe('33.3, step 4 for a held publisher: decided before the read keeps anything (build review 33b F3)', () => {
  // Each history the merge would not take is refused here, before the read keeps a pin or a verdict or replaces the account's session.
  test('a longer history that forked from the one held is refused', async () => {
    const [k, y, x, x2] = await Promise.all([passkey(), passkey(), passkey(), passkey()]);
    const here = await history(k.descriptor, AT, [k.descriptor, y.descriptor]);
    const theirs = await history(k.descriptor, AT, [k.descriptor, x.descriptor], [k.descriptor, x.descriptor, x2.descriptor]);
    expect(await resolveRead(await assertion(x2.credentialId, x2, addedHandle()), [held(here, 'A')], theirs, null, profile)).toEqual({ kind: 'refused', reason: 'unvouched' });
  });

  test('a longer history that retires the key this browser signs with is refused; one that keeps it opens the account', async () => {
    const [k, x] = await Promise.all([passkey(), passkey()]);
    const here = await history(k.descriptor);
    const read = await assertion(x.credentialId, x, addedHandle());
    expect(await resolveRead(read, [held(here, 'A')], await history(k.descriptor, AT, [k.descriptor, x.descriptor], [x.descriptor]), null, profile)).toEqual({ kind: 'refused', reason: 'unvouched' });
    expect(await resolveRead(read, [held(here, 'A')], await history(k.descriptor, AT, [k.descriptor, x.descriptor]), null, profile)).toEqual({ kind: 'open', projectId: 'A' });
  });

  test('a history that names a passkey another account here holds is refused under S1, for a held publisher and for one not held', async () => {
    const [k, b, z] = await Promise.all([passkey(), passkey(), passkey()]);
    const accounts = [held(await history(k.descriptor), 'A'), held(await history(b.descriptor), 'B')];
    const read = await assertion(z.credentialId, z, addedHandle());
    expect(await resolveRead(read, accounts, await history(k.descriptor, AT, [k.descriptor, z.descriptor, b.descriptor]), null, profile)).toEqual({ kind: 'refused', reason: 'shared-key' });
    const q = await passkey();
    expect(await resolveRead(read, accounts, await history(q.descriptor, AT, [q.descriptor, z.descriptor, b.descriptor]), null, profile)).toEqual({ kind: 'refused', reason: 'shared-key' });
  });
});

describe('33.1 and 33.6: the login flag, the last activity and the last Lock (R1, R4, N5)', () => {
  test('a tab holds one login, by project id, and a login moves its account’s last activity', () => {
    const [session, storage] = [memoryStorage(), memoryStorage()];
    markLogin(session, storage, 'A', 1000);
    expect([loginOf(session), accountNote(storage, 'A').active]).toEqual([{ projectId: 'A', locks: 0 }, 1000]);
    markLogin(session, storage, 'B', 2000);
    expect(loginOf(session)).toEqual({ projectId: 'B', locks: 0 });
  });

  test('30 minutes with no input in the account locks it, and the first tab to find it raises its last Lock; input in another account does not count', () => {
    const storage = memoryStorage();
    const [t1, t2] = [memoryStorage(), memoryStorage()];
    markLogin(t1, storage, 'A', 0);
    markLogin(t2, storage, 'A', 0);
    markLogin(memoryStorage(), storage, 'B', 0);
    for (let at = MINUTE; at < 31 * MINUTE; at += 5 * MINUTE) noteActive(storage, 'B', at);
    expect(checkAccount(storage, loginOf(t1)!, 29 * MINUTE)).toBe('open');
    expect(checkAccount(storage, loginOf(t1)!, 31 * MINUTE)).toBe('idle');
    // t1 logs in again; t2, which slept through it, finds its own login older than the last Lock (N5).
    markLogin(t1, storage, 'A', 32 * MINUTE);
    expect(checkAccount(storage, loginOf(t1)!, 33 * MINUTE)).toBe('open');
    expect(checkAccount(storage, loginOf(t2)!, 33 * MINUTE)).toBe('locked');
    expect(checkAccount(storage, { projectId: 'B', locks: 0 }, 33 * MINUTE)).toBe('open');
  });

  test('the idle lock comes 30 minutes after the last input, never before, though that input fell inside the minute the note was not written (Codex accounts F2)', () => {
    const T = 5 * MINUTE;
    const input = T + 59_999;
    // Each check that finds the account idle raises its Lock, so each is made on a fresh copy of the same note.
    const at = (now: number) => {
      const [storage, tab] = [memoryStorage(), memoryStorage()];
      markLogin(tab, storage, 'A', T);
      noteActive(storage, 'A', input);
      expect(accountNote(storage, 'A').active).toBe(T);
      return checkAccount(storage, loginOf(tab)!, now);
    };
    expect(at(T + 30 * MINUTE)).toBe('open');
    expect(at(input + 30 * MINUTE - 1)).toBe('open');
    expect(at(T + 31 * MINUTE)).toBe('idle');
  });

  test('activity moves the last activity at most once a minute; a Lock raises the count every tab compares', () => {
    const storage = memoryStorage();
    const t1 = memoryStorage();
    markLogin(t1, storage, 'A', 0);
    noteActive(storage, 'A', 30_000);
    expect(accountNote(storage, 'A').active).toBe(0);
    noteActive(storage, 'A', 60_000);
    expect(accountNote(storage, 'A').active).toBe(60_000);
    raiseLock(storage, 'A');
    expect(checkAccount(storage, loginOf(t1)!, 61_000)).toBe('locked');
  });
  test('a Lock is never lost to a write another tab makes from a copy that has not seen it (build review 33b F5)', () => {
    // Tabs in separate processes: each reads and writes its own copy of localStorage, and the browser applies the writes
    // to the others later, key by key, in the order made, the last write of a key winning.
    const shared = new Map<string, string>();
    const writes: [string, string | null][] = [];
    const copies = [new Map<string, string>(), new Map<string, string>()];
    const tabs = copies.map((own) => ({ ...memoryStorage(), get length() { return own.size; }, key: (i: number) => [...own.keys()][i] ?? null, getItem: (k: string) => own.get(k) ?? null, setItem: (k: string, v: string) => void (own.set(k, v), writes.push([k, v])), removeItem: (k: string) => void (own.delete(k), writes.push([k, null])) }) as Storage);
    const sync = () => {
      for (const [k, v] of writes.splice(0)) v === null ? shared.delete(k) : shared.set(k, v);
      for (const own of copies) (own.clear(), shared.forEach((v, k) => own.set(k, v)));
    };
    const session = memoryStorage();
    markLogin(session, tabs[0]!, 'A', 0);
    sync();
    // Tab 2 locks A; tab 1's next minute of activity is written before tab 2's Lock reaches its copy.
    raiseLock(tabs[1]!, 'A');
    noteActive(tabs[0]!, 'A', 2 * MINUTE);
    sync();
    expect(checkAccount(tabs[0]!, loginOf(session)!, 2 * MINUTE)).toBe('locked');
  });

  test('a login made under the note that held the count itself still sees the next Lock', () => {
    const [storage, tab] = [memoryStorage(), memoryStorage()];
    storage.setItem(`${ACCOUNT_PREFIX}A`, JSON.stringify({ active: 0, locks: 2 }));
    tab.setItem(LOGIN, JSON.stringify({ projectId: 'A', locks: 2 }));
    expect(checkAccount(storage, loginOf(tab)!, MINUTE)).toBe('open');
    raiseLock(storage, 'A');
    expect(checkAccount(storage, loginOf(tab)!, MINUTE)).toBe('locked');
  });
});

describe('33.7: what this browser made, and what removing one account takes (H1, M3)', () => {
  test('only a passkey this browser made for that account may be signalled; its name and handle are kept beside it', () => {
    const storage = asLocalStorage();
    notePasskey('c1', { name: 'Field Notes', handle: 'h1' });
    expect(mayAsk('c1', 'A')).toBe(false);
    notePasskey('c1', { made: 'A' });
    expect([mayAsk('c1', 'A'), mayAsk('c1', 'B'), mayAsk('c2', 'A')]).toEqual([true, false, false]);
    expect(passkeyNote('c1')).toEqual({ name: 'Field Notes', handle: 'h1', made: 'A' });
    expect(storage.getItem(`${PASSKEY_PREFIX}c1`)).not.toBeNull();
  });

  test('removing one account takes its keys and every per-passkey key no other account names, and leaves the other account’s byte for byte', () => {
    const storage = asLocalStorage();
    for (const credential of ['a1', 'a2-retired', 'abandoned', 'b1']) {
      storage.setItem(`${PIN_PREFIX}${credential}`, `pin ${credential}`);
      notePasskey(credential, { made: credential.startsWith('b') ? 'B' : 'A' });
    }
    noteActive(storage, 'A', 1, true);
    noteActive(storage, 'B', 2, true);
    storage.setItem('manifest.studio.start.A', 'pending');
    for (const project of ['A', 'B']) for (const key of [LAST_DRAFT_PREFIX + project, LAST_PUBLICATION_PREFIX + project, usageQueueKey(project), `${SHORT_LINKS_PREFIX}${project}.one-two-three`, `${SHORT_LINKS_PREFIX}${project}.four-five-six`]) storage.setItem(key, `${key} value`);
    const before = Object.fromEntries([...Array(storage.length).keys()].map((i) => storage.key(i)!).filter((k) => k.includes('b1') || /\.B(\.|$)/.test(k)).map((k) => [k, storage.getItem(k)]));
    const removed = sweepAccount(storage, 'A', new Set(['b1']));
    expect(removed.sort()).toEqual([`${ACCOUNT_PREFIX}A`, 'manifest.studio.start.A', LAST_DRAFT_PREFIX + 'A', LAST_PUBLICATION_PREFIX + 'A', usageQueueKey('A'), `${SHORT_LINKS_PREFIX}A.one-two-three`, `${SHORT_LINKS_PREFIX}A.four-five-six`, `${PASSKEY_PREFIX}a1`, `${PASSKEY_PREFIX}a2-retired`, `${PASSKEY_PREFIX}abandoned`, `${PIN_PREFIX}a1`, `${PIN_PREFIX}a2-retired`, `${PIN_PREFIX}abandoned`].sort());
    const after = Object.fromEntries([...Array(storage.length).keys()].map((i) => storage.key(i)!).map((k) => [k, storage.getItem(k)]));
    expect(after).toEqual(before);
  });
});

describe('33.11: the first load of this build', () => {
  const fill = () => {
    const storage = memoryStorage();
    for (const key of [LAST_DRAFT, LAST_PUBLICATION, USAGE_QUEUE_KEY, SECOND_PASSKEY_DISMISSED]) storage.setItem(key, `${key} value`);
    return storage;
  };
  const all = (storage: Storage) => Object.fromEntries([...Array(storage.length).keys()].map((i) => storage.key(i)!).sort().map((k) => [k, storage.getItem(k)]));

  test('a browser that holds one account: what was kept once per browser becomes that account’s, and the dismissal nothing reads goes', () => {
    const storage = fill();
    firstLoad(storage, ['P', 'drafts-only'], ['P']);
    expect(all(storage)).toEqual({ [LAST_DRAFT_PREFIX + 'P']: `${LAST_DRAFT} value`, [LAST_PUBLICATION_PREFIX + 'P']: `${LAST_PUBLICATION} value`, [usageQueueKey('P')]: `${USAGE_QUEUE_KEY} value` });
    // A second load moves nothing again.
    firstLoad(storage, ['P', 'drafts-only'], ['P']);
    expect(Object.keys(all(storage))).toHaveLength(3);
  });

  test('a browser that holds none or several: those keys are dropped, and an account’s own keys stay', () => {
    for (const accounts of [[], ['P', 'Q']]) {
      const storage = fill();
      storage.setItem(LAST_DRAFT_PREFIX + 'Q', 'its own');
      firstLoad(storage, accounts, accounts);
      expect(all(storage)).toEqual({ [LAST_DRAFT_PREFIX + 'Q']: 'its own' });
    }
  });

  test('a usage queue whose project is gone is dropped at the load (L3, stray-queue); a held project’s stays', () => {
    const storage = memoryStorage();
    storage.setItem(usageQueueKey('gone'), '[1]');
    storage.setItem(usageQueueKey('P'), '[2]');
    firstLoad(storage, ['P'], ['P']);
    expect(all(storage)).toEqual({ [usageQueueKey('P')]: '[2]' });
  });

  test('an account whose note is gone (removed in another tab) counts as locked, and its note is not written back', () => {
    const storage = memoryStorage();
    const tab = memoryStorage();
    markLogin(tab, storage, 'A', 0);
    storage.removeItem(`${ACCOUNT_PREFIX}A`);
    expect(checkAccount(storage, loginOf(tab)!, 40 * MINUTE)).toBe('locked');
    expect(storage.getItem(`${ACCOUNT_PREFIX}A`)).toBeNull();
  });
});

describe('33.5: the name a new passkey takes', () => {
  test('another publisher’s name, or a creation never saved, takes " · 2"; a publisher’s own passkeys, made here or elsewhere, keep its name', () => {
    asLocalStorage();
    notePasskey('a1', { name: 'Ana Field', made: 'A' });
    notePasskey('lost', { name: 'Bo Reyes' });
    // A passkey of C made on another device: its handle and, after a Rename here, its name; no record that this browser made it.
    notePasskey('c-elsewhere', { name: 'Cy Moss', handle: 'h' });
    expect(freeName('Ana Field', null)).toBe('Ana Field · 2');
    expect(freeName('Bo Reyes', null)).toBe('Bo Reyes · 2');
    expect(freeName('Ana Field', 'A')).toBe('Ana Field');
    expect(freeName('Cy Moss', 'C', new Set(['c-elsewhere']))).toBe('Cy Moss');
    expect(freeName('Cy Moss', 'C')).toBe('Cy Moss · 2');
    notePasskey('b2', { name: 'Ana Field · 2', made: 'B' });
    expect([freeName('Ana Field', 'B'), freeName('Ana Field', null)]).toEqual(['Ana Field · 2', 'Ana Field · 3']);
  });
});

describe('33.6: a browser that keeps no account note', () => {
  test('a login there is not sent back to the gate at once: its account is not tracked, so it stays open', () => {
    const refusing = { ...memoryStorage(), setItem: () => { throw new Error('quota'); } } as unknown as Storage;
    const tab = memoryStorage();
    markLogin(tab, refusing, 'A', 0);
    expect(loginOf(tab)).toEqual({ projectId: 'A', locks: 0, untracked: true });
    expect(checkAccount(refusing, loginOf(tab)!, 40 * MINUTE)).toBe('open');
  });
});

describe('33.1: what came at a login', () => {
  test('is said in the account it came with only (build review 33b, Note 5)', () => {
    const tab = memoryStorage();
    writeCame(tab, 'A', { via: 'unlock', kind: 'identity', changed: true });
    expect([readCame(tab, 'A'), readCame(tab, 'B')]).toEqual([{ via: 'unlock', kind: 'identity', changed: true }, null]);
  });
});
