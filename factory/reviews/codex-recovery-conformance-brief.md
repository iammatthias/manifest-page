# Conformance review brief: passkey sign-in and the protocol review fixes

Goal: the owner is building manifest.page to the specification in `spec/`, as amended by `factory/amendments.md`. Two changes to `packages/protocol` have landed since your last review and need an independent correctness check. This is a correctness and interoperability review of the owner's own code. Do not edit source files. Write the report to `factory/reviews/codex-recovery-conformance.md`, under 200 lines. Leave `/Users/iam/Developer/manifest-page-worktrees/` alone and do not use ports 8787 or 4321.

## Part 1: public key recovery and passkey sign-in

The last row of `factory/amendments.md` describes the feature. Code: `packages/protocol/src/recover.ts`, the assertion helpers in `packages/protocol/src/webauthn.ts`, `apps/web/src/studio/passkey.ts` (`recoverPublisher`), `apps/web/src/studio/setup.ts`, and the tests `packages/protocol/test/recover.test.ts` and `tests/e2e/signin.ts`.

1. Check the P-256 arithmetic in `recover.ts` against an independent implementation (for example Python's `cryptography` or a short reference of your own): field and curve constants, modular inverse, square root, point addition and doubling including the identity and equal-point cases, scalar multiplication, and the recovery formula. Generate many signatures with random keys and confirm the true key is always among the candidates and that every candidate is a valid curve point that verifies the signature.
2. Check the edge cases: `r` or `s` equal to 0 or to the group order, `r + n` below the field prime, a point at infinity as an intermediate or final result, high-s and low-s signatures, and malformed DER.
3. Check the user handle codec: layout, the accepted time window, and that the decoded time gives exactly the `createdAt` string that `foundPublisher` produced at enrollment, so the rebuilt `PublisherRecord` and its hash are byte-identical. State whether any creation time can round-trip to a different string.
4. Walk the sign-in sequence in `completeRecovery` and `recoverPublisher`. Confirm that a publisher is stored only when the final authority proof passes `verifyProof` for the recovered key, that the recovered key is confirmed against both earlier signatures before the last ceremony, and that a cancelled or failed ceremony at each step stores nothing. Confirm the discovery assertion gets every MP-PRO-041 check except the challenge derivation, and say whether skipping any check there weakens the result given that the final proof is verified in full.
5. Compare the result with enrollment: for the same key, credential and creation time, do sign-in and enrollment produce the same publisher id, publisher record, authority record and stored shapes? List any field that differs (the report from the implementer says stored `transports` is empty after sign-in).
6. The amendment changes the user handle from 32 random bytes to 8 bytes of time plus 24 random bytes. State any consequence for the rest of the specification (for example anything that assumed the handle is unpredictable or carries no information).

## Part 2: the fixes for your earlier findings

Your report `factory/reviews/codex-protocol-conformance.md` listed C1 to C9. The implementer's summary of each fix is in the merge commit "Merge protocol review fixes". For each of C1 to C7 and C9, rerun your original check on the current code and state whether the behavior now matches the specification, with the observed output. C8 was fixed in `apps/web/src/surfaces.ts`; rerun that check too.

7. The fix replaced the runtime gzip reader with `packages/protocol/src/inflate.ts`, an RFC 1951 decoder. Compare it with zlib on a broad set of inputs: stored, fixed and dynamic blocks, empty input, maximum-length matches, distance edge cases, invalid code lengths, truncated streams, and output exactly at and one byte over the limit. List any input where the result or the consumed length differs from zlib.
8. A result without a content policy now has status `verified-unchecked-content`. Confirm no code path in `packages/core`, `packages/reader` or `apps/web` treats that status as safe to render.

## Report format

For each problem: severity, file and line, the input that shows it with the observed output, and the specification clause. One line for each item checked and found correct. State what you could not check.
