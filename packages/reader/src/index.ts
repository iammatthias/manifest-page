/** @manifest/reader: the public reader. See README.md for host integration. */
export { mountReader, type MountOptions, type ReaderHandle } from './mount';
export { renderInert, LINK_REL, type RenderOptions, type EditionLinks, type RenderedAsset } from './render';
export { type VerifiedAsset, type VerifiedContent } from './policy';
export { checkRaster, sniffRaster, type RasterProblem, type RasterResult } from '@manifest/protocol';
export { verifySource, settle, selectEdition, type ReaderState, type ReaderStateKind, type Session, type VerifyOptions } from './state';
export { toTransport, shareLink, type ReaderSource } from './source';
export { heldEdition, type HeldEdition, type Opened } from './opened';
export { runVerification, serveVerifier } from './run';
export { linkPolicy, verifiedLinkOf } from './verify-link';
export {
  restore,
  verifyInWorker,
  type CreateVerifierWorker,
  type FromVerifier,
  type PlainError,
  type Outcome,
  type PlainOutcome,
  type ToVerifier,
  type VerificationResult,
  type VerifierScope,
  type VerifierWorker,
} from './verification';
export { DEFAULT_READER_PREFERENCES, localPreferences, parsePreferences, presentation, type PreferencesStore, type ReaderPreferences } from './preferences';
export { hillPath, seedFromIdentity, markSeed, publisherMark, publicationMark, shortFingerprint, ARCH_PATH } from './mark';
export { showPublication, type PublicationIssue, type PublicationSheetOptions } from './page/publication';
export { type Clipboard } from './page/actions';
