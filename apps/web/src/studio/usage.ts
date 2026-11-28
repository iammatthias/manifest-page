// Where Studio reports what its passkey signed (DESIGN 30.5): one report for each head, close or
// account deletion signed in this browser, sent after the commit and never awaited. A save and a
// passkey creation sign nothing and report nothing. Nothing here can fail what the person did, or hold
// it for more than READ_WAIT_MS: the read before a commit never rejects and is given up after that
// long, and the report runs after the commit has answered.
import type { LocalId, LogRow, StudioStore } from '@manifest/adapters-browser';
import type { Ceremony } from '@manifest/core';
import { epochZeroHash, headCommitment, type WebAuthnProof2 } from '@manifest/protocol/v2';
import { accountUsage, reportUsage, type Gone } from '../usage/report';
import type { Author } from './author';

/** What a commit replaces or removes, read before it. */
export type Before =
  /** The deleted entries the head before this one names; null when this browser does not know them. */
  | { kind: 'head'; deleted: readonly string[] | null }
  /** The entries the publication still has, as the last signed head counts them. */
  | { kind: 'close'; gone: Gone[] };

const logOf = (store: StudioStore, author: Author) => store.project(author.projectId as LocalId);

async function rowsOf(store: StudioStore, author: Author, publicationId: string, size: number): Promise<LogRow[]> {
  const rows = await logOf(store, author).readRows(publicationId, 1, size);
  return rows.kind === 'ok' ? rows.value : [];
}

const expiryOf = (row: LogRow): Gone => ({ expiresAt: row.expiresAt ?? null });

/**
 * The entries of one publication the held head does not name as deleted: what a close or an account
 * deletion ends. One this browser dropped after it expired is among them, and so is a deletion signed
 * here that a head taken since left out (DESIGN 29.6, MP2-216); both keep their signed expiry on the row.
 */
async function entriesOf(store: StudioStore, author: Author, publicationId: string): Promise<Gone[]> {
  const log = await logOf(store, author).loadLog(publicationId);
  if (log.kind !== 'ok' || !log.value) return [];
  const { head, deleted } = log.value.continuation;
  const signed = new Set(deleted ?? []);
  return (await rowsOf(store, author, publicationId, head.size)).filter((row) => !signed.has(row.editionHash)).map(expiryOf);
}

/** How long a commit may wait for the read of what it replaces. The read starts when the prompt opens, so it is done long before a person answers. */
export const READ_WAIT_MS = 1_000;

/**
 * Read when the prompt opens, for the ceremony it answers. It never rejects and always settles
 * within `waitMs`, so the commit that awaits it is never failed or held by it: null when there is
 * nothing to read, the read failed, or it took longer. A null costs the report its deletion lines.
 */
export function usageBefore(author: Author, store: StudioStore, ceremony: Ceremony, waitMs = READ_WAIT_MS): Promise<Before | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), waitMs)));
  return Promise.race([readBefore(author, store, ceremony), late]).finally(() => clearTimeout(timer));
}

async function readBefore(author: Author, store: StudioStore, ceremony: Ceremony): Promise<Before | null> {
  try {
    if (ceremony.kind === 'save') return null;
    if (ceremony.kind === 'close') return { kind: 'close', gone: await entriesOf(store, author, ceremony.publicationId) };
    const log = await logOf(store, author).loadLog(ceremony.publicationId);
    const continuation = log.kind === 'ok' ? log.value?.continuation : undefined;
    if (!continuation || continuation.head.deleted === undefined) return { kind: 'head', deleted: [] };
    return { kind: 'head', deleted: continuation.deleted ?? null };
  } catch {
    return null;
  }
}

/** The entries of every publication still open here, for the account deletion's report. It never rejects. */
export async function openEntries(author: Author, store: StudioStore): Promise<Gone[]> {
  try {
    const logs = await logOf(store, author).listLogs();
    if (logs.kind !== 'ok') return [];
    return (await Promise.all(logs.value.map((log) => entriesOf(store, author, log.continuation.head.publicationId)))).flat();
  } catch {
    return [];
  }
}

const chainOf = async (author: Author) => (await author.call('publisher.read', { projectId: author.projectId })).selectedAuthorityChain;

async function report(author: Author, store: StudioStore, ceremony: Ceremony, proof: WebAuthnProof2, before: Before | null): Promise<void> {
  if (ceremony.kind === 'save') return;
  const chain = await chainOf(author);
  // Queued in the account's own queue, with its commit (DESIGN 33.7, L3).
  const queue = accountUsage(author.projectId);
  if (ceremony.kind === 'close') return reportUsage({ kind: 'close', publicationId: ceremony.publicationId, proof, chain, gone: before?.kind === 'close' ? before.gone : [] }, queue);
  const log = await logOf(store, author).loadLog(ceremony.publicationId);
  if (log.kind !== 'ok' || !log.value) return;
  const { head, deleted = [] } = log.value.continuation;
  // The stored head is the one this proof signed, or nothing is sent.
  if ((await headCommitment(await epochZeroHash(chain), head)) !== proof.commitmentHash) return;
  const rows = new Map((await rowsOf(store, author, ceremony.publicationId, head.size)).map((row) => [row.editionHash, row] as const));
  const known = before?.kind === 'head' ? before.deleted : null;
  // A newly signed deletion whose row is not here gets no line: the endpoint counts it under `unknown`.
  const gone = known === null ? [] : deleted.filter((hash) => !known.includes(hash)).flatMap((hash) => (rows.has(hash) ? [expiryOf(rows.get(hash)!)] : []));
  const newest = ceremony.kind === 'publish' ? [...rows.values()].find((row) => row.sequence === head.size) : undefined;
  return reportUsage({ kind: 'head', head, proof, chain, deleted, expiresAt: newest?.expiresAt ?? null, gone }, queue);
}

/** Reports what a committed ceremony signed. Call it once the commit has answered. It returns at once and never throws. */
export function reportSigned(author: Author, store: StudioStore, ceremony: Ceremony, proof: WebAuthnProof2 | null, before: Before | null): void {
  if (proof === null || ceremony.kind === 'save') return;
  void report(author, store, ceremony, proof, before).catch(() => {});
}

/**
 * Runs `commit` with what the prompt gave, then reports what it signed. The read of what the commit
 * replaces starts with this call, which follows the prompt's own call in the click handler, and is
 * done or given up (usageBefore) before the commit runs.
 */
export async function counted<Signed extends { proof: WebAuthnProof2 | null }, Done>(author: Author, store: StudioStore, ceremony: Ceremony, signed: Promise<Signed>, commit: (signed: Signed) => Promise<Done>, waitMs?: number): Promise<Done> {
  const reading = usageBefore(author, store, ceremony, waitMs);
  const answer = await signed;
  const before = await reading;
  const done = await commit(answer);
  reportSigned(author, store, ceremony, answer.proof, before);
  return done;
}
