// SYNTHETIC: an in-memory KeyVault stands in for the operating system's key store. These cases
// prove the software credential's bytes and refusals only; none is passkey evidence.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { encodeBase64Url, verifyAuthorityChain, verifyProof, type ChallengeInput } from '@manifest/protocol';
import { POLICY_VERSION, SignerError, type SnapshotSigningRequest as SigningRequest, type StudioStorePort } from '../src';
import type { PreparationBinding } from '../src/ports/store';
import {
  browserPasskey,
  capabilityProblems,
  credentialPolicy,
  foundSoftwarePublisher,
  NO_SIGNER,
  softwareCredential,
  SoftwareCredential,
  softwareSigner,
  type ApprovalSubject,
  type Approver,
  type KeyVault,
  type SignerCapabilities,
  type SigningApproval,
} from '../src/signer';
import { PROFILE } from './software-authenticator';

const SCHEMAS = join(import.meta.dir, '../../../spec/schemas');
const ajv = new Ajv2020({ strict: false, validateFormats: false });
for (const file of readdirSync(SCHEMAS).filter((f) => f.endsWith('.schema.json'))) ajv.addSchema(JSON.parse(readFileSync(join(SCHEMAS, file), 'utf8')));
const validCapability = ajv.compile({ $ref: 'https://manifest.page/schemas/v1/api.schema.json#/$defs/SignerCapabilities' });

export function memoryVault(): KeyVault & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    kind: 'memory (test only)',
    entries,
    put: async (reference, secret) => void entries.set(reference, secret),
    get: async (reference) => entries.get(reference) ?? null,
    remove: async (reference) => void entries.delete(reference),
  };
}

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const digest = (fill: number) => encodeBase64Url(new Uint8Array(32).fill(fill));
const approveAll: Approver = async () => 'approved';

async function found(vault: KeyVault, policy: 'unattended' | 'approval-required' = 'unattended', approver: Approver = approveAll) {
  const outcome = await foundSoftwarePublisher({ vault, profile: PROFILE, policy, owner: 'agent', now: () => new Date('2026-11-21T10:00:00.000Z'), random, approver, commit: async () => ({ ok: null }) });
  if (outcome.kind !== 'founded') throw new Error(`founding failed: ${JSON.stringify(outcome)}`);
  return outcome.founded;
}

/** A store that holds the given preparations, each still current, and nothing else: all the signer reads. */
function preparations(...requests: SigningRequest[]): StudioStorePort {
  const byId = new Map(requests.map((r) => [`${r.projectId}/${r.preparationId}`, r]));
  return {
    project: (projectId: string) => ({
      loadPreparation: async (preparationId: string) => {
        const r = byId.get(`${projectId}/${preparationId}`);
        const binding: PreparationBinding | null = r
          ? { snapshotHash: r.snapshotHash, outputFormat: r.outputFormat, authorityHash: r.authorityHash, policyVersion: POLICY_VERSION, expectedHead: null, draftId: null, draftRevision: null, settingsRevisions: [], projectRevision: 1 }
          : null;
        return { kind: 'ok', value: binding ? { preparationId, binding, records: [{ hash: r!.editionId, record: { previous: null } }] } : null };
      },
      load: async () => ({ kind: 'ok', value: { metadata: { revision: 1, selectedSnapshotHash: null }, publisher: { selectedAuthorityHash: requests[0]!.authorityHash } } }),
    }),
  } as unknown as StudioStorePort;
}

function requestFor(keyId: string, fill = 3, outputFormat: 'url' | 'file' = 'url'): SigningRequest {
  return {
    operation: 'edition.publish',
    projectId: '11111111-1111-4111-8111-111111111111',
    preparationId: digest(fill + 100),
    publisherId: digest(10),
    publicationId: digest(11),
    editionId: digest(12),
    snapshotHash: digest(fill),
    authorityHash: digest(13),
    keyId,
    outputFormat,
  };
}
const challengeFor = (request: SigningRequest): ChallengeInput => ({ purpose: 'snapshot', commitmentHash: request.snapshotHash, keyId: request.keyId, nonce: digest(4) });

/** A vault whose reads wait for `release`, so a test can act while a signature is in flight. */
function heldVault(vault: KeyVault & { entries: Map<string, string> }) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let reads = 0;
  return {
    release,
    reads: () => reads,
    vault: { ...vault, get: async (reference: string) => (reads++, await gate, vault.get(reference)) },
  };
}

describe('signer capability records', () => {
  const records: [string, SignerCapabilities][] = [
    ['no signer', NO_SIGNER],
    ['browser passkey', browserPasskey('1', true)],
    ['browser without WebAuthn', browserPasskey('1', false)],
  ];
  for (const [name, record] of records) {
    test(`${name} conforms to SignerCapabilities`, () => {
      expect(validCapability(record)).toBe(true);
      expect(capabilityProblems(record)).toEqual([]);
    });
  }

  test('the software credential reports its real policy, which breaks only the schema rule for a missing execution context', () => {
    for (const policy of ['unattended', 'approval-required'] as const) {
      const record = softwareCredential('1', 'agent', policy);
      expect(record.approvalMode).toBe(policy);
      expect(validCapability(record)).toBe(false);
      expect(capabilityProblems(record)).toEqual(['without an execution context, approval and availability are unavailable or unverified']);
      // Every other rule holds: with approvalMode unavailable the same record is schema-valid.
      expect(validCapability({ ...record, approvalMode: 'unavailable' })).toBe(true);
    }
  });

  test('no constructor claims validated unattended support', () => {
    for (const [, record] of [...records, ['software credential', softwareCredential('1', 'agent', 'unattended')] as const]) {
      expect(record.unattendedSupport).not.toBe('supported');
      expect(record.evidenceStatus).not.toBe('production-validated');
    }
  });

  test('the checks agree with the schema on records it rejects', () => {
    const claims: SignerCapabilities[] = [
      { ...softwareCredential('1', 'agent', 'unattended'), approvalMode: 'unavailable', unattendedSupport: 'supported' },
      { ...softwareCredential('1', 'agent', 'unattended'), approvalMode: 'unavailable', assertionAvailability: 'available' },
      { ...NO_SIGNER, assertionAvailability: 'available' },
      { ...browserPasskey('1', true), adapterVersion: null },
    ];
    for (const claim of claims) {
      expect(validCapability(claim)).toBe(false);
      expect(capabilityProblems(claim).length).toBeGreaterThan(0);
    }
  });
});

describe('software credential', () => {
  test('founding produces a publisher whose authority chain verifies, and stores the key only in the vault', async () => {
    const vault = memoryVault();
    const founded = await found(vault);
    const chain = await verifyAuthorityChain(founded.publisher, [founded.certificate], PROFILE);
    expect(chain.body.publisherId).toBe(founded.publisher.publisherId);
    expect(chain.keys.has(founded.publisher.foundingKey.keyId)).toBe(true);
    expect(vault.entries.size).toBe(1);
    const secret = JSON.parse([...vault.entries.values()][0]!) as { d: string };
    expect(JSON.stringify(founded)).not.toContain(secret.d);
    expect(await credentialPolicy(vault, founded.credentialId)).toEqual({ policy: 'unattended', owner: 'agent', rpId: PROFILE.rpId });
  });

  test('a signer signs a stored preparation\'s commitment, and the proof verifies', async () => {
    const vault = memoryVault();
    const founded = await found(vault);
    const request = requestFor(founded.publisher.foundingKey.keyId);
    const sign = softwareSigner({ vault, credentialId: founded.credentialId, profile: PROFILE, store: preparations(request), approver: approveAll });
    const proof = await sign(challengeFor(request), request);
    expect(await verifyProof(proof, { purpose: 'snapshot', commitmentHash: request.snapshotHash, key: founded.publisher.foundingKey }, PROFILE)).toEqual({ ok: true });
  });

  test('changing the challenge or request after the call does not change what is signed', async () => {
    const plain = memoryVault();
    const founded = await found(plain, 'approval-required');
    const held = heldVault(plain);
    const request = requestFor(founded.publisher.foundingKey.keyId);
    const seen: ApprovalSubject[] = [];
    const sign = softwareSigner({ vault: held.vault, credentialId: founded.credentialId, profile: PROFILE, store: preparations(request), approver: async (subject) => (seen.push(subject), 'approved') });
    const input = challengeFor(request);
    const mutable = { ...request } as { -readonly [K in keyof SigningRequest]: SigningRequest[K] };
    const pending = sign(input, mutable);
    input.purpose = 'authority';
    input.commitmentHash = digest(5);
    mutable.snapshotHash = digest(5);
    mutable.outputFormat = 'file';
    held.release();
    const proof = await pending;
    expect([proof.purpose, proof.commitmentHash]).toEqual(['snapshot', request.snapshotHash]);
    expect((await verifyProof(proof, { purpose: 'authority', commitmentHash: digest(5), key: founded.publisher.foundingKey }, PROFILE)).ok).toBe(false);
    expect(seen.map((s) => s.operation === 'edition.publish' && [s.request.snapshotHash, s.request.outputFormat])).toEqual([[request.snapshotHash, 'url']]);
  });

  test('signing needs an approval that the credential issued, once', async () => {
    const vault = memoryVault();
    const founded = await found(vault);
    const request = requestFor(founded.publisher.foundingKey.keyId);
    const credential = new SoftwareCredential({ vault, credentialId: founded.credentialId, profile: PROFILE, store: preparations(request) });
    // @ts-expect-error A signature without an approval does not compile.
    const unapproved = credential.sign(undefined, digest(4));
    expect(await unapproved.catch((e: unknown) => e)).toBeInstanceOf(SignerError);
    const forged = Object.freeze(Object.create(null)) as SigningApproval;
    expect(await credential.sign(forged, digest(4)).catch((e: unknown) => e)).toBeInstanceOf(SignerError);
    const approval = await credential.approve(request, approveAll);
    const proof = await credential.sign(approval, digest(4));
    expect(proof.commitmentHash).toBe(request.snapshotHash);
    expect(await credential.sign(approval, digest(6)).catch((e: unknown) => e)).toBeInstanceOf(SignerError);
    const other = new SoftwareCredential({ vault, credentialId: 'another', profile: PROFILE, store: preparations(request) });
    expect(await other.sign(await credential.approve(request, approveAll), digest(4)).catch((e: unknown) => e)).toBeInstanceOf(SignerError);
  });

  test('a challenge that is not the request\'s commitment and key, or a request with no stored preparation, is refused before the key is read', async () => {
    const plain = memoryVault();
    const founded = await found(plain);
    const held = heldVault(plain);
    held.release();
    const request = requestFor(founded.publisher.foundingKey.keyId);
    const sign = softwareSigner({ vault: held.vault, credentialId: founded.credentialId, profile: PROFILE, store: preparations(request), approver: approveAll });
    const refusals = [
      sign({ ...challengeFor(request), purpose: 'authority' }, request),
      sign({ ...challengeFor(request), commitmentHash: digest(5) }, request),
      sign({ ...challengeFor(request), keyId: digest(5) }, request),
      sign(challengeFor(request), undefined as never),
      sign(challengeFor({ ...request, snapshotHash: digest(5) }), { ...request, snapshotHash: digest(5) }),
      sign(challengeFor(request), { ...request, outputFormat: 'file' }),
      sign(challengeFor(request), { ...request, preparationId: digest(99) }),
    ];
    for (const refused of await Promise.all(refusals.map((p) => p.catch((e: unknown) => e)))) {
      expect(refused).toBeInstanceOf(SignerError);
      expect((refused as SignerError).reason).toBe('cancelled');
    }
    expect(held.reads()).toBe(0);
  });

  test('approval-required asks the approver with the exact preparation, and a refusal signs nothing', async () => {
    const vault = memoryVault();
    const founded = await found(vault, 'approval-required');
    const url = requestFor(founded.publisher.foundingKey.keyId, 3, 'url');
    const file = { ...url, preparationId: digest(104), outputFormat: 'file' as const };
    for (const [answer, reason] of [['denied', 'cancelled'], ['no-terminal', 'interaction-required']] as const) {
      const seen: ApprovalSubject[] = [];
      const sign = softwareSigner({ vault, credentialId: founded.credentialId, profile: PROFILE, store: preparations(url, file), approver: async (s) => (seen.push(s), answer) });
      const refused = await sign(challengeFor(file), file).catch((e: unknown) => e);
      expect((refused as SignerError).reason).toBe(reason);
      expect(seen).toEqual([{ operation: 'edition.publish', origin: PROFILE.origin, request: file }]);
      expect(Object.isFrozen(seen[0])).toBe(true);
    }
  });

  test('a key made for one relying party does not sign for another', async () => {
    const vault = memoryVault();
    const founded = await found(vault);
    const other = { origin: 'http://studio.manifest.localhost:8794', rpId: 'studio.manifest.localhost' };
    const request = requestFor(founded.publisher.foundingKey.keyId);
    const sign = softwareSigner({ vault, credentialId: founded.credentialId, profile: other, store: preparations(request), approver: approveAll });
    const refused = await sign(challengeFor(request), request).catch((error: unknown) => error);
    expect((refused as SignerError).reason).toBe('unavailable');
  });

  test('a missing vault entry reports the credential unavailable', async () => {
    const vault = memoryVault();
    const founded = await found(vault);
    vault.entries.clear();
    const request = requestFor(founded.publisher.foundingKey.keyId);
    const sign = softwareSigner({ vault, credentialId: founded.credentialId, profile: PROFILE, store: preparations(request), approver: approveAll });
    expect(((await sign(challengeFor(request), request).catch((e: unknown) => e)) as SignerError).reason).toBe('unavailable');
  });

  test('a damaged vault entry fails with a fixed message that quotes none of it', async () => {
    const vault = memoryVault();
    const founded = await found(vault);
    const { d } = JSON.parse(vault.entries.get(founded.vaultReference)!) as { d: string };
    const request = requestFor(founded.publisher.foundingKey.keyId);
    const sign = softwareSigner({ vault, credentialId: founded.credentialId, profile: PROFILE, store: preparations(request), approver: approveAll });
    for (const damaged of [`{"d":${d}}`, `{"d":"${d}", broken`, JSON.stringify({ v: 1, d, x: 1, y: 2 })]) {
      vault.entries.set(founded.vaultReference, damaged);
      const error = (await sign(challengeFor(request), request).catch((e: unknown) => e)) as SignerError;
      expect(error).toBeInstanceOf(SignerError);
      expect([error.reason, error.message]).toEqual(['unavailable', 'the stored credential is damaged']);
      expect(`${String(error)} ${error.stack} ${JSON.stringify(error)} ${String((error as { cause?: unknown }).cause)}`).not.toContain(d.slice(0, 8));
    }
  });

  test('under Node, a damaged vault entry fails with the same fixed message', () => {
    const dir = mkdtempSync(join(tmpdir(), 'manifest-node-vault-'));
    const script = join(dir, 'probe.ts');
    writeFileSync(
      script,
      `import { foundSoftwarePublisher, softwareSigner } from ${JSON.stringify(join(import.meta.dir, '../src/signer'))};
const entries = new Map();
const vault = { kind: 'memory (test only)', put: async (r, s) => void entries.set(r, s), get: async (r) => entries.get(r) ?? null, remove: async (r) => void entries.delete(r) };
const profile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };
const outcome = await foundSoftwarePublisher({ vault, profile, policy: 'unattended', owner: 'agent', now: () => new Date('2026-11-21T12:00:00Z'), random: (n) => crypto.getRandomValues(new Uint8Array(n)), approver: async () => 'approved', commit: async () => ({ ok: null }) });
const { d } = JSON.parse(entries.get(outcome.founded.vaultReference));
entries.set(outcome.founded.vaultReference, '{"d":' + d + '}');
const keyId = outcome.founded.publisher.foundingKey.keyId;
const h = (n) => Buffer.alloc(32, n).toString('base64url');
const request = { operation: 'edition.publish', projectId: 'p', preparationId: h(1), publisherId: h(2), publicationId: h(3), editionId: h(4), snapshotHash: h(5), authorityHash: h(6), keyId, outputFormat: 'url' };
const store = { project: () => ({ loadPreparation: async () => ({ kind: 'ok', value: { binding: { snapshotHash: h(5), outputFormat: 'url', authorityHash: h(6) } } }) }) };
try { await softwareSigner({ vault, credentialId: outcome.founded.credentialId, profile, store, approver: async () => 'approved' })({ purpose: 'snapshot', commitmentHash: h(5), keyId, nonce: h(7) }, request); }
catch (error) { console.log(JSON.stringify({ runtime: process.version, name: error.name, message: error.message, leaks: (String(error) + error.stack).includes(d.slice(0, 8)) })); }`,
    );
    const bundle = join(dir, 'probe.mjs');
    expect(spawnSync(process.execPath, ['build', script, '--target=node', '--outfile', bundle]).status).toBe(0);
    const run = spawnSync('node', [bundle], { encoding: 'utf8' });
    const result = JSON.parse(run.stdout.trim());
    expect(result.runtime).toStartWith('v');
    expect(result).toMatchObject({ name: 'SignerError', message: 'the stored credential is damaged', leaks: false });
  });
});

describe('founding a software publisher', () => {
  const options = (vault: KeyVault, extra: Partial<Parameters<typeof foundSoftwarePublisher>[0]> = {}) => ({
    vault,
    profile: PROFILE,
    policy: 'unattended' as const,
    owner: 'agent' as const,
    now: () => new Date('2026-11-21T10:00:00.000Z'),
    random,
    approver: approveAll,
    commit: async () => ({ ok: 'saved' }),
    ...extra,
  });

  test('approval-required asks the approver before any key exists, and a refusal creates nothing', async () => {
    for (const [answer, reason] of [['denied', 'cancelled'], ['no-terminal', 'interaction-required']] as const) {
      const vault = memoryVault();
      const asked: [ApprovalSubject, number][] = [];
      const outcome = await foundSoftwarePublisher(options(vault, { policy: 'approval-required', approver: async (s) => (asked.push([s, vault.entries.size]), answer) }));
      expect(outcome).toEqual({ kind: 'refused', reason });
      expect(asked).toEqual([[{ operation: 'publisher.create', origin: PROFILE.origin, policy: 'approval-required', owner: 'agent' }, 0]]);
      expect(vault.entries.size).toBe(0);
    }
    const vault = memoryVault();
    let asked = 0;
    expect((await foundSoftwarePublisher(options(vault, { policy: 'approval-required', approver: async () => (asked++, 'approved') }))).kind).toBe('founded');
    expect([asked, vault.entries.size]).toEqual([1, 1]);
  });

  test('the unattended policy asks nothing', async () => {
    let asked = 0;
    expect((await foundSoftwarePublisher(options(memoryVault(), { approver: async () => (asked++, 'denied') }))).kind).toBe('founded');
    expect(asked).toBe(0);
  });

  test('a failure at any step after the key is made removes the key', async () => {
    const persistsThenThrows = memoryVault();
    persistsThenThrows.put = async (r, s) => {
      persistsThenThrows.entries.set(r, s);
      throw new Error('kept, but the read back failed');
    };
    const cases: [string, KeyVault & { entries: Map<string, string> }, Partial<Parameters<typeof foundSoftwarePublisher>[0]>][] = [
      ['vault', persistsThenThrows, {}],
      ['credential', memoryVault(), { now: () => new Date(Number.NaN) }],
      ['commit', memoryVault(), { commit: async () => ({ failed: 'the project file could not be written' }) }],
      ['commit', memoryVault(), { commit: async () => { throw new Error('EISDIR'); } }],
    ];
    for (const [stage, vault, extra] of cases) {
      const outcome = await foundSoftwarePublisher(options(vault, extra));
      expect(outcome).toMatchObject({ kind: 'failed', stage, key: { kind: 'removed' } });
      expect(vault.entries.size).toBe(0);
    }
  });

  test('when the key cannot be removed, the outcome names the entry that remains', async () => {
    const vault = memoryVault();
    vault.remove = async () => {
      throw new Error('the keychain refused the change');
    };
    const outcome = await foundSoftwarePublisher(options(vault, { commit: async () => ({ failed: 'no' }) }));
    expect(outcome.kind).toBe('failed');
    const remains = outcome.kind === 'failed' ? outcome.key : null;
    expect(remains).toEqual({ kind: 'remains', vaultReference: [...vault.entries.keys()][0]! });
  });
});
