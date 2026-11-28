// SOFTWARE-KEY FIXTURES: every signature here comes from test/software-authenticator.ts, a WebCrypto
// key in this process. These tests prove protocol behavior, never a passkey ceremony.
import { describe, expect, test } from 'bun:test';
import {
  assembleBundle,
  compareApprovals,
  compareDigests,
  encodeBundleFile,
  encodeBundleUrl,
  foundPublisher,
  inspectBundle,
  keyIdOf,
  nextAuthority,
  prepareSnapshot,
  publicationIdOf,
  recordHash,
  type AssetRecord,
  type AuthorityCertificate,
  type AuthorityRecord,
  type Bundle,
  type ContentRecord,
  type DocumentRecord,
  type EditionRecord,
  type Inspection, type UncheckedInspection,
  type KeyDescriptor,
  type ManifestRecord,
  type PublicationRecord,
  type PublisherRecord,
  type WebAuthnProof,
} from '../src';
import { encodeBase64Url } from '../src/base64url';
import { PROFILE, softwareAuthenticator, type SoftwareAuthenticator } from './software-authenticator';

const AT = '2026-11-21T12:00:00.000Z';

type Signer = { authenticator: SoftwareAuthenticator; key: KeyDescriptor };

async function signer(): Promise<Signer> {
  const authenticator = await softwareAuthenticator();
  const key = {
    keyId: await keyIdOf(authenticator.publicKey),
    credentialId: encodeBase64Url(authenticator.credentialId),
    publicKey: authenticator.publicKey,
  };
  return { authenticator, key };
}

const prove = (s: Signer, purpose: WebAuthnProof['purpose'], commitment: string) => s.authenticator.prove(purpose, commitment, s.key.keyId);

async function founding(s: Signer) {
  const { publisher, authority, authorityHash } = await foundPublisher(s.authenticator.publicKey, s.authenticator.credentialId, AT);
  const certificate: AuthorityCertificate = { body: authority, approvals: [await prove(s, 'authority', authorityHash)] };
  return { publisher, chain: [certificate] };
}

async function content(publisher: PublisherRecord) {
  const seed = encodeBase64Url(new Uint8Array(32).fill(7));
  const publication: PublicationRecord = {
    v: 1,
    kind: 'publication',
    publisherId: publisher.publisherId,
    publicationId: await publicationIdOf(publisher.publisherId, seed),
    seed,
    revision: 1,
    previous: null,
    title: 'Builder Journal',
    description: 'Synthetic software-key fixture.',
    branding: { version: 1, palette: 'night', typeface: 'mono', layout: 'folio', accent: '#22AA88', publisherMark: false },
    rssEnabled: false,
  };
  const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: '<p>Zine ✂︎</p>' };
  const edition: EditionRecord = {
    v: 1,
    kind: 'edition',
    publisherId: publisher.publisherId,
    publicationId: publication.publicationId,
    sequence: 1,
    previous: null,
    title: 'First',
    createdAt: AT,
    publicationHash: await recordHash(publication),
    documentHash: await recordHash(document),
    assetHashes: [],
    sourceHash: null,
  };
  const editionHash = await recordHash(edition);
  const manifest: ManifestRecord = {
    v: 1,
    kind: 'manifest',
    publisherId: publisher.publisherId,
    createdAt: AT,
    publications: [
      {
        publicationId: publication.publicationId,
        publicationHash: edition.publicationHash,
        head: editionHash,
        editions: [{ editionHash, sequence: 1, title: 'First', createdAt: AT }],
      },
    ],
    featuredEdition: null,
  };
  return { manifest, records: [publication, document, edition, document] as ContentRecord[], editionHash };
}

type Content = Awaited<ReturnType<typeof content>>;

async function build(
  publisher: PublisherRecord,
  chain: AuthorityCertificate[],
  snapshotSigner: Signer,
  change: (selection: Content) => void | Promise<void> = () => {},
): Promise<Bundle> {
  const selection = await content(publisher);
  await change(selection);
  const { manifest, records } = selection;
  const prepared = await prepareSnapshot({ publisher, authorityChain: chain, manifest, records, sequence: 1, previous: null, createdAt: AT });
  return assembleBundle(prepared, await prove(snapshotSigner, 'snapshot', prepared.snapshotHash));
}

async function transition(chain: AuthorityCertificate[], keys: KeyDescriptor[], approvers: Array<[Signer, WebAuthnProof['purpose']]>) {
  const previous = chain.at(-1)!.body;
  const { body, authorityHash } = await nextAuthority(previous, keys, AT);
  const approvals = await Promise.all(approvers.map(([s, purpose]) => prove(s, purpose, authorityHash)));
  return [...chain, { body, approvals: approvals.sort(compareApprovals) }];
}

const status = (inspection: Inspection | UncheckedInspection) => ('error' in inspection ? inspection.error.code : 'OK');
const inspectJson = (bundle: Bundle) => inspectBundle({ form: 'json', bytes: new TextEncoder().encode(JSON.stringify(sortKeys(bundle))) }, { profile: PROFILE });
const sortKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]))
      : value;

describe('building a snapshot bundle', async () => {
  const a = await signer();
  const b = await signer();
  const { publisher, chain } = await founding(a);

  test('a founding-key bundle verifies through URL and file transports, with duplicates merged', async () => {
    const bundle = await build(publisher, chain, a);
    expect(bundle.records).toHaveLength(5);
    const viaUrl = await inspectBundle({ form: 'url', url: await encodeBundleUrl(bundle) }, { profile: PROFILE });
    expect(status(viaUrl)).toBe('OK');
    const viaFile = await inspectBundle({ form: 'file', bytes: await encodeBundleFile(bundle) }, { profile: PROFILE });
    if (viaFile.status !== 'verified-unchecked-content') throw new Error('error' in viaFile ? viaFile.error.message : viaFile.status);
    const { editionHash } = await content(publisher);
    expect(viaFile.verified.selectedEdition).toBe(editionHash);
    expect(viaFile.availability).toEqual({ available: [editionHash], unavailable: [] });
    expect(viaFile.verified.realPasskeyCeremonyValidated).toBe(false);
  });

  test('a snapshot signed by a newly added key verifies', async () => {
    const added = await transition(chain, [a.key, b.key], [[a, 'authority'], [b, 'key-accept']]);
    expect(status(await inspectJson(await build(publisher, added, b)))).toBe('OK');
  });

  test('an old snapshot stays valid under its historical authority after a key retires', async () => {
    const historical = await build(publisher, chain, a);
    const added = await transition(chain, [a.key, b.key], [[a, 'authority'], [b, 'key-accept']]);
    const retired = await transition(added, [b.key], [[b, 'authority']]);
    expect(status(await inspectJson(historical))).toBe('OK');
    expect(status(await inspectJson(await build(publisher, retired, b)))).toBe('OK');
    expect(status(await inspectJson(await build(publisher, retired, a)))).toBe('INVALID_AUTHORITY');
  });

  test.each([
    ['a missing key-accept proof', [['a', 'authority']]],
    ['a new key approving its own enrollment', [['b', 'authority'], ['b', 'key-accept']]],
    ['an extra unrelated approval', [['a', 'authority'], ['b', 'key-accept'], ['a', 'key-accept']]],
  ] as const)('a transition with %s is INVALID_AUTHORITY', async (_, approvers) => {
    const signers = { a, b };
    const bad = await transition(chain, [a.key, b.key], approvers.map(([who, purpose]) => [signers[who], purpose]));
    expect(status(await inspectJson(await build(publisher, bad, a)))).toBe('INVALID_AUTHORITY');
  });

  test('unsorted approvals are INVALID_AUTHORITY', async () => {
    const added = await transition(chain, [a.key, b.key], [[a, 'authority'], [b, 'key-accept']]);
    added[1]!.approvals.reverse();
    expect(status(await inspectJson(await build(publisher, added, a)))).toBe('INVALID_AUTHORITY');
  });

  test('unsorted active keys are rejected', async () => {
    const added = await transition(chain, [a.key, b.key], [[a, 'authority'], [b, 'key-accept']]);
    const body = added[1]!.body as AuthorityRecord;
    body.activeKeys.reverse();
    const commitment = await recordHash(body);
    added[1]!.approvals = [await prove(a, 'authority', commitment), await prove(b, 'key-accept', commitment)].sort(compareApprovals);
    expect(status(await inspectJson(await build(publisher, added, a)))).toBe('INVALID_AUTHORITY');
  });

  test('an authority proof from the wrong origin keeps its stable code', async () => {
    const { authority, authorityHash } = await foundPublisher(a.authenticator.publicKey, a.authenticator.credentialId, AT);
    const proof = await a.authenticator.prove('authority', authorityHash, a.key.keyId, { origin: 'https://attacker.invalid' });
    expect(status(await inspectJson(await build(publisher, [{ body: authority, approvals: [proof] }], a)))).toBe('WRONG_ORIGIN');
  });

  test('a snapshot signed by a key outside the chain is INVALID_AUTHORITY', async () => {
    expect(status(await inspectJson(await build(publisher, chain, b)))).toBe('INVALID_AUTHORITY');
  });
});

describe('catalog and lineage checks on signed bundles', async () => {
  const a = await signer();
  const { publisher, chain } = await founding(a);
  const inspectBuilt = async (change: (selection: Content) => void | Promise<void>) => inspectJson(await build(publisher, chain, a, change));
  const edition = (selection: Content) => selection.records.find((r): r is EditionRecord => r.kind === 'edition')!;

  test('a featured edition outside the catalog is SCHEMA_INVALID', async () => {
    expect(status(await inspectBuilt((s) => void (s.manifest.featuredEdition = s.manifest.publications[0]!.publicationHash)))).toBe('SCHEMA_INVALID');
  });

  test('a listing whose title differs from its edition is SCHEMA_INVALID', async () => {
    expect(status(await inspectBuilt((s) => void (s.manifest.publications[0]!.editions[0]!.title = 'Other')))).toBe('SCHEMA_INVALID');
  });

  test('a missing catalog publication configuration is MISSING_CONTENT', async () => {
    expect(status(await inspectBuilt((s) => void (s.records = s.records.filter((r) => r.kind !== 'publication'))))).toBe('MISSING_CONTENT');
  });

  test('a listed edition whose record is absent is unavailable, not an error', async () => {
    const inspection = await inspectBuilt((s) => void (s.records = s.records.filter((r) => r.kind !== 'edition')));
    expect(inspection.status === 'verified-unchecked-content' && inspection.availability.unavailable).toHaveLength(1);
  });

  const withPredecessor = (previous: (s: Content) => string) => async (s: Content) => {
    const e = edition(s);
    Object.assign(e, { sequence: 2, previous: previous(s) });
    const hash = await recordHash(e);
    Object.assign(s.manifest.publications[0]!, { head: hash, editions: [{ editionHash: hash, sequence: 2, title: e.title, createdAt: AT }] });
  };

  test('an edition claiming an absent predecessor reports CONTINUITY_UNVERIFIED and stays readable', async () => {
    const inspection = await inspectBuilt(withPredecessor(() => 'A'.repeat(43)));
    if (inspection.status !== 'verified-unchecked-content') throw new Error('error' in inspection ? inspection.error.message : inspection.status);
    expect(inspection.diagnostics.map((d) => d.code)).toEqual(['CONTINUITY_UNVERIFIED']);
    expect(inspection.availability.available).toHaveLength(1);
  });

  test('an available predecessor that is not an edition is SCHEMA_INVALID', async () => {
    expect(status(await inspectBuilt(withPredecessor((s) => edition(s).documentHash)))).toBe('SCHEMA_INVALID');
  });
});

describe('a richer signed bundle (software-key fixture)', async () => {
  const a = await signer();
  const { publisher, chain } = await founding(a);
  const asset = (fill: number, byteLength = 100): AssetRecord => ({
    v: 1,
    kind: 'asset',
    mediaType: 'image/png',
    width: 10,
    height: 10,
    byteLength,
    data: encodeBase64Url(new Uint8Array(100).fill(fill)),
  });

  /** Revision-2 publication, two editions in one lineage, the second with two sorted assets. */
  const rich = (assets: AssetRecord[], document?: Partial<DocumentRecord>) => async (s: Content) => {
    const first = s.records.find((r): r is PublicationRecord => r.kind === 'publication')!;
    const second: PublicationRecord = { ...first, revision: 2, previous: await recordHash(first), title: 'Builder Journal, revised' };
    const prior = s.records.find((r): r is EditionRecord => r.kind === 'edition')!;
    const doc = s.records.find((r): r is DocumentRecord => r.kind === 'document')!;
    Object.assign(doc, document);
    prior.documentHash = await recordHash(doc);
    const assetHashes = (await Promise.all(assets.map(recordHash))).sort(compareDigests);
    const next: EditionRecord = {
      ...prior,
      sequence: 2,
      previous: await recordHash(prior),
      title: 'Second',
      publicationHash: await recordHash(second),
      assetHashes,
    };
    const [priorHash, nextHash] = [await recordHash(prior), await recordHash(next)];
    s.manifest.publications[0] = {
      publicationId: first.publicationId,
      publicationHash: await recordHash(second),
      head: nextHash,
      editions: [
        { editionHash: priorHash, sequence: 1, title: prior.title, createdAt: AT },
        { editionHash: nextHash, sequence: 2, title: 'Second', createdAt: AT },
      ],
    };
    s.records = [first, second, doc, prior, next, ...assets];
  };
  const inspectBuilt = async (change: (s: Content) => Promise<void>) => inspectJson(await build(publisher, chain, a, change));

  test('verifies with both editions available and full lineage', async () => {
    const inspection = await inspectBuilt(rich([asset(1), asset(2)]));
    if (inspection.status !== 'verified-unchecked-content') throw new Error('error' in inspection ? inspection.error.message : inspection.status);
    expect(inspection.availability.available).toHaveLength(2);
    expect(inspection.diagnostics).toEqual([]);
    expect(inspection.verified.recordCount).toBe(9);
  });

  test('an asset whose byteLength differs from its data is INVALID_ASSET', async () => {
    expect(status(await inspectBuilt(rich([asset(1, 99)])))).toBe('INVALID_ASSET');
  });

  test('a document of exactly 262,144 ASCII bytes next to a 700 KiB source verifies', async () => {
    const inspection = await inspectBuilt(async (s) => {
      await rich([], { html: `<p>${'x'.repeat(262_144 - 7)}</p>` })(s);
      s.records.push({ v: 1, kind: 'source', mediaType: 'text/markdown', dialect: 'manifest-markdown/1', text: 'y'.repeat(700 * 1024) });
    });
    expect(status(inspection)).toBe('OK');
  });

  test('a document of 262,144 three-byte characters is SIZE_LIMIT', async () => {
    expect(status(await inspectBuilt(rich([], { html: '€'.repeat(262_144) })))).toBe('SIZE_LIMIT');
  });
});
