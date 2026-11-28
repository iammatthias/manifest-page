/**
 * bundle.inspect and bundle.export (MP-API-014, MP-API-031). Inspection is pure. Export
 * re-emits an already committed snapshot with its original signed manifest and proofs.
 */
import type { HashedSnapshot, StudioStorePort } from './ports/store';
import {
  decodeBase64Url,
  encodeBase64Url,
  inspectBundle,
  parseContentRecord,
  parseSnapshot,
  sha256,
  type Bundle,
  type ContentRecord,
  type Digest,
  type ErrorCode,
  type Inspection,
  type ProtocolError,
  type RecordEntry,
  type Transport,
} from '@manifest/protocol';
import { fromProtocol, unwrap } from './boundary';
import { inertContentPolicy } from './content-policy';
import type { Host } from './deps';
import { ApiFailure, fail } from './envelope';
import { encode, exceeded, fitsFile } from './measure';
import type { BundleExportParams, BundleInspectParams } from './ops/bundle';
import type { BundleExportData, InspectionResult, StageResult } from './wire';

type Stage = 'structure' | 'authority' | 'cryptography' | 'contentPolicy';
const ORDER: readonly Stage[] = ['structure', 'authority', 'cryptography', 'contentPolicy'];

/** The inspection stage each protocol failure belongs to. */
const STAGE: Readonly<Record<ErrorCode, Stage>> = {
  INVALID_TRANSPORT: 'structure',
  SIZE_LIMIT: 'structure',
  INVALID_GZIP: 'structure',
  INVALID_UTF8: 'structure',
  INVALID_JSON: 'structure',
  UNSUPPORTED_VERSION: 'structure',
  SCHEMA_INVALID: 'structure',
  MISSING_CONTENT: 'structure',
  PROCESSING_LIMIT: 'structure',
  INVALID_AUTHORITY: 'authority',
  INVALID_HASH: 'cryptography',
  INVALID_PROOF: 'cryptography',
  INVALID_SIGNATURE: 'cryptography',
  WRONG_ORIGIN: 'cryptography',
  CONTENT_POLICY_VIOLATION: 'contentPolicy',
  INVALID_ASSET: 'contentPolicy',
  CONTINUITY_UNVERIFIED: 'structure',
  BRANCH_CONFLICT: 'structure',
  STALE_PREPARATION: 'structure',
  INTERACTION_REQUIRED: 'structure',
  PASSKEY_CANCELLED: 'structure',
  CREDENTIAL_UNAVAILABLE: 'structure',
  STORAGE_QUOTA: 'structure',
};

function stagesFailedAt(failed: Stage): Pick<InspectionResult['stages'], Stage> {
  const at = ORDER.indexOf(failed);
  const result = (i: number): StageResult => (i < at ? 'passed' : i === at ? 'failed' : 'not_run');
  return { structure: result(0), authority: result(1), cryptography: result(2), contentPolicy: result(3) };
}

const errorDiagnostic = (error: ProtocolError) => ({
  code: error.code,
  message: error.message,
  fieldPath: error.fieldPath,
  severity: 'error' as const,
});

/** Record hashes an edition needs that this inspection lacks. */
function missingFor(editionHash: Digest, records: ReadonlyMap<Digest, ContentRecord>): Digest[] {
  const edition = records.get(editionHash);
  if (edition?.kind !== 'edition') return [editionHash];
  return [edition.documentHash, edition.publicationHash, ...edition.assetHashes].filter((hash) => !records.has(hash));
}

export function inspectionResult(inspection: Inspection): InspectionResult {
  if (inspection.status === 'rejected') {
    return {
      valid: false,
      sessionId: null,
      snapshotHash: null,
      publisherId: null,
      manifestHash: null,
      stages: { ...stagesFailedAt(STAGE[inspection.error.code]), continuity: 'not_run' },
      availability: [],
      diagnostics: [errorDiagnostic(inspection.error)],
    };
  }
  const { verified } = inspection;
  const identity = { snapshotHash: verified.snapshotHash, publisherId: verified.publisherId, manifestHash: verified.bundle.snapshot.manifestHash };
  if (inspection.status === 'content-rejected') {
    return {
      valid: false,
      sessionId: null,
      ...identity,
      stages: { ...stagesFailedAt('contentPolicy'), continuity: 'not_run' },
      availability: [],
      diagnostics: [errorDiagnostic(inspection.error)],
    };
  }
  const { available, unavailable } = inspection.availability;
  return {
    valid: true,
    sessionId: null,
    ...identity,
    stages: {
      structure: 'passed',
      authority: 'passed',
      cryptography: 'passed',
      contentPolicy: 'passed',
      continuity: inspection.diagnostics.some((d) => d.code === 'CONTINUITY_UNVERIFIED') ? 'unverified' : 'verified',
    },
    availability: [
      ...available.map((editionId) => ({ editionId, state: 'included' as const, missingHashes: [] })),
      ...unavailable.map((editionId) => ({ editionId, state: 'missing' as const, missingHashes: missingFor(editionId, verified.records) })),
    ],
    diagnostics: inspection.diagnostics.map((d) => ({ code: d.code, message: d.message, fieldPath: null, severity: 'warning' as const })),
  };
}

/** A transport for the protocol decoder, which reads links for this build's reader origin. */
export function transportOf(input: BundleInspectParams['input']): Transport {
  return input.kind === 'file' ? { form: 'file', bytes: decodeBase64Url(input.bytes) } : { form: 'url', url: input.url };
}

export async function inspectShare(deps: Pick<Host, 'profile' | 'readerOrigin'>, params: BundleInspectParams): Promise<InspectionResult> {
  let transport: Transport;
  try {
    transport = transportOf(params.input);
  } catch {
    return fail('INVALID_ENCODING', 'bytes are not canonical Base64url', { fieldPath: '/params/input/bytes' });
  }
  return inspectionResult(
    await inspectBundle(transport, { profile: deps.profile, contentPolicy: inertContentPolicy, readerOrigin: deps.readerOrigin }),
  );
}

async function findSnapshot(store: StudioStorePort, snapshotHash: Digest): Promise<HashedSnapshot> {
  for (const project of unwrap(await store.listProjects())) {
    const found = unwrap(await store.project(project.id).loadSnapshot(snapshotHash));
    if (found) return found;
  }
  return fail('MISSING_CONTENT', 'no committed snapshot with this hash is stored locally', { fieldPath: '/params/snapshotHash' });
}

export async function exportBundle(deps: Pick<Host, 'store' | 'profile' | 'readerOrigin'>, params: BundleExportParams): Promise<BundleExportData> {
  if (params.sessionId !== null) {
    fail('MISSING_CONTENT', 'this service keeps no inspection sessions; export stored snapshots with a null sessionId', {
      fieldPath: '/params/sessionId',
      resolution: 'reinspect',
    });
  }
  const { stored } = await findSnapshot(deps.store, params.snapshotHash);
  const snapshot = parseSnapshot(stored.snapshot);
  const entries: RecordEntry[] = [];
  for (const { hash, proof } of stored.recordProofs) {
    const record = unwrap(await deps.store.getRecord(hash));
    if (!record) return fail('MISSING_CONTENT', 'a record of this snapshot is not stored locally', { diagnosticCode: 'record-missing' });
    entries.push({ hash, record: parseContentRecord(record.record), proof });
  }
  const records = new Map(entries.map((e) => [e.hash, e.record]));
  const manifest = records.get(snapshot.manifestHash);
  if (manifest?.kind !== 'manifest') return fail('MISSING_CONTENT', 'the snapshot manifest is not stored', { diagnosticCode: 'record-missing' });

  const listed = manifest.publications.flatMap((p) => p.editions.map((e) => e.editionHash));
  const chosen = params.editionIds.length === 0 ? listed : params.editionIds;
  for (const [i, id] of params.editionIds.entries()) {
    if (!listed.includes(id)) fail('INVALID_ARGUMENT', 'not an edition of this snapshot', { fieldPath: `/params/editionIds/${i}` });
  }
  if (params.selectedEditionId !== null && !chosen.includes(params.selectedEditionId)) {
    fail('INVALID_ARGUMENT', 'the selected edition must be exported', { fieldPath: '/params/selectedEditionId' });
  }

  // A sparse export keeps the publisher, manifest, display configurations and the chosen editions.
  const keep = new Set<Digest>([snapshot.publisherHash, snapshot.manifestHash, ...manifest.publications.map((p) => p.publicationHash)]);
  for (const id of chosen) {
    const edition = records.get(id);
    if (edition?.kind !== 'edition') continue;
    for (const hash of [id, edition.documentHash, edition.publicationHash, edition.sourceHash, ...edition.assetHashes]) if (hash) keep.add(hash);
  }
  const bundle: Bundle = {
    v: 1,
    kind: 'bundle',
    snapshot,
    authorization: stored.authorization,
    authorityChain: stored.authorityChain,
    records: params.editionIds.length === 0 ? entries : entries.filter((e) => keep.has(e.hash)),
  };

  const encoded = await encode(bundle, deps.readerOrigin, params.selectedEditionId);
  const [limit] = exceeded(encoded, params.outputFormat);
  if (limit) {
    fail('SIZE_LIMIT', `${limit.resource} is ${limit.measured} ${limit.unit}, above ${limit.allowed}`, {
      limitDetails: limit,
      resolution: params.outputFormat === 'url' && fitsFile(encoded) ? 'export-as-file' : 'reduce-input',
      fieldPath: '/params/outputFormat',
    });
  }
  const inspection = await inspectBundle({ form: 'file', bytes: encoded.compressed }, { profile: deps.profile, contentPolicy: inertContentPolicy });
  if (inspection.status !== 'verified') throw new ApiFailure(fromProtocol(inspection.error));

  return {
    snapshotHash: params.snapshotHash,
    url: params.outputFormat === 'url' ? encoded.url : null,
    bytes: encodeBase64Url(encoded.compressed),
    digest: encodeBase64Url(await sha256(encoded.compressed)),
    byteLength: encoded.compressed.length,
  };
}
