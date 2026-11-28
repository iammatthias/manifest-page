/** Result data shapes from spec/schemas/api.schema.json for the operations in scope. */
import type { Draft, HashedRecord, LocalPublication, LocalPublisher, ProtocolSnapshot } from './ports/store';
import type { AuthorityCertificate, Digest } from '@manifest/protocol';

export type OutputFormat = 'url' | 'file';

export type Diagnostic = { code: string; message: string; fieldPath: string | null; severity: 'info' | 'warning' | 'error' };

export type CurrentLocalPublication = LocalPublication & { rssEnabled: boolean };

export type PublisherReadData = { publisher: LocalPublisher | null; selectedAuthorityChain: AuthorityCertificate[]; projectRevision: number };
export type PublicationData = { publication: CurrentLocalPublication; projectRevision: number };
export type PublicationListData = { items: LocalPublication[]; projectRevision: number; nextCursor: string | null };

export type DraftResult = { draft: Draft; projectRevision: number; diagnostics: Diagnostic[] };
export type DraftSummary = { id: string; publicationId: Digest | null; title: string; revision: number; updatedAt: string };
export type DraftListData = { items: DraftSummary[]; projectRevision: number; nextCursor: string | null };

export type FrozenPreview = {
  verification: 'unsigned-preparation';
  snapshot: ProtocolSnapshot;
  records: HashedRecord[];
  selectedEditionId: Digest | null;
};

export type PreparationResult = {
  preparationId: Digest;
  snapshotHash: Digest;
  editionId: Digest | null;
  manifestHash: Digest;
  outputFormat: OutputFormat;
  estimatedUrlCharacters: number;
  estimatedCompressedBytes: number;
  canonicalBundleBytes: number;
  requiresInteraction: true;
  state: 'ready' | 'stale' | 'committed';
  preview: FrozenPreview;
  diagnostics: Diagnostic[];
};

/**
 * A draft that cannot be frozen because it does not compile. PreparationResult needs a snapshot,
 * so the schema has no shape for this; nothing is stored and nothing can be published.
 */
export type BlockedPreparation = { state: 'blocked'; preparationId: null; diagnostics: Diagnostic[] };

export type PrepareData = PreparationResult | BlockedPreparation;

export type PublishResult = {
  preparationId: Digest;
  snapshotHash: Digest;
  editionId: Digest | null;
  manifestHash: Digest;
  outputFormat: OutputFormat;
  url: string | null;
  bundleBytes: string;
  compressedByteLength: number;
  urlCharacters: number | null;
  projectRevision: number;
  receiptId: string;
};

export type DiscardData = { discarded: boolean };

export type BundleExportData = { snapshotHash: Digest; url: string | null; bytes: string; digest: Digest; byteLength: number };

export type StageResult = 'passed' | 'failed' | 'not_run';

export type InspectionResult = {
  valid: boolean;
  sessionId: string | null;
  snapshotHash: Digest | null;
  publisherId: Digest | null;
  manifestHash: Digest | null;
  stages: {
    structure: StageResult;
    cryptography: StageResult;
    authority: StageResult;
    contentPolicy: StageResult;
    continuity: 'verified' | 'unverified' | 'conflict' | 'not_run';
  };
  availability: { editionId: Digest; state: 'included' | 'local' | 'missing'; missingHashes: Digest[] }[];
  diagnostics: Diagnostic[];
};
