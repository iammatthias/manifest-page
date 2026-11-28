// SOFTWARE-KEY FIXTURES. Every proof here comes from a software key (test/software-authenticator.ts
// or the public conformance scalars 1 and 2), never from a passkey ceremony. MP-T010: adding and
// retiring authority keys (PROTOCOL.md section 4).
import { describe, expect, test } from 'bun:test';
import { createECDH, createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  assembleBundle,
  beginAuthorityTransition,
  beginKeyAddition,
  beginKeyRetirement,
  canonicalize,
  challengeFor,
  compareApprovals,
  completeAuthorityTransition,
  encodeBase64Url,
  encodeBundleJson,
  foundPublisher,
  inspectBundle,
  nextAuthority,
  prepareSnapshot,
  ProtocolError,
  recordHash,
  sha256,
  verifyAuthorityChain,
  type AuthorityCertificate,
  type AuthorityHistory,
  type AuthorityRecord,
  type Bundle,
  type KeyDescriptor,
  type PendingTransition,
  type ProofRequest,
  type WebAuthnProof,
} from '../src';
import { PROFILE, rawSignatureToDer } from './software-authenticator';
import { AT, signer, world, type Signer } from './world';

const LATER = '2026-11-22T12:00:00.000Z';

/** Answers a request with the signer's software key, as a passkey would. */
const answer = (s: Signer, request: ProofRequest) => s.authenticator.prove(request.purpose, request.commitmentHash, request.keyId, { nonce: request.nonce });

async function transition(history: AuthorityHistory, pending: PendingTransition, signers: Signer[]) {
  const by = new Map(signers.map((s) => [s.key.keyId, s]));
  const proofs = await Promise.all(pending.requests.map((request) => answer(by.get(request.keyId)!, request)));
  return completeAuthorityTransition(history, pending, proofs, PROFILE);
}

/** A real history at epoch 32: `extra` is added and retired by `founder` sixteen times. */
async function walkToEpoch32(history: AuthorityHistory, founder: Signer, extra: Signer): Promise<AuthorityHistory> {
  let at = history;
  for (let epoch = 1; epoch <= 32; epoch++) {
    const pending =
      epoch % 2 === 1
        ? await beginKeyAddition(at, { key: extra.key, authorizer: founder.key.keyId, createdAt: LATER })
        : await beginKeyRetirement(at, { retire: extra.key.keyId, authorizer: founder.key.keyId, createdAt: LATER });
    at = { publisher: at.publisher, chain: (await transition(at, pending, [founder, extra])).chain };
  }
  return at;
}

/** The verdict for a snapshot over `chain`, signed by `by`. */
async function snapshotVerdict(w: Awaited<ReturnType<typeof world>>, chain: AuthorityCertificate[], by: Signer) {
  const config = await w.publication();
  const doc = w.document('<p>Signed.</p>');
  const edition = await w.edition(config, 'One', doc);
  const prepared = await prepareSnapshot({
    publisher: w.publisher,
    authorityChain: chain,
    manifest: w.manifest([await w.listing(config, [edition])]),
    records: [config, edition, doc],
    sequence: 1,
    previous: null,
    createdAt: AT,
  });
  const bundle = assembleBundle(prepared, await by.authenticator.prove('snapshot', prepared.snapshotHash, by.key.keyId));
  const result = await inspectBundle({ form: 'json', bytes: encodeBundleJson(bundle) }, { profile: PROFILE, contentPolicy: () => ({ ok: true }) });
  return result.status === 'rejected' ? { code: result.error.code, fieldPath: result.error.fieldPath } : result.status;
}

describe('adding and retiring keys', async () => {
  const w = await world();
  const founder = w.s;
  const second = await signer();
  const history: AuthorityHistory = { publisher: w.publisher, chain: w.chain };

  test('adding a second key asks the founder to authorize and the new key to accept, then signs with the new key', async () => {
    const pending = await beginKeyAddition(history, { key: second.key, authorizer: founder.key.keyId, createdAt: LATER });
    expect(pending.requests.map((r) => [r.purpose, r.keyId, r.credentialId])).toEqual([
      ['authority', founder.key.keyId, founder.key.credentialId],
      ['key-accept', second.key.keyId, second.key.credentialId],
    ]);
    expect(pending.requests.every((r) => r.commitmentHash === pending.authorityHash)).toBe(true);
    expect(pending.body).toMatchObject({ epoch: 1, previous: await recordHash(w.chain[0]!.body), createdAt: LATER });

    const done = await transition(history, pending, [founder, second]);
    expect(done.chain).toHaveLength(2);
    expect([...done.authority.keys.keys()].sort()).toEqual([founder.key.keyId, second.key.keyId].sort());
    expect(await snapshotVerdict(w, done.chain, second)).toBe('verified');
    expect(await snapshotVerdict(w, done.chain, founder)).toBe('verified');
  });

  test('retiring the founding key keeps older snapshots valid and refuses new ones it signs', async () => {
    const added = await transition(history, await beginKeyAddition(history, { key: second.key, authorizer: founder.key.keyId, createdAt: LATER }), [founder, second]);
    const afterAdd: AuthorityHistory = { publisher: w.publisher, chain: added.chain };
    const pending = await beginKeyRetirement(afterAdd, { retire: founder.key.keyId, authorizer: second.key.keyId, createdAt: LATER });
    expect(pending.requests.map((r) => [r.purpose, r.keyId])).toEqual([['authority', second.key.keyId]]);
    const retired = await transition(afterAdd, pending, [second]);
    expect([...retired.authority.keys.keys()]).toEqual([second.key.keyId]);

    // An older snapshot carries its own history, in which the founder is still active.
    expect(await snapshotVerdict(w, added.chain, founder)).toBe('verified');
    // Under the history that retired it, the founder can no longer sign.
    expect(await snapshotVerdict(w, retired.chain, founder)).toEqual({ code: 'INVALID_AUTHORITY', fieldPath: '/authorization/keyId' });
    expect(await snapshotVerdict(w, retired.chain, second)).toBe('verified');
  });

  test('the retiring key may authorize its own retirement', async () => {
    const added = await transition(history, await beginKeyAddition(history, { key: second.key, authorizer: founder.key.keyId, createdAt: LATER }), [founder, second]);
    const afterAdd: AuthorityHistory = { publisher: w.publisher, chain: added.chain };
    const retired = await transition(afterAdd, await beginKeyRetirement(afterAdd, { retire: founder.key.keyId, authorizer: founder.key.keyId, createdAt: LATER }), [founder]);
    expect([...retired.authority.keys.keys()]).toEqual([second.key.keyId]);
  });
});

describe('a history whose epoch 0 carries no approval (version 2, DESIGN 24.12)', async () => {
  const w = await world();
  const founder = w.s;
  const second = await signer();
  const bare: AuthorityHistory = { publisher: w.publisher, chain: [{ body: w.chain[0]!.body, approvals: [] }] };
  const optional = { epochZeroApproval: 'optional' } as const;

  test('is refused unless the caller allows it, as version 1 requires', async () => {
    await expect(beginKeyAddition(bare, { key: second.key, authorizer: founder.key.keyId, createdAt: LATER })).rejects.toMatchObject({ code: 'SCHEMA_INVALID', fieldPath: '/authorityChain/0/approvals' });
  });

  test('adds a key at epoch 1 with the founder’s authority approval and the new key’s acceptance, and the chain verifies only where epoch 0 may be bare', async () => {
    const pending = await beginKeyAddition(bare, { key: second.key, authorizer: founder.key.keyId, createdAt: LATER, ...optional });
    expect(pending.requests.map((r) => [r.purpose, r.keyId])).toEqual([
      ['authority', founder.key.keyId],
      ['key-accept', second.key.keyId],
    ]);
    const proofs = await Promise.all(pending.requests.map((request) => answer(request.keyId === founder.key.keyId ? founder : second, request)));
    await expect(completeAuthorityTransition(bare, pending, proofs, PROFILE)).rejects.toMatchObject({ code: 'SCHEMA_INVALID' });
    const done = await completeAuthorityTransition(bare, pending, proofs, PROFILE, optional);
    expect(done.chain[0]!.approvals).toEqual([]);
    expect(done.certificate.approvals.map((a) => [a.purpose, a.keyId])).toEqual([
      ['authority', founder.key.keyId],
      ['key-accept', second.key.keyId],
    ]);
    expect([...done.authority.keys.keys()].sort()).toEqual([founder.key.keyId, second.key.keyId].sort());
    expect((await verifyAuthorityChain(w.publisher, done.chain, PROFILE, '/authorityChain', '/publisher', optional)).body.epoch).toBe(1);
    await expect(verifyAuthorityChain(w.publisher, done.chain, PROFILE)).rejects.toMatchObject({ code: 'INVALID_AUTHORITY', fieldPath: '/authorityChain/0/approvals' });

    // Epoch 1 still needs its founder approval: one without it is refused even where epoch 0 may be bare.
    const unapproved = [...bare.chain, { ...done.certificate, approvals: done.certificate.approvals.filter((a) => a.purpose !== 'authority') }];
    await expect(verifyAuthorityChain(w.publisher, unapproved, PROFILE, '/authorityChain', '/publisher', optional)).rejects.toMatchObject({ code: 'INVALID_AUTHORITY', fieldPath: '/authorityChain/1/approvals' });

    // The new key then retires the founder at epoch 2.
    const after: AuthorityHistory = { publisher: w.publisher, chain: done.chain };
    const retire = await beginKeyRetirement(after, { retire: founder.key.keyId, authorizer: second.key.keyId, createdAt: LATER, ...optional });
    const retired = await completeAuthorityTransition(after, retire, [await answer(second, retire.requests[0]!)], PROFILE, optional);
    expect([...retired.authority.keys.keys()]).toEqual([second.key.keyId]);
  });
});

describe('rules refused before any proof is requested', async () => {
  const w = await world();
  const founder = w.s;
  const history: AuthorityHistory = { publisher: w.publisher, chain: w.chain };
  const others = await Promise.all(Array.from({ length: 8 }, () => signer()));
  const full = await transition(
    history,
    await beginAuthorityTransition(history, { add: others.slice(0, 7).map((s) => s.key), authorizer: founder.key.keyId, createdAt: LATER }),
    [founder, ...others.slice(0, 7)],
  );
  const eight: AuthorityHistory = { publisher: w.publisher, chain: full.chain };
  // begin* never touches an authenticator, so a refusal there means no proof was requested.
  const refusal = async (run: () => Promise<PendingTransition>) => {
    try {
      await run();
      return 'started';
    } catch (error) {
      if (error instanceof ProtocolError) return `${error.code}: ${error.message}`;
      throw error;
    }
  };
  const at32: AuthorityHistory = await walkToEpoch32(history, founder, others[6]!);
  const badKey: KeyDescriptor = { ...others[7]!.key, keyId: founder.key.keyId.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) };
  const sharedCredential: KeyDescriptor = { ...others[7]!.key, credentialId: founder.key.credentialId };

  const cases: Array<[string, () => Promise<PendingTransition>, string]> = [
    ['a ninth active key', () => beginKeyAddition(eight, { key: others[7]!.key, authorizer: founder.key.keyId, createdAt: LATER }), 'at most 8 active keys'],
    ['nine keys in one transition', () => beginAuthorityTransition(history, { add: others.map((s) => s.key), authorizer: founder.key.keyId, createdAt: LATER }), 'at most 8 active keys'],
    ['a 33rd transition', () => beginKeyAddition(at32, { key: others[7]!.key, authorizer: founder.key.keyId, createdAt: LATER }), 'at most 32 transitions'],
    ['retiring the last key', () => beginKeyRetirement(history, { retire: founder.key.keyId, authorizer: founder.key.keyId, createdAt: LATER }), 'last active key'],
    ['retiring a key that is not active', () => beginKeyRetirement(history, { retire: others[7]!.key.keyId, authorizer: founder.key.keyId, createdAt: LATER }), 'not active'],
    ['retiring a key twice', () => beginAuthorityTransition(eight, { retire: [others[0]!.key.keyId, others[0]!.key.keyId], authorizer: founder.key.keyId, createdAt: LATER }), 'retired twice'],
    ['adding an active key', () => beginKeyAddition(eight, { key: others[0]!.key, authorizer: founder.key.keyId, createdAt: LATER }), 'already active'],
    ['adding one key twice', () => beginAuthorityTransition(history, { add: [others[7]!.key, others[7]!.key], authorizer: founder.key.keyId, createdAt: LATER }), 'added twice'],
    ['a credential shared with an active key', () => beginKeyAddition(history, { key: sharedCredential, authorizer: founder.key.keyId, createdAt: LATER }), 'share a credential'],
    ['an invalid key descriptor', () => beginKeyAddition(history, { key: badKey, authorizer: founder.key.keyId, createdAt: LATER }), 'descriptor is invalid'],
    ['an authorizer that is not active', () => beginKeyAddition(history, { key: others[7]!.key, authorizer: others[7]!.key.keyId, createdAt: LATER }), 'authorizing key is not active'],
    ['a transition that changes nothing', () => beginAuthorityTransition(history, { authorizer: founder.key.keyId, createdAt: LATER }), 'add or retire'],
    ['an empty history', () => beginKeyAddition({ publisher: w.publisher, chain: [] }, { key: others[7]!.key, authorizer: founder.key.keyId, createdAt: LATER }), 'history is empty'],
  ];
  for (const [name, run, message] of cases) {
    test(`${name} is refused`, async () => {
      const result = await refusal(run);
      expect(result.startsWith('INVALID_AUTHORITY: ')).toBe(true);
      expect(result).toContain(message);
    });
  }

  test('a malformed createdAt is refused', async () => {
    expect(await refusal(() => beginKeyAddition(history, { key: others[7]!.key, authorizer: founder.key.keyId, createdAt: '2026-11-22' }))).toStartWith('SCHEMA_INVALID');
  });

  test('retiring one of eight keys while adding another keeps the count at eight', async () => {
    const pending = await beginAuthorityTransition(eight, { add: [others[7]!.key], retire: [others[0]!.key.keyId], authorizer: founder.key.keyId, createdAt: LATER });
    expect(pending.body.activeKeys).toHaveLength(8);
    const done = await transition(eight, pending, [founder, others[7]!]);
    expect(done.authority.keys.has(others[0]!.key.keyId)).toBe(false);
  });

  test('assembly refuses missing, extra, mismatched and invalid proofs', async () => {
    const second = others[7]!;
    const pending = await beginKeyAddition(history, { key: second.key, authorizer: founder.key.keyId, createdAt: LATER });
    const [authority, accept] = pending.requests as [ProofRequest, ProofRequest];
    const good = [await answer(founder, authority), await answer(second, accept)];
    const complete = async (proofs: WebAuthnProof[]) => {
      try {
        await completeAuthorityTransition(history, pending, proofs, PROFILE);
        return 'completed';
      } catch (error) {
        if (error instanceof ProtocolError) return error.code;
        throw error;
      }
    };
    expect(await complete([good[0]!])).toBe('INVALID_AUTHORITY');
    expect(await complete([...good, good[0]!])).toBe('INVALID_AUTHORITY');
    expect(await complete([good[0]!, good[0]!])).toBe('INVALID_AUTHORITY');
    expect(await complete([good[0]!, await second.authenticator.prove('key-accept', pending.authorityHash, second.key.keyId)])).toBe('INVALID_AUTHORITY');
    expect(await complete([good[0]!, { ...good[1]!, signature: good[0]!.signature }])).toBe('INVALID_SIGNATURE');
    expect(await complete([good[1]!, good[0]!])).toBe('completed');
  });
});

describe('the conformance corpus chain, rebuilt with the fixture keys', async () => {
  const bundle: Bundle = await Bun.file(join(import.meta.dir, '../../../spec/conformance/fixtures/valid.bundle.json')).json();
  const [fixture0, fixture1] = bundle.authorityChain as [AuthorityCertificate, AuthorityCertificate];
  const STAMP = '2026-11-21T00:00:00.000Z';
  const b64 = (bytes: Uint8Array) => encodeBase64Url(bytes);
  const sha = (text: string) => new Uint8Array(createHash('sha256').update(text).digest());
  /** reference.py make_software_proof's deterministic nonce. */
  const fixtureNonce = (label: string) => b64(sha(`FIXTURE-NONCE:${label}`));

  /** The public fixture scalar `n` as a software signer laid out like reference.py's proofs. */
  async function fixtureKey(n: number, label: string) {
    const d = new Uint8Array(32);
    d[31] = n;
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(d);
    const point = new Uint8Array(ecdh.getPublicKey());
    const publicKey = { alg: 'ES256' as const, crv: 'P-256' as const, x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) };
    const privateKey = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: b64(d), x: publicKey.x, y: publicKey.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const key: KeyDescriptor = { keyId: '', credentialId: b64(sha(`credential:${label}`)), publicKey };
    const prove = async (request: ProofRequest): Promise<WebAuthnProof> => {
      const clientDataJSON = new TextEncoder().encode(
        JSON.stringify({ type: 'webauthn.get', challenge: b64(await challengeFor(request)), origin: PROFILE.origin, crossOrigin: false }),
      );
      const authenticatorData = new Uint8Array([...(await sha256(new TextEncoder().encode(PROFILE.rpId))), 0x05, 0, 0, 0, 0]);
      const signed = new Uint8Array([...authenticatorData, ...(await sha256(clientDataJSON))]);
      const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, signed));
      return {
        profile: 'webauthn-es256-v1',
        purpose: request.purpose,
        commitmentHash: request.commitmentHash,
        keyId: request.keyId,
        nonce: request.nonce,
        credentialId: request.credentialId,
        clientDataJSON: b64(clientDataJSON),
        authenticatorData: b64(authenticatorData),
        signature: b64(rawSignatureToDer(raw)),
      };
    };
    return { key, publicKey, prove };
  }

  test('founding and the epoch-one key addition reproduce the fixture bodies, challenges and certificates', async () => {
    const one = await fixtureKey(1, 'one');
    const two = await fixtureKey(2, 'two');
    const founded = await foundPublisher(one.publicKey, new Uint8Array(sha('credential:one')), STAMP);
    expect(canonicalize(founded.authority)).toBe(canonicalize(fixture0.body));
    one.key.keyId = founded.publisher.foundingKey.keyId;
    two.key.keyId = fixture1.body.activeKeys.find((key) => key.publicKey.x === two.publicKey.x)!.keyId;
    expect(founded.publisher.foundingKey).toEqual(one.key);

    const founding: ProofRequest = {
      purpose: 'authority',
      commitmentHash: founded.authorityHash,
      keyId: one.key.keyId,
      credentialId: one.key.credentialId,
      nonce: fixtureNonce('authority-zero'),
    };
    const fresh0 = await one.prove(founding);
    expect({ ...fresh0, signature: '' }).toEqual({ ...fixture0.approvals[0]!, signature: '' });
    const history: AuthorityHistory = { publisher: founded.publisher, chain: [{ body: founded.authority, approvals: [fresh0] }] };
    await verifyAuthorityChain(founded.publisher, history.chain, PROFILE);

    const labels: Record<string, string> = { authority: 'authority-one', 'key-accept': 'key-two-accept' };
    const pending = await beginKeyAddition(history, { key: two.key, authorizer: one.key.keyId, createdAt: STAMP, nonce: (r) => fixtureNonce(labels[r.purpose]!) });
    expect(canonicalize(pending.body)).toBe(canonicalize(fixture1.body));
    expect(pending.authorityHash).toBe(await recordHash(fixture1.body));
    expect(pending.requests).toEqual(
      fixture1.approvals.map(({ purpose, commitmentHash, keyId, nonce, credentialId }) => ({ purpose: purpose as ProofRequest['purpose'], commitmentHash, keyId, nonce, credentialId })),
    );

    // Fresh signatures from the fixture scalars: every proof member but the randomized ECDSA signature matches.
    const signers = { [one.key.keyId]: one, [two.key.keyId]: two };
    const fresh = await Promise.all(pending.requests.map((r) => signers[r.keyId]!.prove(r)));
    const done = await completeAuthorityTransition(history, pending, fresh, PROFILE);
    expect(done.certificate.approvals.map((p) => ({ ...p, signature: '' }))).toEqual(fixture1.approvals.map((p) => ({ ...p, signature: '' })));

    // The fixture's own proofs, returned out of order, assemble into exactly the fixture chain.
    const fixtureHistory: AuthorityHistory = { publisher: founded.publisher, chain: [fixture0] };
    const assembled = await completeAuthorityTransition(fixtureHistory, pending, [...fixture1.approvals].reverse(), PROFILE);
    expect(canonicalize(assembled.chain as never)).toBe(canonicalize(bundle.authorityChain as never));
  });
});

describe('received histories and pending transitions are checked as untrusted input', async () => {
  const w = await world();
  const founder = w.s;
  const history: AuthorityHistory = { publisher: w.publisher, chain: w.chain };
  const [second, entrant, ...many] = await Promise.all(Array.from({ length: 11 }, () => signer()));
  const added = await transition(history, await beginKeyAddition(history, { key: second!.key, authorizer: founder.key.keyId, createdAt: LATER }), [founder, second!]);
  const birth = w.chain[0]!;
  const signers = new Map([founder, second!, entrant!, ...many].map((s) => [s.key.keyId, s]));
  const code = async (run: () => Promise<unknown>) => {
    try {
      await run();
      return 'accepted';
    } catch (error) {
      if (error instanceof ProtocolError) return error.code;
      throw error;
    }
  };

  const otherWorld = await world();
  const badHistories: Array<[string, AuthorityHistory]> = [
    ['an epoch gap', { publisher: w.publisher, chain: [birth, { ...added.certificate, body: { ...added.certificate.body, epoch: 4 } }] }],
    ['a missing founding proof', { publisher: w.publisher, chain: [{ body: birth.body, approvals: [] }] }],
    ['a founding proof for another commitment', { publisher: w.publisher, chain: [{ body: birth.body, approvals: [{ ...birth.approvals[0]!, commitmentHash: added.authority.authorityHash }] }] }],
    ['a certificate from another publisher', { publisher: w.publisher, chain: [otherWorld.chain[0]!] }],
    ['a body that is not version 1', { publisher: w.publisher, chain: [birth, { ...added.certificate, body: { ...added.certificate.body, v: 2 } as never }] }],
  ];
  for (const [name, bad] of badHistories) {
    test(`beginning a transition on a history with ${name} requests no proof`, async () => {
      let nonces = 0;
      const nonce = () => {
        nonces++;
        return encodeBase64Url(new Uint8Array(32).fill(9));
      };
      const result = await code(() => beginKeyAddition(bad, { key: entrant!.key, authorizer: founder.key.keyId, createdAt: LATER, nonce }));
      expect(result).not.toBe('accepted');
      expect(nonces).toBe(0);
    });
  }

  /** A pending transition built by hand, as a caller or a stored value could hand one in. */
  async function constructed(previous: AuthorityRecord, activeKeys: KeyDescriptor[], entrants: Signer[], edit: (body: AuthorityRecord) => AuthorityRecord = (b) => b) {
    const body = edit((await nextAuthority(previous, activeKeys, LATER)).body);
    const authorityHash = await recordHash(body);
    const nonce = encodeBase64Url(new Uint8Array(32).fill(31));
    const request = (purpose: ProofRequest['purpose'], { key }: Signer): ProofRequest => ({ purpose, keyId: key.keyId, credentialId: key.credentialId, commitmentHash: authorityHash, nonce });
    const requests = [request('authority', founder), ...entrants.map((s) => request('key-accept', s))].sort(compareApprovals);
    return { body, authorityHash, requests } satisfies PendingTransition;
  }
  const sign = (pending: PendingTransition) => Promise.all(pending.requests.map((r) => answer(signers.get(r.keyId)!, r)));
  const complete = async (from: AuthorityHistory, pending: PendingTransition) => {
    const proofs = await sign(pending);
    return code(() => completeAuthorityTransition(from, pending, proofs, PROFILE));
  };

  test('a constructed transition with no active key is refused', async () => {
    expect(await complete(history, await constructed(birth.body, [], []))).toBe('SCHEMA_INVALID');
  });

  test('a constructed transition to nine active keys with ten approvals is refused', async () => {
    const nine = [founder, ...many.slice(0, 8)];
    expect(await complete(history, await constructed(birth.body, nine.map((s) => s.key), many.slice(0, 8)))).toBe('SCHEMA_INVALID');
  });

  test('a constructed version 2 body is refused', async () => {
    const pending = await constructed(birth.body, [founder.key, entrant!.key], [entrant!], (b) => ({ ...b, v: 2 }) as never);
    expect(await complete(history, pending)).toBe('UNSUPPORTED_VERSION');
  });

  test('a 33rd transition assembled by hand is refused', async () => {
    const at32 = await walkToEpoch32(history, founder, many[8]!);
    expect(at32.chain).toHaveLength(33);
    expect(await code(() => beginKeyAddition(at32, { key: entrant!.key, authorizer: founder.key.keyId, createdAt: LATER }))).toBe('INVALID_AUTHORITY');
    const pending = await constructed(at32.chain.at(-1)!.body, [founder.key, entrant!.key], [entrant!]);
    expect(await complete(at32, pending)).not.toBe('accepted');
  });

  test('a pending transition whose hash is not its body is refused', async () => {
    const pending = await constructed(birth.body, [founder.key, entrant!.key], [entrant!]);
    const other = await constructed(birth.body, [founder.key, many[0]!.key], [many[0]!]);
    expect(await complete(history, { ...pending, authorityHash: other.authorityHash })).toBe('INVALID_AUTHORITY');
  });

  test('requests that name a key outside the transition are refused with a protocol error', async () => {
    const pending = await constructed(birth.body, [founder.key, entrant!.key], [entrant!]);
    const outsider = pending.requests.map((r) => (r.purpose === 'key-accept' ? { ...r, keyId: many[0]!.key.keyId, credentialId: many[0]!.key.credentialId } : r));
    expect(await complete(history, { ...pending, requests: outsider })).toBe('INVALID_AUTHORITY');
    const missing = pending.requests.filter((r) => r.purpose === 'authority');
    expect(await complete(history, { ...pending, requests: missing })).toBe('INVALID_AUTHORITY');
  });

  test('completion reverifies the history it extends', async () => {
    const pending = await beginKeyAddition(history, { key: entrant!.key, authorizer: founder.key.keyId, createdAt: LATER });
    const forged: AuthorityHistory = { publisher: w.publisher, chain: [{ body: birth.body, approvals: [] }] };
    expect(await complete(forged, pending)).not.toBe('accepted');
    expect(await complete(history, pending)).toBe('accepted');
  });
});
