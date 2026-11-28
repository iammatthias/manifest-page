/**
 * The version 2 storage port (factory/protocol-v2/DESIGN.md sections 14, 19, 23, 27): per
 * publication, its head and that head's proof by an identity key, the edition hashes in publishing
 * order, and the tree's right edge needed to append; per publisher, one identity row with the signed
 * closes of the publications the author deleted and the copy state of the identity passkey's value. Core
 * declares it; `@manifest/adapters-browser` and the CLI's file store implement it.
 *
 * Studio's storage is per publisher: a project holds at most one publisher, logs are keyed
 * [projectId, publicationId] and the identity row by projectId.
 */
import type { Head, PublicationRecord2, WebAuthnProof2 } from '@manifest/protocol/v2';
import type { Draft, HashedRecord, LocalPublication, Outcome, Receipt } from './store';

/** A subtree hash by range: an aligned complete subtree, so it stays a node of every later tree. */
export type Piece = { start: number; size: number; hash: string };

/**
 * Everything a browser that never held this publication needs to publish its next edition: the
 * current head, its PublicationRecord2, the right edge (the peaks of the tree, left to right) and
 * the hash of the newest edition, which the next edition names as `previous`.
 */
export type Continuation = {
  v: 3;
  head: Head;
  /**
   * The `publication-head` proof over `head` by an identity key, as verified when it was taken, or
   * null while none covers it (signed by a ceremony whose value could not carry it, merged, or
   * republished after a fork). It counts only while its key is active in the last epoch of the key
   * history this browser holds (`activeProof`): link.export waits for the next signature otherwise.
   */
  authorization: WebAuthnProof2 | null;
  publication: PublicationRecord2;
  /** peaks(head.size) hashes, left to right. Empty at size 0. */
  edge: string[];
  /** Record hash of edition `head.size`, or null at size 0. */
  newest: string | null;
  /**
   * The hashes of the deleted entries `head` names (MP2-201), in the order its digest takes, when this
   * browser knows them: it made the head, or a value carried it with its list. Absent for a head that
   * names none, and for one taken from a link or an older backup, whose list is not known here.
   */
  deleted?: string[] | undefined;
};

/**
 * Which leaves this browser holds. Leaves [from, size) have rows in the edition log and their
 * records in the record store. `pieces` are aligned complete subtrees known besides those leaves:
 * for an adopted or restored publication, the peaks before the first held leaf. `previous` is the
 * record hash of leaf from - 1 (null when from is 0).
 */
export type Held = { from: number; previous: string | null; pieces: Piece[] };

/** Where a log came from, for what Studio shows beside it. */
export type Origin =
  | { kind: 'published' }
  | { kind: 'adopted'; fromLink: 'edition' | 'publication' | 'file' }
  /** Taken from the identity passkey's value. */
  | { kind: 'value' };

/**
 * The identity passkey's value against what this browser holds (MP2-194), for the passkey this
 * browser signs with. `current`: the value holds every publication, head, deleted entry and closed
 * id this browser holds (entries the newest-first fit left out and head proofs do not count).
 * `stale`: this browser holds more, so the next write ("Save", or any publish) brings it.
 * `ahead`: the last value read held something this browser could not take, so nothing is written
 * until a later read is taken whole. `unsupported`: the host offered no write (MP2-193 rule 6, or a
 * passkey with no storage), or not even the value's fixed part fits.
 */
export type CopyState = 'current' | 'stale' | 'unsupported' | 'ahead';

export type PublicationLogState = {
  continuation: Continuation;
  held: Held;
  origin: Origin;
  /**
   * The last head of this publication taken or made with its proof (29.3, MP2-199), with that proof
   * and its PublicationRecord2; null when there is none. It is the continuation's head whenever that
   * head carries its proof, and otherwise an earlier head the continuation's tree extends. Like any
   * proof it counts only while its key is active in the last epoch of this browser's key history
   * (`provenHead` in v2/identity.ts). Set only through `signedState` (v2/state.ts).
   */
  proven: Proven | null;
  /**
   * The word a head was taken on (DESIGN 32.4, MP2-222, 32.19): the passkeys whose values stood
   * behind it, the passkey it was read from included, with the head it is about. Null for a head not
   * taken vouched from a vouched value. It counts only for exactly that head, and only while every key
   * is active (`standingOfState` in v2/identity.ts). So a state whose head changed carries a vouch
   * that no longer counts, whichever code path changed it: no write and no merge raises a standing.
   */
  vouched: Vouched | null;
};

/** A vouch as stored: the head it is about, and the key ids behind it. */
export type Vouched = { head: Head; keys: string[] };

/** A head with its counting proof and its publication record (29.3). */
export type Proven = { head: Head; proof: WebAuthnProof2; publication: PublicationRecord2; /** The deleted entries `head` names, as for Continuation. */ deleted?: string[] | undefined };

/**
 * A deleted publication (MP2-196): its id and the `publication-close` proof over its identity (MP2-212) by an identity
 * key, verified when it was taken. No publication is closed without one, here or in a value.
 */
export type Close = { publicationId: string; proof: WebAuthnProof2; origin: CloseOrigin };

/**
 * Where a close came from (29.4, MP2-200): `made` when the person deleted the publication in this
 * browser, which stays for ever and is signed again by Save when its key retires; `taken` from a
 * value or a file, which counts only while its key is active and is dropped from the row when a
 * history this browser holds retires that key.
 */
export type CloseOrigin = 'made' | 'taken';

/**
 * Why the copy is `ahead` (29.5, 29.9, 32.19): a newer format, or an older one; bytes this build
 * cannot read; a value whose tag does not verify under the key of the passkey that was read
 * (`unvouched`); a value read through a passkey the key history retired; another
 * publisher's value; a key history that diverged from this browser's, or that retires the key this
 * browser signs with; a publication that could not be related or merged. Studio picks its line by it.
 */
export type Unread = 'newer-format' | 'older-format' | 'unreadable' | 'unvouched' | 'passkey-retired' | 'another-publisher' | 'diverged' | 'retires-this-key' | 'unrelated' | 'shared-key';

/** The publisher's identity on this browser (DESIGN 27.5, 27.7). */
export type IdentityRow = {
  v: 3;
  /** Raised by every write. A ceremony is built on one serial; committing it on another is STALE_PREPARATION `identity-moved`. */
  serial: number;
  /** Every publication the author deleted, strictly ascending by publicationId: a value that still lists one never brings it back. */
  closed: Close[];
  passkey: CopyState;
  /** Set exactly when `passkey` is `ahead`: why. Cleared by a read taken whole or by value.overwrite. */
  unread: Unread | null;
  /**
   * What this browser remembers of each passkey's stored value, by credential id (DESIGN 32.16,
   * MP2-228): the name last seen and the names seen before it. Advisory: it picks the line a read
   * reports. Absent: nothing remembered.
   */
  values?: Record<string, ValueMemory> | undefined;
};

/** One passkey's remembered values (v2/lineage.ts). */
export type ValueMemory = { last: string; taken: boolean; seen: string[] };

/**
 * One row of the edition log: the edition at `sequence` (leaf sequence - 1).
 *
 * `expiresAt` is the edition's own signed time when it has one (MP2-153), copied here when the row is
 * made so a sweep reads rows, never records. `content` says only that this browser no longer holds
 * the edition's record, document, source and images; the row stays so the tree and the paths of every
 * later edition still derive. `'pruned'`: dropped once it expired (MP2-156), or a stub another device
 * carried; it can be held live again (M7). `'deleted'`: the person deleted it here, or a head with a
 * counting proof names it deleted; it is listed as deleted and never held live again. Absent
 * `content` is an edition this browser holds.
 *
 * A row's mark is never what a signature made here names as deleted (MP2-213): a mark can arrive in a
 * value or a backup, and it cannot say who deleted the entry. That list is `deletionsMade` and the
 * proven head's own list (v2/value.ts `nextDeleted`).
 */
export type LogRow = { sequence: number; editionHash: string; expiresAt?: string; content?: 'pruned' | 'deleted' };

/**
 * Why a store drops editions' content. `expired`: this device's clock, or an expired stub taken, says
 * so (MP2-156); the row becomes `pruned`. `signed-deletion`: a head with a counting proof names them
 * deleted, taken in a merge or signed here; the row becomes `deleted`. `deleted-here`: the person
 * deleted them in this browser and the head naming them is signed and stored (the commit of an
 * edition.prepareDelete ceremony, MP2-216); the row becomes `deleted`, and they join `deletionsMade`.
 * No other cause adds to that list, and nothing passes this cause before that signature.
 */
export type PruneCause = 'expired' | 'signed-deletion' | 'deleted-here';

/** The editions of one publication a store is told to drop. Naming a row twice, or one already pruned, is the same as once. */
export type PruneInput = {
  publicationId: string;
  editions: ReadonlyArray<Pick<LogRow, 'sequence' | 'editionHash'>>;
  /** Absent: `expired`. A `deleted` mark also wins over an earlier `pruned`. */
  cause?: PruneCause | undefined;
};
export type Pruned = {
  /** Rows newly marked pruned. */
  rows: number;
  /** Records deleted: the editions' own and the documents, sources and images no other unpruned edition, draft or preparation names. */
  records: number;
};

/** A version 2 receipt: what one committed publish returned, replayed for a retry (MP-LOC-003). */
export type HeadReceipt = Omit<Receipt, 'snapshotHash'> & { headHash: string; publicationId: string };

/** A frozen version 2 preparation (MP-LOC-003 binding, adapted to one publication's head). */
export type HeadBinding = {
  headHash: string;
  publicationId: string;
  draftId: string | null;
  draftRevision: number | null;
  projectRevision: number;
  settingsRevision: number;
  authorityHash: string;
  /** The head hash this preparation extends, or null for a publication's first head. */
  expectedHead: string | null;
  policyVersion: string;
  outputFormat: 'url' | 'file';
};

export type HeadPreparation = {
  preparationId: string;
  binding: HeadBinding;
  /** New records: the edition, its document, assets, source, and a new PublicationRecord2. */
  records: HashedRecord[];
  /** The unsigned head and the state that results once an identity key signs it. */
  next: PublicationLogState;
  rows: LogRow[];
  createdAt: string;
};

/** One publication's part of a commit: compared with its stored head (null: no log yet). */
export type LogPublicationCommit = {
  publicationId: string;
  expectedHead: string | null;
  state: PublicationLogState;
  /** Appended rows; an existing row is never rewritten unless `dropRowsAfter` removed it first. */
  rows: LogRow[];
  records: HashedRecord[];
  /** Rows with a sequence above this are removed first: a losing fork's editions, republished on top of the kept head. */
  dropRowsAfter?: number | undefined;
  /**
   * Rows stored as `pruned` that this commit holds live again, each with the stored sequence and
   * edition hash (M7: an expired stub taken from a value is not final). A row stored `deleted` or live
   * is left as it is.
   */
  revive?: LogRow[] | undefined;
  /** Local settings to create or update alongside (adoption creates the publication). */
  publication?: { settings: LocalPublication; expectedSettingsRevision: number | null } | undefined;
  /**
   * The entries the head this commit stores newly names as deleted, by a signature made here
   * (MP2-216): in this same transaction their rows become `deleted`, their content is dropped as
   * `pruneEditions` drops it, and they join `deletionsMade`. Only `ceremony.commit` passes it, for a
   * delete ceremony, so the signed head and the deletion it names are stored together or not at all
   * (fix review 3, R3-5).
   */
  deletesHere?: ReadonlyArray<Pick<LogRow, 'sequence' | 'editionHash'>> | undefined;
  /**
   * Entries the head this commit stores names as deleted because the caller accepted a deletion that
   * arrived unsigned (29.6): in this same transaction their rows become `deleted` and their content is
   * dropped, with the cause `signed-deletion`. They never join `deletionsMade`.
   */
  deletesSigned?: ReadonlyArray<Pick<LogRow, 'sequence' | 'editionHash'>> | undefined;
};

/**
 * One compare-and-commit: every publication log it names and the identity row, in one transaction.
 * The store refuses with STALE_PREPARATION when a stored head differs from its `expectedHead`
 * (reason `stale-preparation`) or the stored identity serial from `identity.expected` (reason
 * `identity-moved`), and writes nothing. `remove` deletes publications whole (a closed one): their
 * logs, rows, receipts, preparations, local settings and drafts, and the records nothing else names.
 */
export type LogCommit = {
  publications: LogPublicationCommit[];
  identity: { expected: number | null; row: IdentityRow };
  remove?: string[] | undefined;
  /** Set for a publish: the draft and project revisions observed, the preparation consumed, the receipt written. */
  publish?:
    | {
        publicationId: string;
        requestId: string;
        preparationId: string;
        projectRevision: number;
        draft: Pick<Draft, 'id' | 'revision'> | null;
        settingsRevision: number;
        output: Pick<HeadReceipt, 'editionId' | 'outputFormat' | 'outputBytes' | 'outputDigest' | 'selectedEditionId'>;
      }
    | undefined;
};

export type LogCommitted = { projectRevision: number; receipt: HeadReceipt | null; replayed: boolean };

export interface ProjectLogPort {
  loadLog(publicationId: string): Promise<Outcome<PublicationLogState | null>>;
  /** Every publication log of this project's publisher. */
  listLogs(): Promise<Outcome<PublicationLogState[]>>;
  /** The identity row, or null before the first write. */
  loadIdentity(): Promise<Outcome<IdentityRow | null>>;
  /** Rows with from <= sequence <= to, ascending. */
  readRows(publicationId: string, from: number, to: number): Promise<Outcome<LogRow[]>>;
  commitLog(commit: LogCommit): Promise<Outcome<LogCommitted>>;
  /**
   * Drops the content of editions (MP2-156, and deleted entries): marks each named row by the cause
   * (PruneCause) and deletes the edition's record, its head receipt's link bytes, and the document, source and
   * images that no other unpruned edition, draft or preparation of any project names. Rows whose
   * hash differs from the one named are left alone. One transaction. It writes no identity row and
   * does not move the project revision, so pruning never makes a preparation or a signature stale
   * (it never costs the writer a prompt). Idempotent: a row already pruned still has its leftover
   * records deleted.
   */
  pruneEditions(input: PruneInput): Promise<Outcome<Pruned>>;
  /**
   * The earliest expiresAt among a log's unpruned rows, or null when none has one (MP2-156). The
   * store keeps it as a lower bound that every commit and prune maintains, so a sweep reads no row
   * until something may be due and publishing stays bounded by the passkey, not the history. A log
   * that does not know it yet (stored before it, or restored) reads its rows once.
   */
  earliestExpiry(publicationId: string): Promise<Outcome<string | null>>;
  /**
   * The hashes of the entries the person deleted in this browser (MP2-213), each under a head this
   * browser signed at the delete (MP2-216), in sequence order; none for a log not stored. The store keeps the list beside the log as its own record: only
   * `pruneEditions` with the cause `deleted-here` adds to it, a commit's `dropRowsAfter` drops the rows
   * it removes, and removing the publication removes it. It is never derived from a row's mark and
   * never part of a PublicationLogState, so nothing a value, a link, a backup or a merge carries can
   * add to it, and a restore keeps the list held here.
   */
  deletionsMade(publicationId: string): Promise<Outcome<string[]>>;
  saveHeadPreparation(preparation: HeadPreparation): Promise<Outcome<{ preparationId: string }>>;
  loadHeadPreparation(preparationId: string): Promise<Outcome<HeadPreparation | null>>;
  loadHeadReceipt(requestId: string): Promise<Outcome<HeadReceipt | null>>;
  loadHeadReceiptOfPreparation(preparationId: string): Promise<Outcome<HeadReceipt | null>>;
}
