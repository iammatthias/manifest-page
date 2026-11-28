// SC-14 and SC-15 (factory/reviews/codex-signer-conformance.md): registration flags, extension data
// and challenge length. SOFTWARE-KEY FIXTURES: the software authenticator, never a passkey ceremony.
import { describe, expect, test } from 'bun:test';
import { verifyRegistration } from '../src';
import { PROFILE, softwareAuthenticator, softwareRegistration } from './software-authenticator';

const UP = 0x01, RFU1 = 0x02, UV = 0x04, BE = 0x08, BS = 0x10, RFU2 = 0x20, AT = 0x40, ED = 0x80;
const BASE = UP | UV | AT;

const text = (s: string) => [0x60 + s.length, ...new TextEncoder().encode(s)];
/** {"credProtect": 2}, as CTAP 2.1 authenticators return it. */
const CRED_PROTECT = [0xa1, ...text('credProtect'), 0x02];
/** {"hmac-secret": true}. */
const HMAC_SECRET = [0xa1, ...text('hmac-secret'), 0xf5];

const verify = async (overrides: Parameters<typeof softwareRegistration>[1]) => {
  const authenticator = await softwareAuthenticator();
  const result = await verifyRegistration(await softwareRegistration(authenticator, overrides), PROFILE);
  return result.ok ? 'ok' : result.failure;
};

describe('registration flags (SC-14, WebAuthn sections 6.1 and 7.1)', () => {
  test.each([
    ['UP, UV and AT', BASE],
    ['backup eligible', BASE | BE],
    ['backup eligible and backed up, as a synced passkey', BASE | BE | BS],
  ])('accepts %s', async (_label, flags) => {
    expect(await verify({ flags })).toBe('ok');
  });

  test.each([
    ['backed up without backup eligibility', BASE | BS],
    ['reserved bit 1', BASE | RFU1],
    ['reserved bit 5', BASE | RFU2],
  ])('refuses %s', async (_label, flags) => {
    expect(await verify({ flags })).toBe('flags');
  });
});

describe('registration extension data (SC-14)', () => {
  test.each([
    ['credProtect', CRED_PROTECT, BASE | ED],
    ['hmac-secret on a synced passkey', HMAC_SECRET, BASE | BE | BS | ED],
    ['two extensions', [0xa2, ...text('credProtect'), 0x01, ...text('hmac-secret'), 0xf4], BASE | ED],
    ['a nested value', [0xa1, ...text('x'), 0x82, 0xa1, ...text('y'), 0x40, 0x19, 0x01, 0x00], BASE | ED],
    ['an empty map', [0xa0], BASE | ED],
  ])('accepts %s', async (_label, trailing, flags) => {
    expect(await verify({ flags, trailing })).toBe('ok');
  });

  const deep = (levels: number) => [0xa1, ...text('x'), ...Array(levels).fill(0x81), 0x00];
  test.each([
    ['the flag with no bytes', []],
    ['a break byte', [0xff]],
    ['a non-map', [0x02]],
    ['an array', [0x81, 0x01]],
    ['a truncated map', [0xa1, ...text('credProtect')]],
    ['a truncated key', [0xa1, 0x6b, 0x63, 0x72]],
    ['an indefinite-length map', [0xbf, ...text('credProtect'), 0x02, 0xff]],
    ['an indefinite-length string inside', [0xa1, ...text('x'), 0x7f, 0x61, 0x61, 0xff]],
    ['trailing bytes after the map', [...CRED_PROTECT, 0x00]],
    ['a non-text key', [0xa1, 0x01, 0x02]],
    ['a duplicate key', [0xa2, ...text('x'), 0x01, ...text('x'), 0x02]],
    ['a key that is not UTF-8', [0xa1, 0x61, 0xff, 0x01]],
    ['a length past the data', [0xa1, ...text('x'), 0x5b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]],
    ['a map claiming more pairs than bytes', [0xba, 0xff, 0xff, 0xff, 0xff]],
    ['a reserved additional value', [0xa1, ...text('x'), 0x1c]],
    ['a one-byte simple value below 32', [0xa1, ...text('x'), 0xf8, 0x10]],
    ['nesting past 16 levels', deep(17)],
    ['nesting 100,000 levels deep, refused at the bound without exhausting the stack', deep(100_000)],
  ])('refuses %s', async (_label, trailing) => {
    expect(await verify({ flags: BASE | ED, trailing })).toBe('extension-data');
  });

  test('nesting within the bound is accepted', async () => {
    expect(await verify({ flags: BASE | ED, trailing: deep(14) })).toBe('ok');
  });

  test('extension bytes without the flag are refused, as before', async () => {
    expect(await verify({ flags: BASE, trailing: CRED_PROTECT })).toBe('authenticator-data-length');
  });
});

describe('registration challenge length (SC-15, MP-PRO-030)', () => {
  test.each([0, 1, 31, 33, 64])('refuses a %i-byte challenge even when the client data encodes it', async (length) => {
    expect(await verify({ challenge: crypto.getRandomValues(new Uint8Array(length)) })).toBe('challenge-length');
  });

  test('accepts the 32-byte challenge every caller sends', async () => {
    expect(await verify({ challenge: crypto.getRandomValues(new Uint8Array(32)) })).toBe('ok');
  });
});
