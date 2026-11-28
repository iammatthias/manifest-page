# Conformance review brief: packages/protocol

Goal: the owner is building manifest.page to the specification in `spec/`, as amended by `factory/amendments.md`. `packages/protocol` is a TypeScript implementation of the Manifest v1 format. `spec/conformance/reference.py` is the owner's executable reference implementation of the same format. This review checks that the two agree and that the TypeScript matches the written specification. It is a correctness and interoperability review of the owner's own code. Do not edit source files. Write the report to `factory/reviews/codex-protocol-conformance.md`, under 200 lines.

Review the code on branch `main` as it stands. Other agents are working in `/Users/iam/Developer/manifest-page-worktrees/`; leave that directory alone. Do not use ports 8787 or 4321.

## Part 1: confirm earlier fixes

Your report `factory/reviews/codex-cce9e1d.md` listed findings F1 to F7. Commit d604e4f addressed them. For each finding, rerun the check from your report and state whether the behavior now matches the specification, with the observed output.

## Part 2: agreement with the reference

A Python environment with the reference's dependencies is at `/private/tmp/claude-501/-Users-iam-Developer-manifest-page/82b3300b-b00d-48e7-9d49-ec28606122b8/scratchpad/venv2/bin/python`.

1. Build several bundles with `prepareSnapshot` and `assembleBundle` (the test helper in `packages/protocol/test/software-authenticator.ts` signs with a synthetic test key). Check that `reference.py verify` accepts each one.
2. Take the corpus bundles in `spec/conformance/fixtures/` and produce single-field variations (changed values, missing members, reordered arrays, altered lengths). For each variation, compare the result of `inspectBundle` with the result of the reference: both accept, or both reject with the same stable code. List every case where they differ and say which one matches `spec/PROTOCOL.md`.
3. The implementer chose behavior that differs from the reference in these places, saying each follows the written specification. Judge each as correct per the prose, or as an interoperability problem:
   - `v` other than 1 returns UNSUPPORTED_VERSION.
   - Malformed `p` or `e` URL parameters return INVALID_TRANSPORT.
   - `e` is checked after step 7, against the signed manifest.
   - URLs are not whitespace-stripped.
   - Impossible calendar dates are rejected.
   - The publication revision chain is checked when the prior record is present.
   - Credential IDs must be unique, and retained keys must be unchanged.
   - Proof indices must strictly increase in sparse bundles.
   - `snapshot.publisherHash` must equal the authority body's `publisherHash`.
   - Every edition and publication must belong to the snapshot's publisher.
   - An available reference must have the expected record kind.
   - A source record counts as a rendering dependency for availability.

## Part 3: specification coverage

4. Walk the ten steps of MP-PRO-070 and the limits table in PROTOCOL.md section 7. For each step and each limit, name the function that implements it, or state that it is missing.
5. Check that resource limits are applied before expensive work: decompressed size, gzip header size, JSON nesting depth, record count, leaf count, and the processing-time ceiling.
6. Check that `inspectBundle` reports a bundle as verified only when every rendered record is covered by the signed snapshot, including records supplied from the local cache.

## Report format

For each problem: severity, file and line, the input that shows it with the observed output, and the specification clause. One line for each item checked and found correct. State what you could not check.
