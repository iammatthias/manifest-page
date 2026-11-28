/**
 * What the asset domain needs from its host (API.md asset.optimize, asset.attach, asset.detach,
 * asset.read): an image optimizer, and a draft save that carries asset records. The browser's are
 * `@manifest/adapters-browser/media` and its ProjectStore; test/asset.test.ts fails to type-check
 * if either drifts.
 */
import type { AssetRecord } from '@manifest/protocol';
import type { DraftInput, HashedRecord, Outcome, ProjectStorePort, Saved, StudioStorePort } from './store';

export type StillMediaType = AssetRecord['mediaType'];

/** One encode the optimizer ran, by its output size. */
export type Attempt = { readonly bytes: number };

export type MediaRequest = {
  /** The source file's bytes, at most 20 MiB. */
  bytes: Uint8Array;
  declaredMediaType: StillMediaType;
  targetBytes: number;
  preferredMediaType: StillMediaType;
};

/** One optimization: the kept encode, or why there is none. `problem` names a cause such as `over-budget` or `animated`. */
export type MediaOutcome =
  | { kind: 'optimized'; bytes: Uint8Array; mediaType: StillMediaType; width: number; height: number; qualityPercent: number; attempts: readonly Attempt[] }
  | { kind: 'refused'; problem: string; message: string; attempts: readonly Attempt[] };

/** Decodes, orients, resizes and re-encodes on this device. Never fetches. */
export interface MediaPort {
  optimize(request: MediaRequest, signal?: AbortSignal): Promise<MediaOutcome>;
}

export type AssetChange = {
  /** Asset records to store with the draft, by hash. */
  add: HashedRecord[];
  /** Hashes the draft no longer lists; each is deleted when nothing else names it. */
  release: string[];
};

export interface DraftAssetsPort {
  saveDraftAssets(input: DraftInput, expectedRevision: number, change: AssetChange): Promise<Outcome<Saved & { reclaimedBytes: number }>>;
  /**
   * Removes a draft when its stored revision equals expectedRevision, and each asset only it names.
   * Advances the project revision. A missing draft is a STALE_REVISION conflict.
   */
  deleteDraft(draftId: string, expectedRevision: number): Promise<Outcome<{ projectRevision: number; reclaimedBytes: number }>>;
}

/** The Studio store with draft saves that carry assets. */
export type AssetStore = Omit<StudioStorePort, 'project'> & { project(projectId: string): ProjectStorePort & DraftAssetsPort };
