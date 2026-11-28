// SOFTWARE-KEY FIXTURES for links (DESIGN 27.2, MP2-190): one identity signs every
// publication's heads. The identity is the vectors' publisher (scalar 1, the founding key). Its key
// history is epoch 0 bare (24.12 item 1), epoch 1 adding a second identity key (scalar 9), and epoch 2
// retiring the founding key. Deterministic RFC 6979 signatures and labelled nonces from the vectors'
// signer. Protocol behavior only, never a passkey ceremony.
import { encodeBase64Url } from '../../src/base64url';
import { keyIdOf, publicationIdOf, type AuthorityCertificate, type AuthorityRecord, type DocumentRecord, type KeyDescriptor } from '../../src/records';
import { headOf, publicationLog, type PublicationLog, type PublishedEdition } from '../../src/v2/build';
import { linkOf, type HeadMaterial } from '../../src/v2/link';
import { epochZeroHash, headCommitment, headHash, recordHash2, type EditionRecord2, type Head, type PublicationRecord2 } from '../../src/v2/types';
import { makePress, type FixtureDescriptor } from './press';
import { modelSigner } from './model';

const raw = (keyId: string) => Buffer.from(keyId, 'base64url');
const byKeyId = (keys: KeyDescriptor[]) => [...keys].sort((a, b) => Buffer.compare(raw(a.keyId), raw(b.keyId)));
const descriptor = (key: FixtureDescriptor): KeyDescriptor => ({ keyId: key.keyId, credentialId: key.credentialId, publicKey: key.publicKey });

export type IdentityPress = Awaited<ReturnType<typeof makeIdentityPress>>;

export async function makeIdentityPress() {
  const press = await makePress();
  const { fixtureKey, prove } = await modelSigner();
  let labels = 0;

  /** A fixture key at `scalar` with its descriptor: an identity key, or a key of no one when it is never added. */
  async function keyAt(scalar: bigint): Promise<FixtureDescriptor> {
    const fixture = await fixtureKey(scalar);
    return { keyId: await keyIdOf(fixture.publicKey), credentialId: fixture.credentialId, publicKey: fixture.publicKey, fixture };
  }
  const founding: FixtureDescriptor = { ...press.publisher.foundingKey, fixture: press.key };
  const second = await keyAt(9n);

  // The key history. Each later epoch is approved by a key active in the epoch before it, and a new key accepts.
  const epoch0 = press.authorityChain[0]!.body;
  async function transition(previous: AuthorityRecord, activeKeys: KeyDescriptor[], approver: FixtureDescriptor, added: FixtureDescriptor[], createdAt: string): Promise<AuthorityCertificate> {
    const body: AuthorityRecord = { ...previous, epoch: previous.epoch + 1, previous: await recordHash2(previous), activeKeys: byKeyId(activeKeys), createdAt };
    const commitment = await recordHash2(body);
    const authority = await prove(approver.fixture, approver.keyId, 'authority', commitment, `identity press epoch ${body.epoch}`);
    const accepts = await Promise.all(added.map((k) => prove(k.fixture, k.keyId, 'key-accept', commitment, `identity press epoch ${body.epoch} accept`)));
    // Version 1 orders approvals by purpose, then raw keyId: authority before key-accept.
    return { body, approvals: [authority, ...accepts.sort((a, b) => Buffer.compare(raw(a.keyId), raw(b.keyId)))] };
  }
  const added = await transition(epoch0, [descriptor(founding), descriptor(second)], founding, [second], '2026-11-21T11:00:00.000Z');
  const retired = await transition(added.body, [descriptor(second)], second, [], '2026-11-21T11:30:00.000Z');
  const chains = {
    /** Epoch 0 with no approval: what Studio's first sign-in makes. */
    founded: press.authorityChain,
    /** Epoch 0 with its founding authority proof. */
    approved: press.approvedChain,
    /** Epoch 1 adds the second identity key. */
    added: [press.authorityChain[0]!, added],
    /** Epoch 2 retires the founding key; only the second stays active. */
    retired: [press.authorityChain[0]!, added, retired],
  } satisfies Record<string, AuthorityCertificate[]>;

  /** A version 2 publication of this publisher. `n` picks its seed; 7 is the vectors' Field Notes. */
  async function publication(n: number, title = `Publication ${n}`, extra: Pick<Partial<PublicationRecord2>, 'expiry'> = {}): Promise<PublicationRecord2> {
    if (n === 7) return { ...press.publication, ...extra };
    const seed = encodeBase64Url(new Uint8Array(32).fill(n));
    return { ...press.publication, publicationId: await publicationIdOf(press.publisher.publisherId, seed), seed, title, description: `${title}, a zine.`, ...extra };
  }

  /** n editions of `record`, each a short distinct document. */
  async function editions(record: PublicationRecord2, n: number, expires: (sequence: number) => string | undefined = () => undefined): Promise<PublishedEdition[]> {
    const publicationHash = await recordHash2(record);
    const out: PublishedEdition[] = [];
    for (let sequence = 1; sequence <= n; sequence++) {
      const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: `<p>Edition ${sequence} of ${record.title}.</p>` };
      const expiresAt = expires(sequence);
      const edition: EditionRecord2 = {
        v: 1,
        kind: 'edition',
        publisherId: press.publisher.publisherId,
        publicationId: record.publicationId,
        sequence,
        previous: out.length === 0 ? null : await recordHash2(out.at(-1)!.edition),
        title: `${record.title}, edition ${sequence}`,
        createdAt: new Date(Date.UTC(2026, 0, 1) + sequence * 3_600_000).toISOString(),
        publicationHash,
        documentHash: await recordHash2(document),
        assetHashes: [],
        sourceHash: null,
        ...(expiresAt === undefined ? {} : { expiresAt }),
      };
      out.push({ edition, document, assets: [], publication: record });
    }
    return out;
  }

  /** A `publication-head` proof over `head` by `signer`, the founding key unless another is given. */
  /** Every chain here shares epoch 0, so every head proof commits to it (DESIGN 29.10). */
  const epochZero = await epochZeroHash(press.authorityChain);
  const signHead = async (head: Head, signer: FixtureDescriptor = founding, purpose = 'publication-head') => prove(signer.fixture, signer.keyId, purpose, await headCommitment(epochZero, head), `identity head ${labels++}`);

  /**
   * The log of `published` (one publication's editions), its head at `revision` signed by `signer`, the
   * material every link of that head shares under `authorityChain`, and a link maker.
   */
  async function state(published: readonly PublishedEdition[], options: { signer?: FixtureDescriptor; authorityChain?: AuthorityCertificate[]; revision?: number } = {}) {
    const record = published[0]!.publication as PublicationRecord2;
    const log: PublicationLog = await publicationLog(published.map((p) => p.edition));
    const head = await headOf({ publication: record, revision: options.revision ?? (published.length || 1), log, createdAt: '2026-11-21T12:00:00.000Z', deleted: [] });
    const material: HeadMaterial = { publisher: press.publisher, authorityChain: options.authorityChain ?? chains.founded, head, authorization: await signHead(head, options.signer), publication: record };
    return { log, head, headHash: await headHash(head), material, link: (sequence: number) => linkOf(material, log, published[sequence - 1]!) };
  }

  return { publisher: press.publisher, founding, second, keyAt, chains, publication, editions, signHead, state };
}
