/**
 * The storage port core needs (MP-ARC-002). Core declares it; the host injects an
 * implementation. `@manifest/adapters-browser`'s StudioStore satisfies it structurally, and
 * test/registry.test.ts fails to type-check if the two drift apart. Shapes follow
 * spec/schemas/local-data.schema.json. Identifiers are plain strings here.
 */
import type { AuthorityCertificate, Branding, JsonValue, PublisherRecord, WebAuthnProof } from '@manifest/protocol';
import type { ExpirySeconds } from '@manifest/protocol/v2';
import type { ProjectLogPort } from './log';

/** A protocol object checked only for its envelope: JSON with v 1 and a known kind. */
/** `v` 2 is a PublicationRecord2 (MP2-012), the one version 2 record kind the store holds. */
export type ProtocolObject<K extends string> = { readonly v: 1 | 2; readonly kind: K; readonly [field: string]: JsonValue };
export type ProtocolSnapshot = ProtocolObject<'snapshot'>;
export type ProtocolRecord = PublisherRecord | ProtocolObject<'publication' | 'document' | 'source' | 'asset' | 'edition' | 'manifest'>;

export type ProjectMetadata = {
  id: string;
  label: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  selectedSnapshotHash: string | null;
};

export type CredentialLabel = { keyId: string; label: string; transports: ('usb' | 'nfc' | 'ble' | 'internal' | 'hybrid')[] };

export type LocalPublisher = {
  publisherId: string;
  publisherHash: string;
  displayLabel: string;
  userHandle: string;
  selectedAuthorityHash: string;
  credentials: CredentialLabel[];
};

export type LocalPublication = {
  publicationId: string;
  seed: string;
  settingsRevision: number;
  title: string;
  description: string;
  branding: Branding;
  frozenPublicationHash: string | null;
  head: string | null;
  rssEnabled?: boolean;
  /**
   * Version 2's local, not yet signed default for how long an entry lasts, in seconds (MP2-153).
   * Absent means forever: the member is never null, and it goes into the signed PublicationRecord2
   * as it is.
   */
  expiry?: ExpirySeconds;
};

export type Draft = {
  id: string;
  /** Null until the draft is bound to a publication (amendments.md, 2026-11-21). */
  publicationId: string | null;
  title: string;
  markdown: string;
  assetHashes: string[];
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type HashedRecord = { hash: string; record: ProtocolRecord };

export type StoredSnapshot = {
  snapshot: ProtocolSnapshot;
  authorization: WebAuthnProof;
  authorityChain: AuthorityCertificate[];
  recordProofs: { hash: string; proof: { index: number; siblings: string[] } }[];
};

export type HashedSnapshot = { hash: string; stored: StoredSnapshot };
export type StoredAuthority = { hash: string; certificate: AuthorityCertificate };

export type Receipt = {
  requestId: string;
  preparationId: string;
  snapshotHash: string;
  editionId: string | null;
  outputFormat: 'url' | 'file';
  outputBytes: string;
  outputDigest: string;
  selectedEditionId: string | null;
  committedRevision: number;
};

/** MP-LOC-003 binding object. */
export type PreparationBinding = {
  snapshotHash: string;
  draftId: string | null;
  draftRevision: number | null;
  projectRevision: number;
  settingsRevisions: { publicationId: string; revision: number }[];
  authorityHash: string;
  expectedHead: string | null;
  policyVersion: string;
  outputFormat: 'url' | 'file';
};

export type Preparation = {
  preparationId: string;
  binding: PreparationBinding;
  records: HashedRecord[];
  snapshot: ProtocolSnapshot;
  createdAt: string;
};

export type PublicationInput = Omit<LocalPublication, 'settingsRevision' | 'frozenPublicationHash' | 'head' | 'rssEnabled'> & { rssEnabled: boolean };
export type DraftInput = Omit<Draft, 'id' | 'revision' | 'createdAt' | 'updatedAt'> & { id: string };
export type Saved = { revision: number; projectRevision: number };

/** Everything one publication commit writes, with the revisions its preparation observed (MP-PRO-060). */
export interface PublicationCommit {
  preparationId: string;
  requestId: string;
  expected: {
    projectRevision: number;
    draft: { id: string; revision: number } | null;
    publications: { publicationId: string; settingsRevision: number; head: string | null }[];
  };
  records: HashedRecord[];
  snapshot: HashedSnapshot;
  heads: { publicationId: string; head: string; frozenPublicationHash: string }[];
  output: Pick<Receipt, 'editionId' | 'outputFormat' | 'outputBytes' | 'outputDigest' | 'selectedEditionId'>;
}

export type Committed = { receipt: Receipt; replayed: boolean };

/** The failures core reads: each carries the API code it maps to and a reason for diagnosticCode. */
export type Failure =
  | {
      kind: 'conflict';
      conflict: { code: 'STALE_REVISION' | 'INVALID_PROOF' | 'REQUEST_CONFLICT' | 'STALE_PREPARATION'; reason: string; target: { object: string } };
    }
  | { kind: 'storage-error'; error: { code: 'STORAGE_QUOTA' | 'STORAGE_UNAVAILABLE' | 'INTERNAL_ERROR'; reason: string } }
  | { kind: 'invalid'; invalid: { code: 'INVALID_ARGUMENT'; reason: string } };

export type Outcome<T> = { kind: 'ok'; value: T } | Failure;

/** Reads and revision-guarded writes scoped to one project. */
export interface ProjectStorePort {
  load(): Promise<Outcome<{ metadata: ProjectMetadata; publisher: LocalPublisher | null } | null>>;
  loadPublication(publicationId: string): Promise<Outcome<LocalPublication | null>>;
  listPublications(): Promise<Outcome<LocalPublication[]>>;
  savePublication(input: PublicationInput, expectedSettingsRevision: number | null): Promise<Outcome<Saved>>;
  loadDraft(draftId: string): Promise<Outcome<Draft | null>>;
  listDrafts(): Promise<Outcome<Draft[]>>;
  saveDraft(input: DraftInput, expectedRevision: number | null): Promise<Outcome<Saved>>;
  savePreparation(preparation: Preparation): Promise<Outcome<{ preparationId: string }>>;
  loadPreparation(preparationId: string): Promise<Outcome<Preparation | null>>;
  loadReceipt(requestId: string): Promise<Outcome<Receipt | null>>;
  /** The receipt of the commit that consumed this preparation, under whichever requestId made it. */
  loadReceiptOfPreparation(preparationId: string): Promise<Outcome<Receipt | null>>;
  loadSnapshot(snapshotHash: string): Promise<Outcome<HashedSnapshot | null>>;
  commitPublication(input: PublicationCommit): Promise<Outcome<Committed>>;
  /**
   * Runs one signing ceremony, from rechecking a preparation to its commit, while no other
   * ceremony runs on this project in any process (API.md MP-API-013). A failure is only about
   * the lease; what `run` throws passes through. A store whose project is reachable from one
   * service instance only may leave this out, and the service then coordinates in memory. The
   * browser store leaves it out though a Studio tab has two instances, its own and the bridge's
   * (DESIGN 33.14, unit 5): there two ceremonies on one project are ordered by the revisions each
   * commit checks inside its transaction, so the second to commit is refused, after its prompt.
   */
  ceremony?<T>(run: () => Promise<T>): Promise<Outcome<T>>;
  /** The version 2 publication logs (ports/log.ts). Absent: version 2 operations fail STORAGE_UNAVAILABLE. */
  log?(): ProjectLogPort;
}

/** The author's local store: immutable records, authorities and per-project state. */
export interface StudioStorePort {
  listProjects(): Promise<Outcome<ProjectMetadata[]>>;
  getRecord(hash: string): Promise<Outcome<HashedRecord | null>>;
  getAuthority(hash: string): Promise<Outcome<StoredAuthority | null>>;
  project(projectId: string): ProjectStorePort;
}
