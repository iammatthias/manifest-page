// SOFTWARE-KEY FIXTURES. A publisher (private scalar 1, public) and publication matching the vectors',
// whose founding key signs new heads with the vectors' deterministic signer (MP2-190). Protocol behavior only, never a passkey.
import { encodeBase64Url } from '../../src/base64url';
import type { AssetRecord, AuthorityCertificate, DocumentRecord, KeyDescriptor, PublisherRecord } from '../../src/records';
import type { VerifierProfile } from '../../src/webauthn';
import { headOf, publicationLog, type PublicationLog, type PublishedEdition } from '../../src/v2/build';
import { encodeLinkJson } from '../../src/v2/codec';
import type { InspectLinkOptions, LinkContentPolicy } from '../../src/v2/inspect';
import { inspectLink, linkOf, type HeadMaterial, type Link } from '../../src/v2/link';
import { epochZeroHash, headCommitment, headHash, recordHash2, type EditionRecord2, type Head, type PublicationRecord2 } from '../../src/v2/types';
import { modelSigner } from './model';
import { loadVectors } from './vectors';

export const PROFILE: VerifierProfile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };

/** The verifier's clock in tests that are not about expiry: epoch milliseconds, a day after the fixtures' publication. */
export const NOW = Date.parse('2026-11-22T12:00:00.000Z');

/**
 * A stand-in for the reader's manifest-html/1 policy, which this package cannot import: it refuses
 * script and event-handler markup and reports `data-asset` images in document order.
 */
export const standInPolicy: LinkContentPolicy = ({ document }) =>
  /<script|\son[a-z]+=/i.test(document.html)
    ? { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: 'stand-in policy: script or handler' }
    : { ok: true, assetHashes: [...new Set([...document.html.matchAll(/data-asset="([A-Za-z0-9_-]{43})"/g)].map((m) => m[1]!))] };

export const inspectJson = (link: Link, options: Partial<InspectLinkOptions> = {}) =>
  inspectLink({ form: 'json', bytes: encodeLinkJson(link) }, { profile: PROFILE, contentPolicy: standInPolicy, now: NOW, ...options });

/** The code a link is rejected with, `verified`, or the content-rejected code prefixed. */
export async function verdict(link: Link, options: Partial<InspectLinkOptions> = {}): Promise<string> {
  const result = await inspectJson(link, options);
  if (result.status === 'rejected') return result.error.code;
  if (result.status === 'content-rejected') return result.error.code;
  return result.status;
}

const vectorLink = loadVectors<{ vectors: Array<{ link: Link }> }>('link.json').vectors[0]!.link;

export type Press = Awaited<ReturnType<typeof makePress>>;
/** A key descriptor with the fixture key that signs for it. */
export type FixtureDescriptor = KeyDescriptor & { fixture: unknown };

export async function makePress(extra: Pick<Partial<PublicationRecord2>, 'expiry' | 'title'> = {}) {
  const { fixtureKey, prove } = await modelSigner();
  const key = await fixtureKey(1n);
  const publisher = vectorLink.records.find((r) => r.kind === 'publisher') as PublisherRecord;
  /** What links carry: epoch 0 with no approval (DESIGN 24.12). */
  const authorityChain: AuthorityCertificate[] = vectorLink.authorityChain;
  const authorityHash = await recordHash2(authorityChain.at(-1)!.body);
  /** The same epoch 0 with its founding authority proof. */
  const approvedChain: AuthorityCertificate[] = [{ body: authorityChain[0]!.body, approvals: [await prove(key, publisher.foundingKey.keyId, 'authority', authorityHash, 'test press epoch 0')] }];
  const base = vectorLink.records.find((r) => r.kind === 'publication') as PublicationRecord2;
  const publication: PublicationRecord2 = { ...base, ...extra };
  const publicationHash = await recordHash2(publication);
  /** The founding key, active in epoch 0: the identity key that signs heads. */
  const founding: FixtureDescriptor = { ...publisher.foundingKey, fixture: key };
  let labels = 0;

  /** A `publication-head` proof over `head` by `signer`, the founding key unless another is given. */
  const epochZero = await epochZeroHash(authorityChain);
  /** A `publication-head` proof over `head` and epoch 0 (DESIGN 29.10). */
  const signHead = async (head: Head, signer: FixtureDescriptor = founding) => prove(signer.fixture, signer.keyId, 'publication-head', await headCommitment(epochZero, head), `test head ${labels++}`);

  /** n editions, each a short distinct document; `assets` maps a sequence to its images. */
  async function editions(n: number, assets: ReadonlyMap<number, AssetRecord[]> = new Map(), html = (s: number) => `<p>Edition ${s} of the test press.</p>`, expires: (sequence: number) => string | undefined = () => undefined): Promise<PublishedEdition[]> {
    const out: PublishedEdition[] = [];
    for (let sequence = 1; sequence <= n; sequence++) {
      const images = assets.get(sequence) ?? [];
      const hashes = await Promise.all(images.map(recordHash2));
      const order = images.map((image, i) => ({ image, hash: hashes[i]! })).sort((a, b) => Buffer.compare(Buffer.from(a.hash, 'base64url'), Buffer.from(b.hash, 'base64url')));
      const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: `${html(sequence)}${order.map((o) => `<img data-asset="${o.hash}" alt="">`).join('')}` };
      const expiresAt = expires(sequence);
      const edition: EditionRecord2 = {
        v: 1,
        kind: 'edition',
        publisherId: publisher.publisherId,
        publicationId: publication.publicationId,
        sequence,
        previous: out.length === 0 ? null : await recordHash2(out.at(-1)!.edition),
        title: `Edition ${sequence}`,
        createdAt: new Date(Date.UTC(2026, 0, 1) + sequence * 3_600_000).toISOString(),
        publicationHash,
        documentHash: await recordHash2(document),
        assetHashes: order.map((o) => o.hash),
        sourceHash: null,
        ...(expiresAt === undefined ? {} : { expiresAt }),
      };
      out.push({ edition, document, assets: order.map((o) => o.image), publication });
    }
    return out;
  }

  /** The log, its head at `revision` signed by the founding key, and the material every link of that head shares. */
  async function state(published: readonly PublishedEdition[], revision = published.length || 1, record: PublicationRecord2 = publication) {
    const log: PublicationLog = await publicationLog(published.map((p) => p.edition));
    const head = await headOf({ publication: record, revision, log, createdAt: '2026-11-21T12:00:00.000Z', deleted: [] });
    const signed: HeadMaterial = { publisher, authorityChain, head, authorization: await signHead(head), publication: record };
    return { log, head, headHash: await headHash(head), signed, link: (sequence: number) => linkOf(signed, log, published[sequence - 1]!) };
  }

  return { key, founding, publisher, authorityChain, approvedChain, authorityHash, publication, publicationHash, signHead, editions, state };
}

export const fakeHash = (n: number) => encodeBase64Url(new Uint8Array(32).fill(n));
