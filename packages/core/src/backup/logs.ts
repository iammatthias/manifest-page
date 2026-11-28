/**
 * The version 2 half of a project backup (format 2, DESIGN.md sections 14, 19, 20, 27): the records
 * a log needs, how an imported log is verified, and how it merges with a log already held.
 *
 * A log is checked by what a reader can recheck from the file alone: the held rows and pieces must
 * reach `head.root`, and every row's edition record must be there. A file is unsigned input
 * (DESIGN 29.8): its head proofs and closes count only under the key history this browser holds, so
 * they are judged once the destination is known (`judgeLogs`), and one that does not count is
 * dropped, never trusted by its key id.
 */
import { decodeBase64Url, encodeBase64Url, ProtocolError, publicationIdOf, type AuthorityCertificate, type ContentRecord, type EditionRecord, type PublisherRecord } from '@manifest/protocol';
import { closeCommitment, epochZeroHash, headHash, leafHash, recordHash2, rootFrom, Subtrees, verifyCloseProof, verifyHeadProof, type Head, type WebAuthnProof2 } from '@manifest/protocol/v2';
import type { ImportCommit, ProjectArchive } from '../ports/custody';
import type { Close, IdentityRow, LogRow, Proven, PublicationLogState } from '../ports/log';
import { isPruned } from '../v2/expiry';
import { activeProof, countingCloses, isActive, lastAuthority, signedHead, signedHere, staler, withClosed } from '../v2/identity';
import { relateStates, standingToProven } from '../v2/merge';
import type { LocalPublication } from '../ports/store';
import type { Host } from '../deps';
import { takeable, type SignedRevisions } from '../v2/revision';
import { edgeReachesRoot, heldSequences, joinHeld, listed, namedList } from '../v2/state';
import { digestOf } from '../v2/value';
import type { LogBackup, ProjectBackupBody2 } from './format';
import { absent, altered, malformed, same, verifying } from './refuse';

/**
 * `ProjectArchive` and `ImportCommit` as a store with version 2 logs reads and writes them. The
 * ports (ports/custody.ts) do not name these members yet; a store without logs leaves them out.
 */
export type ArchiveLogs = { logs?: PublicationLogState[]; logRows?: LogBackup[]; identity?: IdentityRow | null };
export type LoggedArchive = ProjectArchive & ArchiveLogs;
export type LoggedCommit = ImportCommit & Omit<ArchiveLogs, 'identity'> & { identity?: IdentityRow | undefined; remove?: string[] | undefined };

/** A log that passed every check, with its rows and the hash of its head. */
export type VerifiedLog = { state: PublicationLogState; rows: LogRow[]; headHash: string };

type Records = ReadonlyMap<string, ContentRecord>;

const isPow2 = (n: number) => n > 0 && (n & (n - 1)) === 0;

/** Every record hash a log's own records name, for the export closure: head records, rows' editions, and what each edition names. The publisher record is the archive's. */
export function logRecordHashes(logs: readonly Omit<PublicationLogState, 'vouched'>[], rows: ReadonlyMap<string, readonly LogRow[]>) {
  const required = new Set<string>();
  for (const { continuation } of logs) {
    const { head } = continuation;
    required.add(head.publicationHash);
    // An entry dropped after it expired (MP2-156) has no record to carry: its row alone does.
    for (const row of rows.get(head.publicationId) ?? []) if (!isPruned(row)) required.add(row.editionHash);
  }
  return required;
}

/** The records an edition names, from its stored form. A source record is only held when the writer kept it. */
export function editionRecordHashes(edition: unknown) {
  const fields = edition as { documentHash?: unknown; publicationHash?: unknown; assetHashes?: unknown; sourceHash?: unknown };
  const required: string[] = [];
  for (const key of ['documentHash', 'publicationHash'] as const) if (typeof fields[key] === 'string') required.push(fields[key]);
  if (Array.isArray(fields.assetHashes)) for (const hash of fields.assetHashes) if (typeof hash === 'string') required.push(hash);
  return { required, optional: typeof fields.sourceHash === 'string' ? [fields.sourceHash] : [] };
}

export type LogEvidence = {
  body: ProjectBackupBody2;
  records: Records;
  publisherRecord: PublisherRecord | null;
};

/**
 * Checks every log of a format 2 body, in this order per log: the pairing with its rows and its
 * publication settings; the publisher and the publication record the head names; the edge
 * (popcount(size) peaks folding to the root); the rows (contiguous, each edition record present,
 * previous linked, ending at `newest`); the held rows and pieces reaching `head.root`. A list of
 * deleted entries that is not the one the head's digest names is left out of the log. The head proof
 * is not checked here: `judgeLogs` does that under the key history the restore keeps.
 */
export async function verifyLogs(evidence: LogEvidence): Promise<VerifiedLog[]> {
  const { body, records, publisherRecord } = evidence;
  if (body.logs.length === 0 && body.logRows.length === 0) return [];
  const publisher = body.publisher;
  if (!publisher || !publisherRecord) return malformed('publisher-missing', 'the backup holds publication logs but no publisher');

  const rowsOf = new Map<string, LogRow[]>();
  for (const entry of body.logRows) {
    if (rowsOf.has(entry.publicationId)) malformed('duplicate-log-rows', `the backup lists the rows of the publication ${entry.publicationId} twice`);
    rowsOf.set(entry.publicationId, entry.rows);
  }
  const settings = new Map(body.publications.map((p) => [p.publicationId, p]));
  const seen = new Set<string>();
  const verified: VerifiedLog[] = [];

  for (const stored of body.logs) {
    const { continuation, held } = stored;
    const { head, publication, edge, newest, authorization } = continuation;
    const pid = head.publicationId;
    if (seen.has(pid)) malformed('duplicate-log', `the backup holds the log of the publication ${pid} twice`);
    seen.add(pid);
    const local: LocalPublication = settings.get(pid) ?? malformed('log-publication', `the backup holds a log of the publication ${pid} but not its settings`);
    const damaged = (code: string, what: string) => malformed(code, `the log of "${local.title}" is damaged: ${what}`);
    const forged = (code: string, what: string) => altered(code, `the log of "${local.title}" does not check out: ${what}`);
    const rows = rowsOf.get(pid) ?? damaged('log-rows-missing', 'the backup lacks its rows');

    // The publisher, the publication record and the local settings that follow the head.
    if (head.publisherId !== publisher.publisherId || publication.publisherId !== head.publisherId) {
      damaged('log-publisher', 'it belongs to another publisher');
    }
    if (publication.publicationId !== pid || (await publicationIdOf(publication.publisherId, publication.seed)) !== pid || local.seed !== publication.seed) {
      damaged('log-publication', 'the publication record does not belong to this publication');
    }
    if ((await recordHash2(publication)) !== head.publicationHash) damaged('log-publication', 'the head does not name its publication record');
    if (!records.has(head.publicationHash)) absent('record-missing', `the backup lacks the publication record ${head.publicationHash} of "${local.title}"`);
    if (local.head !== newest || local.frozenPublicationHash !== head.publicationHash) damaged('log-settings', 'the publication settings do not name the log’s newest edition and publication record');

    // The edge.
    const { size } = head;
    if ((newest === null) !== (size === 0)) damaged('log-edge', 'the newest edition is missing or extra');
    if (!(await edgeReachesRoot(size, edge, head.root))) forged('log-edge', 'the right edge does not fold to the head root');
    if (newest !== null && size % 2 === 1 && encodeBase64Url(await leafHash(decodeBase64Url(newest))) !== edge.at(-1)) forged('log-edge', 'the newest edition is not the last leaf');

    // The held rows and pieces reach the root without assuming it (MP2-084 step 4).
    const leaves = await Promise.all(rows.map(async (row) => [{ start: row.sequence - 1, size: 1 }, await leafHash(decodeBase64Url(row.editionHash))] as const));
    for (const { start, size: span } of held.pieces) {
      if (!isPow2(span) || start % span !== 0 || start + span > size) damaged('log-held', 'a held subtree is not an aligned part of the tree');
    }
    if (size > 0) {
      const own = new Subtrees(size, decodeBase64Url(head.root));
      for (const [range, hash] of leaves) own.learn(range, hash);
      for (const piece of held.pieces) {
        const derived = piece.start >= held.from ? await own.subtree(piece) : null;
        if (derived !== null && encodeBase64Url(derived) !== piece.hash) forged('log-root', 'a held subtree is not what its editions hash to');
      }
    }
    // The rows: every sequence from held.from + 1 to size that no held piece stands for, each edition
    // record present and naming the edition before it where that one is known (a held row, or `previous`).
    const sequences = held.from > size ? [] : heldSequences(held, size);
    if (held.from > size || rows.length !== sequences.length || (held.from === 0) !== (held.previous === null)) damaged('log-rows', 'the held rows do not match the head size');
    let previous: { sequence: number; hash: string | null } = { sequence: held.from, hash: held.previous };
    const editions: EditionRecord[] = [];
    for (const [i, row] of rows.entries()) {
      if (isPruned(row)) {
        // Nothing of the edition is held, so there is no record to check; its hash still stands in the tree and names the next edition's `previous`.
        if (row.sequence !== sequences[i]) damaged('log-rows', `row ${i + 1} is out of sequence`);
        previous = { sequence: row.sequence, hash: row.editionHash };
        continue;
      }
      const edition = records.get(row.editionHash);
      if (edition?.kind !== 'edition') return absent('record-missing', `the backup lacks the edition ${row.editionHash} of "${local.title}"`);
      if (row.sequence !== sequences[i] || edition.sequence !== row.sequence) damaged('log-rows', `row ${i + 1} is out of sequence`);
      // The row's copy of the expiry is what a sweep trusts: it must be the edition's own (MP2-153).
      if (row.expiresAt !== (edition as { expiresAt?: string }).expiresAt) damaged('log-rows', `row ${i + 1} names another expiry than its edition`);
      if (edition.publisherId !== head.publisherId || edition.publicationId !== pid) damaged('log-rows', `edition ${row.sequence} belongs to another publication`);
      if (previous.sequence === row.sequence - 1 && edition.previous !== previous.hash) damaged('log-rows', `edition ${row.sequence} does not name the edition before it`);
      editions.push(edition);
      previous = { sequence: row.sequence, hash: row.editionHash };
    }
    if (size > 0 && previous.sequence === size && previous.hash !== newest) damaged('log-rows', 'the last row is not the newest edition');
    const last = held.pieces.find((piece) => piece.size === 1 && piece.start === size - 1);
    if (last && newest !== null && encodeBase64Url(await leafHash(decodeBase64Url(newest))) !== last.hash) forged('log-edge', 'the newest edition is not the last leaf');
    if (size === 0 && previous.hash !== null) damaged('log-rows', 'the last row is not the newest edition');

    const root = await rootFrom(size, [...held.pieces.map((piece) => [{ start: piece.start, size: piece.size }, decodeBase64Url(piece.hash)] as const), ...leaves]);
    if (root === null) damaged('log-held', 'the held editions and subtrees do not determine the tree');
    else if (encodeBase64Url(root) !== head.root) forged('log-root', 'the held editions do not hash to the head root');

    // The deleted entries the head names (MP2-201): a list in the file counts only when it is the one the head's digest names,
    // so a proven head's list is as signed as the head. Any other list is dropped, like a head whose list the writer did not know.
    const names = continuation.deleted === undefined || (await digestOf(continuation.deleted)).deleted === head.deleted;
    const { deleted: _unnamed, ...unlisted } = continuation;

    // Unsigned (taken from a passkey value, merged or republished): checked by its root above, and the next signature covers it.
    if (authorization === null && rows.length === 0 && size > 0) damaged('log-unsigned', 'an unsigned head with no edition held cannot be checked');
    // A file carries no vouch: what it brings is proven by its own proof or unsigned input (32.4).
    verified.push({ state: { ...(names ? stored : { ...stored, continuation: unlisted }), vouched: null }, rows: [...rows], headHash: await headHash(head as Head) });
  }
  if (rowsOf.size !== seen.size || [...rowsOf.keys()].some((pid) => !seen.has(pid))) malformed('log-rows', 'the backup holds rows for a publication that has no log');
  return verified;
}

// ---- Judging the file under the key history kept ----

/** The key history a restore keeps (29.5, 29.8) and its publisher record: what every proof and close in the file is judged under. */
export type Kept = { record: PublisherRecord; chain: readonly AuthorityCertificate[] };

/**
 * A file's log as judged. `signed` is the file's own proven head when the head is held unproven and
 * that proof counts and verifies: read for its revisions alone, by the unproven bound's step (29.7).
 */
export type JudgedLog = VerifiedLog & { signed: SignedRevisions | null };

/** The file's logs with only the head proofs that count, and the closes that count, each `taken`. */
export type Judged = { logs: JudgedLog[]; closes: Close[] };

/** Whether a signature check passes. A file is unsigned, so a proof that fails says nothing about the rest of it. */
async function passes(check: () => Promise<unknown>): Promise<boolean> {
  try {
    await check();
    return true;
  } catch (error) {
    if (error instanceof ProtocolError) return false;
    throw error;
  }
}

/**
 * Every head proof and close of a file judged under `kept` by the merge's rule (29.3, 29.4): one
 * counts when its key is active in the last epoch and it verifies. What does not count is dropped,
 * never stored to be trusted by its key id later: the head is held unproven (`authorization` null).
 * `proven` is the head when its proof counts, with the deleted entries it names (verifyLogs checked
 * the list against the head), else null; the file's own `proven` is not kept (planLogs keeps the
 * held log's, as the merge does). It is read once, as `signed`: a proof of it that counts shows a
 * signature reached its revisions, whatever its tree.
 */
export async function judgeLogs(logs: readonly VerifiedLog[], closes: readonly Close[], kept: Kept | null, profile: Host['profile']): Promise<Judged> {
  if (kept === null || (logs.length === 0 && closes.length === 0)) return { logs: [], closes: [] };
  const authority = await verifying(() => lastAuthority(kept.record, kept.chain, profile));
  const epochZero = await epochZeroHash(kept.chain);
  const keys = kept.chain.at(-1)!.body.activeKeys;
  const judged: JudgedLog[] = [];
  const counts = (head: Head, offered: WebAuthnProof2 | null) => offered !== null && isActive(offered, kept.chain) && passes(() => verifyHeadProof(head, offered, epochZero, authority, profile));
  for (const log of logs) {
    const { continuation } = log.state;
    const offered = continuation.authorization;
    const proof: WebAuthnProof2 | null = (await counts(continuation.head as Head, offered)) ? offered : null;
    const own = log.state.proven;
    const signed =
      proof === null && own !== null && own.head.publicationId === continuation.head.publicationId && own.head.publicationHash === (await recordHash2(own.publication)) && (await counts(own.head as Head, own.proof))
        ? { head: { revision: own.head.revision }, publication: { revision: own.publication.revision } }
        : null;
    judged.push({ ...log, signed, state: { ...log.state, continuation: { ...continuation, authorization: proof }, proven: proof ? { head: continuation.head, proof, publication: continuation.publication, ...listed(continuation.deleted) } : null } });
  }
  const taken: Close[] = [];
  for (const { publicationId, proof } of closes) {
    if (isActive(proof, kept.chain) && (await passes(async () => verifyCloseProof(await closeCommitment(kept.chain, publicationId), proof, keys, profile)))) taken.push({ publicationId, proof, origin: 'taken' });
  }
  return { logs: judged, closes: taken };
}

// ---- Merging with the destination ----

type Conflict = { kind: 'history'; localId: string | null; identity: string | null; message: string };

/** The logs to write, the publications they decide, and the reasons any log was refused or left out. */
export type LogPlan = {
  logs: PublicationLogState[];
  logRows: LogBackup[];
  /** Publications whose head and frozen record follow a log written here. */
  followed: Map<string, { head: string | null; frozen: string }>;
  /** Publications whose log in the file has the head held here and brings nothing to write: the held log stays, and the file's settings may still wait unsigned (29.8). */
  same: Set<string>;
  /** Publications a log decides on either side: the version 1 head rule must leave them alone. */
  settled: Set<string>;
  /** Closed here, or by a close in the file that counts: nothing of them is written (29.8). */
  closed: Set<string>;
  /** The file's logs this restore leaves out, by publication: a publication new here comes with its log or not at all. */
  leftOut: Set<string>;
  /** Edition hashes of the file's logs that are not written: their records are not stored. */
  dropped: Set<string>;
  /** Block the import: an older, conflicting or unverifiable log is never written over a held one. */
  refusals: Conflict[];
  /** Shown, not blocking: what the restore leaves out or changes. */
  notes: Conflict[];
  /** The destination's identity row after the import: the copy is never left current (29.8). */
  identity: IdentityRow;
  /**
   * Closes in the file that remove publications held here, with those ids: the import's one commit
   * removes their data, as value.merge takes a close. Null when none does.
   */
  removal: { closes: Close[]; ids: string[] } | null;
};

const rowsFor = (rows: readonly LogBackup[] | undefined, publicationId: string) => rows?.find((entry) => entry.publicationId === publicationId)?.rows ?? [];

const note = (identity: string, message: string): Conflict => ({ kind: 'history', localId: null, identity, message: message.slice(0, 1024) });

/**
 * A file's rows as this browser stores them (MP2-213, 29.8). A row marked deleted stays so only when
 * a head with a counting proof names its entry: the file's own head, or the proven head held here.
 * Any other deleted mark is unsigned: the row is stored `pruned`, an entry this browser does not hold
 * and may hold again, and it joins no list a signature names. An honest file marks a deletion that
 * still waited for its signature the same way, so a mark cannot say who deleted the entry.
 * `unsigned` are the edition hashes of the marks not kept.
 */
function fileRows(rows: readonly LogRow[], ...proven: Array<Pick<Proven, 'head' | 'deleted'> | null>): { rows: LogRow[]; unsigned: string[] } {
  const signed = new Set(proven.flatMap((p) => (p ? (namedList(p.head, p.deleted) ?? []) : [])));
  const unsigned = rows.filter((row) => row.content === 'deleted' && !signed.has(row.editionHash)).map((row) => row.editionHash);
  const not = new Set(unsigned);
  return { rows: rows.map((row): LogRow => (not.has(row.editionHash) ? { ...row, content: 'pruned' } : row)), unsigned };
}

/**
 * Relates each judged log to the one this project holds (MP2-060, relateHeads) under `chain`, the
 * key history kept: same, nothing changes (except a proof or rows the held log lacks); extends, the
 * file's log is taken; older, conflicting or unverified, refused with the evidence. A log whose head
 * has no counting proof never replaces one held with a proven head (29.8): it is left out with a
 * note and the rest restores. A publication closed here, or by a counting close in the file, is
 * left out whole.
 */
export async function planLogs(judged: Judged, archive: LoggedArchive | null, chain: readonly AuthorityCertificate[]): Promise<LogPlan> {
  const row = archive?.identity ?? null;
  const heldCloses = countingCloses(row?.closed ?? [], chain);
  const closedHere = new Set(heldCloses.map((c) => c.publicationId));
  const arriving = judged.closes.filter((c) => !closedHere.has(c.publicationId));
  const localLogs = new Map((archive?.logs ?? []).map((state) => [state.continuation.head.publicationId, state]));
  const ours = new Map((archive?.publications ?? []).map((p) => [p.publicationId, p]));
  const removes = arriving.filter((c) => localLogs.has(c.publicationId) || ours.has(c.publicationId));
  const plan: LogPlan = {
    logs: [],
    logRows: [],
    followed: new Map(),
    same: new Set(),
    settled: new Set(),
    closed: new Set([...closedHere, ...arriving.map((c) => c.publicationId)]),
    leftOut: new Set(),
    dropped: new Set(),
    refusals: [],
    notes: [],
    identity: {
      v: 3,
      serial: (row?.serial ?? 0) + 1,
      closed: arriving.filter((c) => !removes.includes(c)).reduce(withClosed, heldCloses),
      passkey: row ? staler(row.passkey) : 'stale',
      unread: row?.passkey === 'ahead' ? row.unread : null,
    },
    removal: removes.length > 0 ? { closes: removes, ids: removes.map((c) => c.publicationId) } : null,
  };
  for (const { publicationId } of removes) {
    const title = ours.get(publicationId)?.title ?? localLogs.get(publicationId)?.continuation.publication.title ?? '';
    plan.notes.push(note(publicationId, `"${title}" is deleted in this backup. Restoring deletes it here.`));
  }
  const write = (pid: string, state: PublicationLogState, rows: readonly LogRow[]) => {
    plan.logs.push(state);
    plan.logRows.push({ publicationId: pid, rows: [...rows] });
    plan.followed.set(pid, { head: state.continuation.newest, frozen: state.continuation.head.publicationHash });
  };
  const refuse = (pid: string, message: string) => plan.refusals.push({ kind: 'history', localId: null, identity: pid, message: message.slice(0, 1024) });

  for (const file of judged.logs) {
    const { continuation } = file.state;
    const pid = continuation.head.publicationId;
    const title = continuation.publication.title;
    const held = localLogs.get(pid);
    const marks = fileRows(file.rows, file.state.proven, held ? signedHead(held, chain) : null);
    const backup = { ...file, rows: marks.rows };
    // A row stored as not held brings no content, whatever the file carries for it.
    for (const hash of marks.unsigned) plan.dropped.add(hash);
    plan.settled.add(pid);
    const leaveOut = (message: string | null) => {
      plan.leftOut.add(pid);
      for (const r of backup.rows) plan.dropped.add(r.editionHash);
      if (message !== null) plan.notes.push(note(pid, message));
    };
    if (plan.closed.has(pid)) {
      leaveOut(closedHere.has(pid) ? `"${title}" was deleted here. It stays deleted.` : null);
      continue;
    }
    const proven = continuation.authorization !== null;
    // An unproven head or record above the unproven bound is taken only within a step of a signed head, the file's or the one held (29.7, MP2-214).
    if (!takeable(continuation.head, continuation.publication, proven, [file.signed, held ? signedHead(held, chain) : null])) {
      leaveOut(`"${title}" in this backup cannot be signed. It was left out.`);
      continue;
    }
    // Said when the log is written: nothing signs these deletions, so the entries are still published, and this restore does not bring them.
    const unsignedMarks = () => {
      const n = marks.unsigned.length;
      const one = n === 1;
      if (n > 0 && plan.followed.has(pid)) plan.notes.push(note(pid, `"${title}": ${n} ${one ? 'issue' : 'issues'} deleted in this backup ${one ? 'was' : 'were'} not signed, so ${one ? 'it is' : 'they are'} not deleted. ${one ? 'It is' : 'They are'} not restored here.`));
    };
    if (!held) {
      const local = ours.get(pid);
      // This browser holds the publication as version 1 history only: the log must contain its head.
      if (local?.head != null && local.head !== continuation.newest && !backup.rows.some((row) => row.editionHash === local.head)) {
        refuse(pid, `"${title}" has issues here that the backup's log does not contain. Nothing was changed.`);
        continue;
      }
      write(pid, backup.state, backup.rows);
      unsignedMarks();
      continue;
    }
    // Unsigned input never replaces signed state (MP2-198).
    const unsigned = !proven && signedHead(held, chain) !== null;
    const skip = () => leaveOut(`"${title}" is not signed in this backup. It stays as it is here.`);

    const heldSet = new Set(heldSequences(held.held, held.continuation.head.size));
    const heldRows = rowsFor(archive?.logRows, pid).filter((r) => heldSet.has(r.sequence));
    const heldHash = await headHash(held.continuation.head);
    const relation = await relateStates(held, heldRows, continuation);
    const [a, b] = [held.continuation.head, continuation.head];
    switch (relation.relation) {
      case 'same': {
        // The same head: the file may bring its counting proof, or rows this browser lacks, which that head already binds.
        const signs = activeProof(held, chain) === null && proven;
        const joined = await joinHeld(held.continuation, [
          { held: held.held, rows: heldRows, shared: a.size },
          { held: backup.state.held, rows: backup.rows, shared: a.size },
        ]);
        const brings = joined.rows.length > heldRows.length;
        if (signs || brings) {
          write(pid, { ...held, continuation: signs ? continuation : held.continuation, proven: signs ? backup.state.proven : held.proven, held: brings ? joined.held : held.held }, brings ? joined.rows : []);
        } else plan.same.add(pid);
        break;
      }
      case 'extends': {
        if (unsigned) {
          skip();
          break;
        }
        // Keep what this browser holds of the editions the backup's head extends, and add the backup's.
        const joined = await joinHeld(continuation as PublicationLogState['continuation'], [
          { held: held.held, rows: heldRows, shared: a.size },
          { held: backup.state.held, rows: backup.rows, shared: b.size },
        ]);
        write(pid, { ...backup.state, held: joined.held, proven: proven ? backup.state.proven : held.proven }, joined.rows);
        break;
      }
      case 'older': {
        if (unsigned) {
          skip();
          break;
        }
        // A proven head that only an unproven head held here outranks is ordered against the proven head held (29.3 item 8), as in the merge.
        const later = proven && !signedHere(held, chain) && (await standingToProven(held, signedHead(held, chain), rowsFor(archive?.logRows, pid), continuation)) === 'later';
        if (later && a.size === b.size) {
          // The same tree: the file's proven head becomes the head and the proven head.
          const joined = await joinHeld(continuation as PublicationLogState['continuation'], [
            { held: held.held, rows: heldRows, shared: a.size },
            { held: backup.state.held, rows: backup.rows, shared: b.size },
          ]);
          write(pid, { ...backup.state, held: joined.held }, joined.rows);
        } else if (later) {
          // A shorter tree the held head extends: the head stays, and more of it is proven.
          write(pid, { ...held, proven: backup.state.proven }, []);
        } else refuse(pid, `"${title}": this browser already holds a newer version of this publication (revision ${a.revision}, ${a.size} issues); the backup has revision ${b.revision}. Nothing was changed.`);
        break;
      }
      case 'conflict':
        if (unsigned) skip();
        else refuse(pid, `"${title}": the backup and this browser hold different versions of this publication (head ${heldHash} here, head ${backup.headHash} in the backup, both after No. ${relation.forkPoint}). Nothing was changed.`);
        break;
      default:
        if (unsigned) skip();
        else refuse(pid, `"${title}": the backup's log cannot be shown to continue the version held here, because it does not carry the issues this browser holds. Nothing was changed.`);
    }
    unsignedMarks();
  }

  // A log held here whose publication the backup has only as version 1 history keeps its head.
  for (const publication of archive?.publications ?? []) if (localLogs.has(publication.publicationId)) plan.settled.add(publication.publicationId);
  return plan;
}

/** A version 1 backup publication whose local log decides its head: said, not blocked, when the backup holds editions the log does not. */
export function noteHeldLog(plan: LogPlan, archive: LoggedArchive, publication: LocalPublication) {
  const held = archive.logs?.find((state) => state.continuation.head.publicationId === publication.publicationId);
  if (!held || publication.head === null || publication.head === held.continuation.newest) return;
  if (rowsFor(archive.logRows, publication.publicationId).some((row) => row.editionHash === publication.head)) return;
  plan.notes.push({
    kind: 'history',
    localId: null,
    identity: publication.publicationId,
    message: `"${publication.title}" has other issues in this backup. It stays as it is here.`,
  });
}
