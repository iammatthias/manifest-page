/**
 * The storage core needs for project backup, restore and deletion (DATA.md MP-LOC-004 to
 * MP-LOC-008) and for authority transitions (PROTOCOL.md section 4). `@manifest/adapters-browser`'s
 * StudioStore and the command line's ProjectDirectory implement it; test/custody-port.test.ts
 * fails to type-check if either drifts.
 */
import type { KeyDescriptor } from '@manifest/protocol';
import type {
  CredentialLabel,
  Draft,
  HashedRecord,
  HashedSnapshot,
  LocalPublication,
  LocalPublisher,
  Outcome,
  ProjectMetadata,
  Receipt,
  StoredAuthority,
} from './store';

/** Everything one project holds except the immutable records, read in one transaction. */
export type ProjectArchive = {
  metadata: ProjectMetadata;
  publisher: LocalPublisher | null;
  publications: LocalPublication[];
  drafts: Draft[];
  snapshots: HashedSnapshot[];
  /** Receipts this browser committed. Only these may replay a publish (MP-LOC-003). */
  receipts: Receipt[];
  /** Receipts that arrived in a restored backup: history only, never a publishing shortcut. */
  archivedReceipts: Receipt[];
  /** Every stored authority certificate of this project's publisher, on every known branch. */
  authorities: StoredAuthority[];
};

export type Transport = CredentialLabel['transports'][number];

/**
 * A credential that publisher.addCredential created on a device and verified, whose addition
 * has not committed. It stays on this device only, so a retry asks the same passkey instead of
 * leaving another unused passkey behind. Never exported.
 */
export type PendingCredential = {
  publisherId: string;
  key: KeyDescriptor;
  label: string;
  transports: Transport[];
  createdAt: string;
};

/** One authority transition, committed only if nothing moved since it was begun. */
export type AuthorityCommit = {
  expectedRevision: number;
  expectedAuthorityHash: string;
  authority: StoredAuthority;
  /**
   * The certificates between the expected authority and `authority`, oldest first, stored in the same
   * commit: a longer key history is taken whole, so a refusal takes none of it (DESIGN 33.9).
   */
  between?: StoredAuthority[];
  /** The publisher's credential labels after the transition, most recently used first. */
  credentials: CredentialLabel[];
  /** Removes the pending credential that this transition added. */
  clearPending: boolean;
};

/** What a restore committed, kept so the original ids stay findable (MP-LOC-006). */
export type ImportReceipt = {
  importReceiptId: string;
  checksum: string;
  importedAt: string;
  strategy: 'new' | 'merge';
  source: { projectId: string; revision: number };
  /** Drafts stored under another id because this project already had a different draft with theirs. */
  renamedDrafts: { imported: string; stored: string }[];
  /** The backup's receipts, archived. */
  receipts: Receipt[];
};

/** Everything a restore writes, in one transaction. Hashes are recomputed before it opens. */
export type ImportCommit = {
  target: { kind: 'new'; metadata: ProjectMetadata } | { kind: 'merge'; projectId: string; expectedRevision: number; selectedSnapshotHash: string | null };
  /** The project's publisher after the restore, or null to leave it as it is. */
  publisher: LocalPublisher | null;
  /** Publications to write, whole. */
  publications: LocalPublication[];
  /** Drafts to add. A draft id already in the project is a conflict. */
  drafts: Draft[];
  records: HashedRecord[];
  authorities: StoredAuthority[];
  snapshots: HashedSnapshot[];
  receipt: ImportReceipt;
};

export interface CustodyStorePort {
  readArchive(projectId: string): Promise<Outcome<ProjectArchive | null>>;
  loadPendingCredential(projectId: string): Promise<Outcome<PendingCredential | null>>;
  /** Saves the pending credential, or removes it with null. Does not change the project revision. */
  savePendingCredential(projectId: string, pending: PendingCredential | null): Promise<Outcome<null>>;
  commitAuthority(projectId: string, commit: AuthorityCommit): Promise<Outcome<{ projectRevision: number }>>;
  commitImport(commit: ImportCommit): Promise<Outcome<{ projectId: string; revision: number }>>;
  /** Removes one project and every record and authority nothing else retained references. */
  deleteProject(projectId: string, expectedRevision: number): Promise<Outcome<{ reclaimedBytes: number }>>;
}
