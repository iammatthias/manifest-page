# Conformance review brief: what core signs, since wave 2

Goal: the owner is building manifest.page. Since your wave 2 review (at 4b108f0) the core SDK gained signed deletes, a written list of what each signature covers, bounds on unproven heads, forks and one-transaction commits. These need an independent correctness check against the owner's written design. It is a correctness review of the owner's own code. Do not edit source files or anything under `spec/`. Write only the report, `factory/reviews/codex-core-signing.md`, under 200 lines.

Review a snapshot, not the shared checkout: `git archive b0864f2b | tar -x -C <a new empty directory>`, run `bun install --frozen-lockfile` there, and name the revision in the report. Do not use ports 8787, 4321 or 8871. Stop any process you start by its PID. Use software signers and the in-memory stores the tests use; create no keychain items. Your weekly budget is limited, so prefer a few decisive checks per item over broad sweeps.

The contract is `factory/protocol-v2/DESIGN.md` sections 27, 29 and 31, with `factory/protocol-v2/api.schema.json`, `factory/protocol-v2/operations.json` and `factory/amendments.md`. Where the design and the code differ, report it; do not decide which is right.

Code: `packages/core/src/v2/` (`ceremony.ts`, `covers.ts`, `sign.ts`, `edition.ts`, `publication.ts`, `fork.ts`, `lineage.ts`, `revision.ts`, `adopt.ts`, `merge.ts`, `state.ts`) and `packages/core/src/ops/`. Tests: `packages/core/test/v2/`.

1. What a signature covers (29.3 item 9). Confirm every ceremony that asks for a signature carries `covers`, that the words built from it name everything the signed bytes change, and that `ceremony.commit` refuses a signature whose ceremony had no `covers`. Name any operation where the signed bytes change something `covers` does not mention.
2. The signed delete (29.6). Confirm a deletion this browser signs comes only from `deletionsMade` or a proven head, never from a row's mark, and that rows read from a value or a file carry no deleted mark.
3. Bounds and order (29.7, 29.3 item 8). Confirm unproven heads and records are taken only up to revision 2^31 - 1 through `takeable`, and that a proven head is ordered only against another proven head. Show the result at the boundary values.
4. Forks and adoption (29.7, 27.7). Two browsers publish to one publication from the same head. Confirm the result matches 27.7: which issue keeps its number, what is renumbered, and what the person is told.
5. The commit (29.6). Confirm the delete commit, and each other commit that writes more than one record, is one store transaction, so a failure part way leaves the earlier state whole. Interrupt one and show the store afterwards.
6. Your earlier findings. Rerun the still-open findings of `codex-cce9e1d.md`, `codex-signer-conformance.md` and `codex-wave2-conformance.md` that touch core, and state for each: now matches, still differs, or no longer applies (with the reason).

Already checked by non-author Claude reviews: `factory/reviews/fix-review-2026-11-23.md`, `fix-review-2-2026-11-23.md`, `fix-review-3-2026-11-23.md`, `fix-review-4-2026-11-24.md`, `release-review-2026-11-23.md`. Read them only to avoid duplicating a finding.

For each problem: severity, file and line, the input that shows it with the observed output, and the design clause. One line for each item checked and found correct. State what you could not check. Record the model and thread identifier at the top of the report.
