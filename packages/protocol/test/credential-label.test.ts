// SOFTWARE KEYS: the fact DESIGN 33 rests on, that a key history binds a key descriptor's
// credential id to nothing. A history may give its own key the credential id of another publisher's
// passkey, at its founding or in a later epoch, and the chain still verifies. So the store compares
// credential ids across the accounts it holds (33.9, S1), and a login counts an account only when the
// signature verifies under that account's key for the credential (33.3, step 0). Reviews 33 and 33b
// ran both as probes.
import { describe, expect, test } from 'bun:test';
import { beginKeyAddition, completeAuthorityTransition, decodeBase64Url, foundPublisher, verifyAuthorityChain, type AuthorityHistory } from '../src';
import { PROFILE } from './software-authenticator';
import { AT, signer, type Signer } from './world';

const options = { epochZeroApproval: 'optional' } as const;

describe('a key descriptor’s credential id is not bound to its key', () => {
  test('a founding key carrying another passkey’s credential id verifies, with the same credential id and another key id', async () => {
    const [victim, attacker] = await Promise.all([signer(), signer()]);
    const spoof = await foundPublisher(attacker.authenticator.publicKey, decodeBase64Url(victim.key.credentialId), AT);
    const verified = await verifyAuthorityChain(spoof.publisher, [{ body: spoof.authority, approvals: [] }], PROFILE, '/authorityChain', '/publisher', options);
    const [key] = [...verified.keys.values()];
    expect(key!.credentialId).toBe(victim.key.credentialId);
    expect(key!.keyId).not.toBe(victim.key.keyId);
  });

  test('a later epoch that adds an attacker key labelled with another passkey’s credential id verifies, with the attacker’s own key-accept proof', async () => {
    const [victim, founder, attacker] = await Promise.all([signer(), signer(), signer()]);
    // The key-accept proof's credentialId member is not under its signature, so the attacker sets it to the label.
    attacker.authenticator.credentialId = decodeBase64Url(victim.key.credentialId);
    const labelled: Signer = { authenticator: attacker.authenticator, key: { ...attacker.key, credentialId: victim.key.credentialId } };
    const founded = await foundPublisher(founder.authenticator.publicKey, founder.authenticator.credentialId, AT);
    const history: AuthorityHistory = { publisher: founded.publisher, chain: [{ body: founded.authority, approvals: [await founder.authenticator.prove('authority', founded.authorityHash, founder.key.keyId)] }] };
    const pending = await beginKeyAddition(history, { key: labelled.key, authorizer: founder.key.keyId, createdAt: '2026-11-25T00:00:00.000Z' });
    const by = new Map([founder, labelled].map((s) => [s.key.keyId, s]));
    const proofs = await Promise.all(
      pending.requests.map(async (request) => {
        const r = request as { purpose: never; commitmentHash: string; keyId: string; nonce: string; credentialId: string };
        return { ...(await by.get(r.keyId)!.authenticator.prove(r.purpose, r.commitmentHash, r.keyId, { nonce: r.nonce })), credentialId: r.credentialId };
      }),
    );
    const done = await completeAuthorityTransition(history, pending, proofs, PROFILE, options as never);
    const verified = await verifyAuthorityChain(founded.publisher, done.chain, PROFILE, '/authorityChain', '/publisher', options);
    const added = [...verified.keys.values()].find((k) => k.keyId === labelled.key.keyId)!;
    expect(done.chain).toHaveLength(2);
    expect(added.credentialId).toBe(victim.key.credentialId);
    expect(added.keyId).not.toBe(victim.key.keyId);
  });
});
