/**
 * Reads of the author's local state. `readAuthorState` gives preparation one coherent view
 * (MP-API-008): it reads the project revision before and after, and retries if a write landed
 * in between, because every authoring write advances that revision.
 */
import type { Draft, LocalPublication, LocalPublisher, ProjectMetadata, ProjectStorePort, StoredAuthority, StudioStorePort } from './ports/store';
import {
  LIMITS,
  parseSnapshot,
  type AuthorityCertificate,
  type ContentKind,
  type Digest,
  type ManifestRecord,
  type PublisherRecord,
  type RecordOfKind,
  type Snapshot,
} from '@manifest/protocol';
import { unwrap } from './boundary';
import { parseStoredRecord } from './records';
import { fail } from './envelope';

export const projectOf = (store: StudioStorePort, projectId: string): ProjectStorePort => store.project(projectId);

export async function loadProject(project: ProjectStorePort): Promise<{ metadata: ProjectMetadata; publisher: LocalPublisher | null }> {
  const loaded = unwrap(await project.load());
  return loaded ?? fail('INVALID_ARGUMENT', 'no such project', { fieldPath: '/params/projectId', diagnosticCode: 'project-not-found' });
}

export async function requirePublisher(project: ProjectStorePort) {
  const loaded = await loadProject(project);
  if (!loaded.publisher) return fail('PASSKEY_UNAVAILABLE', 'this project has no publisher yet', { diagnosticCode: 'no-publisher' });
  return { metadata: loaded.metadata, publisher: loaded.publisher };
}

/** A stored record, re-parsed into its protocol type. Null when absent. */
export async function loadRecord<K extends ContentKind>(store: StudioStorePort, hash: Digest, kind: K): Promise<RecordOfKind<K> | null> {
  const stored = unwrap(await store.getRecord(hash));
  if (!stored) return null;
  const record = parseStoredRecord(stored.record);
  if (record.kind !== kind) return fail('INTERNAL_ERROR', `stored record is not a ${kind}`, { diagnosticCode: 'record-kind' });
  return record as RecordOfKind<K>;
}

export async function requireRecord<K extends ContentKind>(store: StudioStorePort, hash: Digest, kind: K): Promise<RecordOfKind<K>> {
  return (await loadRecord(store, hash, kind)) ?? fail('MISSING_CONTENT', `a ${kind} record is not stored locally`, { diagnosticCode: 'record-missing' });
}

/** The contiguous chain from epoch zero to the selected authority. */
export async function authorityChain(store: StudioStorePort, selectedAuthorityHash: Digest): Promise<AuthorityCertificate[]> {
  const chain: AuthorityCertificate[] = [];
  let next: Digest | null = selectedAuthorityHash;
  while (next !== null) {
    if (chain.length >= LIMITS.authorityCertificates) fail('INTERNAL_ERROR', 'authority chain exceeds 33 certificates', { diagnosticCode: 'authority-chain' });
    const stored: StoredAuthority | null = unwrap(await store.getAuthority(next));
    if (!stored) return fail('MISSING_CONTENT', 'an authority certificate is not stored locally', { diagnosticCode: 'authority-missing' });
    chain.unshift(stored.certificate);
    next = stored.certificate.body.previous;
  }
  return chain;
}

/** The committed snapshot the project currently selects, with its manifest. */
export type SnapshotHead = { hash: Digest; snapshot: Snapshot; manifest: ManifestRecord };

export async function loadSnapshotHead(store: StudioStorePort, project: ProjectStorePort, snapshotHash: Digest | null): Promise<SnapshotHead | null> {
  if (snapshotHash === null) return null;
  const stored = unwrap(await project.loadSnapshot(snapshotHash));
  if (!stored) return fail('MISSING_CONTENT', 'the selected snapshot is not stored locally', { diagnosticCode: 'snapshot-missing' });
  const snapshot = parseSnapshot(stored.stored.snapshot);
  return { hash: snapshotHash, snapshot, manifest: await requireRecord(store, snapshot.manifestHash, 'manifest') };
}

/** A draft bound to a publication, which is what a preparation needs. */
export type BoundDraft = Draft & { publicationId: Digest };

export type AuthorState = {
  metadata: ProjectMetadata;
  publisher: LocalPublisher;
  publisherRecord: PublisherRecord;
  chain: AuthorityCertificate[];
  draft: BoundDraft;
  publications: ReadonlyMap<Digest, LocalPublication>;
  head: SnapshotHead | null;
};

const ATTEMPTS = 3;

/** The draft, refused while it has no publication: a preparation freezes the draft's publication. */
async function boundDraft(project: ProjectStorePort, draftId: string): Promise<BoundDraft> {
  const draft = unwrap(await project.loadDraft(draftId));
  if (!draft) return fail('INVALID_ARGUMENT', 'no such draft', { fieldPath: '/params/draftId', diagnosticCode: 'draft-not-found' });
  if (draft.publicationId === null) {
    return fail('INVALID_ARGUMENT', 'the draft has no publication yet; bind it with draft.write publicationId', {
      fieldPath: '/params/draftId',
      diagnosticCode: 'draft-has-no-publication',
      resolution: 'choose-publication',
    });
  }
  return { ...draft, publicationId: draft.publicationId };
}

/**
 * The draft is checked before the publisher, so a writer who has neither is first told to choose
 * a publication, which is the step that also creates the publisher.
 */
export async function readAuthorState(store: StudioStorePort, project: ProjectStorePort, draftId: string): Promise<AuthorState> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const { metadata } = await loadProject(project);
    const draft = await boundDraft(project, draftId);
    const { publisher } = await requirePublisher(project);
    const publications = new Map(unwrap(await project.listPublications()).map((p) => [p.publicationId, p]));
    const state: AuthorState = {
      metadata,
      publisher,
      publisherRecord: await requireRecord(store, publisher.publisherHash, 'publisher'),
      chain: await authorityChain(store, publisher.selectedAuthorityHash),
      draft,
      publications,
      head: await loadSnapshotHead(store, project, metadata.selectedSnapshotHash),
    };
    if ((await loadProject(project)).metadata.revision === metadata.revision) return state;
  }
  return fail('STALE_REVISION', 'the project kept changing while it was read', { retryable: true, diagnosticCode: 'concurrent-writes' });
}
