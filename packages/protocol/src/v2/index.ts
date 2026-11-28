/** Protocol version 2 (factory/protocol-v2/DESIGN.md): one append-only log per publication, a signed head, self-contained links. */
export { ITEMS2, LIMITS2 } from './limits';
export {
  checkConsistency,
  consistencyProof,
  consistencyRanges,
  emptyRoot,
  fullTree,
  inclusionPath,
  inclusionRanges,
  leafHash,
  nodeHash,
  peaks,
  Subtrees,
  verifyInclusion,
  type Consistency,
  type FullTree,
  type Range,
} from './tree';
export { EXPIRY_ALLOWANCE_SECONDS, EXPIRY_CHOICES, PRUNE_AFTER_SECONDS, isExpired, type ExpirySeconds } from './expiry';
export { parseEditionRecord2, parseHead, parsePublicationRecord2, parseWebAuthnProof2 } from './schema';
export {
  DOMAINS,
  REVISION_MAX,
  claimCommitment,
  closeCommitment,
  deletedDigest,
  epochZeroHash,
  headClaim,
  headCommitment,
  headHash,
  publicationIdentity,
  recordHash2,
  type EditionRecord2,
  type Head,
  type HeadClaim,
  type LinkRecord,
  type ProofPurpose2,
  type PublicationRecord2,
  type WebAuthnProof2,
} from './types';
export { decodeLinkTransport, encodeLinkFile, encodeLinkJson, encodeLinkUrl, linkPayload, OLDER_FORMAT_MESSAGE, type LinkDecodeOptions, type LinkTransport } from './codec';
export {
  type ExpiredLinkInspection,
  type InspectLinkOptions,
  type LinkContentPolicy,
  type LinkContentPolicyInput,
  type LinkContentPolicyVerdict,
  type ReadableEdition,
} from './inspect';
export { headOf, publicationLog, type PublicationLog, type PublishedEdition } from './build';
export { rootFrom } from './tree';
export { absorb, evidenceOf, poolSubtrees, relateHeads, type ComparableHead, type ForkEvidence, type ForkRule, type HeadEvidence as ForkHeadEvidence, type HeadRelation } from './compare';
export { shareFormat, type ShareFormat } from './version';
// Link format 4 (DESIGN 27.2): a head signed by an identity key active in the last epoch of the key history (MP2-190).
export {
  closeSigningRequest,
  headSigningRequest,
  historyKeys,
  inspectLink,
  linkOf,
  parseClaimProof,
  parseHeadClaim,
  parseLink,
  verifyCloseClaim,
  verifyCloseProof,
  verifyHeadClaim,
  verifyHeadProof,
  verifyLink,
  type ClaimProof,
  type HeadMaterial,
  type Link,
  type LinkInspection,
  type UncheckedLinkInspection,
  type VerifiedLink,
} from './link';
export { isDeletedStub, isExpiredStub, runAfterExpired, type CarriedPublication, type ExpiredStub, type LiveEditions, type PointerContent, type PointerEditions } from './carry';
export { PACK_FORMAT } from './pack';
// Sections 27 and 32.19: value format 8, every publication of the identity in one stored value (MP2-191).
export {
  VALUE_BYTES_MAX,
  VALUE_DECODED_BYTES,
  VALUE_FORMAT,
  packValue,
  valueHead,
  encodeValueBody,
  openValue,
  type DivergedHistories,
  type Held as ValueHeld,
  type OpenedValue,
  type ValueRefusal,
  type VouchedValue,
  type PackedValue,
  type Value,
  type ValueBase,
  type ValueClose,
  type ValuePublication,
  type ValueState,
} from './value';
// Section 32.19: the envelope of value format 8. A key derived from the passkey's PRF output authenticates the whole value.
export {
  ENVELOPE_BYTES,
  KEY_CHECK_BYTES,
  NO_VALUE,
  deriveValueKey,
  envelopeNames,
  relateHistories,
  sameBytes,
  sealValue,
  valueDigest,
  valueKeyPrfInput,
  valueMacInput,
  valueNameOf,
  type HistoryRelation,
  type ValueKey,
  type ValueSealKey,
} from './value-key';
