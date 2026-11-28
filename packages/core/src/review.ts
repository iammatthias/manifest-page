/**
 * The review screen's content (MP-CNT-008, MP-API-010), derived from a PreparationResult alone
 * so it reads the same after preparation.read. Every identity is the full value.
 */
import { LIMITS, type ContentRecord, type Digest } from '@manifest/protocol';
import { parseStoredRecord } from './records';
import type { Diagnostic, OutputFormat, PreparationResult } from './wire';

export type ReviewEdition = { editionHash: Digest; title: string; sequence: number; isNew: boolean; included: boolean };

export type ReviewSummary = {
  publisherFingerprint: Digest;
  publication: { publicationId: Digest; title: string };
  editionTitle: string;
  sourceIncluded: boolean;
  outputFormat: OutputFormat;
  catalog: { publicationId: Digest; title: string; editions: ReviewEdition[] }[];
  sizes: {
    canonicalBytes: number;
    compressedBytes: number;
    urlCharacters: number;
    warningCharacters: number;
    limitCharacters: number;
    overWarning: boolean;
    overLimit: boolean;
  };
  blockers: Diagnostic[];
  warnings: Diagnostic[];
};

export function reviewOf(result: PreparationResult): ReviewSummary {
  const records = new Map<Digest, ContentRecord>(result.preview.records.map(({ hash, record }) => [hash, parseStoredRecord(record)]));
  const get = <K extends ContentRecord['kind']>(hash: Digest | null, kind: K) => {
    const record = hash === null ? undefined : records.get(hash);
    return record?.kind === kind ? (record as Extract<ContentRecord, { kind: K }>) : null;
  };
  const manifest = get(result.manifestHash, 'manifest')!;
  const edition = get(result.editionId, 'edition')!;
  const publication = get(edition.publicationHash, 'publication')!;
  return {
    publisherFingerprint: manifest.publisherId,
    publication: { publicationId: publication.publicationId, title: publication.title },
    editionTitle: edition.title,
    sourceIncluded: edition.sourceHash !== null,
    outputFormat: result.outputFormat,
    catalog: manifest.publications.map((listing) => ({
      publicationId: listing.publicationId,
      title: get(listing.publicationHash, 'publication')?.title ?? '',
      editions: listing.editions.map((e) => ({
        editionHash: e.editionHash,
        title: e.title,
        sequence: e.sequence,
        isNew: e.editionHash === result.editionId,
        included: records.has(e.editionHash),
      })),
    })),
    sizes: {
      canonicalBytes: result.canonicalBundleBytes,
      compressedBytes: result.estimatedCompressedBytes,
      urlCharacters: result.estimatedUrlCharacters,
      warningCharacters: LIMITS.shareUrlWarningCharacters,
      limitCharacters: LIMITS.shareUrlCharacters,
      overWarning: result.estimatedUrlCharacters > LIMITS.shareUrlWarningCharacters,
      overLimit: result.estimatedUrlCharacters > LIMITS.shareUrlCharacters,
    },
    blockers: result.diagnostics.filter((d) => d.severity === 'error'),
    warnings: result.diagnostics.filter((d) => d.severity === 'warning'),
  };
}
