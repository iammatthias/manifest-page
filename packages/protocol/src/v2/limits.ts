/**
 * Version 2 limits (DESIGN.md section 10). Version 1's record, transport and authority limits
 * still apply and stay in ../limits.ts, which a test keeps equal to spec/policy.json.
 */
export const LIMITS2 = {
  /** Editions per publication, the head's size bound (MP2-025). */
  headSize: 65_536,
  /** Inclusion path digests (MP2-021). */
  pathHashes: 16,
  /** Consistency proof digests (MP2-062). */
  consistencyHashes: 32,
  /** Records in an edition link (MP2-040). */
  // The schema fragment says minItems 4, but MP2-070 step 3 bounds records only above, and link.json
  // expects a link without its document to be MISSING_CONTENT (MP2-042), so the lower bound is not a step 3 check.
  linkRecordsMinimum: 0,
  linkRecordsMaximum: 9,
  /** Decoded bytes of a `.manifest` file, frame and canonical JSON alike (Q7, pending the owner). Links keep 1 MiB. */
  fileDecodedBytes: 8_388_608,
} as const;

/**
 * The most CBOR items a decoder builds (release review L5 / V5), so a few kilobytes that inflate to
 * megabytes of one-byte items are refused before they cost hundreds of megabytes. Each bound is a
 * format rule: a writer never writes more, and a reader refuses more as SIZE_LIMIT.
 *
 * - `link`: a link's or file's frame, and a value's frame. The largest legal link (33 epochs of 8
 *   active keys and 9 approvals, 9 records, an edition with 3 images and a source, 16 path digests)
 *   is 9,526 items with nothing derived; this is that with room to spare.
 * - `record`: one record's own frame inside a value. The largest legal record is under 60 items.
 * - `value`: a value's body. Title-only entries are the densest legal content, about 8 decoded bytes
 *   an item, so a value at the 8 MiB decoded bound could hold about a million; the packer carries
 *   fewer entries rather than write more than this: about 67,000 title-only entries across fifty publications.
 */
export const ITEMS2 = {
  link: 16_384,
  record: 256,
  value: 524_288,
} as const;
