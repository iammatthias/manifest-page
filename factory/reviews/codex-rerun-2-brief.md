# Rerun brief 2: the three differences left in `codex-rerun.md`

Goal: the owner is building manifest.page and will deploy production from this candidate once this rerun matches. Your rerun of f611fd13 left three medium differences: CP-02-A, CP-02-B and CP-05. Each now has a fix on `main`: e87e66ed (CP-02-A), 990fbf28 (CP-02-B), 40237096 (CP-05). This rerun checks those three only, with your own reproductions. It is a correctness review of the owner's own code. Do not edit source files or anything under `spec/`. Write only the report, `factory/reviews/codex-rerun-2.md`, under 100 lines.

Review a snapshot: `git archive 40237096 | tar -x -C <a new empty directory>`, run `bun install --frozen-lockfile` there, and name the revision. Staging serves this revision; plain GET requests only. Do not use ports 8787, 4321 or 8871; stop processes by PID only. Software signers, in-memory stores, a local build with Chromium's virtual authenticator; no keychain items. Keep it short: these three findings only.

1. CP-02-A: rerun `ceremony-paths.ts`, `approval-rerun.ts` and `v1-path.ts`. The signer now asks whether the ceremony is current after the assertion, as the last step before the proof is returned; the v1 branch rechecks its preparation after its assertion.
2. CP-02-B: rerun `settings-stale.ts`. A held sign ceremony now records the settings revision it was prepared from, and both `ceremonyCurrent` and the commit refuse `STALE_PREPARATION/settings-changed` when it differs.
3. CP-05: rerun `expiry-during-prepare.ts` and `browser-expiry.ts`. The service judges expiry again when a composition or plot returns; the print page checks expiry each second and on `beforeprint`, and on expiry empties the print view and removes Print and Export. The repository's own journey is `tests/e2e/print-expiry.ts`.
4. One line: did any of the three fixes break a check you passed in `codex-rerun.md`?

For each: now matches, or still differs with file, line, input and observed output. Record the model and thread identifier at the top.
