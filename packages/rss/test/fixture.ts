// SOFTWARE-KEY FIXTURES: signed bundles for feed tests. Every signature comes from the protocol
// package's synthetic authenticator and proves feed behavior only, never a passkey ceremony.
import { compileMarkdown, defaultBranding, validateInertHtml } from '@manifest/content';
import {
  assembleBundle,
  compareDigests,
  encodeBundleFile,
  encodeBundleUrl,
  foundPublisher,
  keyIdOf,
  prepareSnapshot,
  publicationIdOf,
  recordHash,
  encodeBase64Url,
  type Bundle,
  type ContentPolicy,
  type ContentRecord,
  type Digest,
  type DocumentRecord,
  type EditionRecord,
  type ManifestRecord,
  type PublicationRecord,
  type VerifierProfile,
} from '@manifest/protocol';
import { softwareAuthenticator } from '../../protocol/test/software-authenticator';

export const PRODUCTION: VerifierProfile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };

/** Documents must pass manifest-html/1; these fixtures carry no images. */
export const textPolicy: ContentPolicy = ({ record }) => {
  if (record.kind === 'asset') return { ok: false, code: 'INVALID_ASSET', message: 'no images in these fixtures' };
  const validated = validateInertHtml(record.html);
  return validated.ok ? { ok: true } : { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: validated.reason };
};

export type Issue = { edition: EditionRecord; hash: Digest; document: DocumentRecord };

export type Shelf = {
  /** The PublicationRecord the catalog selects for this publication. */
  publication: PublicationRecord;
  editions: Issue[];
  /** Editions whose bodies travel; the default is all of them. */
  bodies?: Issue[];
};

let clock = Date.parse('2026-11-21T09:00:00.000Z');
const tick = () => new Date((clock += 60_000)).toISOString();

export async function press(profile: VerifierProfile = PRODUCTION) {
  const authenticator = await softwareAuthenticator();
  const keyId = await keyIdOf(authenticator.publicKey);
  const { publisher, authority, authorityHash } = await foundPublisher(authenticator.publicKey, authenticator.credentialId, tick());
  const prove = (purpose: 'authority' | 'snapshot', commitment: string) =>
    authenticator.prove(purpose, commitment, keyId, { origin: profile.origin, rpId: profile.rpId });
  const chain = [{ body: authority, approvals: [await prove('authority', authorityHash)] }];
  let seeds = 0;

  /** A first revision. `rssEnabled: undefined` leaves the field out, as an older record would. */
  async function publication(title: string, rssEnabled: boolean | undefined, description = `${title}, a zine.`): Promise<PublicationRecord> {
    const seed = encodeBase64Url(new Uint8Array(32).fill(++seeds));
    const publicationId = await publicationIdOf(publisher.publisherId, seed);
    const record: PublicationRecord = {
      v: 1,
      kind: 'publication',
      publisherId: publisher.publisherId,
      publicationId,
      seed,
      revision: 1,
      previous: null,
      title,
      description,
      branding: { ...(await defaultBranding(publicationId)) },
    };
    return rssEnabled === undefined ? record : { ...record, rssEnabled };
  }

  /** The next revision with `changes`; `rssEnabled: undefined` removes the field. */
  async function revise(prior: PublicationRecord, changes: Partial<Omit<PublicationRecord, 'rssEnabled'>> & { rssEnabled?: boolean | undefined }): Promise<PublicationRecord> {
    const { rssEnabled: _, ...rest } = changes;
    const next: PublicationRecord = { ...prior, ...rest, ...(changes.rssEnabled === undefined ? {} : { rssEnabled: changes.rssEnabled }), revision: prior.revision + 1, previous: await recordHash(prior) };
    if ('rssEnabled' in changes && changes.rssEnabled === undefined) delete next.rssEnabled;
    return next;
  }

  async function issue(publication: PublicationRecord, title: string, markdown: string, previous: Issue | null = null, createdAt = tick()): Promise<Issue> {
    const compiled = compileMarkdown(markdown, []);
    if (!compiled.ok) throw new Error(`fixture Markdown did not compile: ${JSON.stringify(compiled.diagnostics)}`);
    const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: compiled.html };
    const edition: EditionRecord = {
      v: 1,
      kind: 'edition',
      publisherId: publisher.publisherId,
      publicationId: publication.publicationId,
      sequence: (previous?.edition.sequence ?? 0) + 1,
      previous: previous?.hash ?? null,
      title,
      createdAt,
      publicationHash: await recordHash(publication),
      documentHash: await recordHash(document),
      assetHashes: [],
      sourceHash: null,
    };
    return { edition, hash: await recordHash(edition), document };
  }

  /** A signed bundle of `shelves`, plus any extra records (older publication revisions). */
  async function bundle(shelves: Shelf[], extra: ContentRecord[] = [], chainTo: { sequence: number; previous: Digest | null } = { sequence: 1, previous: null }): Promise<Bundle> {
    const now = tick();
    const manifest: ManifestRecord = {
      v: 1,
      kind: 'manifest',
      publisherId: publisher.publisherId,
      createdAt: now,
      publications: await Promise.all(
        shelves.map(async ({ publication, editions }) => ({
          publicationId: publication.publicationId,
          publicationHash: await recordHash(publication),
          head: editions.at(-1)?.hash ?? null,
          editions: editions.map(({ edition, hash }) => ({ editionHash: hash, sequence: edition.sequence, title: edition.title, createdAt: edition.createdAt })),
        })),
      ),
      featuredEdition: null,
    };
    const records: ContentRecord[] = [...extra];
    for (const shelf of shelves) {
      records.push(shelf.publication);
      for (const { edition, document } of shelf.bodies ?? shelf.editions) records.push(edition, document);
    }
    const prepared = await prepareSnapshot({ publisher, authorityChain: chain, manifest, records, sequence: chainTo.sequence, previous: chainTo.previous, createdAt: now });
    return assembleBundle(prepared, await prove('snapshot', prepared.snapshotHash));
  }

  return { publisher, publication, revise, issue, bundle };
}

export const fileOf = (bundle: Bundle) => encodeBundleFile(bundle);
export const urlOf = (bundle: Bundle, readerOrigin = 'https://manifest.page') => encodeBundleUrl(bundle, undefined, readerOrigin);

export const sortedHashes = (hashes: Digest[]) => [...hashes].sort(compareDigests);

/** Prose of about `words` words cut from the specification, so it compresses like real writing. */
export async function prose(words: number, offset: number): Promise<string> {
  const text = await Bun.file(new URL('../../../spec/PRD.md', import.meta.url)).text();
  const all = text
    .replace(/[^A-Za-z0-9.,;'"?!\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const start = (offset * 7919) % Math.max(1, all.length - words);
  const chosen = all.slice(start, start + words);
  const paragraphs: string[] = [];
  for (let i = 0; i < chosen.length; i += 80) paragraphs.push(chosen.slice(i, i + 80).join(' '));
  return paragraphs.join('\n\n');
}
