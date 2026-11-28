/**
 * link.export and link.inspect on link format 4 (MP2-040, MP2-045, MP2-070, MP2-190). An export
 * rebuilds the link of any held edition under the current head an identity key signed, with the
 * whole key history this browser holds (27.11), its inclusion path derived from the rows, pieces and
 * right edge this browser holds, so an edition published here stays shareable after this browser
 * takes another browser's newer head; an inspection runs the reader's verifier over a
 * URL or file. Version 1 `#p=` links are refused as UNSUPPORTED_VERSION with the protocol's
 * OLDER_FORMAT_MESSAGE, which the codec already does.
 */
import { decodeBase64Url, encodeBase64Url, sha256, type ProtocolError } from '@manifest/protocol';
import { headHash, inspectLink, type LinkTransport } from '@manifest/protocol/v2';
import { loadRecord, projectOf, requireRecord } from '../author-state';
import { activeProof, provenHead, publisherOf } from './identity';
import { unwrap } from '../boundary';
import type { Host } from '../deps';
import type { ProjectLogPort } from '../ports/log';
import { ApiFailure, fail } from '../envelope';
import { sizeFailure } from '../publish';
import type { Diagnostic, OutputFormat } from '../wire';
import { isDeleted, isPruned } from './expiry';
import { clockOf, editionLink, fileBytes, inertLinkPolicy, measureLink, selfInspect } from './link';
import { heldSequences, heldSubtrees, loadLog, prefixSubtrees, loadRecord2, logOf, requirePublication2 } from './state';

export type ShareInput = { kind: 'url'; url: string } | { kind: 'file'; bytes: string };

export function transportOf(input: ShareInput): LinkTransport {
  if (input.kind === 'url') return { form: 'url', url: input.url };
  try {
    return { form: 'file', bytes: decodeBase64Url(input.bytes) };
  } catch {
    return fail('INVALID_ENCODING', 'bytes is not canonical Base64url', { fieldPath: '/params/input/bytes' });
  }
}

/**
 * The refusal for an edition whose record is not stored: an entry this browser dropped after it
 * expired (MP2-156) says so; anything else is the missing record it always was.
 */
async function absentEdition(log: ProjectLogPort, publicationId: string, size: number, editionId: string): Promise<never> {
  const row = unwrap(await log.readRows(publicationId, 1, size)).find((r) => r.editionHash === editionId);
  if (row && isDeleted(row)) {
    return fail('INVALID_ARGUMENT', 'This issue was deleted.', { fieldPath: '/params/editionId', diagnosticCode: 'edition-deleted' });
  }
  if (row && isPruned(row)) {
    return fail('INVALID_ARGUMENT', 'This issue expired, and this browser no longer holds it.', { fieldPath: '/params/editionId', diagnosticCode: 'edition-expired' });
  }
  return fail('MISSING_CONTENT', 'an edition record is not stored locally', { diagnosticCode: 'record-missing' });
}

export type LinkExportParams = { projectId: string; publicationId: string; editionId: string; outputFormat: OutputFormat };

export type LinkExportData = {
  headHash: string;
  publicationId: string;
  editionId: string;
  sequence: number;
  size: number;
  outputFormat: OutputFormat;
  url: string | null;
  /** Base64url of the `.manifest` file bytes. */
  bytes: string;
  digest: string;
  byteLength: number;
  urlCharacters: number | null;
};

export async function exportLink(deps: Pick<Host, 'store' | 'profile' | 'readerOrigin' | 'now'>, params: LinkExportParams): Promise<LinkExportData> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  const state =
    (await loadLog(log, params.publicationId)) ??
    fail('INVALID_ARGUMENT', 'this publication has no signed history yet', { fieldPath: '/params/publicationId', diagnosticCode: 'nothing-published' });
  const { continuation, held } = state;
  const context = await publisherOf(deps, project);
  const unsigned = () =>
    fail('INVALID_ARGUMENT', 'this publication waits for its next signature before its links can be shared (publication.prepareSign or the next publish)', {
      fieldPath: '/params/publicationId',
      diagnosticCode: 'head-unsigned',
    });
  const proof = activeProof(state, context.chain);
  const proven = provenHead(state, context.chain);
  const head = continuation.head;
  if (proof === null && proven === null) unsigned();
  const edition =
    (await loadRecord(deps.store, params.editionId, 'edition')) ??
    (await absentEdition(log, params.publicationId, head.size, params.editionId));
  const outside = () => fail('INVALID_ARGUMENT', 'this browser does not hold that edition of this publication', { fieldPath: '/params/editionId', diagnosticCode: 'edition-not-held' });
  const sequences = new Set(heldSequences(held, head.size));
  if (edition.publicationId !== params.publicationId || !sequences.has(edition.sequence)) outside();
  const rows = unwrap(await log.readRows(params.publicationId, held.from + 1, head.size)).filter((row) => sequences.has(row.sequence));
  if (rows.find((row) => row.sequence === edition.sequence)?.editionHash !== params.editionId) outside();

  // The head itself when its proof counts. Else an entry inside the proven head is shared under it (29.3 item 5), when this
  // browser's subtrees give its path in that smaller tree; an entry after it waits for the next signature.
  const signer =
    proof !== null
      ? { authorization: proof, head, publication: continuation.publication, subtrees: await heldSubtrees(continuation, held.pieces, rows) }
      : proven !== null && edition.sequence <= proven.head.size
        ? { authorization: proven.proof, head: proven.head, publication: proven.publication, subtrees: await prefixSubtrees(continuation, held.pieces, rows, proven.head) }
        : unsigned();
  // A path the proven tree's subtrees here cannot give is the same as no signature for this entry.
  const link = await editionLink(
    {
      authorization: signer.authorization,
      head: signer.head,
      authorityChain: context.chain,
      publisher: context.record,
      publication: signer.publication,
    },
    signer.subtrees,
    {
      edition,
      document: await requireRecord(deps.store, edition.documentHash, 'document'),
      assets: await Promise.all(edition.assetHashes.map((hash) => requireRecord(deps.store, hash, 'asset'))),
      publication: await requirePublication2(deps.store, edition.publicationHash),
      source: edition.sourceHash === null ? null : await loadRecord2(deps.store, edition.sourceHash, 'source'),
    },
  ).catch((error: unknown) => (proof === null ? unsigned() : Promise.reject(error)));
  const measured = await measureLink(link, deps.readerOrigin);
  const tooLarge = sizeFailure(measured, params.outputFormat, 'final');
  if (tooLarge) throw new ApiFailure(tooLarge);
  const bytes = await fileBytes(link);
  await selfInspect(deps, bytes, clockOf(deps));
  const url = params.outputFormat === 'url' ? measured.url : null;
  return {
    headHash: await headHash(head),
    publicationId: params.publicationId,
    editionId: params.editionId,
    sequence: edition.sequence,
    size: head.size,
    outputFormat: params.outputFormat,
    url,
    bytes: encodeBase64Url(bytes),
    digest: encodeBase64Url(await sha256(bytes)),
    byteLength: bytes.length,
    urlCharacters: url?.length ?? null,
  };
}

export type LinkInspectData = {
  valid: boolean;
  publisherId: string | null;
  publicationId: string | null;
  headHash: string | null;
  /** The signed size: "Edition i of n". */
  size: number | null;
  sequence: number | null;
  editionId: string | null;
  publicationTitle: string | null;
  editionTitle: string | null;
  /** The entry's signed expiry (MP2-153), null when it has none. Also set when the entry has expired, whose diagnostic is EXPIRED. */
  expiresAt: string | null;
  stages: { structure: 'passed' | 'failed'; contentPolicy: 'passed' | 'failed' | 'not_run' };
  diagnostics: Diagnostic[];
};

const diagnostic = (error: ProtocolError): Diagnostic => ({ code: error.code, message: error.message, fieldPath: error.fieldPath, severity: 'error' });

export async function inspectShare2(deps: Pick<Host, 'profile' | 'readerOrigin' | 'now'>, params: { input: ShareInput }): Promise<LinkInspectData> {
  const inspection = await inspectLink(transportOf(params.input), { profile: deps.profile, contentPolicy: inertLinkPolicy, readerOrigin: deps.readerOrigin, now: clockOf(deps) });
  if (inspection.status === 'expired') {
    // MP2-156: valid, but past its time. Nothing of the entry is reported: not its title, its size or its publisher.
    return {
      valid: false,
      publisherId: null,
      publicationId: null,
      headHash: null,
      size: null,
      sequence: null,
      editionId: null,
      publicationTitle: null,
      editionTitle: null,
      expiresAt: inspection.expiresAt,
      stages: { structure: 'passed', contentPolicy: 'passed' },
      diagnostics: [{ code: 'EXPIRED', message: `This issue expired on ${inspection.expiresAt}.`, fieldPath: null, severity: 'error' }],
    };
  }
  if (inspection.status === 'rejected') {
    return {
      valid: false,
      publisherId: null,
      publicationId: null,
      headHash: null,
      size: null,
      sequence: null,
      editionId: null,
      publicationTitle: null,
      editionTitle: null,
      expiresAt: null,
      stages: { structure: 'failed', contentPolicy: 'not_run' },
      diagnostics: [diagnostic(inspection.error)],
    };
  }
  const { verified } = inspection;
  const valid = inspection.status === 'verified';
  return {
    valid,
    publisherId: verified.head.publisherId,
    publicationId: verified.head.publicationId,
    headHash: verified.headHash,
    size: verified.size,
    sequence: verified.entry.sequence,
    editionId: verified.entry.hash,
    publicationTitle: verified.publication.title,
    editionTitle: verified.entry.edition.title,
    expiresAt: verified.entry.edition.expiresAt ?? null,
    stages: { structure: 'passed', contentPolicy: valid ? 'passed' : 'failed' },
    diagnostics: inspection.status === 'content-rejected' ? [diagnostic(inspection.error)] : [],
  };
}

