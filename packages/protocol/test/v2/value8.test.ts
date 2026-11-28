// factory/protocol-v2/vectors/value8.json and the rest of unit 1b of DESIGN 32.19: the package's reader
// of value format 8 agrees with the model (./value-key-model.ts) on every vector, no single changed
// byte of an honest value opens, and nothing of the session-key design is exported. The vectors named
// "base ..." (DESIGN 29.3 item 3, once value.json) also carry a base in a proof slot under a valid tag:
// the package returns the base the model rebuilds from the fields and run, or refuses `body-malformed`. SOFTWARE FIXTURES:
// every PRF output here is synthetic. Nothing here is a passkey's PRF, a provider or a device.
import { describe, expect, test } from 'bun:test';
import { decodeBase64Url, type AuthorityCertificate, type PublisherRecord } from '../../src';
import * as protocol from '../../src';
import * as v2 from '../../src/v2/index';
import { ENVELOPE_BYTES, deriveValueKey, relateHistories, sealValue, valueDigest, valueMacInput, valueNameOf, NO_VALUE } from '../../src/v2/value-key';
import * as valueModule from '../../src/v2/value';
import { openValue, packValue } from '../../src/v2/value';
import { PROFILE } from '../software-authenticator';
import { modelV2 } from './model';
import { deriveValueKey as modelKey, openEnvelope, seal, valueDigest as modelDigest, valueNameOf as modelNameOf } from './value-key-model';
import { makeAuthor } from './value-fixtures';
import { loadVectors, tracker } from './vectors';

type Held = { publisher: PublisherRecord; authorityChain: AuthorityCertificate[] };
type Vector = { name: string; rule: string; why: string; value: string; prf: string; held: Held | null; readBy: string; refusal: string | null; head?: never; fields?: never; run?: never; base?: unknown };
const { vectors } = loadVectors<{ vectors: Vector[] }>('value8.json');
const seen = tracker('value8.json', vectors);
const equal = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
const named = (name: string) => vectors.find((v) => v.name === name)!;
const ENVELOPE = new Set(['value-format', 'envelope-malformed', 'value-key', 'value-mac']);
const open = async (v: Vector, value: Uint8Array = decodeBase64Url(v.value), held: Held | null = v.held) =>
  openValue(value, { profile: PROFILE, held, key: await deriveValueKey(decodeBase64Url(v.prf)), readBy: (active) => (active.some((k) => k.keyId === v.readBy) ? v.readBy : null) });

describe('T-K1, value8.json: the package and the model reach the same verdict', () => {
  for (const [i, vector] of vectors.entries()) {
    test(`${vector.refusal ?? 'ok'}: ${vector.name}`, async () => {
      seen.mark(i);
      const opened = await open(vector);
      expect<string | null>(opened.ok ? null : opened.refusal).toBe(vector.refusal);
      // The model judges the envelope alone: past it, it says ok.
      const model = await openEnvelope(decodeBase64Url(vector.value), await modelKey(decodeBase64Url(vector.prf)));
      expect<string | null>(model.ok ? null : model.refusal).toBe(vector.refusal !== null && ENVELOPE.has(vector.refusal) ? vector.refusal : null);
      if (opened.ok) expect(opened.authorizedBy).toBe(vector.readBy);
      // A base vector: the package returns the base it carries, the model rebuilds the same one from the fields and run, and a refused one has none.
      if (vector.base !== undefined) {
        expect(opened.ok ? opened.value.publications[0]!.base!.head : null).toEqual(vector.base as never);
        const { baseHead } = await modelV2();
        const rebuilt = await baseHead(vector.head, vector.fields, vector.run);
        expect(typeof rebuilt === 'string' ? null : rebuilt).toEqual(vector.base as never);
      }
    });
  }
  seen.expectAll();

  test('every refusal of the reader has a vector, and so do the cases the design names', () => {
    const refusals = new Set(vectors.map((v) => v.refusal));
    for (const refusal of ['value-format', 'envelope-malformed', 'value-key', 'value-mac', 'body-malformed', 'another-publisher', 'key-history', 'passkey-retired', null]) expect(refusals.has(refusal)).toBe(true);
    for (const name of ['base of four entries', 'base of the head size, no run', 'base below the run from', 'older format 6', 'older format 7', 'moved value', 'swapped key check, first reader', 'wrong key']) expect(named(name)).toBeDefined();
  });

  test('the package names a value as the model does, before its tag exists', async () => {
    const value = decodeBase64Url(named('ok').value);
    expect(equal(await valueDigest(value), await modelDigest(value))).toBe(true);
    const [keyCheck, stream] = [value.subarray(1, 17), value.subarray(ENVELOPE_BYTES)];
    expect(equal(await valueNameOf(keyCheck, NO_VALUE, stream), await valueDigest(value))).toBe(true);
    expect(equal(await valueNameOf(keyCheck, NO_VALUE, stream), await modelNameOf(keyCheck, NO_VALUE, stream))).toBe(true);
    expect(equal(await valueDigest(null), NO_VALUE)).toBe(true);
    expect((await valueDigest(Uint8Array.of(6, 1, 2))).length).toBe(32);
  });

  test('what the package seals, the model opens, and the other way round', async () => {
    const prf = decodeBase64Url(named('ok').prf);
    const stream = decodeBase64Url(named('ok').value).subarray(ENVELOPE_BYTES);
    const key = await deriveValueKey(prf);
    const sealed = sealValue(key.keyCheck, NO_VALUE, await key.tag(valueMacInput(key.keyCheck, NO_VALUE, stream)), stream);
    expect(equal(sealed, await seal(await modelKey(prf), stream))).toBe(true);
    expect((await openEnvelope(sealed, await modelKey(prf))).ok).toBe(true);
    expect(() => sealValue(key.keyCheck.subarray(1), NO_VALUE, new Uint8Array(32), stream)).toThrow(RangeError);
  });
});

describe('T-K2: nothing of the session-key design is exported, and no reader takes a value without a key', () => {
  test('no authorization, session challenge, generation, sign-out record or backup door', () => {
    const gone = ['openAsBackup', 'encodeAuthorization', 'sessionChallenge', 'sessionGeneration', 'sessionGenerations', 'sessionIdOf', 'valueSigningInput', 'FIRST_GENERATION', 'AUTHORIZATION_BYTES_MAX', 'beginSessionSignOut', 'signOutsLeft', 'SIGN_OUT_RESERVE'];
    for (const name of gone) {
      expect((v2 as Record<string, unknown>)[name]).toBeUndefined();
      expect((protocol as Record<string, unknown>)[name]).toBeUndefined();
      expect((valueModule as Record<string, unknown>)[name]).toBeUndefined();
    }
  });

  test('the reader refuses a format 7 layout and a value offered with another key, and opens nothing without a verified tag', async () => {
    expect((await open(named('older format 7'))).ok).toBe(false);
    const ok = named('ok');
    const other = { ...ok, prf: named('wrong key').prf };
    expect(await open(other)).toEqual({ ok: false, refusal: 'value-key' });
  });
});

describe('the envelope under mutation', () => {
  test('no single changed byte of an honest value opens, for a reader that holds the publisher and for one that holds none', async () => {
    const vector = named('ok');
    const honest = decodeBase64Url(vector.value);
    // Every byte of the envelope, and a spread of the stream: the first and last 64 bytes and every 17th between.
    const positions = [...honest.keys()].filter((i) => i < ENVELOPE_BYTES + 64 || i >= honest.length - 64 || i % 17 === 0);
    for (const held of [vector.held, null]) {
      expect((await open(vector, honest, held)).ok).toBe(true);
      for (const at of positions) {
        const changed = honest.slice();
        changed[at]! ^= 1 << (at % 8);
        if ((await open(vector, changed, held)).ok) throw new Error(`a value with byte ${at} changed opened`);
      }
    }
    for (let n = 0; n <= ENVELOPE_BYTES + 1; n++) expect((await open(vector, honest.subarray(0, n))).ok).toBe(false);
    expect((await open(vector, Uint8Array.from([...honest, 0]))).ok).toBe(false);
  });
});

describe('32.18, N5: key histories are compared by whole certificate', () => {
  test('a history is the same, older, longer or diverged', async () => {
    const bare = named('ok').held!.authorityChain;
    const added = named('second passkey').held!.authorityChain;
    const retired = named('passkey retired').held!.authorityChain;
    expect(await relateHistories(bare, bare)).toBe('same');
    expect(await relateHistories(added, bare)).toBe('older');
    expect(await relateHistories(bare, added)).toBe('longer');
    expect(await relateHistories(added, retired)).toBe('longer');
    const refused = await open(named('diverged history'));
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.refusal).toBe('key-history');
      expect(await relateHistories(refused.histories!.held, refused.histories!.theirs)).toBe('diverged');
    }
  });
});

describe('the format 8 body', () => {
  test('packValue writes the stream with each publication’s vouchers, and the value sealed from it opens with them', async () => {
    const author = await makeAuthor();
    const state = await author.state([await author.held(await author.publication(1), 3), await author.held(await author.publication(2), 2)], { signed: false });
    state.publications = state.publications.map((p, i) => ({ ...p, vouchers: i === 0 ? [0] : null }));
    const packed = await packValue(state, 1 << 20);
    expect(packed.editions.whole).toBe(5);
    const prf = decodeBase64Url(named('ok').prf);
    const value = await seal(await modelKey(prf), packed.bytes);
    const opened = await openValue(value, { profile: PROFILE, held: { publisher: author.publisher, authorityChain: author.authorityChain }, key: await deriveValueKey(prf), readBy: () => author.keyId });
    if (!opened.ok) throw new Error(opened.refusal);
    expect(opened.value.publications.map((p) => p.vouchers)).toEqual([[0], null]);
    expect(opened.authorizedBy).toBe(author.keyId);
    expect(equal(opened.previous, NO_VALUE)).toBe(true);
  });

  test('a proven head carries no vouchers: the packer refuses a list beside a head proof', async () => {
    const author = await makeAuthor();
    const state = await author.state([await author.held(await author.publication(1), 2)]);
    state.publications = state.publications.map((p) => ({ ...p, vouchers: [0] }));
    await expect(packValue(state, 1 << 20)).rejects.toThrow(/proven or vouched/);
  });
});

describe('a passkey read may carry extension output; a kept proof may not', () => {
  // SOFTWARE: authenticator data built by hand, as Chromium's virtual authenticator returns it for a read that evaluates PRF over hmac-secret (flags 0x85).
  const clientData = async (challenge: Uint8Array) => new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(challenge).toString('base64url'), origin: PROFILE.origin, crossOrigin: false }));
  const data = async (flags: number, extra: number[] = []) => Uint8Array.from([...(await protocol.sha256(new TextEncoder().encode(PROFILE.rpId))), flags, 0, 0, 0, 3, ...extra]);
  const challenge = new Uint8Array(32).fill(7);

  test('checkReadAssertion allows the extension-data flag with data after the 37 bytes, and checkAssertion refuses it', async () => {
    const extended = await data(0x85, [0xa1, 0x61, 0x78, 0x01]);
    expect(await protocol.checkReadAssertion(await clientData(challenge), extended, challenge, PROFILE)).toEqual({ ok: true });
    expect((await protocol.checkAssertion(await clientData(challenge), extended, challenge, PROFILE)).ok).toBe(false);
    // Plain data passes both.
    expect(await protocol.checkReadAssertion(await clientData(challenge), await data(0x05), challenge, PROFILE)).toEqual({ ok: true });
    expect(await protocol.checkAssertion(await clientData(challenge), await data(0x05), challenge, PROFILE)).toEqual({ ok: true });
  });

  test('a read is still held to presence, verification, the relying party, no attested data, and a length that matches its flag', async () => {
    const bad: Uint8Array[] = [await data(0x81, [1]), await data(0x84, [1]), await data(0xc5, [1]), await data(0x85), await data(0x05, [1]), (await data(0x85, [1])).map((b, i) => (i === 0 ? b ^ 1 : b))];
    for (const authenticatorData of bad) expect((await protocol.checkReadAssertion(await clientData(challenge), authenticatorData, challenge, PROFILE)).ok).toBe(false);
    expect((await protocol.checkReadAssertion(await clientData(new Uint8Array(32)), await data(0x85, [1]), challenge, PROFILE)).ok).toBe(false);
  });
});
