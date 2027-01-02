/**
 * What the approval-required policy shows before a key signs (HUMAN-AGENTS.md MP-ACT-004): the
 * operation, the full publisher fingerprint, the publication, the key, and for a head the edition,
 * its frozen content, the size, the origin the proof names, and the full preparation and
 * commitment. A head's review is built from the stored preparation the ceremony publishes, and
 * declines when they differ, so what is shown is what is signed.
 *
 * Author text is untrusted (MP-ACT-009): every value is stripped of control, escape and
 * direction characters before it reaches the terminal, so content cannot redraw the prompt.
 */
import { coverLines, expiryLabel, type AuthorService, type CoverSurface, type DataOf2, type HeadCeremony } from '@manifest/core';
import type { ApprovalSubject, CeremonyRequest } from '@manifest/core/signer';
import { decodeBase64Url, encodeBase64Url, sha256, type ContentRecord } from '@manifest/protocol';
import { parseStoredRecord } from '@manifest/core/records';
import { challengeJson, type Op } from '@manifest/short/shape';
import { closeCommitment, epochZeroHash, headCommitment, headHash } from '@manifest/protocol/v2';

/** What a prompt asks to sign. Every head is signed by the identity key. */
export type ApprovalOperation = 'publisher.create' | 'edition.publish' | 'publication.sign' | 'edition.delete' | 'publication.delete' | 'short.write';

export type ApprovalRequest = {
  operation: ApprovalOperation;
  publisherFingerprint: string | null;
  lines: readonly [string, string][];
  /** The frozen edition text, already made safe for a terminal. Empty when no edition is signed. */
  content: readonly string[];
  /** The full head commitment, or null when nothing exists yet to commit to. */
  commitment: string | null;
};
export type ApprovalAnswer = 'approved' | 'denied' | 'no-terminal';

/** Characters shown of the frozen text before the rest is counted instead. */
const CONTENT_SHOWN = 4_000;

/** A short fingerprint: the first six bytes of the publisher id in hex, grouped by four. */
export const fingerprint = (publisherId: string) =>
  ([...decodeBase64Url(publisherId).subarray(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('').match(/.{4}/g) ?? []).join(' ');

/** Text safe to print on one line: no C0 or C1 controls (line breaks included), escapes, line or paragraph separators, or direction marks. */
const UNSAFE = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u061c\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2069\\ufeff]', 'g');
export const terminalSafe = (text: string) => text.replace(UNSAFE, '?');

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };

/** The frozen words of the edition: its Markdown source when it carries one, else its document's text. */
function frozenText(records: Map<string, ContentRecord>, edition: Extract<ContentRecord, { kind: 'edition' }>): string {
  const source = edition.sourceHash ? records.get(edition.sourceHash) : undefined;
  if (source?.kind === 'source') return source.text;
  const document = records.get(edition.documentHash);
  if (document?.kind !== 'document') return '';
  return document.html
    .replace(/<\/(p|h[1-6]|li|blockquote|pre|figure|figcaption|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#39|[a-z]+);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function contentLines(text: string): string[] {
  const shown = [...text].slice(0, CONTENT_SHOWN).join('');
  const rest = [...text].length - [...shown].length;
  const lines = shown.replace(/\r\n?/g, '\n').split('\n').map(terminalSafe);
  return rest > 0 ? [...lines, `(${rest} more characters not shown. The whole preparation: manifest call preparation.read.)`] : lines;
}

const hashed = (records: readonly { hash: string; record: unknown }[]) =>
  new Map(records.filter(({ record }) => (record as { v?: unknown }).v === 1).map(({ hash, record }) => [hash, parseStoredRecord(record)]));

const call = async <Op extends 'preparation.read' | 'publication.list' | 'publisher.read'>(service: AuthorService, operation: Op, params: unknown): Promise<DataOf2[Op] | null> => {
  const response = await service.call2({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params } as never);
  return response.ok ? (response.data as DataOf2[Op]) : null;
};

/** The terminal names no publication and marks no entry; a changed expiry is named in the words Studio uses (DESIGN 29.3 item 9). */
const SURFACE: CoverSurface = { named: null, marked: null, expiryLabel };

/**
 * What a head ceremony covers besides its own act, from the ceremony core built (DESIGN 29.3 item 9;
 * fix review 3, R3-7): what no signature in this project covers, and for a publish or a delete the
 * settings changed here that the same head signs. The words are `coverLines`', as on Studio's screens.
 */
function alsoSigns(ceremony: HeadCeremony): [string, string][] {
  const { also } = coverLines(ceremony, SURFACE);
  return also === null ? [] : [['Also signs', terminalSafe(also.replace(/^Also signs: /, ''))]];
}

/** The lines every ceremony's review starts with: the operation, the publisher and the publication. */
async function heading(service: AuthorService, request: CeremonyRequest, operation: ApprovalOperation) {
  const [publisher, listed] = [await call(service, 'publisher.read', { projectId: request.projectId }), await call(service, 'publication.list', { projectId: request.projectId, cursor: null, limit: 50 })];
  const publisherId = publisher?.publisher?.publisherId;
  const item = listed?.items.find((i) => i.publicationId === request.ceremony.publicationId);
  if (!publisherId || !item) return null;
  // The publication is shown by the name this project holds for it; a head ceremony signs the name its covers carry, so they must agree.
  const { ceremony } = request;
  if (ceremony.kind !== 'close' && ceremony.covers.title !== item.title) return null;
  return {
    publisherId,
    item,
    lines: [
      ['Operation', operation],
      ['Publisher', `${fingerprint(publisherId)} (${publisherId})`],
      ['Publication', `${terminalSafe(item.title)} (${item.publicationId})`],
    ] as [string, string][],
  };
}

/** A publish: the frozen edition, what the link carries, and the head it commits to. */
async function publishView(service: AuthorService, request: CeremonyRequest, origin: string): Promise<ApprovalRequest | null> {
  const { ceremony } = request;
  if (ceremony.kind === 'close') return null;
  const result = await call(service, 'preparation.read', { projectId: request.projectId, preparationId: request.preparationId });
  const chain = (await call(service, 'publisher.read', { projectId: request.projectId }))?.selectedAuthorityChain;
  if (!result || !chain || chain.length === 0 || result.publicationId !== ceremony.publicationId) return null;
  // DESIGN 31: the head proof commits to the head under epoch 0 of the key history. The head reviewed is the preparation's own.
  const signed = result.preview.head;
  if ((await headHash(signed)) !== result.headHash || (await headCommitment(await epochZeroHash(chain as never), signed)) !== ceremony.input.commitmentHash) return null;
  const records = hashed(result.preview.records);
  const edition = records.get(result.editionId);
  if (edition?.kind !== 'edition') return null;
  const head = await heading(service, request, 'edition.publish');
  if (!head) return null;
  return {
    operation: 'edition.publish',
    publisherFingerprint: head.publisherId,
    lines: [
      ...head.lines,
      ['Issue', `${terminalSafe(edition.title)} (${result.editionId})`],
      ['Position', `No. ${result.sequence}`],
      ['Expires', edition.expiresAt ?? 'never'],
      ['Source', edition.sourceHash ? 'included' : 'not included'],
      ['Output', result.outputFormat === 'url' ? `link, about ${result.estimatedUrlCharacters} characters` : `file, about ${result.estimatedCompressedBytes} bytes`],
      ['Signed by', 'the signing key'],
      ...alsoSigns(ceremony),
      ['Signs for', origin],
      ['Preparation', result.preparationId],
    ],
    content: contentLines(frozenText(records, edition)),
    commitment: ceremony.input.commitmentHash,
  };
}

/** A head over changed settings: no frozen edition, so the review names the publication, its key and what the signature does. */
async function signView(service: AuthorService, request: CeremonyRequest, origin: string): Promise<ApprovalRequest | null> {
  const { ceremony } = request;
  if (ceremony.kind === 'close') return null;
  const head = await heading(service, request, 'publication.sign');
  if (!head) return null;
  const { item } = head;
  return {
    operation: 'publication.sign',
    publisherFingerprint: head.publisherId,
    lines: [
      ...head.lines,
      ['Description', terminalSafe(item.publication?.description ?? '') || '(none)'],
      ['Issues', item.log ? `${item.log.size}` : '0'],
      ['Signs', terminalSafe(coverLines(ceremony, SURFACE).changed ?? 'this publication as it stands, with no setting changed here')],
      ...alsoSigns(ceremony),
      ['Signed by', 'the signing key'],
      ['Signs for', origin],
    ],
    content: [],
    commitment: ceremony.input.commitmentHash,
  };
}

/** A delete (MP2-216): the entry the signed head names as deleted. The ceremony names it; core made both. */
async function deleteView(service: AuthorService, request: CeremonyRequest, origin: string, editionId: string): Promise<ApprovalRequest | null> {
  const { ceremony } = request;
  if (ceremony.kind === 'close') return null;
  const head = await heading(service, request, 'edition.delete');
  if (!head) return null;
  return {
    operation: 'edition.delete',
    publisherFingerprint: head.publisherId,
    lines: [
      ...head.lines,
      ['Issue', editionId],
      ['Signs', 'the deletion of this issue, here and wherever this signature is read'],
      ...alsoSigns(ceremony),
      ['Signed by', 'the signing key'],
      ['Signs for', origin],
    ],
    content: [],
    commitment: ceremony.input.commitmentHash,
  };
}

/** A close: the publication that leaves this project, and the identity the signature commits to. */
async function closeView(service: AuthorService, request: CeremonyRequest, origin: string): Promise<ApprovalRequest | null> {
  const { ceremony } = request;
  const head = await heading(service, request, 'publication.delete');
  const chain = (await call(service, 'publisher.read', { projectId: request.projectId }))?.selectedAuthorityChain;
  // MP2-212: a close commits to the publication's identity under the publisher's key history, not to its bare id.
  if (!head || !chain || chain.length === 0 || ceremony.input.commitmentHash !== (await closeCommitment(chain as never, ceremony.publicationId))) return null;
  const { item } = head;
  return {
    operation: 'publication.delete',
    publisherFingerprint: head.publisherId,
    lines: [
      ...head.lines,
      ['Issues', item.log ? `${item.log.size}` : '0'],
      ['Signs', 'the deletion of this publication, here and wherever this signature is read'],
      ['Signed by', 'the signing key'],
      ['Signs for', origin],
    ],
    content: [],
    commitment: ceremony.input.commitmentHash,
  };
}

const SHORT_OPS: Partial<Record<Op['kind'], string>> = {
  'put-issue': 'make a short link for one issue',
  'list-on': 'turn on a public page for one publication',
  'list-off': 'turn off the public page of one publication',
  delete: 'remove one short link',
};

/** One short-link op: what it does and the words of its link. Ops this command never makes are declined. */
async function shortView({ challenge, origin, about }: Extract<ApprovalSubject, { operation: 'short.write' }>): Promise<ApprovalRequest | null> {
  const { op, publisher, keyId } = challenge;
  const does = SHORT_OPS[op.kind];
  if (!does) return null;
  return {
    operation: 'short.write',
    publisherFingerprint: publisher,
    lines: [
      ['Operation', does + (op.kind === 'put-issue' && op.locator !== null ? ', and list it on the publication’s public page' : '')],
      ['Publisher', `${fingerprint(publisher)} (${publisher})`],
      ['Publication', about.title === null ? about.publicationId : `${terminalSafe(about.title)} (${about.publicationId})`],
      ...(about.editionId ? ([['Issue', about.editionId]] as [string, string][]) : []),
      ...('slug' in op ? ([['Short link', op.slug]] as [string, string][]) : []),
      ...(op.kind === 'put-issue' ? ([['Expires', op.expiresAt ?? 'never']] as [string, string][]) : []),
      ['Signed by', `the signing key (${keyId})`],
      ['Signs for', origin],
    ],
    content: [],
    commitment: encodeBase64Url(await sha256(new TextEncoder().encode(challengeJson(challenge)))),
  };
}

/**
 * The review for one approval subject, or null when what it would show no longer matches the
 * request (the approver then declines).
 */
export async function approvalView(service: AuthorService, subject: ApprovalSubject): Promise<ApprovalRequest | null> {
  if (subject.operation === 'publisher.create') {
    return {
      operation: 'publisher.create',
      publisherFingerprint: null,
      lines: [
        ['Operation', 'publisher.create'],
        ['Signs for', subject.origin],
        ['Policy', subject.policy],
        ['Owner', subject.owner],
      ],
      content: [],
      commitment: null,
    };
  }
  if (subject.operation === 'short.write') return shortView(subject);
  // Version 1 snapshots are never signed here.
  if (subject.operation !== 'ceremony.sign') return null;
  const { request, origin } = subject;
  switch (request.ceremony.kind) {
    case 'publish':
      return publishView(service, request, origin);
    case 'sign':
      return request.ceremony.deletes ? deleteView(service, request, origin, request.ceremony.deletes) : signView(service, request, origin);
    case 'close':
      return closeView(service, request, origin);
  }
}
