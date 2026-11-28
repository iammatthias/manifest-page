import { describe, expect, test } from 'bun:test';
import {
  canonicalize,
  decodeBase64Url,
  derSignatureToRaw,
  encodeBase64Url,
  foundPublisher,
  parseProtocolJson,
  verifyProof,
  verifyRegistration,
} from '../src';
import { PROFILE, softwareAuthenticator, softwareRegistration, type SoftwareAuthenticator } from './software-authenticator';

describe('base64url', () => {
  test('round-trips bytes without padding', () => {
    expect(encodeBase64Url(new Uint8Array([251, 255, 0]))).toBe('-_8A');
    expect([...decodeBase64Url('-_8A')]).toEqual([251, 255, 0]);
  });

  test.each(['AA==', 'A', 'AB', 'A A', '+/8A'])('rejects %p', (text) => {
    expect(() => decodeBase64Url(text)).toThrow();
  });
});

describe('canonical JSON', () => {
  test('orders members by UTF-16 code unit and nests', () => {
    expect(canonicalize({ b: 1, a: [true, null, 'x'], 'é': 0, Z: {} })).toBe(
      '{"Z":{},"a":[true,null,"x"],"b":1,"é":0}',
    );
  });

  test.each([1.5, -1, -0, 2 ** 53])('rejects number %p', (value) => {
    expect(() => canonicalize(value)).toThrow();
  });

  test('rejects an unpaired surrogate', () => {
    expect(() => canonicalize('\ud800')).toThrow();
  });
});

describe('duplicate-aware JSON parsing', () => {
  test('parses what JSON.parse parses', () => {
    const text = ' {"a":[1,0,9007199254740991,"x\\n\\u00e9",true,false,null],"b":{"c":{}}} ';
    expect(parseProtocolJson(text)).toEqual(JSON.parse(text));
  });

  test.each([
    '{"a":1,"a":2}',
    '{"a":{"b":1,"b":1}}',
    '{"__proto__":1,"__proto__":2}',
    '{"a":1}x',
    '{"a":01}',
    '[1,]',
    '{"a"}',
    '',
    '"\\ud800"',
    '"\\udfff"',
    '{"\\ud800":0}',
    '1.5',
    '-1',
    '1e3',
    '9007199254740992',
  ])(
    'rejects %p',
    (text) => {
      expect(() => parseProtocolJson(text)).toThrow();
    },
  );
});

describe('founding a publisher', () => {
  test('the same key and time give the same identities', async () => {
    const authenticator = await softwareAuthenticator();
    const first = await foundPublisher(authenticator.publicKey, authenticator.credentialId, '2026-11-21T00:00:00.000Z');
    const second = await foundPublisher(authenticator.publicKey, authenticator.credentialId, '2026-11-21T00:00:00.000Z');
    expect(second).toEqual(first);
    expect(decodeBase64Url(first.publisher.publisherId)).toHaveLength(32);
    expect(first.publisher.publisherId).not.toBe(first.publisher.foundingKey.keyId);
  });

  test('the publisher identity ignores the creation time, the authority hash does not', async () => {
    const authenticator = await softwareAuthenticator();
    const first = await foundPublisher(authenticator.publicKey, authenticator.credentialId, '2026-11-21T00:00:00.000Z');
    const later = await foundPublisher(authenticator.publicKey, authenticator.credentialId, '2026-11-22T00:00:00.000Z');
    expect(later.publisher.publisherId).toBe(first.publisher.publisherId);
    expect(later.authorityHash).not.toBe(first.authorityHash);
  });

  test('epoch zero holds exactly the founding key', async () => {
    const authenticator = await softwareAuthenticator();
    const { publisher, authority } = await foundPublisher(
      authenticator.publicKey,
      authenticator.credentialId,
      '2026-11-21T00:00:00.000Z',
    );
    expect(authority).toMatchObject({ epoch: 0, previous: null, activeKeys: [publisher.foundingKey] });
  });
});

describe('WebAuthn proof verification (software-key fixtures)', () => {
  async function founded() {
    const authenticator = await softwareAuthenticator();
    const { publisher, authorityHash } = await foundPublisher(
      authenticator.publicKey,
      authenticator.credentialId,
      '2026-11-21T00:00:00.000Z',
    );
    const key = publisher.foundingKey;
    const expected = { purpose: 'authority' as const, commitmentHash: authorityHash, key };
    const prove = (overrides?: Parameters<SoftwareAuthenticator['prove']>[3]) =>
      authenticator.prove('authority', authorityHash, key.keyId, overrides);
    return { expected, prove };
  }

  test('accepts a founding authority proof', async () => {
    const { expected, prove } = await founded();
    expect(await verifyProof(await prove(), expected, PROFILE)).toEqual({ ok: true });
  });

  test('accepts backup-eligible and backed-up flags', async () => {
    const { expected, prove } = await founded();
    expect(await verifyProof(await prove({ flags: 0x1d }), expected, PROFILE)).toEqual({ ok: true });
  });

  test.each([
    ['another origin', { origin: 'https://manifest.page' }, 'origin-mismatch'],
    ['a registration ceremony type', { type: 'webauthn.create' }, 'client-data-type'],
    ['another relying party', { rpId: 'manifest.page' }, 'rp-id-mismatch'],
    ['missing user verification', { flags: 0x01 }, 'flags'],
    ['missing user presence', { flags: 0x04 }, 'flags'],
    ['backup state without eligibility', { flags: 0x15 }, 'flags'],
    ['extension data', { flags: 0x85 }, 'flags'],
    ['38 bytes of authenticator data', { extraAuthenticatorData: [0] }, 'authenticator-data-length'],
  ] as const)('rejects %s', async (_label, overrides, failure) => {
    const { expected, prove } = await founded();
    expect(await verifyProof(await prove(overrides), expected, PROFILE)).toEqual({ ok: false, failure });
  });

  test('rejects a proof for another commitment', async () => {
    const { expected, prove } = await founded();
    const proof = await prove();
    const other = { ...expected, commitmentHash: expected.key.keyId };
    expect(await verifyProof(proof, other, PROFILE)).toEqual({ ok: false, failure: 'proof-mismatch' });
  });

  test('rejects a proof whose stated commitment was swapped after signing', async () => {
    const { expected, prove } = await founded();
    const proof = { ...(await prove()), commitmentHash: expected.key.keyId };
    const other = { ...expected, commitmentHash: expected.key.keyId };
    expect(await verifyProof(proof, other, PROFILE)).toEqual({ ok: false, failure: 'challenge-mismatch' });
  });

  test('rejects a proof reused for another purpose', async () => {
    const { expected, prove } = await founded();
    const proof = { ...(await prove()), purpose: 'snapshot' as const };
    const other = { ...expected, purpose: 'snapshot' as const };
    expect(await verifyProof(proof, other, PROFILE)).toEqual({ ok: false, failure: 'challenge-mismatch' });
  });

  test('rejects a signature from a different key', async () => {
    const { expected } = await founded();
    const stranger = await softwareAuthenticator();
    const proof = await stranger.prove('authority', expected.commitmentHash, expected.key.keyId);
    const result = await verifyProof({ ...proof, credentialId: expected.key.credentialId }, expected, PROFILE);
    expect(result).toEqual({ ok: false, failure: 'signature-invalid' });
  });

  test('rejects a key descriptor whose fingerprint does not match its public key', async () => {
    const { expected } = await founded();
    const authenticator = await softwareAuthenticator();
    const { publisher, authorityHash } = await foundPublisher(
      authenticator.publicKey,
      authenticator.credentialId,
      '2026-11-21T00:00:00.000Z',
    );
    const key = { ...publisher.foundingKey, keyId: expected.key.keyId };
    const proof = await authenticator.prove('authority', authorityHash, key.keyId);
    const result = await verifyProof(proof, { purpose: 'authority', commitmentHash: authorityHash, key }, PROFILE);
    expect(result).toEqual({ ok: false, failure: 'key-descriptor' });
  });

  test('rejects correctly signed client data above 4,096 bytes', async () => {
    const { expected, prove } = await founded();
    const proof = await prove({ clientDataPadding: 'x'.repeat(4096) });
    expect(await verifyProof(proof, expected, PROFILE)).toEqual({ ok: false, failure: 'client-data-size' });
  });

  test('rejects correctly signed client data holding a lone surrogate', async () => {
    const { expected, prove } = await founded();
    const proof = await prove({ clientDataPadding: '\ud800' });
    expect(await verifyProof(proof, expected, PROFILE)).toEqual({ ok: false, failure: 'client-data-malformed' });
  });

  test('rejects another credential id', async () => {
    const { expected, prove } = await founded();
    const proof = { ...(await prove()), credentialId: 'AAAA' };
    expect(await verifyProof(proof, expected, PROFILE)).toEqual({ ok: false, failure: 'credential-mismatch' });
  });

  test('rejects duplicate members in client data', async () => {
    const { expected, prove } = await founded();
    const proof = await prove();
    const text = new TextDecoder().decode(decodeBase64Url(proof.clientDataJSON));
    const duplicated = text.replace('{', '{"origin":"https://evil.example",');
    const tampered = { ...proof, clientDataJSON: encodeBase64Url(new TextEncoder().encode(duplicated)) };
    expect(await verifyProof(tampered, expected, PROFILE)).toEqual({ ok: false, failure: 'client-data-malformed' });
  });
});

describe('registration verification (software-key fixtures)', () => {
  test('returns the attested public key for a consistent registration', async () => {
    const authenticator = await softwareAuthenticator();
    const registration = await softwareRegistration(authenticator);
    expect(await verifyRegistration(registration, PROFILE)).toEqual({ ok: true, publicKey: authenticator.publicKey });
  });

  test.each([
    ['no attested credential data', { truncateAt: 37, flags: 0x05 }, 'authenticator-data-length'],
    ['the attested flag unset', { flags: 0x05 }, 'flags'],
    ['truncated attested credential data', { truncateAt: 60 }, 'attested-credential'],
    ['a different attested credential id', { attestedCredentialId: new Uint8Array(16).fill(1) }, 'credential-mismatch'],
    ['missing user verification', { flags: 0x41 }, 'flags'],
    ['another relying party', { rpId: 'manifest.page' }, 'rp-id-mismatch'],
    ['an assertion ceremony type', { type: 'webauthn.get' }, 'client-data-type'],
    ['a non-ES256 key encoding', { coseAlgorithmByte: 0x27 }, 'attested-credential'],
    ['undeclared trailing bytes', { trailing: [0] }, 'authenticator-data-length'],
  ] as const)('rejects %s', async (_label, overrides, failure) => {
    const registration = await softwareRegistration(await softwareAuthenticator(), overrides);
    expect(await verifyRegistration(registration, PROFILE)).toEqual({ ok: false, failure });
  });

  test('rejects a replayed registration under a fresh challenge', async () => {
    const registration = await softwareRegistration(await softwareAuthenticator());
    const replayed = { ...registration, challenge: new Uint8Array(32).fill(7) };
    expect(await verifyRegistration(replayed, PROFILE)).toEqual({ ok: false, failure: 'challenge-mismatch' });
  });
});

describe('DER signatures', () => {
  const r = new Array(32).fill(0x11);
  const s = new Array(32).fill(0x22);
  const der = (rBytes: number[], sBytes: number[], trailing: number[] = []) => {
    const body = [0x02, rBytes.length, ...rBytes, 0x02, sBytes.length, ...sBytes];
    return new Uint8Array([0x30, body.length, ...body, ...trailing]);
  };

  test('converts minimal integers to fixed-width r and s', () => {
    expect([...derSignatureToRaw(der(r, s))!]).toEqual([...r, ...s]);
    expect([...derSignatureToRaw(der([0x01], [0x00, 0x80]))!]).toEqual([
      ...new Array(31).fill(0), 0x01, ...new Array(31).fill(0), 0x80,
    ]);
  });

  test('accepts a high s value', () => {
    const highS = [0x00, 0xff, 0xff, 0xff, 0xff, 0x00, ...new Array(27).fill(0x00)];
    expect(derSignatureToRaw(der(r, highS))).toBeDefined();
  });

  test.each([
    ['trailing bytes', der(r, s, [0x00])],
    ['a negative integer', der([0x80, ...r.slice(1)], s)],
    ['a padded integer', der([0x00, ...r], s)],
    ['zero', der([0x00], s)],
    ['a value at the group order', der([0x00, ...new Array(32).fill(0xff)], s)],
    ['a wrong outer length', new Uint8Array([0x30, 0x05, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01])],
  ])('rejects %s', (_label, bytes) => {
    expect(derSignatureToRaw(bytes)).toBeUndefined();
  });
});
