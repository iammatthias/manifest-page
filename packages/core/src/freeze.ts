/**
 * edition.prepare's pure core (MP-API-008, MP-API-029): from one coherent author state, compile
 * the draft and freeze the publication, document, source, edition and manifest records into an
 * unsigned snapshot with its MP-LOC-003 binding.
 */
import type { LocalPublication, LocalPublisher, PreparationBinding, StudioStorePort } from './ports/store';
import { hasVisibleContent, type CompileResult, type Diagnostic as CompileDiagnostic, type InertNode } from '@manifest/content';
import {
  canonicalize,
  compareDigests,
  encodeBase64Url,
  prepareSnapshot,
  recordHash,
  sha256,
  type AuthorityCertificate,
  type ContentRecord,
  type Digest,
  type DocumentRecord,
  type EditionListing,
  type EditionRecord,
  type KeyDescriptor,
  type ManifestRecord,
  type PreparedSnapshot,
  type PublicationListing,
  type PublicationRecord,
  type SourceRecord,
} from '@manifest/protocol';
import { loadRecord, requireRecord, type AuthorState } from './author-state';
import { MISSING_ALT } from './assets';
import { fail } from './envelope';
import type { EditionPrepareParams } from './ops/edition';
import type { Diagnostic } from './wire';

export const POLICY_VERSION = 'manifest-policy/1';

/** Everything a preparation freezes, in the form publish needs it. */
export type Frozen = {
  preparationId: Digest;
  binding: PreparationBinding;
  prepared: PreparedSnapshot;
  edition: { hash: Digest; record: EditionRecord };
  /** The key whose credential must sign; its keyId is part of the challenge. */
  signingKey: KeyDescriptor;
};

export type Freeze = { kind: 'frozen'; frozen: Frozen } | { kind: 'blocked'; diagnostics: Diagnostic[] };

/** MP-LOC-003: Base64url SHA-256 of `manifest:preparation:1`, NUL, and the JCS binding. */
export async function preparationIdOf(binding: PreparationBinding): Promise<Digest> {
  return encodeBase64Url(await sha256(new TextEncoder().encode(`manifest:preparation:1\u0000${canonicalize(binding)}`)));
}

/**
 * The active key to sign with. The publisher's credential labels are kept most recently used
 * first (credentials.ts), so this is the first label whose key is still active.
 */
export function signingKey(chain: readonly AuthorityCertificate[], publisher: LocalPublisher): KeyDescriptor {
  const active = chain.at(-1)?.body.activeKeys ?? [];
  const byId = new Map(active.map((k) => [k.keyId, k]));
  const key = publisher.credentials.map((c) => byId.get(c.keyId)).find((k) => k !== undefined) ?? active[0];
  return key ?? fail('PASSKEY_UNAVAILABLE', 'the selected authority has no active key', { diagnosticCode: 'no-active-key' });
}

export const compileDiagnostic = (d: CompileDiagnostic): Diagnostic => ({
  code: d.code,
  message: `${d.message} See line ${d.range.start.line}, column ${d.range.start.column}.`,
  fieldPath: '/markdown',
  severity: 'error',
});

/** Reuses the last frozen configuration when nothing changed, else freezes the next revision (MP-LOC-002). */
async function freezePublication(local: LocalPublication, publisherId: Digest, prior: PublicationRecord | null): Promise<PublicationRecord> {
  const next: PublicationRecord = {
    v: 1,
    kind: 'publication',
    publisherId,
    publicationId: local.publicationId,
    seed: local.seed,
    revision: prior ? prior.revision + 1 : 1,
    previous: prior ? await recordHash(prior) : null,
    title: local.title,
    description: local.description,
    branding: { ...local.branding },
    rssEnabled: local.rssEnabled ?? false,
  };
  const unchanged =
    prior !== null &&
    prior.title === next.title &&
    prior.description === next.description &&
    canonicalize(prior.branding) === canonicalize(next.branding) &&
    (prior.rssEnabled ?? false) === next.rssEnabled;
  return unchanged ? prior : next;
}

type EditionParams = EditionPrepareParams;

const imagesWithoutAlt = (nodes: readonly InertNode[]): boolean =>
  nodes.some((node) => node.type === 'element' && (node.tag === 'img' ? (node.attrs.alt ?? '').trim() === '' : imagesWithoutAlt(node.children)));

/** Why a draft cannot be frozen: compile errors, no title, nothing visible, or an image without alt text. Empty when it can. */
export function blockersOf(draft: { title: string }, compiled: CompileResult): Diagnostic[] {
  const blockers = compiled.ok ? [] : compiled.diagnostics.map(compileDiagnostic);
  if (draft.title.length === 0) {
    blockers.push({ code: 'missing-title', message: 'Add a title before publishing.', fieldPath: '/title', severity: 'error' });
  }
  // MP-CNT-001: an empty body is a draft, never an edition; readers refuse an edition with nothing visible.
  if (compiled.ok && !hasVisibleContent(compiled.nodes)) {
    blockers.push({ code: 'empty-edition', message: 'Add some text before publishing.', fieldPath: '/markdown', severity: 'error' });
  }
  // MP-EDT-008: every image needs alt text before it is published.
  if (compiled.ok && imagesWithoutAlt(compiled.nodes)) {
    blockers.push({ code: 'image-missing-alt', message: MISSING_ALT, fieldPath: '/markdown', severity: 'error' });
  }
  return blockers;
}

/** Freezes the draft's records. `compiled` is the result of compiling the draft's Markdown with its assetHashes. */
export async function freeze(store: StudioStorePort, state: AuthorState, params: EditionParams, now: string, compiled: CompileResult): Promise<Freeze> {
  const { draft, publisher } = state;
  const publication =
    state.publications.get(draft.publicationId) ??
    fail('STALE_REVISION', "the draft's publication no longer exists", { diagnosticCode: 'publication-missing' });

  const blockers = blockersOf(draft, compiled);
  if (!compiled.ok || blockers.length > 0) return { kind: 'blocked', diagnostics: blockers };

  const { selection } = params;
  const newEdition =
    selection.newEdition ?? fail('INVALID_ARGUMENT', 'edition.prepare requires a newEdition choice', { fieldPath: '/params/selection/newEdition' });
  if (newEdition.featured && selection.featuredEditionId !== null) {
    fail('INVALID_ARGUMENT', 'choose either an existing featured edition or a featured new edition', { fieldPath: '/params/selection/featuredEditionId' });
  }

  const priorPublication = publication.frozenPublicationHash ? await requireRecord(store, publication.frozenPublicationHash, 'publication') : null;
  const publicationRecord = await freezePublication(publication, publisher.publisherId, priorPublication);
  const publicationHash = await recordHash(publicationRecord);

  const document: DocumentRecord = { v: 1, kind: 'document', mediaType: 'text/html', policy: 'manifest-html/1', html: compiled.html };
  const source: SourceRecord | null = params.includeSource
    ? { v: 1, kind: 'source', mediaType: 'text/markdown', dialect: 'manifest-markdown/1', text: draft.markdown }
    : null;
  const previous = publication.head === null ? null : await requireRecord(store, publication.head, 'edition');
  const documentHash = await recordHash(document);
  const sourceHash = source ? await recordHash(source) : null;
  // PROTOCOL.md 3.5: assetHashes is sorted by raw digest bytes, not by where the images appear.
  const assetHashes = [...compiled.assetHashes].sort(compareDigests);
  const edition: EditionRecord = {
    v: 1,
    kind: 'edition',
    publisherId: publisher.publisherId,
    publicationId: publication.publicationId,
    sequence: (previous?.sequence ?? 0) + 1,
    previous: publication.head,
    title: draft.title,
    createdAt: now,
    publicationHash,
    documentHash,
    assetHashes,
    sourceHash,
  };
  const editionHash = await recordHash(edition);
  const listing: EditionListing = { editionHash, sequence: edition.sequence, title: edition.title, createdAt: now };

  const records: ContentRecord[] = [publicationRecord, document, edition, ...(source ? [source] : [])];
  for (const asset of assetHashes) records.push(await requireRecord(store, asset, 'asset'));
  const catalog = await buildCatalog(store, state, params, { publicationHash, listing, position: newEdition.position });
  records.push(...catalog.records);

  const manifest: ManifestRecord = {
    v: 1,
    kind: 'manifest',
    publisherId: publisher.publisherId,
    createdAt: now,
    publications: catalog.listings,
    featuredEdition: newEdition.featured ? editionHash : selection.featuredEditionId,
  };
  const prepared = await prepareSnapshot({
    publisher: state.publisherRecord,
    authorityChain: state.chain,
    manifest,
    records,
    sequence: (state.head?.snapshot.sequence ?? 0) + 1,
    previous: state.head?.hash ?? null,
    createdAt: now,
  });
  const binding: PreparationBinding = {
    snapshotHash: prepared.snapshotHash,
    draftId: draft.id,
    draftRevision: draft.revision,
    projectRevision: state.metadata.revision,
    settingsRevisions: [{ publicationId: publication.publicationId, revision: publication.settingsRevision }],
    authorityHash: publisher.selectedAuthorityHash,
    expectedHead: state.metadata.selectedSnapshotHash,
    policyVersion: POLICY_VERSION,
    outputFormat: params.outputFormat,
  };
  return {
    kind: 'frozen',
    frozen: {
      preparationId: await preparationIdOf(binding),
      binding,
      prepared,
      edition: { hash: editionHash, record: edition },
      signingKey: signingKey(state.chain, publisher),
    },
  };
}

/**
 * A warning when the new edition repeats the edition it follows: the same title, look, document,
 * assets and source. Publishing it adds an identical copy, which is also what a retry after an
 * unseen commit would do, so the screen can show the edition that is already there instead.
 */
export async function repeatDiagnostics(store: StudioStorePort, { record }: Frozen['edition']): Promise<Diagnostic[]> {
  if (record.previous === null) return [];
  const head = await requireRecord(store, record.previous, 'edition');
  const same =
    head.title === record.title &&
    head.publicationHash === record.publicationHash &&
    head.documentHash === record.documentHash &&
    head.sourceHash === record.sourceHash &&
    head.assetHashes.length === record.assetHashes.length &&
    head.assetHashes.every((hash, i) => hash === record.assetHashes[i]);
  if (!same) return [];
  const message = `This is the same as No. ${head.sequence}. Publishing it adds an identical issue.`;
  return [{ code: 'repeats-latest-edition', message, fieldPath: null, severity: 'warning' }];
}

type NewListing = { publicationHash: Digest; listing: EditionListing; position: 'first' | 'last' };

/**
 * The manifest's publication listings and the extra records they need. Other publications keep
 * their last signed configuration, so only the draft's publication settings are bound. Existing
 * editions must be listed in the currently selected snapshot.
 */
async function buildCatalog(store: StudioStorePort, state: AuthorState, params: EditionParams, added: NewListing) {
  const { selection } = params;
  const ownId = state.draft.publicationId;
  const prior = new Map((state.head?.manifest.publications ?? []).map((p) => [p.publicationId, p]));
  const listings: PublicationListing[] = [];
  const records: ContentRecord[] = [];
  const seen = new Set<Digest>();
  const listedExisting = new Set<Digest>();

  for (const [i, chosen] of selection.publications.entries()) {
    const path = `/params/selection/publications/${i}`;
    if (seen.has(chosen.publicationId)) fail('INVALID_ARGUMENT', 'publication listed twice', { fieldPath: `${path}/publicationId` });
    seen.add(chosen.publicationId);
    const local =
      state.publications.get(chosen.publicationId) ??
      fail('INVALID_ARGUMENT', 'not a publication of this project', { fieldPath: `${path}/publicationId` });

    const existing = chosen.editionIds.map((id, j) => {
      const found = prior.get(chosen.publicationId)?.editions.find((e) => e.editionHash === id);
      if (!found || listedExisting.has(id)) fail('INVALID_ARGUMENT', 'not a listed edition of this publication', { fieldPath: `${path}/editionIds/${j}` });
      listedExisting.add(id);
      return found!;
    });
    for (const [j, id] of chosen.contentEditionIds.entries()) {
      if (!chosen.editionIds.includes(id)) fail('INVALID_ARGUMENT', 'content editions must also be listed', { fieldPath: `${path}/contentEditionIds/${j}` });
      records.push(...(await editionDependencies(store, id, selection.includeExistingSources)));
    }

    if (chosen.publicationId === ownId) {
      // The new edition replaces the current head; any other choice contradicts it.
      if (chosen.head !== null && chosen.head !== local.head) fail('INVALID_ARGUMENT', 'the new edition becomes this publication head', { fieldPath: `${path}/head` });
      listings.push(ownListing(added, existing));
      continue;
    }
    if (chosen.head !== null && !chosen.editionIds.includes(chosen.head)) {
      fail('INVALID_ARGUMENT', 'head must be one of the listed editions', { fieldPath: `${path}/head` });
    }
    const publicationHash =
      local.frozenPublicationHash ??
      fail('INVALID_ARGUMENT', 'this publication has no published configuration yet', { fieldPath: `${path}/publicationId` });
    records.push(await requireRecord(store, publicationHash, 'publication'));
    listings.push({ publicationId: chosen.publicationId, publicationHash, head: chosen.head, editions: existing });
  }
  // MP-API-029: a missing listing for the new edition's publication goes at the end.
  if (!seen.has(ownId)) listings.push(ownListing(added, []));

  const featured = selection.featuredEditionId;
  if (featured !== null && !listedExisting.has(featured)) {
    fail('INVALID_ARGUMENT', 'the featured edition must be listed', { fieldPath: '/params/selection/featuredEditionId' });
  }
  return { listings, records };

  function ownListing({ publicationHash, listing, position }: NewListing, existing: EditionListing[]): PublicationListing {
    const editions = position === 'first' ? [listing, ...existing] : [...existing, listing];
    return { publicationId: ownId, publicationHash, head: listing.editionHash, editions };
  }
}

/** An existing edition with everything needed to render it. */
async function editionDependencies(store: StudioStorePort, editionHash: Digest, includeSource: boolean): Promise<ContentRecord[]> {
  const edition = await requireRecord(store, editionHash, 'edition');
  const records: ContentRecord[] = [
    edition,
    await requireRecord(store, edition.documentHash, 'document'),
    await requireRecord(store, edition.publicationHash, 'publication'),
  ];
  for (const asset of edition.assetHashes) records.push(await requireRecord(store, asset, 'asset'));
  if (includeSource && edition.sourceHash !== null) {
    const source = await loadRecord(store, edition.sourceHash, 'source');
    if (source) records.push(source);
  }
  return records;
}
