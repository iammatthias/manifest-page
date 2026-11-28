# Conformance review brief: the command line and print

Goal: the owner is building manifest.page. The command-line client and the print engine changed after your signer review (`factory/reviews/codex-signer-conformance.md`) and need an independent correctness check against the owner's specification and design. It is a correctness review of the owner's own code. Do not edit source files or anything under `spec/`. Write only the report, `factory/reviews/codex-cli-print.md`, under 200 lines.

Review a snapshot, not the shared checkout: `git archive b0864f2b | tar -x -C <a new empty directory>`, run `bun install --frozen-lockfile` there, and name the revision in the report. Do not use ports 8787, 4321 or 8871. Stop any process you start by its PID. Create no keychain items: use the in-memory key store the tests use. Send nothing to staging.manifest.page except plain GET requests. Your weekly budget is limited, so prefer a few decisive checks per item over broad sweeps.

The contract is `spec/` (PRD, `HUMAN-AGENTS.md`, the print and operations definitions), `factory/amendments.md`, and `factory/protocol-v2/DESIGN.md` sections 24 and 27. Where they and the code differ, report it.

1. The command line's project store (`packages/cli/src/`). Rerun your earlier findings SC-02, SC-09, SC-10, SC-11 and SC-12 against the snapshot and state for each: now matches, still differs, or no longer applies (with the reason).
2. Approval (`HUMAN-AGENTS.md`, DESIGN 24.12). Confirm the approval review the command line prints names everything the signature covers, matching the `covers` words Studio shows for the same ceremony, and that a refused or expired approval leaves nothing signed or stored.
3. The command line and Studio agree. Publish an issue with the command line and open its link in the reader of a local build; publish one in Studio (virtual authenticator, local build only) and inspect it with the command line's check command. Report any disagreement in verdict, title, issue number or signer.
4. Print (`packages/print/src/`). Confirm A4 and A3 jobs are composed from the verified, frozen issue, that every source range is kept, and that preview and print share one accepted layout, as the specification's print task says.
5. Output for agents. Confirm `--json` output matches `factory/protocol-v2/api.schema.json` for the commands that have a schema, and that no output, log or error includes a full link, source text or a credential id.

For each problem: severity, file and line, the input that shows it with the observed output, and the clause. One line for each item checked and found correct. State what you could not check. Record the model and thread identifier at the top of the report.
