# Readings of the version 2 design made by the first implementation

The protocol package (`packages/protocol/src/v2/`, commit 0974a78) made 16 choices where `DESIGN.md` was ambiguous or disagreed with a vector, plus two corrections. All of them were accepted and are now stated in `DESIGN.md` at the rule each concerns. An independent verifier follows `DESIGN.md`, `policy.json`, `protocol-v2.schema.json` and `vectors/`.

| Reading | Now stated at |
| --- | --- |
| 1. `records` bounded only above | MP2-040 (schema fragment and the paragraph after it), section 10, `protocol-v2.schema.json` |
| 2. Step 7 order | MP2-070 step 7 |
| 3. Codes outside the per-step lists, step 4 order | MP2-070 steps 4 and 5 |
| 4. Step 6 INVALID_HASH | MP2-070 step 6 |
| 5. Size 0 | MP2-021 |
| 6. Cumulative pixels at step 8 | MP2-070 steps 3 and 8 |
| 7. MP2-022 code | MP2-022 |
| 9. Consistency outcomes | MP2-062 |
| 10. Order within step 3 | MP2-070 step 3 |
| 11. Sort checks | MP2-070 steps 3 and 7, MP2-085 |
| 12. Versions | MP2-045, MP2-070 step 3 |
| 13. Revision continuity | MP2-012, MP2-070 step 7 |
| 14. Migration head revision | Section 14 |
| 15. Rule 1 unreachable, `unrelated` | MP2-060 |
| 16. The model is looser | The evidence paragraph at the top |
| MP2-088 persistence | MP2-088 |

No reading was rejected.

## Readings made by the pack (DESIGN.md section 21, 2026-11-22)

Made where section 21 is new; each is written into section 21 as a rule, so these record why.

17. **Codes for the pack, with no code added.** Malformed or trailing DEFLATE keeps INVALID_GZIP, the code's version 1 name for the compression layer. A malformed, noncanonical or underivable frame is INVALID_JSON, because the frame takes the place the JSON serialization had, and "bytes are not their canonical serialization" was INVALID_JSON. A text string that is not UTF-8 is INVALID_UTF8. An unknown format byte is UNSUPPORTED_VERSION; a gzip member (0x1F 0x8B) is UNSUPPORTED_VERSION with MP2-002's older-format message, so a version 1 file and a draft file get the same refusal (a draft file was SCHEMA_INVALID before).
18. **An empty pack** is INVALID_TRANSPORT; a lone format byte is INVALID_GZIP (a truncated stream).
19. **Timestamps before 1970** travel as text, so the frame needs no negative integers and protocol numbers stay non-negative everywhere.
20. **The step 3 parse after unpacking** uses the file bound (8 MiB) for every form: each transport has already bounded its own output, 1 MiB for a URL, so the parse only needs the larger.
21. **Fixtures with shared objects.** A JS value that holds one object in two places packs as two separate copies (the packer copies through canonical JSON), so the frame never depends on object identity.

## Readings made by the author head (DESIGN.md section 22, 2026-11-22)

22. **Leaf order.** The brief asked for creation order. Two offline browsers disagree on it, so the leaves are ordered by raw publicationId (the coordinator agreed); positions may move on insertion and each link carries its own `authorIndex`.
23. **The entry is the head hash.** Every proposed entry field is in the Head, so the leaf is the head hash alone.
24. **Fewer Head members.** `publisherHash` and `authorityHash` left the Head, because a key rotation touching no publication would leave them stale.
25. **Concurrency is not a fork.** Two author heads at one revision are `concurrent`; only a key-history fork or a fork inside one publication is evidence (MP2-125).
26. **The publisher by epoch 0.** With no `publisherHash` in either head, the PublisherRecord is the one `authorityChain[0].body.publisherHash` names (MP2-127 step 4), the same check as before by another route.
27. **Pointer codes.** A pointer is not a link: its structural failures, an unsorted kept list included, are INVALID_JSON.
