# Rerun brief: your five reviews of 2026-11-26, against the fixed candidate

Goal: the owner is building manifest.page. You reviewed b0864f2b five times today and asked for changes. Each finding now has a fix on `main`, or a ruling recorded by the owner or the coordinator. This rerun checks that each fix matches the contract on the new candidate, using your own reproductions. It is a correctness review of the owner's own code. Do not edit source files or anything under `spec/`. Write only the report, `factory/reviews/codex-rerun.md`, under 200 lines.

Review a snapshot: `git archive f611fd13 | tar -x -C <a new empty directory>`, run `bun install --frozen-lockfile` there, and name the revision in the report. Staging serves this revision; send it plain GET requests only. Do not use ports 8787, 4321 or 8871; stop processes by PID only. Use software signers, in-memory stores and Chromium's virtual authenticator on a local build; create no keychain items. Your weekly budget is limited: rerun your own inputs, do not sweep again.

Your reports: `codex-v2-value-key.md`, `codex-accounts.md`, `codex-core-signing.md`, `codex-reader-worker.md`, `codex-cli-print.md`. The fixes and rulings are in `factory/trail.md` (rows dated 2026-11-26), `factory/amendments.md` (the three rows dated 2026-11-26) and `factory/protocol-v2/DESIGN.md` 33.6, 33.7, 33.11 and 33.16.

1. For each finding fixed in code (VK-1 to VK-4; accounts F1, F2, F3; CS-01, CS-02, CS-03; reader and Worker 1, 3, 5; CP-01 to CP-07), rerun your reproduction and state: now matches, still differs, or the fix introduces a new difference. Two of your probes need reading with the fix in mind:
   - CS-03: `hold` now returns a copy, so deleting `covers` from the returned object no longer reaches the held ceremony. Your probe will still print `hasCovers:false, ok:true`; check instead that the held ceremony keeps `covers`, and that a held head ceremony without `covers` is refused at commit (`ceremony-without-covers`).
   - CP-02: signing now throws STALE_PREPARATION `draft-changed` or `ceremony-not-found` after approval, so your approval probe stops at its stale case. That stop is the expected result.
2. CP-02 changes when the software signer releases an assertion, and CP-05 changes when print refuses an expired issue. Check those two fixes more widely than your probes: any path that still signs a stale or replaced preparation, or still prints an issue past its expiry, including the browser's own Print command on an open print page.
3. For each finding settled by a ruling instead of code (accounts F4, F5 and C1; SC-04; reader and Worker 2, 4 and 6), state whether the written ruling now matches the code. Do not judge the ruling itself.
4. Note anything the fixes broke that your earlier passing checks covered.

For each problem: severity, file and line, the input and observed output, and the clause. One line for each finding that now matches. State what you could not check. Record the model and thread identifier at the top of the report.
