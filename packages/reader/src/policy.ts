/**
 * What rendering may use: the trees and image bytes the run checked (verify-link.ts), and nothing else.
 */
import type { AssetRecord, Digest, ExternalImage, Treatment } from '@manifest/protocol';
import type { InertNode } from '@manifest/content/reader';

export type VerifiedAsset = { mediaType: AssetRecord['mediaType']; width: number; height: number; bytes: Uint8Array; treatment: Treatment; external: ExternalImage | null };

/** Lookups into what the run checked. */
export type VerifiedContent = {
  /** The validated tree of a document that passed, else undefined. */
  document(hash: Digest): readonly InertNode[] | undefined;
  /** The checked bytes of an asset that passed, else undefined. */
  asset(hash: Digest): VerifiedAsset | undefined;
};
