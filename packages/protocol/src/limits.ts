/**
 * Release limits from spec/policy.json that the protocol enforces. A test keeps them equal to the
 * policy file, so the package carries no runtime dependency on the spec tree.
 */
export const LIMITS = {
  shareUrlCharacters: 32_768,
  shareUrlWarningCharacters: 8_192,
  urlCompressedBytes: 24_000,
  bundleDecodedBytes: 1_048_576,
  fileCompressedBytes: 2_097_152,
  gzipHeaderBytes: 1_024,
  transportedRecords: 512,
  snapshotLeaves: 65_536,
  proofSiblings: 16,
  authorityTransitions: 32,
  authorityCertificates: 33,
  activeCredentials: 8,
  authorityApprovals: 9,
  manifestPublications: 64,
  manifestEditions: 2_048,
  documentUtf8Bytes: 262_144,
  jsonDepth: 32,
  assetBytes: 16_384,
  assetMaxEdge: 1_024,
  editionAssets: 3,
  bundleAssetPixels: 12_000_000,
  clientDataBytes: 4_096,
  authenticatorDataBytes: 37,
  signatureDerBytes: 72,
  credentialIdBytes: 1_024,
  bundleProcessingMilliseconds: 10_000,
} as const;

/** Production verifier origins from spec/policy.json. */
export const ORIGINS = {
  reader: 'https://manifest.page',
  studio: 'https://studio.manifest.page',
  rpId: 'studio.manifest.page',
} as const;
